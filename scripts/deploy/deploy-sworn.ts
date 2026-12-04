/**
 * Deploy the verifiable Sworn module and create the instance.
 *
 * Before deploying, checks that the source archive is served at the module's embedded source link with
 * the same SHA-256 as the local archive, so `cargo concordium verify-build` works against the chain.
 *
 * Usage: tsx deploy/deploy-sworn.ts [version] [--dev]
 *   version   v2 (default); module from contracts/sworn/dist, initialised with programme ids from 9 on (v1 holds 0 to 8)
 *   --dev     a throwaway integration instance from concordium-out (no source link), programme ids from 1000 on
 *
 * The instance it creates becomes deployments.sworn; the v1 record moves to deployments.sworn_v1.
 */
import { createHash } from 'node:crypto';
import { BlockHash, Parameter } from '@concordium/web-sdk';
import { readFileSync, writeFileSync } from 'node:fs';
import { account, grpc, deployModule, encodeInit, explorerInstance, explorerModule, explorerTx, initContract, TESTNET } from '@sworn/chain';

const dev = process.argv.includes('--dev');
const version = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'v2';
const DEPLOY = new URL('../../deployments/testnet.json', import.meta.url);
const dist = new URL('../../contracts/sworn/dist/', import.meta.url);
const modulePath = dev ? new URL('../../contracts/sworn/concordium-out/module.wasm.v1', import.meta.url).pathname : new URL('sworn.wasm.v1', dist).pathname;
const tarPath = new URL('sworn.wasm.v1.tar', dist).pathname;
const sourceLink = dev ? undefined : `https://usesworn.vercel.app/source/sworn-${version}.tar`;
const firstProgramme = dev ? 1000 : 9;

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
let localTar: string | undefined;
if (sourceLink) {
  localTar = sha(readFileSync(tarPath));
  const served = await fetch(sourceLink, { cache: 'no-store' });
  if (!served.ok) throw new Error(`${sourceLink} returned ${served.status}`);
  const servedTar = sha(Buffer.from(await served.arrayBuffer()));
  if (servedTar !== localTar) throw new Error(`Served archive ${servedTar} differs from local ${localTar}`);
  if (!readFileSync(modulePath).includes(Buffer.from(sourceLink))) throw new Error(`Module does not embed the source link ${sourceLink}`);
  console.log(`source archive ${localTar} served at ${sourceLink}`);
}

const deployments = JSON.parse(readFileSync(DEPLOY, 'utf8'));
// The v1 record is kept once, the first time a later version is deployed.
if (!deployments.sworn_v1 && deployments.sworn?.version === 'v1') deployments.sworn_v1 = deployments.sworn;
// A throwaway test instance is kept on record (its programmes and transactions are public too).
if (deployments.sworn?.version?.endsWith('-dev')) (deployments.test_instances ??= []).push(deployments.sworn);
const { moduleRef, final } = await deployModule(modulePath, 'deployer');
console.log(`module ${moduleRef} ${final ? `deployed in ${explorerTx(final.hash)} (${Number(final.costMicroCcd) / 1e6} CCD)` : 'already on chain'}  ${explorerModule(moduleRef)}`);
const param = encodeInit({
  registry: { index: Number(TESTNET.registry.cis8004.index), subindex: 0 },
  custodian: account('custodian').address,
  pool: account('pool').address,
  admin: account('deployer').address,
  first_programme: firstProgramme,
  rotation_delay: '1d',
});
const { address, final: init } = await initContract(moduleRef, 'sworn', Buffer.from(Parameter.toBuffer(param)), 'deployer');
console.log(`instance <${address.index},${address.subindex}> ${explorerTx(init.hash)}  ${explorerInstance(Number(address.index), Number(address.subindex))}`);
deployments.sworn = {
  version: dev ? `${version}-dev` : version,
  firstProgramme,
  admin: account('deployer').address,
  moduleRef,
  deployTx: final?.hash ?? deployments.sworn?.deployTx,
  deployCostCcd: final ? Number(final.costMicroCcd) / 1e6 : deployments.sworn?.deployCostCcd,
  sourceLink,
  archiveSha256: localTar,
  initHeight: Number((await grpc().getBlockInfo(BlockHash.fromHexString(init.blockHash))).blockHeight),
  instance: { index: Number(address.index), subindex: Number(address.subindex) },
  initTx: init.hash,
  custodian: account('custodian').address,
  pool: account('pool').address,
};
writeFileSync(DEPLOY, JSON.stringify(deployments, null, 2) + '\n');
