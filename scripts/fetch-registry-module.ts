/**
 * Fetch the live CIS-8004 Agent Registry module from testnet into the contract's test fixtures, so the
 * integration tests run Sworn against the exact bytecode deployed at <12802,0>.
 * Usage: tsx fetch-registry-module.ts
 */
import { ModuleReference } from '@concordium/web-sdk';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { grpc } from '@sworn/chain';

const REF = '0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb';
const out = new URL('../contracts/sworn/tests/fixtures/cis8004.wasm.v1', import.meta.url);
const src = await grpc().getModuleSource(ModuleReference.fromHexString(REF));
const header = Buffer.alloc(8);
header.writeUInt32BE(src.version, 0);
header.writeUInt32BE(src.source.length, 4);
const file = Buffer.concat([header, Buffer.from(src.source)]);
const got = createHash('sha256').update(file).digest('hex');
if (got !== REF) throw new Error(`Module hash ${got} does not match the registry reference ${REF}`);
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, file);
console.log(`registry module ${REF} (${file.length} bytes) -> ${out.pathname}`);
