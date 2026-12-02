/**
 * Register an agent in the testnet CIS-8004 registry from its owner's account and
 * bind a separate agent wallet with setAgentWallet. Card hosting comes in the second pass (setAgentURI),
 * which is the registry's documented two-pass flow.
 *
 * Usage: tsx agents/register.ts <ownerRole> <walletRole> <label>
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { account, explorerTx, mcp, signerFor, submitBuilt, TESTNET, agentTokenId } from '@sworn/chain';

const toAB = (b: Uint8Array): ArrayBuffer => { const o = new ArrayBuffer(b.byteLength); new Uint8Array(o).set(b); return o; };


const [ownerRole = 'hunter', walletRole = 'hunter-agent', label = 'hunting-agent'] = process.argv.slice(2);
const DEPLOY = new URL('../../deployments/testnet.json', import.meta.url);
const deployments = existsSync(DEPLOY) ? JSON.parse(readFileSync(DEPLOY, 'utf8')) : {};
deployments.agents ??= {};
const save = () => writeFileSync(DEPLOY, JSON.stringify(deployments, null, 2) + '\n');

const owner = account(ownerRole).address;
const wallet = account(walletRole).address;

if (!deployments.agents[label]) {
  const before: any = await mcp('agents_by_owner', { owner_account: owner }).catch(() => ({ agents: [] }));
  const known = new Set((before.agents ?? []).map((a: any) => String(a.token_id)));
  const built: any = await mcp('build_register', { sender: owner });
  const final = await submitBuilt(built, ownerRole);
  console.log(`register ${explorerTx(final.hash)} energy ${final.energyCost} cost ${Number(final.costMicroCcd) / 1e6} CCD`);
  const after: any = await mcp('agents_by_owner', { owner_account: owner });
  const fresh = (after.agents ?? []).filter((a: any) => !known.has(String(a.token_id)));
  if (fresh.length !== 1) throw new Error(`Expected one new agent for ${owner}, saw ${JSON.stringify(after).slice(0, 400)}`);
  deployments.agents[label] = { tokenId: Number(fresh[0].token_id), owner, ownerRole, registerTx: final.hash };
  save();
}
const agent = deployments.agents[label];
console.log(`${label}: token ${agent.tokenId}`);

let view: any = await mcp('agent_of', { token_id: agent.tokenId });
if (view.agent_wallet !== wallet) {
  const deadline = Date.now() + 10 * 60_000;
  const canon: any = await mcp('set_agent_wallet_canonical_bytes', { token_id: agent.tokenId, new_wallet: wallet, deadline_unix_ms: deadline });
  const hex: string = canon.canonical_bytes_hex ?? canon.bytes_hex ?? canon.message_hex ?? canon.hex;
  if (!hex) throw new Error(`Unexpected canonical bytes response: ${JSON.stringify(canon).slice(0, 300)}`);
  const bytes = Buffer.from(hex, 'hex');

  // Golden check: our own construction of the 162-byte message must equal the registry service's.
  const { AccountAddress } = await import('@concordium/web-sdk');
  const nonce: any = await mcp('get_agent_wallet_nonce', { token_id: agent.tokenId });
  const nonceValue = BigInt(nonce?.nonce ?? nonce?.wallet_set_nonce ?? nonce ?? 0);
  const ours = Buffer.concat([
    Buffer.from('CIS-8004/v1/setAgentWallet'),
    agentTokenId(agent.tokenId),
    AccountAddress.toBuffer(AccountAddress.fromBase58(owner)),
    AccountAddress.toBuffer(AccountAddress.fromBase58(wallet)),
    agentTokenId(nonceValue),
    agentTokenId(deadline),
    agentTokenId(TESTNET.registry.cis8004.index),
    agentTokenId(TESTNET.registry.cis8004.subindex),
    Buffer.from(TESTNET.genesisHash, 'hex'),
  ]);
  console.log(`canonical bytes ${bytes.length} long; our construction matches the service: ${ours.equals(bytes)}`);

  const sig = await signerFor(walletRole).signer.sign(toAB(bytes));
  const sigHex = (sig as any)[0][0] as string;
  const built: any = await mcp('build_set_agent_wallet', {
    token_id: agent.tokenId,
    new_wallet: wallet,
    deadline_unix_ms: deadline,
    signature_hex: sigHex,
    sender: owner,
  });
  const final = await submitBuilt(built, ownerRole);
  agent.setWalletTx = final.hash;
  agent.wallet = wallet;
  save();
  console.log(`setAgentWallet ${explorerTx(final.hash)} energy ${final.energyCost}`);
  view = await mcp('agent_of', { token_id: agent.tokenId });
}
console.log(`registry view: owner ${view.owner_account} wallet ${view.agent_wallet} status ${view.status} uri ${view.agent_uri}`);
console.log(`wallet is separate from owner: ${view.agent_wallet === wallet && wallet !== owner}`);
