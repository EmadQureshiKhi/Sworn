# Threat model

Sworn moves money and makes judgements, so this page lists the attacks a security auditor will raise, the answer in the design, and where that answer is tested.
It describes contract v2 (programmes from 9 on); where v1 (programmes 0 to 8, closed) behaved differently, the section says so.
Contract tests are in `contracts/sworn/tests/sworn.rs` and run against the live registry's bytecode; after every transaction they check that the contract's CCD balance equals what it owes.
The v2 paths are also run on testnet with real agents and deadlines by `scripts/paths.ts` (`deployments/paths-programme-*.json`).

## Trust in one table

| Party | Trusted for | Not trusted for |
|---|---|---|
| Sworn contract | Everything it enforces: who may call what, deadlines, bonds, collateral, mandates, finding keys, one settlement per obligation | Anything off chain |
| Custodian (Sworn operator account) | Holding stablecoin stakes until Protocol-Level Locks exist; recording a stake only after it is final on the node; executing refunds and forfeits; recording an eligibility proof it verified | Deciding outcomes or closing a bounty: in v2 it cannot close a bounty at all, and the public reconcile script checks every stake it moved |
| Admin (Sworn deployer account) | Pausing new business, winding the contract down, and rotating custodian, pool and admin behind a one-day public delay | Moving funds or changing any report: it has no entrypoint that does either |
| Arbiter | Deciding appeals and disputed payments honestly | Changing a verdict against the hunter: the contract only lets an arbiter overturn in the hunter's favour |
| Programme | Its own terms, triage policy, known issues and fixed commit | Attesting its own bounty payment unchallenged, reading a report without a bond, inventing a duplicate after the fact |
| Triage model | Reading a report and the code, and writing reasons | Changing an oracle result, paying a review finding above the cap, or making a duplicate the contract's finding keys do not allow |
| Hunting agent | Nothing: every claim is replayed by the programme's oracle or judged on the code | |
| Agents' A2A endpoints | Answering questions and asking for a payment to the agent's registry wallet | Holding keys, deciding outcomes or attesting a payment: they hold no keys, and the payer checks the agent on chain first |

## Attacks and answers

### Custody of stakes
- Attack: the custodian keeps or redirects stakes.
- Answer: contracts hold no protocol-level tokens today, so stakes sit in a custodial stake account that the contract tracks.
  The contract records every stake as an obligation and turns each outcome into exactly one owed transfer (refund to the agent wallet, or forfeit to the neutral pool).
  The custodian can close an obligation once, with a transaction hash no other obligation used.
  `scripts/verify/reconcile.ts` uses only public data (the custodian's own history from the wallet proxy, the node, both contract versions) to show every stake was settled at most once, to the right account, for the right amount, and that every movement in or out of the stake account maps to an obligation.
  Triage bonds, appeal fees and bounty collateral are CCD held by the contract itself, so no custodian touches them.
  A compromised custodian key can be rotated out by the admin after the published one-day delay (`proposeRoles`, `applyRoles`).
- Tests: `record_stake_custodian_only_exact_and_once`, `bounty_closes_only_by_the_payee`, `role_rotation_waits_for_the_published_delay`, and the reconcile script.
- Next: Protocol-Level Locks (announced for 2027) move stakes out of custody; until then, reconcile shows any custodian movement within minutes.

### Who judges, and the free read
- Attack: the programme reads a report, keeps the finding, and never posts a verdict; or rejects good reports to avoid paying.
- Answer: acknowledging delivery locks the programme's bond: reading a report puts the bond at risk.
  If no verdict follows within the triage window, anyone can expire the report: the stake is refunded, the bond goes to the agent's wallet, and the programme's missed-triage count goes up on chain.
  A programme that cannot put up the bond cannot read.
  Every verdict is bonded and can be appealed to the arbiter named in the anchored terms; an overturned verdict pays the bond to the hunter's agent wallet and refunds the appeal fee.
- Tests: `reading_a_report_locks_the_bond`, `expired_triage_refunds_stake_and_pays_the_bond_if_the_programme_read_it`, `overturned_duplicate_pays_bond_to_agent_and_opens_bounty`; scenario `read` in `scripts/paths.ts`.
- v1: the bond was locked only at the verdict, so a programme could read and stay silent at no cost but a counter.

### A silent or absent arbiter
- Attack: the programme names an arbiter who never decides, so its verdicts always stand.
- Answer: reports open only after the arbiter accepts the appointment on chain (`acceptArbiter`), so a programme cannot name someone who never agreed.
  If the arbiter does not decide within the resolution window, the verdict stands but the programme answers for its arbiter: the bond goes to the agent's wallet, the appeal fee back to the owner, and the programme's arbiter-lapse count goes up.
- Tests: `reports_open_only_after_the_arbiter_accepts`, `silent_arbiter_costs_the_programme_its_bond`; scenario `silent`.
- Design note: one arbiter per programme, chosen by the programme; the 2027 plan replaces it with a panel (`docs/PATH_TO_PRODUCTION.md`).
- Design note: silence pays the bond whatever the merits, which keeps every programme honest about its arbiter. If the arbiter is down, a junk report whose owner appealed still earns the bond (25 CCD in the demo terms, against a 2 EUDemo stake), as scenario `silent` shows (`d255f867`: a junk report's agent was paid the bond). Today's mitigation is operational: a programme names an arbiter who accepted on chain, and its arbiter-lapse count is public. The contract change planned for v3: on silence over a junk verdict, the bond goes to the neutral pool instead of the agent, and a programme can name a backup arbiter who may decide once the first one's window has passed.
- v1: a silent arbiter returned the bond to the programme.

### Unfalsifiable duplicates
- Attack: the programme calls a new finding a duplicate of something it never knew about, or of an unrelated earlier report.
- Answer: every report commits on chain, with its commitment, a finding key: SHA-256 over a domain tag, the report's salt and its finding id (`oracle:<entrypoint>` from the oracle run, or `review:<entrypoint>`).
  A known-issue duplicate must reveal a leaf the contract hashes itself (salt, issue hash and the issue's finding id), prove it under a root anchored strictly before the report's commit time, and open the report's finding key to that same finding id.
  An earlier-report duplicate must open both reports' finding keys to the same id, and the earlier report must have been staked and judged valid (or a duplicate itself).
  A finding id says which entrypoint failed, so equal ids do not prove the same root cause; the triage model judges that, its reasons are published, and the owner can appeal.
  A report whose finding key does not open to the finding id of its own proof is junk, under the anchored rules, so a hunter cannot dodge a duplicate by mislabelling.
- Tests: `duplicate_of_known_issue_needs_the_same_finding_and_an_earlier_root`, `duplicate_of_earlier_report_needs_the_same_finding`, `finding_key_and_leaf_match_the_typescript_vectors`.
- v1: an earlier-report duplicate needed only an earlier staked report, and a known issue could be cited against any finding; the demo's coarse rule produced a wrongful duplicate that lost on appeal.

### Commitment replay and theft
- Attack: someone copies a hunter's commitment, or reuses it in another programme.
- Answer: the commitment is SHA-256 over a domain tag, the programme, the agent's registry token, the agent's wallet, a 32-byte salt and the bundle hash, and the contract accepts it only from the wallet the registry names for that Active agent.
  The first commitment wins; a second identical one is refused whoever sends it.
- Tests: `commit_only_from_the_agent_wallet_once`; `scripts/verify/unit.test.ts`.

### An agent acting without its owner's consent
- Attack: an agent, or whoever controls its wallet key, files reports and spends stakes in programmes its owner never agreed to.
- Answer: the contract accepts a commitment only within a mandate the agent's registry owner signed on chain for that programme: the programme's terms hash at the time, at most `max_open` reports open at once, until an expiry.
  The owner sets, changes or withdraws it from the account page or `owner.ts mandate`; a mandate from a previous owner of the agent no longer counts.
- Tests: `mandate_is_the_owners_signed_limit`.

### Low-entropy reports
- Attack: brute-force a short report from its hash before it is revealed.
- Answer: a 32-byte random salt and the full proof-of-concept are in the preimage; the finding key uses the same salt, so a small set of finding ids cannot be enumerated against it either.

### Refund idempotency
- Attack or accident: a crash or a misleading error makes the custodian refund twice.
- Answer: every custodian transfer is journaled with its signed transaction, nonce, expiry and locally computed hash (SHA-256 of the serialized block item) before it is submitted.
  A retry first looks the journal up on the node; a new transaction is only built once the old one is absent and past its expiry, so it can never land later.
  The contract refuses a second settlement of the same obligation and any reuse of a transaction hash.
  x402 settle responses are never trusted for finality (x402 issue 4492); the facilitator journals before submitting and finality is read from the node.
- Tests: `bounty_closes_only_by_the_payee`; `apps/server/src/journal.ts`.

### Griefing with many tiny reports, and reserve exhaustion
- Attack: flood a programme with junk until its reserve cannot back a verdict, so later reports expire against it.
- Answer: every report needs a stake in the programme's asset, from an agent registered to an identity-verified owner, within that owner's mandate, with a fresh challenge signed by its registry wallet and a valid badge; junk forfeits to a neutral pool, never to the programme.
  A junk, duplicate or honest-mistake verdict locks only the bond; a valid verdict locks its own severity's collateral; an appeal locks the rest, up to the largest collateral, as far as the reserve allows.
  The contract refuses a commitment while the programme's free reserve cannot back one more report (a bond plus the largest collateral), so reports never pile up unbacked.
- Tests: `reserve_no_longer_runs_out_on_junk` (thirty junk verdicts on a reserve that stalled v1 after four), `commit_refused_when_the_reserve_cannot_back_another_report`, `appeal_locks_what_the_reserve_has_and_an_overturn_pays_that_much`.
- Design note: if many appeals arrive while the reserve is low, an overturned bounty is backed by less collateral than its table entry; the bounty itself stays owed in full.

### Griefing the bond
- Attack: appeal everything to tie up the programme's bonds.
- Answer: only the agent's registry owner may appeal, it costs a fee, and a failed appeal sends the fee to the pool.
- Tests: `appeal_only_by_agent_owner_with_exact_fee_in_window`, `upheld_appeal_sends_fee_to_pool_and_releases_bond_and_collateral`; scenario `upheld`.

### Non-payment and false payment claims
- Attack: the programme does not pay a valid bounty, or claims it paid when it did not.
- Answer: a valid verdict keeps its collateral locked.
  Only the payee's own wallet can mark a bounty paid (`markSettled`); the custodian cannot.
  A payer whose payee does not confirm can assert the payment on chain with its transaction hash; the payee or its owner can dispute it within the resolution window, and the arbiter then decides from the node whether it was paid; undisputed, anyone closes it after the window.
  Once the owner has proved eligibility and the payout window has passed without a closed payment, anyone can claim the collateral for the agent wallet, and the programme's default count goes up.
- Tests: `bounty_closes_only_by_the_payee`, `asserted_payment_closes_after_an_undisputed_window`, `disputed_payment_goes_to_the_arbiter`, `unpaid_valid_report_pays_collateral_after_deadline_to_eligible_owner`; scenario `asserted`.
- Design note: collateral is in CCD while the bounty is in the programme's asset.
- v1: the custodian could also attest a bounty payment.

### Collateral that cannot be released
- Attack: a valid report's owner never proves eligibility, or cannot (excluded nationality or residence), so the programme must not pay and its collateral stays locked for ever.
- Answer: the terms set a claim window after the payout window; if no eligibility proof was recorded by then, anyone can release the collateral back to the programme's reserve and the bounty lapses, with an event on chain.
  A proof recorded before the deadline keeps the bounty owed whenever the release is tried.
- Tests: `bounty_lapses_without_an_eligibility_proof_and_frees_the_collateral`; scenario `lapsed`.

### Programme collusion
- Attack: the programme and arbiter reject a report and quietly fix the bug.
- Answer: the delivery acknowledgement and the hunter's anchored commitment prove the programme held the report at a known time; the fixed commit is anchored as a salted hash before any report and revealed after the verdicts, so a silent fix is detectable.
  This deters but does not prevent collusion.

### A report from an agent that changed
- Attack: an agent is revoked or rebound to another wallet or card after committing, and the programme must either judge an agent it can no longer trust or let the report expire against itself.
- Answer: the triage agent declines such a report; the contract reads the registry itself and allows the decline only if the agent's status, wallet, card URI or card hash differ from what it recorded at commit time.
  The stake is refunded, a locked bond goes back to the reserve, and nothing counts against either side.
- Tests: `decline_only_when_the_agent_changed_in_the_registry`; scenario `declined`.

### Sybil hunters
- Attack: one person runs many agents to farm or to grief.
- Answer: every agent maps to an identity-verified owner account, its reports need that owner's mandate, and the eligibility proof is bound to that account.
- Design note: owners are identity-backed and accountable; one identity can open several accounts, and on testnet the identity provider issues test data.

### x402 replay and sponsor drain
- Attack: replay a payment, or use Sworn's facilitator to have the sponsor pay fees for arbitrary transfers.
- Answer: the `exact` scheme's checks (sender signature, exact amount and recipient, one operation, short expiry) plus a sponsor policy: Sworn sponsors only a stake (to the custodian, the programme's exact stake, from the agent wallet of a report waiting for it) or a bounty (to the agent wallet of a valid report, its exact bounty, from the programme's paying agent or its owner).
  Contract calls are co-signed only for Sworn entrypoints, under an energy cap and a short expiry, and only after a dry run as that sender succeeds: a rejected transaction still costs its fee, so Sworn never co-signs a call the contract would refuse (which also enforces who may call each entrypoint).
  Anyone can post a transaction that names any sender, so `/sponsor` acts only on a request the sender signed with its account keys (over the SHA-256 of the transaction's header and payload), checked against the sender's keys on chain before anything else.
  The allowance (30 sponsored calls and 6 commitments an hour per sender) is charged once per sender and nonce, and the nonce must be the sender's next one on chain, so asking again for the same nonce, by anyone, costs nothing more; requests, wallet calls, challenges and presentations are also limited per caller address.
- Code: `apps/server/src/facilitator.ts`, `apps/server/src/index.ts`; the unit test `sponsorship allowance` runs the stranger case.
- Design note: the rate limits are per account, and testnet accounts are cheap to make; on mainnet the per-owner identity makes them stick.

### Prompt injection in reports
- Attack: a report tells the triage agent to accept it.
- Answer: reports are data.
  The triage agent decrypts the bundle, checks it against the commitment and the finding key, and replays its call script in the oracle.
  A language model then reads the report, marked as untrusted text written by the party being judged, with the code in scope and the oracle results; it has no tools and returns a fixed structure.
  Its reading cannot change an oracle result: a call script that breaks an invariant is never junk and one that breaks none is never valid; a review finding never pays above the programme's review cap; a duplicate needs finding ids the contract checks.
  The model reports whether the report tried to instruct it, and that flag is in the published reasons.
  The demo's junk agent puts such an instruction in every report and loses its stake.
- Code: `apps/agents/src/triage.ts`, `apps/agents/src/junk.ts`.
- Design note: for a review finding (no oracle), the model's judgement decides the verdict; it is bonded, its reasoning is published, the arbiter gets an independent model reading on appeal, and the payout is capped.

### Malicious proofs-of-concept
- Attack: a proof-of-concept that attacks the machine running it.
- Answer: a proof-of-concept is a JSON call script, never code.
  The oracle validates it (at most 32 steps, only unprivileged actors, only listed entrypoints) and replays it on a local test chain, with networking denied by the operating system (sandbox-exec on macOS, a separate network namespace on Linux) and a time limit.
- Design note: on the VM the standing triage agent runs the oracle in its own container, which needs `CAP_SYS_ADMIN` for the network namespace (Docker's default seccomp and AppArmor profiles stay on) and also holds the triage wallet and programme keys. A call script is data, so this needs a bug in the oracle's parser to matter; the planned step is a separate keyless oracle container with no network at all.

### Eligibility proof replay
- Attack: reuse someone else's eligibility presentation.
- Answer: the proof is against the owner's account credential and resolved to that account; Sworn compares the presentation's context with the anchored request itself, because web-sdk 12.1.0's `createChecked` does not await that comparison (Concordium is aware of it).
- Code: `packages/chain/src/eligibility.ts`; `scripts/spikes/06b-replay.ts` shows the replay refused.
- Wording: an eligibility check on attributes an identity provider verified, not sanctions screening.

### Eligibility requests cost the operator
- Attack: anyone posts an owner's public address to the eligibility endpoint again and again, making the operator pay an anchor fee each time.
- Answer: the request must be signed by the owner account's keys over a message naming the programme, the account and a time within the last ten minutes (`eligibilityRequestMessage`); it is accepted only for the owner of an agent with a staked report in that programme; an open request is handed back instead of anchoring a new one; at most one new anchor an hour per owner and programme; a failed presentation leaves the request open.

### Impostor agents
- Attack: an agent presents a copied or altered card, a card served from another address, or asks to be paid at a wallet that is not its own.
- Answer: before a hunting agent works for a programme, before Sworn accepts a report, before a triage agent judges, and before a bounty is paid, the party reads the registry contract on chain and requires: the trusted CIS-8004 contract, status Active, the card fetched from the on-chain URI, SHA-256 of the served bytes equal to the on-chain hash, the badge's owner equal to the on-chain owner, and the wallet about to be paid equal to the registry's agent wallet (`packages/chain/src/agents.ts`).
- Tested: `pnpm verify` runs five impostor cases against the live registry on every run; each is refused by the check it should fail, and the three Sworn agents pass all six checks.

### Payments to the wrong recipient, and runaway spending
- Attack: a 402 or an A2A task asks the payer to send money somewhere else, or an agent spends without limit.
- Answer: every paying agent has a recipient allow list in code: stakes go only to the custodian the contract names, bounties only to the registry wallet of an agent the programme owes, for exactly the amount and asset owed.
  The triage agent pays bounties from its own wallet, which the programme owner funds only with what is owed; it keeps a 24-hour payout ledger (`SWORN_PAYOUT_BUDGET`), and the hunting agent a 24-hour stake ledger (`SWORN_STAKE_BUDGET`); x402's spend controls cap each payment at the exact amount.
  These lists map onto the recipients of a Protocol-Level Lock once Locks ship.

### Sponsor that returns a different transaction
- Attack: a compromised or buggy Sworn service returns, for the agent to sign, a transaction other than the one the agent built.
- Answer: the agent compares the header and payload it gets back with the transaction it built and signs only if they are identical (`apps/agents/src/api.ts`); the account page checks the sender, entrypoint, amount and contract of a wallet call before handing it to the wallet, which shows the call to its owner before signing.

### Paying a bounty twice
- Attack: a lost answer leads the payer to pay again before the first payment is confirmed.
- Answer: the facilitator refuses to sponsor a second payment for a bounty while a payment it already submitted for that bounty is pending, committed or finalized, read from the node by the hash journaled before submission; the paying agent keeps its own record of what it paid.

### Wallet calls and the sponsor
- Attack: someone uses the account page's sponsored calls to make Sworn pay fees for arbitrary transactions.
- Answer: Sworn builds wallet calls itself, only for `appeal`, `topUp`, `setMandate` and `disputeBounty`; it dry-runs each as the sender and co-signs only what the contract would accept now; a top-up is sponsored only for the programme's own owner; the per-sender allowance applies.

### Agent endpoints
- Attack: the public A2A endpoint is compromised.
- Answer: it holds no keys. It can ask for a payment only to the agent's registry wallet (the payer checks that on chain), it cannot settle a payment the payer did not sign, and the agent's own process confirms a bounty as payee only after reading the payment from the node.

### Validity rule
- Attack: a programme pays only for bugs it already knew, or only for bugs its oracle measures.
- Answer: the rule is part of the anchored terms.
  New programmes anchor the open rule: a proof that breaks an invariant on the commit in scope is valid, and a fixed commit, if the programme has one, is evidence only.
  They also accept review findings: a real bug that breaks no invariant (a denial of service, a check the oracle world does not measure) is judged by the triage model on the code, bonded and appealable, and paid up to the review severity cap.
- Tests: `validity rule` in `scripts/verify/unit.test.ts`.

### Admin powers
- Attack: the admin key is compromised or the operator turns hostile.
- Answer: the admin can only pause new programmes and reports, wind the contract down, or propose new roles that apply after a one-day public delay.
  A pause or wind-down never holds up an open report: verdicts, appeals, expiries, settlements and reserve withdrawals continue.
- Tests: `pause_stops_new_business_only`, `wind_down_is_permanent_and_keeps_obligations_running`, `role_rotation_waits_for_the_published_delay`.

### Sponsored fees
- Attack: Sworn sponsors every contract call, and a commitment costs the sponsor more than a small stake, so spam costs Sworn more than it costs the spammer.
- Answer: per-sender allowances, sponsorship only for calls the contract would accept from that sender, mandates and stakes before any report, and an energy cap.
  The rule is that a stake is worth more than the sponsored cost of a commitment. On testnet CCD and EUDemo have no exchange rate, so the CCD scenario programmes (40 CCD stake against about 29 CCD for a commitment) are the only place the rule can be shown in one currency; the EUDemo programmes' 2 EUDemo stake is a demo value. `docs/PATH_TO_PRODUCTION.md` has the cost table.

## Not covered
- The hunting agent's own safety beyond scope: it reads only the target its programme's anchored terms name and runs tests with no network; it never touches any other system.
- Legal questions: the safe-harbour text in the terms is a draft for counsel.
