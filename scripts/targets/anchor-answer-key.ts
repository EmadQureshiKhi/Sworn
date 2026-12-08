/**
 * Anchor the hash of a seeded target's private answer key (and the programme's known-issue list) on chain before
 * any hunt, so anyone can later check that the bugs the hunting agent found were planted before it looked, and that
 * the key was not edited after. The data registered is the UTF-8 line
 *   sworn/target-answer-key/v1|<name>|<main commit>|<fixed commit>|<sha256 answer-key.json>|<sha256 known-issues.json>
 * sent from the programme owner's account. The files themselves are published with the fix after the run.
 *
 * Usage: tsx targets/anchor-answer-key.ts <name> <private dir> <repo>
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataBlob, Transaction } from '@concordium/web-sdk';
import { explorerTx, submitAs, waitFinal } from '@sworn/chain';

const [name, dir, repo] = process.argv.slice(2);
if (!name || !dir || !repo) throw new Error('usage: tsx targets/anchor-answer-key.ts <name> <private dir> <repo>');
const sha = (f: string) => createHash('sha256').update(readFileSync(join(dir, f))).digest('hex');
const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a]).toString().trim();
const main = git('rev-parse', 'main');
const fixed = git('rev-parse', 'fixed');
const line = `sworn/target-answer-key/v1|${name}|${main}|${fixed}|${sha('answer-key.json')}|${sha('known-issues.json')}`;
const tx = Transaction.registerData({ data: new DataBlob(new TextEncoder().encode(line).buffer as ArrayBuffer) } as any);
const { hash } = await submitAs(tx as any, 'programme');
const final = await waitFinal(hash);
console.log(`${line}\nanchored ${explorerTx(hash)} at ${new Date(final.blockTime).toISOString()}`);
const out = new URL('../../deployments/targets.json', import.meta.url).pathname;
const all = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
all[name] = { main, fixed, data: line, anchor_tx: hash, anchored_at: new Date(final.blockTime).toISOString(), author: 'a separate session of the same team that never saw the hunting agent\'s code' };
writeFileSync(out, JSON.stringify(all, null, 2) + '\n');
