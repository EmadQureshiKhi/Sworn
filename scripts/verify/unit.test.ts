/** Unit tests for the constructions every party must agree on byte for byte. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountAddress } from '@concordium/web-sdk';
import { seal as sealInBrowser } from '../../apps/web/src/lib/seal.js';
import {
  buildTree,
  bundleHash,
  canonicalJson,
  classify,
  coarseFindingId,
  commitment,
  eligibilityRequestMessage,
  findingKey,
  generateX25519,
  keeperAction,
  oracleFindingId,
  oracleMode,
  pays,
  issueHash,
  leafOf,
  movementsOf,
  open,
  paymentTo,
  publicClaimsUrl,
  reviewFindingId,
  saltIssues,
  seal,
  verifyProof,
  withRetries,
  type KnownIssue,
} from '@sworn/chain';

const issues: KnownIssue[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id, entrypoints: [id], status: 'known', description: id }));

test('canonical JSON sorts keys at every level and drops undefined', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: undefined } }), '{"a":{"d":[3,{"y":2,"z":1}]},"b":1}');
});

test('every known-issue leaf proves against the root, including the promoted odd leaf', () => {
  const salted = saltIssues(issues);
  const t = buildTree(salted, 'v1');
  t.leaves.forEach((l, i) => assert.ok(verifyProof(l, t.proofs[i]!, t.root)));
  assert.equal(leafOf(Buffer.from(salted[2]!.salt, 'hex'), issueHash(issues[2]!)).toString('hex'), t.leaves[2]);
  assert.ok(!verifyProof(t.leaves[0]!, t.proofs[1]!, t.root));
});

test('the commitment binds programme, agent, wallet, salt and bundle', () => {
  const base = { programme: 0, agentToken: 1658, agentWallet: '4f8ZUyq3V3QB1YfhLfuEeis1gpPUo97irVT5LF1zFt3dNN6j9c', salt: Buffer.alloc(32, 7), bundleHash: Buffer.alloc(32, 9) };
  const c = commitment(base).toString('hex');
  assert.equal(c.length, 64);
  for (const change of [{ programme: 1 }, { agentToken: 1659 }, { agentWallet: '4XAYA2mknKkJ2XSR1zGLHA7Sz79cYNkArsRhpfUMVF67jnjncm' }, { salt: Buffer.alloc(32, 8) }, { bundleHash: Buffer.alloc(32, 1) }]) {
    assert.notEqual(commitment({ ...base, ...change }).toString('hex'), c);
  }
  assert.throws(() => commitment({ ...base, salt: Buffer.alloc(16) }));
});

test('a bundle hash is independent of key order', () => {
  const b: any = { version: 'sworn/report/v1', programme: 0, agent: { token: 1, wallet: 'w' }, target: { source: 's', commit: 'c' }, finding: {}, poc: { steps: [] }, oracle_on_vulnerable: null, created_at: 't' };
  const shuffled = Object.fromEntries(Object.entries(b).reverse());
  assert.equal(bundleHash(b), bundleHash(shuffled as any));
});

test('sealed delivery opens only with the recipient key and detects tampering', () => {
  const programme = generateX25519();
  const other = generateX25519();
  const sealed = seal(programme.publicKey, Buffer.from('report'));
  assert.equal(open(programme, sealed).toString(), 'report');
  assert.throws(() => open(other, sealed));
  const tampered = { ...sealed, ct: Buffer.from('x' + Buffer.from(sealed.ct, 'base64url').toString('latin1').slice(1), 'latin1').toString('base64url') };
  assert.throws(() => open(programme, tampered));
});

test('token movements are read from a protocol-level token update the way the node reports one', () => {
  // Same shape as a faucet distribution on testnet: a module event, a mint to the governance account, then a transfer.
  const gov = AccountAddress.fromBase58('4DVbgkDptooUicvVEGTvuXdoCAm6Wqkppc2UCqecNgCeX5wEfQ');
  const to = AccountAddress.fromBase58('36WYCpod4XuNfKinbKvGVBA9wHkPgxqKvADZ3QzNswfybAvcmy');
  const summary = {
    sender: gov,
    transactionType: 'tokenUpdate',
    events: [
      { tag: 'TokenModuleEvent', tokenId: 'EUDemo', type: 'addAllowList', details: 'a1' },
      { tag: 'TokenMint', tokenId: 'EUDemo', amount: { value: 100_000_000n, decimals: 6 }, target: { type: 'account', address: gov } },
      { tag: 'TokenTransfer', tokenId: 'EUDemo', from: { type: 'account', address: gov }, to: { type: 'account', address: to }, amount: { value: 100_000_000n, decimals: 6 }, memo: '00' },
    ],
  };
  assert.deepEqual(movementsOf(summary), [{ from: gov.address, to: to.address, amount: 100_000_000n, asset: 'EUDemo' }]);
  assert.equal(paymentTo(summary, to.address, 'eudemo')?.amount, 100_000_000n);
  assert.equal(paymentTo(summary, to.address, 'CCD'), undefined);
  assert.equal(paymentTo(summary, gov.address, 'EUDemo'), undefined);
  const ccd = { sender: gov, transfer: { to, amount: { microCcdAmount: 2_000_000n } } };
  assert.deepEqual(movementsOf(ccd), [{ from: gov.address, to: to.address, amount: 2_000_000n, asset: 'CCD' }]);
});

test('node queries survive a dropped connection or a rate limit; submissions and real errors are not retried', async () => {
  const calls = { query: 0, send: 0, bad: 0 };
  const node = withRetries(
    {
      async getAccountInfo() {
        if (calls.query++ === 0) throw Object.assign(new Error('read ECONNRESET'), { code: 'UNAVAILABLE' });
        return 'info';
      },
      async sendBlockItem() {
        calls.send++;
        throw Object.assign(new Error('read ECONNRESET'), { code: 'UNAVAILABLE' });
      },
      async getInstanceInfo() {
        calls.bad++;
        throw Object.assign(new Error('not found'), { code: 'NOT_FOUND' });
      },
    },
    1,
  );
  assert.equal(await node.getAccountInfo(), 'info');
  assert.equal(calls.query, 2);
  let limited = 0;
  const busy = withRetries({ async getBlockInfo() { if (limited++ < 2) throw new Error('Received HTTP status code 429'); return 'block'; } }, 1);
  assert.equal(await busy.getBlockInfo(), 'block');
  assert.equal(limited, 3);
  let sustained = 0;
  const sustainedBusy = withRetries({ async getBlockInfo() { if (sustained++ < 4) throw new Error('MCP agent_of failed: protocol error: 429 Too Many Requests'); return 'block'; } }, 1);
  assert.equal(await sustainedBusy.getBlockInfo(), 'block');
  assert.equal(sustained, 5);
  await assert.rejects(node.sendBlockItem());
  assert.equal(calls.send, 1);
  await assert.rejects(node.getInstanceInfo());
  assert.equal(calls.bad, 1);
});

test('evidence sealed in the browser opens with the node implementation', async () => {
  const pair = generateX25519();
  const text = canonicalJson({ kind: 'sworn/v1/appeal-evidence', argument: 'x'.repeat(300), n: 1 });
  const sealed = await sealInBrowser(pair.publicKey, new TextEncoder().encode(text));
  assert.equal(open(pair, sealed).toString('utf8'), text);
  assert.throws(() => open(pair, { ...sealed, ct: sealed.ct.slice(0, -2) + (sealed.ct.endsWith('A') ? 'B' : 'A') }));
  await assert.rejects(sealInBrowser('short', new Uint8Array(1)));
});

test('A2A tasks survive a round trip in both wire versions, and a message input is read either way', async () => {
  const { taskOnWire, taskFromWire, dataOf, message03 } = await import('../../apps/agents/src/a2a-protocol.js');
  const t = { id: 't1', contextId: 'c1', state: 'input-required' as const, text: 'Payment is required.', metadata: { 'x402.payment.status': 'payment-required' }, artifacts: [{ artifactId: 'a1', name: 'x', data: { n: 1 } }], updatedAt: '2026-12-03T00:00:00.000Z' };
  const v1: any = taskOnWire(t, '1.0');
  assert.equal(v1.status.state, 'TASK_STATE_INPUT_REQUIRED');
  assert.equal(v1.status.message.role, 'ROLE_AGENT');
  assert.equal(v1.kind, undefined);
  const v03: any = taskOnWire(t, '0.3');
  assert.equal(v03.kind, 'task');
  assert.equal(v03.status.state, 'input-required');
  for (const wire of [{ task: v1 }, v03]) {
    const back = taskFromWire(wire);
    assert.equal(back.state, 'input-required');
    assert.equal(back.metadata?.['x402.payment.status'], 'payment-required');
    assert.deepEqual(back.artifacts[0]?.data, { n: 1 });
  }
  assert.deepEqual(dataOf(message03([{ data: { skill: 'verdict', commitment: 'ab' } }])), { skill: 'verdict', commitment: 'ab' });
  assert.deepEqual(dataOf({ role: 'ROLE_USER', parts: [{ data: { skill: 'report-status' } }] }), { skill: 'report-status' });
  assert.deepEqual(dataOf({ parts: [{ kind: 'text', text: '{"skill":"verdict"}' }] }), { skill: 'verdict' });
});

test('validity rule: open pays for a bug the fixed commit still has; fixed-commit does not', () => {
  assert.equal(classify('open', false, false), 'junk');
  assert.equal(classify('open', true, false), 'valid');
  assert.equal(classify('open', true, true), 'valid-unfixed');
  assert.equal(classify('open', true, undefined), 'valid');
  assert.equal(classify('fixed-commit', true, true), 'honest-mistake');
  assert.equal(classify('fixed-commit', true, false), 'valid');
  assert.ok(pays('valid-unfixed') && !pays('honest-mistake') && !pays('junk'));
  assert.equal(oracleMode({ oracle: {} }), 'fixed-commit');
  assert.equal(oracleMode({ oracle: { mode: 'open' } }), 'open');
});

test('sponsorship allowance: a stranger repeating one sender\'s call cannot use up that sender\'s allowance', async () => {
  const { NonceAllowance } = await import('@sworn/chain');
  const a = new NonceAllowance(6, 60 * 60_000);
  const wallet = '4f8ZUyq3V3QB1YfhLfuEeis1gpPUo97irVT5LF1zFt3dNN6j9c';
  // A stranger posts the agent's next-nonce call a hundred times: one unit.
  for (let i = 0; i < 100; i++) assert.ok(a.charge(wallet, 41n, 1000));
  // The agent's own request for that nonce still goes through, and five more nonces fit in the hour.
  assert.ok(a.charge(wallet, 41n, 2000));
  for (const n of [42n, 43n, 44n, 45n, 46n]) assert.ok(a.charge(wallet, n, 3000));
  assert.ok(!a.charge(wallet, 47n, 4000), 'the seventh distinct nonce in an hour is refused');
  assert.ok(a.charge(wallet, 46n, 5000), 'a retry of an already charged nonce is free even at the cap');
  assert.ok(a.charge(wallet, 47n, 60 * 60_000 + 1001), 'the window rolls over');
  assert.ok(a.charge('4XAYA2mknKkJ2XSR1zGLHA7Sz79cYNkArsRhpfUMVF67jnjncm', 41n, 4000), 'senders are metered separately');
});

// ---- contract v2 ---------------------------------------------------------------------------------

test('finding key and v2 leaf match the vectors the Rust contract tests assert', () => {
  assert.equal(findingKey(Buffer.alloc(32, 7), 'oracle:claim'), '87d1b0015b4870050b1a259837ae826a98ca4cd3c1f4395df84020ee432d7b48');
  assert.equal(leafOf(Buffer.alloc(32, 3), Buffer.alloc(32, 4), 'oracle:claim').toString('hex'), '21110f8d170ec16d411857c4a583eb05db9b9b46e308c0a3699909eb9afeff6e');
  assert.notEqual(findingKey(Buffer.alloc(32, 7), 'oracle:deposit'), findingKey(Buffer.alloc(32, 7), 'oracle:claim'));
  assert.notEqual(findingKey(Buffer.alloc(32, 8), 'oracle:claim'), findingKey(Buffer.alloc(32, 7), 'oracle:claim'));
  assert.throws(() => findingKey(Buffer.alloc(16), 'x'));
});

test('finding ids are coarse: the entrypoint, not the invariants or the weakness', () => {
  assert.equal(oracleFindingId('claim', ['honest-exit', 'attacker-profit']), 'oracle:claim');
  assert.equal(oracleFindingId('claim', ['honest-exit']), oracleFindingId('claim', ['attacker-profit']));
  assert.equal(reviewFindingId('dispute', 'denial-of-service'), 'review:dispute');
  assert.equal(coarseFindingId('oracle:set_fee_collector:attacker-profit+config-integrity'), 'oracle:set_fee_collector');
  assert.equal(coarseFindingId('accepted:claim'), 'accepted:claim');
});

test('a v2 known-issue tree needs every finding id, and its leaves differ from v1', () => {
  assert.throws(() => buildTree(saltIssues(issues), 'v2'));
  const withIds = issues.map((i) => ({ ...i, finding_id: `oracle:${i.id}` }));
  const salted = saltIssues(withIds);
  const t = buildTree(salted, 'v2');
  t.leaves.forEach((l, i) => assert.ok(verifyProof(l, t.proofs[i]!, t.root)));
  assert.equal(leafOf(Buffer.from(salted[1]!.salt, 'hex'), issueHash(withIds[1]!), 'oracle:b').toString('hex'), t.leaves[1]);
  assert.notEqual(leafOf(Buffer.from(salted[1]!.salt, 'hex'), issueHash(withIds[1]!)).toString('hex'), t.leaves[1]);
});

const at = (min: number) => new Date(Date.UTC(2026, 11, 7, 12, min)).toISOString();
const T = (min: number) => new Date(at(min)).getTime();
const some = <X>(x: X) => ({ Some: [x] });
const none = { None: [] };
const finalReport = (bounty: unknown, stakeSettled = true) => ({
  status: { Final: [] },
  outcome: some({ stake: { Refund: [] }, stake_settled_tx: stakeSettled ? some('aa') : none, bounty: bounty ? some(bounty) : none }),
});
const owed = (extra: object = {}) => ({ amount: 20, window_start: at(0), settled_tx: none, collateral_paid: false, lapsed: false, asserted: none, ...extra });
const W = { payout: '10m', claim: '30m' };

test('keeper: deadlines move reports along, and nothing happens early', () => {
  assert.equal(keeperAction({ status: { Staked: [] }, triage_due: some(at(10)) }, W, undefined, T(9)), 'wait');
  assert.equal(keeperAction({ status: { Staked: [] }, triage_due: some(at(10)) }, W, undefined, T(11)), 'expireTriage');
  assert.equal(keeperAction({ status: { Judged: [] }, verdict: some({ appeal_due: at(5) }) }, W, undefined, T(6)), 'finalize');
  assert.equal(keeperAction({ status: { Appealed: [] }, appeal: some({ resolution_due: at(5) }) }, W, undefined, T(4)), 'wait');
  assert.equal(keeperAction({ status: { Appealed: [] }, appeal: some({ resolution_due: at(5) }) }, W, undefined, T(6)), 'expireAppeal');
  assert.equal(keeperAction(finalReport(undefined, false), W, undefined, T(1)), 'settleStake');
  assert.equal(keeperAction(finalReport(undefined), W, undefined, T(1)), 'done');
});

test('keeper: an unpaid bounty is claimed from collateral only for an eligible owner after the payout window', () => {
  const elig = { verified_at: at(2), expires_at: at(500) };
  assert.equal(keeperAction(finalReport(owed()), W, elig, T(11)), 'wait'); // payout runs from the later proof
  assert.equal(keeperAction(finalReport(owed()), W, elig, T(13)), 'claimCollateral');
  assert.equal(keeperAction(finalReport(owed()), W, { ...elig, expires_at: at(12) }, T(13)), 'wait');
  assert.equal(keeperAction(finalReport(owed({ settled_tx: some('bb') })), W, elig, T(13)), 'done');
});

test('keeper: without an eligibility proof by the claim deadline the bounty lapses; a late proof does not save it', () => {
  assert.equal(keeperAction(finalReport(owed()), W, undefined, T(39)), 'wait');
  assert.equal(keeperAction(finalReport(owed()), W, undefined, T(41)), 'releaseCollateral');
  assert.equal(keeperAction(finalReport(owed()), W, { verified_at: at(45), expires_at: at(500) }, T(46)), 'releaseCollateral');
  // A proof before the deadline keeps the bounty owed; its payout window then runs from the proof.
  assert.equal(keeperAction(finalReport(owed()), W, { verified_at: at(39), expires_at: at(500) }, T(46)), 'wait');
  assert.equal(keeperAction(finalReport(owed()), W, { verified_at: at(39), expires_at: at(500) }, T(50)), 'claimCollateral');
});

test('keeper: an asserted payment closes after its dispute window unless disputed', () => {
  const asserted = (disputed: boolean) => owed({ asserted: some({ tx: 'cc', dispute_due: at(20), disputed }) });
  assert.equal(keeperAction(finalReport(asserted(false)), W, undefined, T(19)), 'wait');
  assert.equal(keeperAction(finalReport(asserted(false)), W, undefined, T(21)), 'settleAsserted');
  assert.equal(keeperAction(finalReport(asserted(true)), W, undefined, T(90)), 'wait');
});

test('claims URLs: only public https addresses are shown', () => {
  assert.equal(publicClaimsUrl('http://localhost:4500'), undefined);
  assert.equal(publicClaimsUrl('https://localhost:4500'), undefined);
  assert.equal(publicClaimsUrl('https://127.0.0.1/x'), undefined);
  assert.equal(publicClaimsUrl('not a url'), undefined);
  assert.equal(publicClaimsUrl('https://agents.example.org/hunting-agent'), 'https://agents.example.org/hunting-agent');
});

test('the eligibility request message names programme, account and time', () => {
  const m = eligibilityRequestMessage(12, '3SLk', '2026-12-07T12:00:00.000Z');
  assert.match(m, /^Sworn eligibility request v1\nprogramme 12\naccount 3SLk\nissued 2026-12-07T12:00:00.000Z$/);
  assert.notEqual(m, eligibilityRequestMessage(13, '3SLk', '2026-12-07T12:00:00.000Z'));
});
