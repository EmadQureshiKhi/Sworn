/**
 * Spike 3: deploy the spike contract, point it at the live registry <12802,0>, and dry-run
 * `probeAgent` and `checkSignature` against testnet to measure energy and confirm parsing.
 */
import { ContractAddress } from '@concordium/web-sdk';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import {

  agentTokenId,
  decodeAgentOf,
  deployModule,
  explorerInstance,
  explorerModule,
  explorerTx,
  initContract,
  invoke,
  mcp,
  signerFor,
  TESTNET,
  Writer,
  toArrayBuffer as toAB,
} from '@sworn/chain';

const DEPLOY = new URL('../../deployments/testnet.json', import.meta.url);
const deployments = existsSync(DEPLOY) ? JSON.parse(readFileSync(DEPLOY, 'utf8')) : {};
const save = () => writeFileSync(DEPLOY, JSON.stringify(deployments, null, 2) + '\n');

const modulePath = new URL('../../contracts/sworn/concordium-out/module.wasm.v1', import.meta.url).pathname;
if (!deployments.spike) {
  const { moduleRef, final } = await deployModule(modulePath, 'deployer');
  console.log(`module ${moduleRef} deployed${final ? ` in ${final.hash}, cost ${Number(final.costMicroCcd) / 1e6} CCD, energy ${final.energyCost}` : ' (already on chain)'}`);
  const param = new Writer().contract(TESTNET.registry.cis8004.index, TESTNET.registry.cis8004.subindex).done();
  const init = await initContract(moduleRef, 'sworn', param, 'deployer');
  deployments.spike = {
    moduleRef,
    deployTx: final?.hash ?? '385b3de13d42ed2b5c93b988730ca101e4deeef6f5afae868e9818ad62f0f6f0',
    deployCostCcd: final ? Number(final.costMicroCcd) / 1e6 : 478.527809,
    instance: { index: Number(init.address.index), subindex: Number(init.address.subindex) },
    initTx: init.final.hash,
  };
  save();
  console.log(`instance ${explorerInstance(init.address.index)} init ${explorerTx(init.final.hash)}`);
  console.log(`module ${explorerModule(moduleRef)}`);
}
const spike = ContractAddress.create(deployments.spike.instance.index, deployments.spike.instance.subindex);

// probeAgent on a live registry agent (token 0) and compare with the hosted MCP's view of the same agent.
const probe = await invoke(spike, 'sworn.probeAgent', new Writer().tokenId(agentTokenId(0)).done());
if (!probe.ok) throw new Error(`probeAgent failed: ${JSON.stringify(probe.reason)}`);
// probeAgent returns AgentInfo (not Option), so prefix the Some tag for the shared decoder.
const parsed = decodeAgentOf(Buffer.concat([Buffer.from([1]), probe.returnValue!]))!;
const viaMcp: any = await mcp('agent_of', { token_id: 0 });
console.log(`probeAgent energy ${probe.usedEnergy}; contract sees owner ${parsed.owner} wallet ${parsed.agentWallet} status ${parsed.status}`);
console.log(`MCP agrees on owner: ${parsed.owner === viaMcp.owner_account}, wallet: ${parsed.agentWallet === viaMcp.agent_wallet}, uri: ${parsed.agentUri === viaMcp.agent_uri}`);

// checkSignature: hunter-agent signs a challenge with its account key; the contract checks it against on-chain keys.
const { address, signer } = signerFor('hunter-agent');
const msg = Buffer.from(`sworn|challenge|spike|${Date.now()}`);
const sigMap = await signer.sign(toAB(msg));
const sigHex = (sigMap as any)[0][0] as string;
const sigParam = (account: string, message: Buffer) =>
  new Writer().account(account).vec(message).u8(1).u8(0).u8(1).u8(0).u8(0).bytes(Buffer.from(sigHex, 'hex')).done();
const good = await invoke(spike, 'sworn.checkSignature', sigParam(address.address, msg));
const bad = await invoke(spike, 'sworn.checkSignature', sigParam(address.address, Buffer.concat([msg, Buffer.from('x')])));
console.log(`checkSignature energy ${good.usedEnergy}; valid=${good.returnValue?.[0] === 1}, tampered=${bad.returnValue?.[0] === 1}`);
