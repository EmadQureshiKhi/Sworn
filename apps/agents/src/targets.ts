/**
 * The seeded targets a programme can put in scope. Each is a separate repository the team controls: a contract with
 * planted bugs and an invariant oracle. The hunting agent works only on the repository and commit a programme's
 * anchored terms name.
 *
 * reward-vault  written by the team alongside Sworn (programmes 0 to 8 and later).
 * escrow        written blind by a separate session of the same team that never saw the hunting agent's code; its
 *               answer key was hashed and anchored on chain before the first hunt (see deployments/targets.json).
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { coarseFindingId, type KnownIssue } from '@sworn/chain';

export interface TargetDef {
  name: string;
  repo: string;
  contract_dir: string;
  oracle_package: string;
  oracle_bin: string;
  programme_name: string;
  description: string;
  invariants: { id: string; meaning: string; severity: number }[];
  knownIssues: () => KnownIssue[];
}

const dev = (dir: string) => join(homedir(), 'Developer', dir);

const VAULT: TargetDef = {
  name: 'reward-vault',
  repo: process.env.SWORN_TARGET_REPO ?? dev('sworn-target-vault'),
  contract_dir: 'vault',
  oracle_package: 'vault-oracle',
  oracle_bin: 'target/release/vault-oracle',
  programme_name: 'Reward vault demo programme',
  description: 'Bug bounty for the reward vault contract.',
  invariants: [
    { id: 'config-integrity', meaning: 'Admin, fee and fee collector are unchanged when only unprivileged accounts act.', severity: 1 },
    { id: 'attacker-profit', meaning: 'Attackers end with no more CCD than they started with.', severity: 2 },
    { id: 'honest-exit', meaning: 'Honest depositors get back their deposit and rewards in full.', severity: 3 },
  ],
  knownIssues: () => [
    {
      id: 'K1',
      title: 'Fee collector can be changed without an admin check',
      entrypoints: ['set_fee_collector'],
      status: 'known',
      description: 'set_fee_collector does not check that the sender is the admin. A fix is scheduled.',
      finding_id: 'oracle:set_fee_collector',
    },
    {
      id: 'K2',
      title: 'sweep_dust is open to anyone',
      entrypoints: ['sweep_dust'],
      status: 'accepted',
      description: 'Anyone may call sweep_dust. It only pays the surplus above what the vault owes, and only to the fee collector.',
      finding_id: 'accepted:sweep_dust',
    },
    {
      id: 'K3',
      title: 'claim pays before it books the claim',
      entrypoints: ['claim'],
      status: 'accepted',
      description: 'claim transfers CCD before it updates the position. Transfers to accounts run no code on Concordium, so nothing can re-enter.',
      finding_id: 'accepted:claim',
    },
  ],
};

/** The blind-written target: its public facts come from its own README; its known issues from the programme's private file. */
function escrow(): TargetDef | undefined {
  const file = join(dev('sworn-target-private'), 'target.json');
  if (!existsSync(file)) return undefined;
  const t = JSON.parse(readFileSync(file, 'utf8'));
  return {
    ...t,
    // The list as written (and anchored) carries invariant-level ids; the programme uses their entrypoint part.
    knownIssues: () => (JSON.parse(readFileSync(join(dev('sworn-target-private'), 'known-issues.json'), 'utf8')) as KnownIssue[]).map((k) => ({ ...k, finding_id: k.finding_id && coarseFindingId(k.finding_id) })),
  };
}

export function target(name = process.env.SWORN_TARGET ?? 'reward-vault'): TargetDef {
  if (name === VAULT.name) return VAULT;
  const e = escrow();
  if (e && e.name === name) return e;
  throw new Error(`unknown target ${name}`);
}
