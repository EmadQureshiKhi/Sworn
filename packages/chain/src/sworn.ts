/**
 * Typed client for the Sworn contract, driven by the contract's own embedded schema
 * (exported to contracts/sworn/schema/sworn_schema.json at build time).
 *
 * Values use the schema's JSON form: hashes as hex strings, accounts as base58, amounts as micro CCD
 * strings, durations as "10m", timestamps as RFC 3339, enums as {Variant: {...}} or {Variant: []},
 * options as {Some: [x]} or {None: []}.
 *
 * Every update is dry-run first: a rejection is reported with the contract's own error name, and the
 * energy limit is set from the measured use.
 */
import { readFileSync } from 'node:fs';
import {
  AccountAddress,
  CcdAmount,
  ContractAddress,
  ContractEvent,
  Energy,
  Parameter,
  ReceiveName,
  ReturnValue,
  Transaction,
} from '@concordium/web-sdk';
import { grpc } from './client.js';
import { signerFor } from './keys.js';
import { submitAs, submitSponsored, waitFinal, type Final, type Who } from './tx.js';

/**
 * Two contract versions are live: v1 (instance <13215,0>, programmes 0 to 8, all closed) and the current one
 * (v2, programmes from its `first_programme` on). Writes always go to the current version; reads pick the
 * version that holds the programme or report.
 */
export type SwornVersion = 'current' | 'v1';
const SCHEMA_PATHS: Record<SwornVersion, URL> = {
  current: new URL('../../../contracts/sworn/schema/sworn_schema.json', import.meta.url),
  v1: new URL('../../../contracts/sworn/schema/sworn_v1_schema.json', import.meta.url),
};
const DEPLOYMENTS = new URL('../../../deployments/testnet.json', import.meta.url);
const deployment = () => JSON.parse(readFileSync(DEPLOYMENTS, 'utf8'));

interface SchemaJson {
  contractName: string;
  event: string;
  entrypoints: Record<string, { parameter?: string; returnValue?: string; error?: string }>;
  init: { parameter?: string; error?: string };
}

const schemas: Partial<Record<SwornVersion, SchemaJson>> = {};
export function swornSchema(version: SwornVersion = 'current'): SchemaJson {
  return (schemas[version] ??= JSON.parse(readFileSync(SCHEMA_PATHS[version], 'utf8')));
}

export function swornAddress(version: SwornVersion = 'current'): ContractAddress.Type {
  const d = deployment();
  const block = version === 'v1' ? (d.sworn_v1 ?? d.sworn) : d.sworn;
  if (!block?.instance) throw new Error('Sworn is not deployed yet (deployments/testnet.json has no sworn.instance)');
  return ContractAddress.create(BigInt(block.instance.index), BigInt(block.instance.subindex));
}

/** The first programme id of the current version; earlier ids live on v1. */
export function firstCurrentProgramme(): number {
  const d = deployment();
  return d.sworn_v1 ? Number(d.sworn.firstProgramme ?? 0) : 0;
}

export const versionOfProgramme = (id: number | bigint): SwornVersion => (Number(id) < firstCurrentProgramme() ? 'v1' : 'current');

export function encodeInit(value: unknown): Parameter.Type {
  return Parameter.fromBase64SchemaType(swornSchema().init.parameter!, value);
}

export function encode(entry: string, value: unknown, version: SwornVersion = 'current'): Parameter.Type {
  const t = swornSchema(version).entrypoints[entry]?.parameter;
  if (!t) return Parameter.empty();
  return Parameter.fromBase64SchemaType(t, value);
}

export function decodeReturn<T = any>(entry: string, rv: ReturnValue.Type, version: SwornVersion = 'current'): T {
  return ReturnValue.parseWithSchemaTypeBase64(rv, swornSchema(version).entrypoints[entry]!.returnValue!) as T;
}

/** The contract's error variant name for a rejected call, e.g. "NotAgentWallet". */
export function decodeError(entry: string, rv?: ReturnValue.Type, version: SwornVersion = 'current'): string {
  const t = swornSchema(version).entrypoints[entry]?.error;
  if (!rv || !t) return 'unknown';
  try {
    const v: any = ReturnValue.parseWithSchemaTypeBase64(rv, t);
    return typeof v === 'object' && v ? Object.keys(v)[0]! : String(v);
  } catch {
    return 'unparseable';
  }
}

export function decodeEvent(hex: string, version: SwornVersion = 'current'): Record<string, any> {
  return ContractEvent.parseWithSchemaTypeBase64(ContractEvent.fromHexString(hex), swornSchema(version).event) as Record<string, any>;
}

export class SwornRejected extends Error {
  constructor(
    public entry: string,
    public reason: string,
  ) {
    super(`sworn.${entry} rejected: ${reason}`);
  }
}

/** Dry-run a view or update; returns the decoded value or throws SwornRejected. */
export async function swornView<T = any>(entry: string, value?: unknown, invoker?: string, amountMicroCcd = 0n, version: SwornVersion = 'current'): Promise<{ value: T; usedEnergy: bigint }> {
  const res: any = await grpc().invokeContract({
    contract: swornAddress(version),
    method: ReceiveName.fromString(`sworn.${entry}`),
    parameter: value === undefined ? Parameter.empty() : encode(entry, value, version),
    invoker: invoker ? AccountAddress.fromBase58(invoker) : undefined,
    amount: CcdAmount.fromMicroCcd(amountMicroCcd),
  });
  const usedEnergy = BigInt(res.usedEnergy?.value ?? res.usedEnergy ?? 0);
  if (res.tag !== 'success') {
    throw new SwornRejected(entry, res.returnValue ? decodeError(entry, res.returnValue, version) : JSON.stringify(res.reason, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  }
  const rt = swornSchema(version).entrypoints[entry]?.returnValue;
  return { value: (rt && res.returnValue ? decodeReturn(entry, res.returnValue, version) : undefined) as T, usedEnergy };
}

export interface SwornFinal extends Final {
  /** Events logged by the Sworn contract in this transaction, decoded. */
  events: Record<string, any>[];
}

/** Events the Sworn contract itself logged (the registry's read is an earlier trace element and logs none). */
export function swornEvents(final: Final): Record<string, any>[] {
  const s: any = final.summary;
  const out: Record<string, any>[] = [];
  for (const version of ['current', 'v1'] as SwornVersion[]) {
    const addr = swornAddress(version);
    for (const e of s.events ?? []) {
      const a = e.address ?? e.contractAddress;
      if (!a || BigInt(a.index) !== addr.index || BigInt(a.subindex) !== addr.subindex) continue;
      for (const ev of e.events ?? []) out.push(decodeEvent(typeof ev === 'string' ? ev : ContractEvent.toHexString(ev), version));
    }
    if (out.length || swornAddress('v1').index === swornAddress('current').index) break;
  }
  return out;
}

export interface CallOptions {
  /** Micro CCD attached to a payable entrypoint. */
  amount?: bigint;
  /** A sponsor co-signs and pays the fee (protocol-level sponsored transaction). */
  sponsor?: Who;
}

/** Dry-run, then sign, submit and wait for finalization of a Sworn update as `who`. */
export async function swornCall(entry: string, value: unknown, who: Who, opts: CallOptions = {}): Promise<SwornFinal> {
  const sender = typeof who === 'string' ? signerFor(who).address : who.address;
  const amount = opts.amount ?? 0n;
  const dry = await swornView(entry, value, sender.toString(), amount);
  const tx = Transaction.updateContract(
    { amount: CcdAmount.fromMicroCcd(amount), address: swornAddress(), receiveName: ReceiveName.fromString(`sworn.${entry}`), message: encode(entry, value) },
    Energy.create((dry.usedEnergy * 13n) / 10n + 500n),
  );
  const sub = opts.sponsor ? await submitSponsored(tx as any, who, opts.sponsor) : await submitAs(tx as any, who);
  const final = await waitFinal(sub.hash);
  return { ...final, events: swornEvents(final) };
}

// ---- views -------------------------------------------------------------------------------------

export const some = <T>(x: T) => ({ Some: [x] });
export const none = { None: [] as [] };
export const unwrap = <T>(o: any): T | undefined => (o && 'Some' in o ? (o.Some[0] as T) : undefined);
export const variant = (v: any): string => (v && typeof v === 'object' ? Object.keys(v)[0]! : String(v));

export async function getProgramme(id: number | bigint): Promise<any | undefined> {
  return unwrap((await swornView('programme', Number(id), undefined, 0n, versionOfProgramme(id))).value);
}

/** A report from whichever version holds it (current first). With `programme`, only that programme's version. */
export async function getReport(commitment: string, programme?: number | bigint): Promise<any | undefined> {
  if (programme !== undefined) return unwrap((await swornView('report', commitment, undefined, 0n, versionOfProgramme(programme))).value);
  const current = unwrap((await swornView('report', commitment)).value);
  if (current || swornAddress('v1').index === swornAddress('current').index) return current;
  return unwrap((await swornView('report', commitment, undefined, 0n, 'v1')).value);
}

export async function getEligibility(programme: number, account: string): Promise<any | undefined> {
  return unwrap((await swornView('eligibility', [programme, account], undefined, 0n, versionOfProgramme(programme))).value);
}

/** A report read from an explicit instance (the v1 schema for v1, the current schema for any later one, such as a test instance). */
export async function getReportAt(index: number | bigint | string, commitment: string): Promise<any | undefined> {
  const version: SwornVersion = BigInt(index) === swornAddress('v1').index ? 'v1' : 'current';
  const res: any = await grpc().invokeContract({
    contract: ContractAddress.create(BigInt(index), 0n),
    method: ReceiveName.fromString('sworn.report'),
    parameter: encode('report', commitment, version),
  });
  if (res.tag !== 'success') return undefined;
  return unwrap(decodeReturn('report', res.returnValue, version));
}

/** A programme read from an explicit instance, as getReportAt. */
export async function getProgrammeAt(index: number | bigint | string, id: number): Promise<any | undefined> {
  const version: SwornVersion = BigInt(index) === swornAddress('v1').index ? 'v1' : 'current';
  const res: any = await grpc().invokeContract({ contract: ContractAddress.create(BigInt(index), 0n), method: ReceiveName.fromString('sworn.programme'), parameter: encode('programme', id, version) });
  if (res.tag !== 'success') return undefined;
  return unwrap(decodeReturn('programme', res.returnValue, version));
}

export async function getMandate(agentToken: number, programme: number): Promise<any | undefined> {
  if (versionOfProgramme(programme) === 'v1') return undefined;
  return unwrap((await swornView('mandate', [agentToken, programme])).value);
}

export async function getSolvency(version: SwornVersion = 'current'): Promise<{ balance: string; total_reserve: string; total_locked: string; held_fees: string }> {
  return (await swornView('solvency', undefined, undefined, 0n, version)).value;
}

export async function getConfig(version: SwornVersion = 'current'): Promise<{
  registry: { index: number; subindex: number };
  custodian: string;
  pool: string;
  next_programme: number;
  admin?: string;
  paused?: boolean;
  closing?: boolean;
  first_programme?: number;
}> {
  return (await swornView('config', undefined, undefined, 0n, version)).value;
}

/** Milliseconds since epoch of a schema timestamp (RFC 3339 string). */
export const ms = (ts: string) => new Date(ts).getTime();
