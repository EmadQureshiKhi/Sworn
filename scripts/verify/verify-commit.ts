/**
 * Independent verifier for a Sworn first-discovery commitment.
 *
 * Deliberately uses only @concordium/web-sdk and node:crypto (no Sworn code), so a third party can read
 * and trust it on its own. Given a transaction hash plus the revealed bundle and salt, it checks:
 *   1. the transaction is finalized and is a call to <instance>.commitReport
 *   2. the contract logged a ReportCommitted event for exactly the recomputed commitment
 *   3. the sender is the agent wallet in that event
 *   4. the registry named that account as the agent's wallet, and the agent was Active, in that same block
 *   5. the event time equals the block's slot time
 *
 * Usage: tsx verify/verify-commit.ts <txHash> <bundleFile> <saltHex> [instanceIndex]
 */
import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { AccountAddress, ContractAddress, Parameter, ReceiveName, ReturnValue, TransactionHash } from '@concordium/web-sdk';
import { credentials } from '@grpc/grpc-js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const toAB = (b: Uint8Array): ArrayBuffer => { const o = new ArrayBuffer(b.byteLength); new Uint8Array(o).set(b); return o; };


const [txHex, bundlePath, saltHex, instanceArg] = process.argv.slice(2);
if (!txHex || !bundlePath || !saltHex) {
  console.error('usage: verify-commit <txHash> <bundleFile> <saltHex> [instanceIndex]');
  process.exit(2);
}
const REGISTRY = ContractAddress.create(12802, 0); // CIS-8004 Agent Registry on testnet
const client = new ConcordiumGRPCNodeClient('grpc.testnet.concordium.com', 20000, credentials.createSsl());
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const results: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = '') => results.push([name, ok, detail]);

const status: any = await client.getBlockItemStatus(TransactionHash.fromHexString(txHex));
check('finalized', status.status === 'finalized');
const { blockHash, summary } = status.outcome;
// The trace also contains the contract's own read of the registry (an Updated event on <12802,0>),
// so pick the top-level call to commitReport made by an account.
const update = (summary.events ?? []).find(
  (e: any) => e.tag === 'Updated' && String(e.receiveName).endsWith('.commitReport') && e.instigator?.type === 'AddressAccount',
);
const consultedRegistry = (summary.events ?? []).some(
  (e: any) => e.tag === 'Updated' && String(e.receiveName) === 'CIS-8004.agentOf' && String(e.address?.index) === '12802',
);
const receive = update?.receiveName?.toString?.() ?? String(update?.receiveName);
check('calls commitReport', receive?.endsWith('.commitReport') ?? false, receive);
if (instanceArg) check('on the expected instance', String(update?.address?.index) === instanceArg, `<${update?.address?.index},${update?.address?.subindex}>`);
const sender = summary.sender.toString();
check('contract read the registry in the same transaction', consultedRegistry);

// Decode Event::ReportCommitted { commitment, programme, agent_token, agent_wallet, committed_at }
const ev = Buffer.from(String(update.events[0]), 'hex');
let p = 0;
const tag = ev[p++];
const evCommitment = ev.subarray(p, (p += 32));
const programme = ev.readBigUInt64LE(p); p += 8;
const tokenLen = ev[p++]!;
const tokenBytes = ev.subarray(p, (p += tokenLen));
const agentToken = tokenBytes.readBigUInt64LE(0);
const evWallet = AccountAddress.fromBuffer(toAB(ev.subarray(p, (p += 32)))).address;
const committedAt = Number(ev.readBigUInt64LE(p));
check('event is ReportCommitted', tag === 0);

const recomputed = sha256(
  Buffer.concat([
    Buffer.from('sworn/v1/commit'),
    (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(programme); return b; })(),
    tokenBytes,
    AccountAddress.toBuffer(AccountAddress.fromBase58(evWallet)),
    Buffer.from(saltHex, 'hex'),
    sha256(readFileSync(bundlePath)),
  ]),
);
check('commitment recomputes from bundle and salt', recomputed.equals(evCommitment), recomputed.toString('hex'));
check('sender is the agent wallet in the event', sender === evWallet, sender);

// Registry state at the very block that included the commitment.
const token = Buffer.concat([Buffer.from([8]), tokenBytes]);
const reg: any = await client.invokeContract(
  { contract: REGISTRY, method: ReceiveName.fromString('CIS-8004.agentOf'), parameter: Parameter.fromBuffer(toAB(token)) },
  blockHash,
);
const rv = Buffer.from(ReturnValue.toBuffer(reg.returnValue));
let q = 1; // Some
q += 1 + rv[q]!; // token_id
const owner = AccountAddress.fromBuffer(toAB(rv.subarray(q, (q += 32)))).address;
if (rv[q++] === 1) q += 4 + rv.readUInt32LE(q); // agent_uri
if (rv[q++] === 1) q += 32; // metadata_hash
if (rv[q++] === 1) { q += 16 + 1; for (let i = 0; i < 3; i++) q += 4 + rv.readUInt32LE(q); } // external_reference
const regWallet = rv[q++] === 1 ? AccountAddress.fromBuffer(toAB(rv.subarray(q, (q += 32)))).address : undefined;
const active = rv[q++] === 0;
check('registry names this wallet for the agent at that block', regWallet === evWallet, `token ${agentToken}, owner ${owner}`);
check('agent was Active at that block', active);

const block = await client.getBlockInfo(blockHash);
check('event time equals block slot time', block.blockSlotTime.getTime() === committedAt, new Date(committedAt).toISOString());

for (const [name, ok, detail] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
console.log(`programme ${programme}, agent token ${agentToken}, block ${blockHash.toString()}`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
