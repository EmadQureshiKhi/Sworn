// Fetch a deployed module's Wasm source from testnet and write it as a versioned .wasm.v1 file.
// Usage: tsx spikes/fetch-module.ts <moduleRef> <outFile>
import { grpc } from '@sworn/chain';
import { ModuleReference } from '@concordium/web-sdk';
import { writeFileSync } from 'node:fs';
const [ref, out] = process.argv.slice(2);
const src = await grpc().getModuleSource(ModuleReference.fromHexString(ref!));
const header = Buffer.alloc(8);
header.writeUInt32BE(src.version, 0);
header.writeUInt32BE(src.source.length, 4);
writeFileSync(out!, Buffer.concat([header, Buffer.from(src.source)]));
console.log(`module v${src.version}, ${src.source.length} bytes -> ${out}`);
