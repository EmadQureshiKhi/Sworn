/**
 * Shared by the end-to-end and scenario runners: run each role as its own process with a keys directory holding only
 * its own key files (plus the public account index), and wait on chain state.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = new URL('../..', import.meta.url).pathname;
const agents = join(root, 'apps', 'agents');
const keys = join(root, 'internal', 'keys');

const roleFiles = (programme: string): Record<string, string[]> => ({
  'hunter.ts': ['accounts/hunter-agent.export'],
  'owner.ts': ['accounts/hunter.export', 'wallets/hunter.mnemonic', 'identities/hunter-ip0-id0.json'],
  'junk-owner': ['accounts/junk.export'],
  'junk.ts': ['accounts/junk-agent.export'],
  'triage.ts': ['accounts/triage-agent.export', `x25519/programme-${programme}.json`],
  'arbiter.ts': ['accounts/arbiter.export', 'x25519/arbiter.json'],
  'programme.ts': ['accounts/programme.export'],
});

function keysFor(script: string, programme: string): string {
  const dir = join(root, 'internal', 'role-keys', script.replace('.ts', ''));
  rmSync(dir, { recursive: true, force: true });
  for (const f of ['accounts.json', ...roleFiles(programme)[script]!]) {
    mkdirSync(dirname(join(dir, f)), { recursive: true, mode: 0o700 });
    copyFileSync(join(keys, f), join(dir, f));
    chmodSync(join(dir, f), 0o600);
  }
  return dir;
}

/** A runner for one programme: run(script, ...args). The junk agent's owner runs owner.ts with only its own key. */
export function role(programme: string, api: string) {
  return (script: string, ...args: string[]) => {
    const file = script === 'junk-owner' ? 'owner.ts' : script;
    console.log(`\n$ ${script} ${args.join(' ')}`);
    const env = { ...process.env, SWORN_KEYS_DIR: keysFor(script, programme), SWORN_API: api, ...(script === 'junk-owner' ? { SWORN_AGENT: 'junk-agent' } : {}) };
    const r = spawnSync('npx', ['tsx', '--env-file-if-exists=../../.env', `src/${file}`, ...args, '--programme', programme], { cwd: agents, stdio: 'inherit', env });
    if (r.status !== 0) throw new Error(`${script} ${args[0]} failed (${r.status})`);
  };
}

/** GET with a retry: a long run outlives idle keep-alive connections. */
export async function api(base: string, path: string): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      return await (await fetch(`${base}${path}`)).json();
    } catch (e) {
      if (i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(what: string, f: () => Promise<T | undefined>, timeoutMs = 15 * 60_000): Promise<T> {
  const start = Date.now();
  process.stdout.write(`waiting: ${what} `);
  for (;;) {
    const v = await f();
    if (v) {
      console.log('done');
      return v;
    }
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    process.stdout.write('.');
    await sleep(8000);
  }
}
