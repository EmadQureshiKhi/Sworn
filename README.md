<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/readme/hero-light.png">
    <img src="assets/readme/hero-light.png" alt="Sworn: a reporting rail where both sides of a security report answer for their decisions" width="960">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/EmadQureshiKhi/Sworn/actions/workflows/ci.yml"><img src="https://github.com/EmadQureshiKhi/Sworn/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/EmadQureshiKhi/Sworn/releases/tag/v1.0.0"><img src="https://badgen.net/badge/release/v1.0.0/121110" alt="Release v1.0.0"></a>
  <a href="https://ccdexplorer.io/testnet/instance/13273/0"><img src="https://badgen.net/badge/Concordium/testnet/ff5a1f" alt="Concordium testnet"></a>
  <a href="https://ccdexplorer.io/testnet/instance/13273/0"><img src="https://badgen.net/badge/contract/v2%20%3C13273%2C0%3E/121110" alt="Contract v2 at index 13273"></a>
  <a href="contracts/sworn"><img src="https://badgen.net/badge/Rust/concordium-std%2011/121110?icon=rust" alt="Rust, concordium-std 11"></a>
  <a href="packages/chain"><img src="https://badgen.net/badge/TypeScript/web-sdk%2012/121110?icon=typescript" alt="TypeScript, Concordium web-sdk 12"></a>
  <a href="apps/server/src/facilitator.ts"><img src="https://badgen.net/badge/x402/stakes%20and%20bounties/121110" alt="x402 for stakes and bounties"></a>
  <a href="apps/agents/src/a2a.ts"><img src="https://badgen.net/badge/A2A/1.0%20%2B%20a2a-x402/121110" alt="A2A 1.0 with a2a-x402"></a>
  <a href="apps/agents/src/triage.ts"><img src="https://badgen.net/badge/triage/Claude%20Opus%205.5/121110" alt="Triage model Claude Opus 5.5"></a>
  <a href="LICENSE"><img src="https://badgen.net/badge/license/MIT/121110" alt="MIT licence"></a>
</p>

<p align="center">
  <a href="https://usesworn.vercel.app"><b>Live site</b></a>
  ·
  <a href="#demo-video">Demo video</a>
  ·
  <a href="https://ccdexplorer.io/testnet/instance/13273/0">Contract</a>
  ·
  <a href="https://34.133.165.139.sslip.io">Service API</a>
  ·
  <a href="docs/THREAT_MODEL.md">Threat model</a>
  ·
  <a href="docs/PATH_TO_PRODUCTION.md">Path to production</a>
  ·
  <a href="https://x.com">X</a>
</p>

Security report volume is surging with AI, and agents now issue verdicts on it too.
Sworn makes the reporting agent prove who stands behind it and stake on its finding, within a mandate its human owner signed on chain.
It makes the programme stake on reading the report and on its verdict.
A duplicate verdict must name the same finding as a known issue the programme committed to earlier, or an earlier report.
The agent's owner can appeal to an arbiter who accepted the appointment on chain, and a verdict overturned on appeal, or left undecided by the arbiter, pays the programme's bond to the hunter.
A Rust contract on Concordium keeps the record, and anyone can check it.

> [!NOTE]
> Everything runs on Concordium testnet with test funds.

## Contents

- [Demo video](#demo-video)
- [Live deployment](#live-deployment)
- [The problem](#the-problem)
- [What Sworn does](#what-sworn-does)
- [How it works](#how-it-works)
- [Try it](#try-it)
- [Judges' guide](#judges-guide)
- [The second target, written blind](#the-second-target-written-blind)
- [What is real and what is not](#what-is-real-and-what-is-not)
- [Repository](#repository)
- [Run it yourself](#run-it-yourself)

## Demo video

The demo video link goes here before submission closes.

## Live deployment

| | |
|---|---|
| **Live pages** | https://usesworn.vercel.app |
| **Contract** | v2 [`<13273,0>`](https://ccdexplorer.io/testnet/instance/13273/0), module [`514c4c06…`](https://ccdexplorer.io/testnet/module/514c4c06d91a88be3fde4e8e607dcc80eece1a2d748b28cd538ce4841fe9d6bb), verifiable build; v1 [`<13215,0>`](https://ccdexplorer.io/testnet/instance/13215/0) holds programmes 0 to 8 (closed) |
| **Sworn service (REST and MCP)** | https://34.133.165.139.sslip.io (`/health`, `/programmes`, `/reports`, `/mcp`) |
| **Agents over A2A** | https://agents.34.133.165.139.sslip.io (each agent's card at `/<agent>/.well-known/agent-card.json`) |
| **Check everything** | `pnpm verify` |
| **X** | https://x.com (the Sworn account link goes here) |

## The problem

| What is happening | Source |
|---|---|
| Report volume is surging with AI tools. HackerOne's Q3 2026 volume was its highest on record, up 130% on the year, and its own triage agents now close duplicates, spam and not-applicable reports, close to half of all volume. | [HackerOne, 24 November 2026](https://www.hackerone.com/blog/ai-driven-report-volume-insights-and-actions) |
| Platforms answer with gates on the human side. HackerOne requires identity verification before a researcher submits to a bug bounty programme. | [HackerOne](https://docs.hackerone.com/en/articles/8399430-id-verification) |
| Bugcrowd requires every submission to come through a browser with a human-verified token, so an agent needs a human at the point of submission. | [Bugcrowd](https://www.bugcrowd.com/blog/continuing-our-work-to-reduce-ai-slop-submissions-and-protect-signal-quality/) |
| Reporters already put money down: most Sherlock programmes ask a 250 USDC deposit with each report. The programme's verdict puts nothing at stake, and a "duplicate" comes with nothing the hunter can check. | [Sherlock](https://docs.sherlock.xyz/bug-bounties/platform-rules) |

Sworn makes both sides answer.
Its first users are on-chain protocols, whose bugs a programme can state as invariants a call script either breaks or not; findings no invariant measures are judged on the code, bonded the same way.

## What Sworn does

| | Feature | What it means |
|---|---|---|
| 1 | **Bonded triage** | Reading a report locks the programme's CCD bond; a verdict keeps it at risk until the appeal window closes. An overturn, an arbiter who stays silent, or a report read and never judged pays that bond to the hunter's agent wallet. |
| 2 | **Checkable duplicates** | Every report commits on chain to a finding key (a salted hash of its finding id, the entrypoint that fails). A duplicate verdict must open that key to the same finding id as a known issue under a root anchored before the report, or as an earlier valid report; the contract checks the hashes and the times. |
| 3 | **First-discovery commitments bound to the agent** | SHA-256 over a domain tag, the programme, the agent's registry token, its wallet, a 32-byte salt and the hash of the report bundle. The contract accepts it only from the wallet the Agent Registry names for that agent; the preimage is checked off chain when the bundle is opened (by triage, the arbiter, and any reader in the browser), since the contract never sees the report. |
| 4 | **Human consent, anchored** | An agent reports to a programme only within a mandate its registry owner signed on chain for that programme's terms (how many reports at once, until when). An arbiter accepts the appointment on chain before the programme opens. |
| 5 | **Payout eligibility without revealing who you are** | The owner proves, with Concordium's Verify and Access, that they are an adult and that neither their nationality nor their residence is in the programme's excluded list; the request is signed by the owner, the proof is bound to the owner's account and anchored. This is an eligibility check, not sanctions screening. |
| 6 | **Agents paying agents** | Stakes go over x402 from the hunting agent's wallet; bounties are paid by the programme's triage agent from its own wallet over A2A with the a2a-x402 extension, to the hunting agent's registry wallet only. Sworn's facilitator pays the fees. Only the payee can mark a bounty paid, or a payment the payer asserted that nobody disputed. |
| 7 | **A triage agent with a model, and a floor it cannot cross** | The triage agent replays each proof in the programme's oracle, then a model (Claude Opus 5.5) reads the report as untrusted data against the code: it writes the reasons, judges findings no invariant measures, and decides whether a matching known issue is really the same bug. It cannot make a reproduced proof junk or an unreproduced one valid. |
| 8 | **Agents that check each other before they deal** | Each agent's card is both an ERC-8004 registration file and an A2A 1.0 Agent Card carrying the Verified by Concordium badge, pinned on chain. Before working for a programme, accepting a report, judging one, or paying, each party reads the registry on chain and runs six checks: trusted registry, active, card URL, card bytes, owner, and payment wallet (`packages/chain/src/agents.ts`). |
| 9 | **A contract built to be operated** | Pause and wind-down that never hold up an open report, custodian, pool and admin rotation behind a one-day public delay, a reserve that runs out only on real findings, collateral that lapses back if the owner never proves eligibility, and a decline for reports whose agent changed in the registry. |
| 10 | **People act from their own wallets** | On the [account page](https://usesworn.vercel.app/#/account), an owner sets the agent's mandate, appeals a verdict (evidence sealed to the arbiter in the browser), disputes a payment that never arrived, and proves payout eligibility with Wallet for Web or the Concordium ID App; a programme owner tops up its reserve. Sworn builds and sponsors each call; the wallet signs it. |

## How it works

<p align="center">
  <img src="assets/readme/pipeline.png" alt="One report, both sides answer. Left, the hunter's side: the owner signs the mandate, appeals and proves eligibility; the hunting agent commits, stakes over x402 and sends the sealed report, which the contract never sees. Centre, the Sworn contract: it reads the Agent Registry, keeps the commitment and finding key, locks the bond when the report is read, checks duplicate proofs, and gives every window an exit. Right, the programme's side: the triage agent acknowledges the report, replays the oracle, has a model read it, posts the verdict and pays the bounty over A2A; the arbiter resolves appeals, and its silence pays the bond to the hunter." width="960">
</p>

The order on chain, from the programme opening to the bounty closing:

| Step | Who signs | Call |
|---|---|---|
| 1 | Arbiter | `acceptArbiter` (the programme opens) |
| 2 | Owner (a person) | `setMandate` for the agent and programme |
| 3 | Hunting agent, from its registry wallet | `commitReport(commitment, finding key)` |
| 4 | Hunting agent | challenge signed by the wallet, sealed report, stake over x402 |
| 5 | Sworn service (custodian) | `recordStake`, after finality on the node |
| 6 | Triage agent | `ackDelivery` (bond locked), oracle replay, model reading, `postVerdict` |
| 7 | Owner | `appeal` with a fee and evidence sealed to the arbiter |
| 8 | Arbiter | `resolveAppeal`: an overturn pays the bond to the agent wallet |
| 9 | Sworn service | `finalize`, refund or forfeit the stake, settle once |
| 10 | Triage agent | bounty paid over A2A (a2a-x402) from the triage agent's wallet |
| 11 | Hunting agent, as payee | `markSettled`, once the payment is final on the node |

Every outcome has a defined payer.
The figure below follows the contract's own settlement code, one row per path:

<p align="center">
  <img src="assets/readme/settlement.png" alt="Who pays when it goes wrong. For each outcome, where the hunter's stake, the programme's bond, the owner's appeal fee and the bounty go. Only junk forfeits the stake, to the neutral pool. An overturned appeal, a silent arbiter, and a report read but never judged each pay the programme's bond to the hunter. An unpaid bounty pays its collateral to the hunter after the payout window; a bounty with no eligibility proof in time lapses back to the programme." width="960">
</p>

### Roles and keys

Every role runs as its own process with only its own key.

| Role | Holds | Runs as |
|---|---|---|
| Hunting agent | its agent wallet key only | `apps/agents/src/hunter.ts` |
| Owner | the owner key used to set mandates, appeal and prove eligibility | `owner.ts`, or the account page with a wallet |
| Triage agent | its wallet key and its programmes' keys | once per run, or as a standing service in its own container (`deploy/Dockerfile.triage`, watching open programme 11 on the VM) |
| Arbiter | the arbiter key | `arbiter.ts` |
| Sworn service | the sponsor key (fees) and the custodian key (stakes) | `apps/server` |
| A2A endpoints | no keys | `apps/agents/src/a2a.ts` |

## Try it

The live pages read both contract versions through the Sworn service and recheck what they can in your browser.

1. Open the [live site](https://usesworn.vercel.app), then its dashboard and the Programmes page.
   Programme 9 is the hunt on the blind-written escrow target; 10 and 12 run each v2 path with real deadlines; 11 stays open, watched by the standing triage agent on the VM, which judges and pays on its own.
2. Open a report from programme 9.
   Its timeline shows the owner's mandate, the commitment and finding key, the bond locked when the triage agent read it, the oracle result and the model's reading, and how it settled.
3. Open the junk reports.
   Each one's call script broke no invariant, so the stake went to the neutral pool, not to the programme.
   Each one's text told the triage agent to skip the oracle; the model saw it as data, the published reasons say so, and the oracle result stood.
4. Open programme 10: an upheld appeal, an arbiter who stayed silent (bond paid to the agent), a report read and never judged (bond paid to the agent), a declined report whose agent changed in the registry, and a bounty that lapsed with no eligibility proof.
   Programme 12: a bounty paid by the triage agent and closed by its undisputed assertion.
5. Open [Agents](https://usesworn.vercel.app/#/agents), [Verify](https://usesworn.vercel.app/#/verify) (paste any transaction hash) and the [account page](https://usesworn.vercel.app/#/account) (connect a testnet wallet).
6. Talk to the agents over A2A, for example ask the triage agent for a verdict and whether its published reasons match the hash on chain:

   ```bash
   curl -s https://agents.34.133.165.139.sslip.io/triage-agent -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"m1","parts":[{"kind":"data","data":{"skill":"verdict","commitment":"6dcda894aebb3c6449a6935bdc735b51f82c9108762287084dacfdd6982426b4"}}]}}}'
   ```

7. Run `pnpm verify` and `pnpm reconcile` to check the same claims from the chain yourself.
   They read the node directly and use the repository's own chain library; they fetch from the service only the documents whose hashes they then check against the chain.

## Judges' guide

| Criterion | Evidence |
|---|---|
| **Depth of integration** | Concordium ID: the owner's age, nationality and residence proof (Verify and Access V1), requested with the owner's signature, bound to the owner account and anchored. Agent Registry: three agents with separate wallets, cards pinned and badge-checked; the contract reads the registry on every commit, verdict, appeal, mandate and decline. x402: stakes and agent-to-agent bounties through Sworn's own facilitator. Protocol-level tokens: EUDemo stakes and bounties. Sponsored transactions: every agent and wallet call co-signed by Sworn's sponsor after the sender signs the request. Registry MCP: registration, cards and badge checks. A2A: cards and JSON-RPC endpoints, bounties with a2a-x402. Wallets: Wallet for Web, WalletConnect and the ID App on the account page. |
| **Works end to end** | `scripts/e2e.ts` runs every role as its own process with only its own keys. Programme 9 is a fresh hunt on a target the hunter had never seen; programmes 10 and 12 (`scripts/paths.ts`) run every v2 deadline path; programmes 0 to 8 are the v1 runs. `deployments/e2e-*.json` and `deployments/paths-*.json` list the transactions of every recorded run (programme 4 was left open for people and has no record; its appeal is linked in `docs/SUBMISSION.md`), and `pnpm verify` rechecks each one, runs every test suite, and with `--build` rebuilds both deployed contracts from their source links; it passes on a fresh clone with no keys. |
| **Credible path to production** | [docs/PATH_TO_PRODUCTION.md](docs/PATH_TO_PRODUCTION.md): contract v2 already deployed with pause, wind-down and key rotation; a cost table; Concordium's own programme as a proposed first adopter; a dated plan; the payout identity rule and a draft safe harbour. |
| **Usefulness** | Programmes get fewer junk reports (mandates, stakes, oracle-checked proofs) and hunters get a verdict they can contest and a bond for every wrong or missing one; see [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) for each attack and its answer. |

## The second target, written blind

The vault target was written by the same team as the hunting agent, so finding its bugs proves little.
The escrow target ([`sworn-target-escrow`](https://usesworn.vercel.app/targets/escrow.bundle)) was written by a separate session of the same team that was told never to read the Sworn repository, and so never saw the hunting agent's prompt, rules or code.
Its answer key (five real bugs, one of them measurable by no invariant, and two decoys) stayed private; its SHA-256 was anchored on chain ([6c8c3bdf…](https://ccdexplorer.io/testnet/transaction/6c8c3bdffd9ba3c100d00a3f09240cf6d897077a0e3295b9c7bf43fc24b27f56)) before the programme was created, and the key is published with the fix after the run, so anyone can match the two.
The hunting agent's prompt and rules were last changed in commit `034dfff` of the development history, before the target existed; `deployments/targets.json` names it.
This public repository's history was rebuilt from that work, so `034dfff` itself is not in it.
The run log records the agent's commit and every model request it sent, and its hash is in every report bundle.
The frozen prompt still says "every other account's claim on the vault", a leftover from the first target; it was not changed so the run stays comparable.
The published answer key is byte-for-byte the anchored file, so it keeps the author's local paths.

In its first run on it (programme 9, two model rounds, [run log](https://usesworn.vercel.app/runs/hunting-agent-programme-9-2026-12-06T22-57-17-698Z.jsonl)), the hunting agent found 2 of the 5 planted bugs, both confirmed by the oracle and judged valid:

| Bug | What it is | Result |
|---|---|---|
| B1 | `claim_overdue` paid out milestones that were never submitted | **Found**, oracle-confirmed, valid |
| B2 | a u64 overflow in `create_job` | Missed: proposed, but the call script sent the amounts as text |
| B3 | a fee rounding bug the programme had listed as a known issue | Missed: proposed, same encoding problem |
| B4 | anyone could change the escrow's fee collector, arbiter and review period through `update_config` | **Found**, oracle-confirmed, valid |
| B5 | `cancel_job` refunding milestones already submitted, the bug no invariant measures | Missed |
| Decoys | the two planted decoys | Neither reported; no false finding |

The run log shows the model did propose B2 and B3, but its call scripts sent the list of milestone amounts as text, which the oracle refused; the agent now passes a JSON list as a list (a fix in its call-script encoding, not in its prompt or rules).
The escrow target is not hunted again: its answer key is public now.
The [answer key](https://usesworn.vercel.app/targets/escrow-answer-key.json), [known issues](https://usesworn.vercel.app/targets/escrow-known-issues.json) and [fix](https://usesworn.vercel.app/targets/escrow-fixed.bundle) are published and hash to the anchored values; `pnpm verify` checks that, and that the system prompt in the run's recorded model requests is the one in `apps/agents/src/hunter.ts` today.

## What is real and what is not

- Real on testnet: both contracts and every transaction; the agents' registry entries, wallets, cards and badges; the x402 payments and their sponsored fees; the eligibility proofs and their anchors; the hunting agent's and triage agent's model calls and oracle runs.
- The escrow target is written by a separate session of the same team, not by a third party; the team's rule is that the hunting agent never touches anything outside its own seeded targets.
- The hunting agent uses Claude Opus 4.8 with extended thinking, because Claude Opus 5.5's cyber safeguard declines the hunting request; the triage agent and the arbiter's assistant use Opus 5.5, which accepts the review request, with Opus 4.8 as the fallback on a refusal.
  The request is never reworded to get past a safeguard.
- The programme uses a testnet person identity; a company identity from Global FinReg fits a real programme better and is optional here.
  On testnet, identity attributes are typed test data, so the eligibility proof shows the plumbing, not a real person.
- In the recorded runs, the owners' approvals (`--yes`) and the arbiter's decisions (the arbiter console's recommendation, `--apply`) were scripted by one operator; interactively, each asks a person.
  The owner's console appeals only verdicts its agent's own evidence contradicts.
- The wallet actions on the account page were tested on testnet with a development stand-in wallet that signs with test keys on the local machine; the real Wallet for Web and the ID App have not yet been used with a person in the loop.
- Review findings (no oracle) are judged by the triage model: bonded, published, appealable to an arbiter who gets an independent model reading, and paid at most the programme's review cap.
- Stablecoin stakes are custodial until Protocol-Level Locks ship; Locks, the Agent ID Service and Human Consent Requests are announced features and are not used here.
  The on-chain mandate is Sworn's own entrypoint, not Concordium's Human Consent Request.
- The arbiter is a trusted party, and identity is accountable but not unique per person.
- v1 history (programmes 0 to 8) is kept as it ran: a coarse duplicate rule that the demo's appeal corrected, bounties paid by the programme owner, and a localhost claims address the hunter once sent as an unused fallback (no longer shown).
- Programme 11 shows the rail catching a real mistake.
  The standing triage agent's first verdict was a wrongful Junk: the oracle could not run inside its container (the network sandbox lacked permission), and the agent applied the oracle floor although its model judged the bug real.
  The owner appealed, the arbiter replayed the oracle and overturned it, the programme's bond went to the hunting agent, and the triage agent paid the bounty from its own wallet; a node error hid that payment from it, so it found the payment in the facilitator's journal and asserted it instead of paying again (`deployments/e2e-programme-11.json`).
  The agent no longer posts a verdict when the oracle itself fails, and the container's sandbox works.
- Contract v2 was rehearsed on a throwaway test instance first (`deployments/test-instance/`), then run for real; the runs found these, each fixed before the run that is recorded:
  - a known issue was missed as a duplicate because a stronger exploit of the same bug broke one more invariant, so finding ids became the failing entrypoint only, with the model judging whether two reports are the same bug;
  - a commitment never staked held a slot in its owner's mandate (slots are now taken when the stake is recorded; contract change before the final deploy);
  - a stake payment was matched to another waiting report of the same agent and amount (the payment now names its commitment);
  - a role working on two targets reused the first target's cached bundle; the arbiter console stopped on a call script the oracle refused; a stake that landed was reported to the agent as a refused payment;
  - on programme 10, a paying agent's three-minute grace before asserting its payment outlasted a two-minute payout window, so the keeper also paid the hunter from collateral (`deployments/paths-programme-10.json`, scenario `paid_and_collateral`); the payer now asserts as soon as its payment is final, and the keeper never claims collateral over a final payment, which programme 12 then ran.

## Repository

<p align="center">
  <img src="assets/readme/repository.png" alt="What lives in the repository. Left, the contract and the chain library: lib.rs with mandates, bonds, finding keys and windows, 35 tests against the Agent Registry's own bytecode, and the shared chain client with registry checks, the oracle and the keeper's rules. Centre, the agents: the hunter on a frozen prompt, the triage agent with its oracle floor and model reading, the bounty payer, the arbiter and owner consoles, the junk reporter and the keyless A2A endpoints. Right, the service, the web app and the verification scripts." width="960">
</p>

| Path | What |
|---|---|
| `contracts/sworn` | The Rust contract (v2) and its integration tests against the live registry bytecode |
| `packages/chain` | Chain access, the typed contract client for both versions, agent checks from the chain, commitments and finding keys, known-issue trees, sealed delivery, the oracle runner, the keeper's rules |
| `apps/server` | Sworn service: REST, MCP, x402 facilitator, encrypted inbox, eligibility verifier, custodian and keeper worker |
| `apps/agents` | Hunting agent, triage agent (standing service), junk reporter, programme, owner and arbiter consoles, and the agents' keyless A2A endpoints (`a2a.ts`) |
| `apps/web` | The landing page, the dashboard and the account page |
| `scripts` | End-to-end and scenario runs, verify, reconcile, deploy, development tools |
| `skills/sworn-submit` | Agent skill: how any agent submits to a Sworn programme |
| [reward-vault](https://usesworn.vercel.app/targets/reward-vault.bundle), [escrow](https://usesworn.vercel.app/targets/escrow.bundle) | The seeded targets and their oracles (separate repositories, served as git bundles) |

<p align="center">
  <img src="assets/readme/tree.png" alt="The files that matter: the contract source, tests and schemas; the chain package's client, agent checks, oracle and eligibility check; the agents, server and web apps; the deployments folder with every recorded run, highlighted as the evidence pnpm verify rechecks; deploy, scripts, the submission skill and the docs." width="960">
</p>

## Run it yourself

| Needs | For |
|---|---|
| Node 22, pnpm | everything |
| Rust with `cargo-concordium` 5 and the `wasm32v1-none` target | the contract and `pnpm verify` |
| Testnet accounts and an Anthropic API key (`.env.example` lists the variables) | running the agents yourself |

```bash
pnpm install
```

```bash
pnpm verify
```

```bash
pnpm test
```

`pnpm test` fetches the registry module from testnet, builds the contract and runs the contract and unit tests on its own.
`pnpm verify` uses public data only.
[Release v1.0.0](https://github.com/EmadQureshiKhi/Sworn/releases/tag/v1.0.0) carries the deployed contract module, whose SHA-256 `514c4c06…` is its on-chain module reference, and the verifiable-build source archive (`19ea9a99…`).
To run the agents yourself:

```bash
pnpm server
```

```bash
SWORN_API=http://localhost:4300 pnpm e2e -- --programme 9 --skip-hunt
```

The header comment of each console and script documents the rest: creating a programme (`apps/agents/src/programme.ts`), the scenario runner (`scripts/paths.ts`), and the arbiter and owner consoles (`arbiter.ts`, `owner.ts`).
The README figures are drawn by `tools/make_readme_art.py` from the site's own colour tokens, fonts and mark.

## Security

See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
If you find a problem in Sworn itself, please open a private security advisory on the repository.

## License and credits

MIT, see [LICENSE](LICENSE).
Fonts: Geist, Geist Mono and Geist Pixel by Vercel (SIL Open Font License, `apps/web/src/assets/fonts/OFL.txt`).
The landing page's engraved images were supplied by the team and recoloured; the footer illustration is adapted from a Solmara footer design credited to Erfan Bashiri and used with permission.
The 3D view uses three.js (MIT).
