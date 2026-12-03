/**
 * Runs a programme's test oracle on a target commit, locally.
 *
 * The target is fetched only from the source named in the programme's anchored terms (a git bundle or
 * repository), checked out at an exact commit, built with cargo concordium, and the oracle binary is
 * built from the vulnerable commit. A proof-of-concept is a JSON call script: data, never code. The oracle
 * runs with networking denied (sandbox-exec on macOS, an unshared network namespace on Linux) and a time limit.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface TargetSpec {
  /** Git source: a local path, a .bundle file, or an https URL to a .bundle. */
  source: string;
  /** Directory of the contract crate inside the repository. */
  contract_dir: string;
  /** Cargo package of the oracle binary. */
  oracle_package: string;
  oracle_bin: string;
}

export const workRoot = resolve(process.env.SWORN_WORK_DIR ?? new URL('../../../internal/work', import.meta.url).pathname);

async function run(cmd: string, args: string[], cwd?: string, env?: Record<string, string>) {
  return exec(cmd, args, { cwd, env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
}

/** Fetch an https bundle to a local file (only for sources the programme's terms name). */
async function localSource(source: string, dir: string): Promise<string> {
  if (!/^https:\/\//.test(source)) return source;
  // One file per source URL: a role works on several targets, and a cached bundle must never stand in for another.
  const file = join(dir, `source-${createHash('sha256').update(source).digest('hex').slice(0, 16)}.bundle`);
  if (!existsSync(file)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Cannot fetch target source ${source}: ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return file;
}

/** Check out `commit` from the source into <workRoot>/<role>/<commit>, verifying the commit hash. */
export async function checkout(role: string, spec: TargetSpec, commit: string): Promise<string> {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Not a full commit hash: ${commit}`);
  const base = join(workRoot, role);
  mkdirSync(base, { recursive: true });
  const dir = join(base, commit);
  if (!existsSync(join(dir, '.git'))) {
    const src = await localSource(spec.source, base);
    rmSync(dir, { recursive: true, force: true });
    await run('git', ['clone', '--quiet', '--no-checkout', src, dir]);
    await run('git', ['checkout', '--quiet', '--detach', commit], dir);
  }
  const head = (await run('git', ['rev-parse', 'HEAD'], dir)).stdout.trim();
  if (head !== commit) throw new Error(`Checkout is at ${head}, expected ${commit}`);
  return dir;
}

/** Build the contract module of a checkout (cached per commit). */
export async function buildModule(dir: string, spec: TargetSpec): Promise<string> {
  const out = join(dir, 'target', 'module.wasm.v1');
  if (!existsSync(out)) await run('cargo', ['concordium', 'build', '--out', out], join(dir, spec.contract_dir));
  return out;
}

/** Build the oracle binary of a checkout, offline first (dependencies come from the local cargo cache). */
export async function buildOracle(dir: string, spec: TargetSpec): Promise<string> {
  const bin = join(dir, spec.oracle_bin);
  if (!existsSync(bin)) {
    try {
      await run('cargo', ['build', '--release', '--offline', '-p', spec.oracle_package], dir);
    } catch {
      await run('cargo', ['build', '--release', '-p', spec.oracle_package], dir);
    }
  }
  return bin;
}

/** Wrap a command so it cannot open network connections. */
export function sandboxed(cmd: string, args: string[]): [string, string[]] {
  if (process.platform === 'darwin') return ['sandbox-exec', ['-p', '(version 1)(allow default)(deny network*)', cmd, ...args]];
  if (process.platform === 'linux') return ['unshare', ['--net', '--map-root-user', cmd, ...args]];
  throw new Error(`No network sandbox for ${process.platform}`);
}

export interface OracleRun {
  module_ref: string;
  steps: { call: string; ok: boolean; error?: string }[];
  violations: { invariant: string; detail: string }[];
  reproduced: boolean;
  first_violation_step: number | null;
  trigger: string | null;
}

export interface OracleResult {
  vulnerable: OracleRun;
  fixed: OracleRun | null;
  valid: boolean | null;
}

/** Run the oracle on a call script, sandboxed, with a time limit. Throws on a malformed script. */
export async function runOracle(bin: string, vulnerable: string, fixed: string | undefined, script: unknown, timeoutMs = 120_000): Promise<OracleResult> {
  const tmp = mkdtempSync(join(tmpdir(), 'sworn-poc-'));
  const file = join(tmp, 'poc.json');
  writeFileSync(file, JSON.stringify(script));
  const args = ['--vulnerable', vulnerable, '--script', file, ...(fixed ? ['--fixed', fixed] : [])];
  const [cmd, full] = sandboxed(bin, args);
  try {
    const { stdout, code } = await new Promise<{ stdout: string; code: number | null }>((ok, fail) => {
      const p = spawn(cmd, full, { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      const t = setTimeout(() => {
        p.kill('SIGKILL');
        fail(new Error(`oracle timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      p.on('close', (c) => {
        clearTimeout(t);
        ok({ stdout: out, code: c });
      });
      p.on('error', fail);
    });
    if (!stdout.trim()) throw new Error(`the oracle produced no output (exit ${code}); the sandbox or the binary failed`);
    const parsed = JSON.parse(stdout);
    if (code !== 0 || parsed.error) throw new Error(`oracle refused the script: ${parsed.error ?? `exit ${code}`}`);
    return parsed as OracleResult;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Everything needed to run the oracle for one role: V and (optionally) F modules and the oracle binary. */
export async function prepareOracle(role: string, spec: TargetSpec, vulnerableCommit: string, fixedCommit?: string, fixedSource?: string) {
  const vdir = await checkout(role, spec, vulnerableCommit);
  const vulnerable = await buildModule(vdir, spec);
  const bin = await buildOracle(vdir, spec);
  // The fixed commit is private to the programme (and its arbiter) until revealed, so it may come from another source.
  const fixed = fixedCommit ? await buildModule(await checkout(role, { ...spec, source: fixedSource ?? spec.source }, fixedCommit), spec) : undefined;
  return { dir: vdir, bin, vulnerable, fixed, run: (script: unknown) => runOracle(bin, vulnerable, fixed, script) };
}
