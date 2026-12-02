/**
 * Spike 5: the hunting agent commits a report from its own wallet through the Sworn contract.
 * Writes the reveal (bundle hash and salt) to internal/spikes so the independent verifier can check it.
 */
import { ContractAddress } from '@concordium/web-sdk';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { account, agentTokenId, commitment, explorerTx, keysDir, newSalt, sha256, updateContract, Writer } from '@sworn/chain';
import { join } from 'node:path';

const deployments = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'));
const instance = ContractAddress.create(deployments.spike.instance.index, deployments.spike.instance.subindex);
const agent = deployments.agents['hunting-agent'];
const wallet = account('hunter-agent').address;

// Spike bundle: a stand-in report plus proof-of-concept file. The real bundle is the canonical report JSON + PoC test.
const bundle = Buffer.from(JSON.stringify({ title: 'spike: commitment plumbing check', poc: 'fn poc() {}', at: new Date().toISOString() }));
const salt = newSalt();
const programme = 1;
const c = commitment({ programme, agentToken: agent.tokenId, agentWallet: wallet, salt, bundleHash: sha256(bundle) });

const param = new Writer().u64(programme).tokenId(agentTokenId(agent.tokenId)).bytes(c).done();
const final = await updateContract(instance, 'sworn.commitReport', param, 'hunter-agent', 10_000);
console.log(`commitReport ${explorerTx(final.hash)} energy ${final.energyCost} cost ${Number(final.costMicroCcd) / 1e6} CCD block time ${new Date(final.blockTime).toISOString()}`);

const dir = join(keysDir, '..', 'spikes');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'spike5-bundle.json'), bundle);
writeFileSync(
  join(dir, 'spike5-reveal.json'),
  JSON.stringify({ tx: final.hash, programme, agentToken: agent.tokenId, salt: salt.toString('hex'), commitment: c.toString('hex') }, null, 2),
);
console.log(`reveal written to ${join(dir, 'spike5-reveal.json')}`);
