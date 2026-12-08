/** Shared plumbing for Sworn's role processes. Each process loads only its own keys. */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { generateX25519, keysDir, type X25519KeyPair } from '@sworn/chain';

export const repoRoot = resolve(new URL('../../..', import.meta.url).pathname);
export const SITE = process.env.SWORN_SITE ?? 'https://usesworn.vercel.app';
export const API = process.env.SWORN_API ?? 'http://localhost:4300';
export const hostingDir = join(repoRoot, 'hosting', 'public');
/** Private role files (findings, judgements, ledgers); SWORN_PRIVATE_DIR moves them out of the repo, as on the VM. */
export const privateDir = (role: string) => join(process.env.SWORN_PRIVATE_DIR ?? join(repoRoot, 'internal'), role);
export const DEPLOY = join(repoRoot, 'deployments', 'testnet.json');

export const readJson = <T = any>(path: string): T => JSON.parse(readFileSync(path, 'utf8'));
export function writeJson(path: string, value: unknown, secret = false) {
  mkdirSync(dirname(path), { recursive: true, mode: secret ? 0o700 : 0o755 });
  writeFileSync(path, JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n', { mode: secret ? 0o600 : 0o644 });
  if (secret) chmodSync(path, 0o600);
}

export const deployments = () => readJson(DEPLOY);
export function saveDeployments(update: (d: any) => void) {
  const d = deployments();
  update(d);
  writeJson(DEPLOY, d);
}

/** An X25519 key pair kept under <keys>/x25519 (0600). Only the party that owns it creates it. */
export function x25519(name: string, { create = false } = {}): X25519KeyPair {
  const path = join(keysDir, 'x25519', `${name}.json`);
  if (!existsSync(path)) {
    if (!create) throw new Error(`no X25519 key ${name} in ${keysDir}`);
    writeJson(path, generateX25519(), true);
  }
  return readJson(path);
}

/** Deploy hosting/public to Vercel production and wait for it. */
export function publishHosting() {
  execFileSync('vercel', ['deploy', '--prod', '--yes'], { cwd: join(repoRoot, 'hosting'), stdio: ['ignore', 'ignore', 'inherit'] });
}

export const stringify = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

/** Append-only run log of one agent run (published with the run so the find is not staged). */
export class RunLog {
  constructor(public path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }
  write(event: string, data: Record<string, unknown> = {}) {
    appendFileSync(this.path, JSON.stringify({ at: new Date().toISOString(), event, ...data }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) + '\n');
  }
}

export function say(role: string, msg: string) {
  console.log(`[${role}] ${msg}`);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Parse `--flag value` and `--switch` arguments. */
export function args(argv = process.argv.slice(3)) {
  const out: Record<string, string | boolean> & { _: string[] } = { _: [] } as any;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[a.slice(2)] = next;
        i++;
      } else out[a.slice(2)] = true;
    } else out._.push(a);
  }
  return out;
}
