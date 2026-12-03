/** Deploy, initialize, update and dry-run Concordium smart contracts. */
import { readFileSync } from 'node:fs';
import {
  AccountAddress,
  CcdAmount,
  ContractAddress,
  ContractName,
  Energy,
  EntrypointName,
  ModuleReference,
  Parameter,
  ReceiveName,
  ReturnValue,
  Transaction,
  versionedModuleSourceFromBuffer,
} from '@concordium/web-sdk';
import { grpc } from './client.js';
import { submitAs, waitFinal, type Final } from './tx.js';
import { toArrayBuffer } from './codec.js';

export function loadModule(path: string) {
  return versionedModuleSourceFromBuffer(toArrayBuffer(readFileSync(path)));
}

/** Deploy a module unless the same reference is already on chain. */
export async function deployModule(path: string, role: string): Promise<{ moduleRef: string; final?: Final }> {
  const mod = loadModule(path);
  const tx = Transaction.deployModule({ source: mod.source, version: mod.version });
  // The module reference is SHA-256 of the versioned module bytes (version and length header included).
  const moduleRef = (await import('node:crypto')).createHash('sha256').update(readFileSync(path)).digest('hex');
  try {
    await grpc().getModuleSource(ModuleReference.fromHexString(moduleRef));
    return { moduleRef };
  } catch {
    const sub = await submitAs(tx as any, role);
    return { moduleRef, final: await waitFinal(sub.hash) };
  }
}

export async function initContract(
  moduleRef: string,
  contractName: string,
  param: Uint8Array,
  role: string,
  maxEnergy = 30_000,
): Promise<{ address: ContractAddress.Type; final: Final }> {
  const tx = Transaction.initContract(
    {
      amount: CcdAmount.zero(),
      moduleRef: ModuleReference.fromHexString(moduleRef),
      initName: ContractName.fromString(contractName),
      param: Parameter.fromBuffer(toArrayBuffer(param)),
    },
    Energy.create(maxEnergy),
  );
  const sub = await submitAs(tx as any, role);
  const final = await waitFinal(sub.hash);
  const s: any = final.summary;
  const addr = s.contractInitialized?.address;
  if (!addr) throw new Error(`No contractInitialized event in ${sub.hash}`);
  return { address: ContractAddress.create(addr.index, addr.subindex), final };
}

export async function updateContract(
  address: ContractAddress.Type,
  receiveName: string,
  param: Uint8Array,
  who: Parameters<typeof submitAs>[1],
  maxEnergy = 30_000,
  amount = CcdAmount.zero(),
): Promise<Final> {
  const tx = Transaction.updateContract(
    { amount, address, receiveName: ReceiveName.fromString(receiveName), message: Parameter.fromBuffer(toArrayBuffer(param)) },
    Energy.create(maxEnergy),
  );
  const sub = await submitAs(tx as any, who);
  return waitFinal(sub.hash);
}

/** Dry-run a receive function against the last finalized block. Costs nothing. */
export async function invoke(
  address: ContractAddress.Type,
  receiveName: string,
  param: Uint8Array,
  invoker?: string,
): Promise<{ ok: boolean; returnValue?: Buffer; usedEnergy: bigint; reason?: unknown }> {
  const res: any = await grpc().invokeContract({
    contract: address,
    method: ReceiveName.fromString(receiveName),
    parameter: Parameter.fromBuffer(toArrayBuffer(param)),
    invoker: invoker ? AccountAddress.fromBase58(invoker) : undefined,
  });
  const usedEnergy = BigInt(res.usedEnergy?.value ?? res.usedEnergy ?? 0);
  if (res.tag === 'success') {
    return { ok: true, returnValue: res.returnValue ? Buffer.from(ReturnValue.toBuffer(res.returnValue)) : undefined, usedEnergy };
  }
  return {
    ok: false,
    usedEnergy,
    reason: res.reason,
    returnValue: res.returnValue ? Buffer.from(ReturnValue.toBuffer(res.returnValue)) : undefined,
  };
}

export const entrypoint = (s: string) => EntrypointName.fromString(s);
