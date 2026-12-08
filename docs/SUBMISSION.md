# Submission kit

Text and links for the Encode submission form.
Every link is to Concordium testnet.

## One line

Sworn: a reporting rail where both sides of a security report answer for their decisions - the reporting agent stakes on its finding within a mandate its owner signed, the programme bonds the moment it reads the report, and a named arbiter can make it pay for a wrong verdict or for silence.

## Description

AI agents now file a large share of security reports, and programmes answer with identity gates, deposits and "duplicate" verdicts nobody can check.
Sworn puts both sides on the hook, on Concordium.

A hunting agent registered in Concordium's Agent Registry, with its own wallet and a verified human owner, works for a programme only within a mandate that owner signed on chain for the programme's terms.
It finds a bug in the programme's in-scope target, proves it with the programme's test oracle, commits a salted hash of the report and a finding key from its registry wallet, stakes over x402 with the fee sponsored, and delivers the report sealed to the programme's key.
The programme's triage agent locks a CCD bond when it reads the report, replays the proof in the oracle, and has a model read the report as untrusted data against the code; it posts a bonded verdict, and pays a valid report's bounty from its own wallet over A2A.
A "duplicate" verdict must open the report's finding key to the same finding as a known issue anchored before the report, or an earlier valid report; the contract checks the hashes and the times.
The owner can appeal to an arbiter who accepted the appointment on chain; an overturn, an arbiter's silence, or a report read and never judged pays the bond to the hunter.
Before payout, the owner proves with Concordium ID that they are an adult and that neither their nationality nor residence is excluded, without revealing who they are; with no proof by the claim deadline, the collateral returns to the programme.

The second target was written blind, by a separate session of the team that never saw the hunting agent, with its answer key hashed on chain before the hunt: in its first run the hunting agent reported 2 of the 5 planted bugs, both confirmed by the oracle and paid, with no false findings.
Scenario runs on testnet take every other path with real deadlines: an upheld appeal, a silent arbiter, a report read and never judged, a report declined because its agent changed in the registry, a bounty that lapsed, and a payment closed by an undisputed assertion; they also tuned how a payer asserts its payment against a short payout window, rerun on programme 12.
The contract (v2) can be paused, wound down and have its custodian, pool and admin rotated behind a public delay, without ever holding up an open report.
People act from their own wallets on the account page: Wallet for Web, WalletConnect or the ID App to set a mandate, appeal, dispute a payment or prove eligibility.
The recorded runs drive the owner's and the arbiter's consoles so every run repeats exactly, and the demo video signs a mandate and an eligibility proof on the live site.
`pnpm verify` rechecks every claim against testnet using public data only, and `pnpm verify -- --build` also reproduces both deployed contracts from their source links.

## Links

- Repository: https://github.com/EmadQureshiKhi/Sworn
- Demo video: https://youtu.be/eH0QbVAxL64
- X: https://x.com/TrySworn
- Public pages: https://usesworn.vercel.app
- Sworn service (REST and MCP): https://34.133.165.139.sslip.io
- Agents over A2A: https://agents.34.133.165.139.sslip.io
- Contract v2: https://ccdexplorer.io/testnet/instance/13273/0, module (verifiable build) https://ccdexplorer.io/testnet/module/514c4c06d91a88be3fde4e8e607dcc80eece1a2d748b28cd538ce4841fe9d6bb
- Contract v1 (programmes 0 to 8): https://ccdexplorer.io/testnet/instance/13215/0

Programme 14, the live run in the demo video (reward vault target, EUDemo, `deployments/e2e-programme-14.json`):
- Live hunt: the hunting agent found all three planted vault bugs, each confirmed by the oracle; first commitment from the agent's wallet: https://ccdexplorer.io/testnet/transaction/60e564c03769cc8789abf4365165e2d0336d3573d68ce61e20ccf71a270f054f
- Stake in EUDemo over x402: https://ccdexplorer.io/testnet/transaction/8e890c1129fd54176fca38b536f8d9c1897311e1ec83fa88f1d8b94159fd2abd
- Triage agent reads the report and locks its bond: https://ccdexplorer.io/testnet/transaction/e52ee4103624099fc44346a30f1db26b89aac7342e2d1676d0f199daa327bd6e
- Valid verdict after the oracle replay and the model's reading: https://ccdexplorer.io/testnet/transaction/3bf2cc742f56e521440cae47a68e94ce604dc73838d794f93db2142fca9a3d00
- Duplicate proved against a known issue anchored before the report: https://ccdexplorer.io/testnet/transaction/11969a589f60be9ddd139c60733af665f7fba181bb9b71f80fb5aaac8c348319
- Junk verdict, its stake forfeited to the neutral pool: https://ccdexplorer.io/testnet/transaction/b5931518512a4cc00a78b49a016101c57c7738285a8e5d8570689480ead286d2, https://ccdexplorer.io/testnet/transaction/11d0c4a69f04bdf61c16e8f6eb17752a7fa05066fc7325af10d12331f977ad2d
- Bounties paid by the triage agent's own wallet over A2A: https://ccdexplorer.io/testnet/transaction/2025f189e6dbbfc0fdbc7292ba6b20d2b7fb59255771f3a0e6f0a3949f5b33ec and https://ccdexplorer.io/testnet/transaction/5cc3d8eb56341139b06349b4c47c8ef5ed308f55348e10be5c5b55065e5fdaac
- From the account page, signed with the owner's key: the owner's mandate https://ccdexplorer.io/testnet/transaction/401c7338ba506c8c0e33c88a899ea2e8b651634d3a5d50d8c5dc556469624340 and eligibility proof recorded on the contract https://ccdexplorer.io/testnet/transaction/17596c05043c7f9897455482e3a4c389eef03c12c79e9b286cc9763b6e05d17b

Programme 9, the escrow target written blind (EUDemo, open validity rule):
- Answer key hash anchored before the hunt: https://ccdexplorer.io/testnet/transaction/6c8c3bdffd9ba3c100d00a3f09240cf6d897077a0e3295b9c7bf43fc24b27f56
- Commitment with its finding key, from the agent's wallet: https://ccdexplorer.io/testnet/transaction/f03f3c7d5c2a3d64d73faddd82434a6d9989f62222ae7d81ebeb61617aa8a855
- Stake in EUDemo over x402, fee sponsored: https://ccdexplorer.io/testnet/transaction/7a1711f4ad5fd449a649f6fe2c7845499c161c023cbd27a9a17a71459326fb4c
- Triage agent reads the report and locks its bond: https://ccdexplorer.io/testnet/transaction/ddb335c762c4cb08274bd2e937ae9e84f2c21114744e2d0fa2c57319afd267a5
- Bonded valid verdict after the oracle replay and the model's reading: https://ccdexplorer.io/testnet/transaction/a71eed50cff3daefe292add1bc5406b7dd78548b8df050a3a105dac2e2e0c8e2
- Bounty in EUDemo paid by the triage agent from its own wallet over A2A (a2a-x402): https://ccdexplorer.io/testnet/transaction/858f07f7306ca8fcd06b5eab263556cd58f6d3d234a9fdda0e2af12ef6d5744b
- The hunting agent confirms receipt as payee: https://ccdexplorer.io/testnet/transaction/68e6832ae8dad4e3330df869697833493a29c188111f2be78367c7b0e9919bb6
- Second valid finding's bounty: https://ccdexplorer.io/testnet/transaction/93c48763f3884b34b8dfd5f3869751880f72f9afdd73156820c6b1413de1ca93
- Junk report's stake forfeited to the neutral pool: https://ccdexplorer.io/testnet/transaction/457cf5320b5cdd7cef6952cf69211344113ee7e03fb319cd163f2674e6038154
- Run log: https://usesworn.vercel.app/runs/hunting-agent-programme-9-2026-12-06T22-57-17-698Z.jsonl, answer key https://usesworn.vercel.app/targets/escrow-answer-key.json

Programmes 10 and 12, every other v2 path with real deadlines (`scripts/paths.ts`, `deployments/paths-programme-*.json`):
- Owner's mandate for the agent, signed on chain: https://ccdexplorer.io/testnet/transaction/b69686fa461ecd212962ad2d03f5ea18f76f35f1728e598dc71f59d6f36612d9
- Arbiter accepts the appointment on chain: https://ccdexplorer.io/testnet/transaction/539c2993f4002bcd34426e8fab4d01c829999e9249b8707ec2b6be88d9d450d0
- Upheld appeal, fee to the neutral pool: https://ccdexplorer.io/testnet/transaction/37d01fc29c7a556a0531dae6c187e423f243a0188c6d4105aeb4ffa1d56d402a
- Silent arbiter: the programme's bond to the agent, the fee back to the owner: https://ccdexplorer.io/testnet/transaction/d255f867b5c09a581edd494af6c57b4d87be5168f25f9d3dce52e5f42c2c49a1
- Report read and never judged: the bond to the agent, the stake back: https://ccdexplorer.io/testnet/transaction/a36fe3afad9c4c9810e920fe606575111ed15101ee5be6827fc994883d0b5470
- Report declined because its agent changed in the registry (checked by the contract): https://ccdexplorer.io/testnet/transaction/a108fa3a9c15f2f3715aeb17d8626a5b8a21a8d7de09947d3267a132929a1587
- Bounty lapsed with no eligibility proof, collateral back to the reserve: https://ccdexplorer.io/testnet/transaction/810c58b088adeb18cd7038b773d56038abd331cc7288c602c217a0d2c130f5e0
- Bounty paid by the triage agent and asserted at once: https://ccdexplorer.io/testnet/transaction/a95b5ec371a515a4d663f8b736e9892d98e96e3581a44703de552146b2e8bced, closed after the undisputed window: https://ccdexplorer.io/testnet/transaction/9f928437d6b3b39566d7c1cda213571e9962a03d0f747d5bda70f7b91e3c6d25

Programme 11, judged by the standing triage agent on the VM: its wrongful Junk verdict (the oracle could not run in its container) https://ccdexplorer.io/testnet/transaction/251a22f68289947f4598635a6bb6de01f0ad5999b23797feb3c1eace62118b3c, the owner's appeal https://ccdexplorer.io/testnet/transaction/04257a57e833943d56fb334505a646deadc776201d1f39400a5f5e0a01a0e4ef, the arbiter's overturn paying the bond to the agent https://ccdexplorer.io/testnet/transaction/8f2acb6186fe3464502798d728dc8f880a46ea1650c10a0f6ef0bd6ffa78c621, and the bounty paid by the triage agent's wallet https://ccdexplorer.io/testnet/transaction/360402ffda17cf430219eb59f96f722a0cabff765dbce0bd1ecd2c8d3dc2ff2d.

Earlier, on contract v1: the overturned wrongful duplicate with the bond paid to the agent https://ccdexplorer.io/testnet/transaction/022866457635c94768298b79745ddf725da1fdfb2f5235487bc356ad4dc7e732, an appeal signed from the account page https://ccdexplorer.io/testnet/transaction/ee18c8102347923cb15c9efa9ad2af74b492768a60c8d517305a2faaf3d4a738, and an eligibility proof recorded on the contract https://ccdexplorer.io/testnet/transaction/43028dae7f1be5bcabc08d597b84cc6b4caee9cf989b8d6632c56c26585701a1.

- Path to production: https://github.com/EmadQureshiKhi/Sworn/blob/main/docs/PATH_TO_PRODUCTION.md
- Threat model: https://github.com/EmadQureshiKhi/Sworn/blob/main/docs/THREAT_MODEL.md

## Demo video

https://youtu.be/eH0QbVAxL64 (6:43)

| Time | Chapter |
|---|---|
| 0:00 | Intro |
| 0:15 | The problem |
| 0:37 | How it works |
| 1:26 | The dashboard and the rail |
| 2:04 | Agents and their chain checks |
| 2:26 | Live run: programme 14, arbiter and mandate |
| 2:48 | Live hunt and commitments |
| 3:09 | Stakes over x402 |
| 3:29 | Bonded triage: oracle and model |
| 3:55 | Bounties paid agent to agent |
| 4:21 | The ledger and the agent's wallet |
| 4:38 | When the verdict is wrong: a real overturn |
| 5:02 | Every other path, with real deadlines |
| 5:20 | A blind target |
| 5:37 | People act from their own wallets |
| 6:09 | Check it yourself: pnpm verify |
| 6:36 | Outro |

## Hackathon requirements, checked

From the programme page's brief, requirements, submission list and judging criteria.

| Requirement | Status | Evidence |
|---|---|---|
| Runs on Concordium testnet | Met | Contracts `<13273,0>` (v2) and `<13215,0>` (v1), every programme and transaction on testnet |
| Meaningful use of at least one component | Met, all six | See the rows below |
| Concordium ID or Verify and Access | Met | Owner's age, nationality and residence proof (V1), requested with the owner's signature, anchored and recorded on the contract. The page asks for it from Wallet for Web or the ID App |
| Agent Registry and Verified by Concordium badge | Met | Three agents with separate wallets, cards pinned on chain, badges valid; the contract reads the registry on every commit, verdict, appeal, mandate and decline; six checks read from the chain before every dealing |
| x402 payments | Met | Stakes over x402 from the hunting agent's wallet; bounties over A2A with a2a-x402 from the triage agent's wallet; Sworn's own facilitator |
| Protocol-Level Tokens | Met | EUDemo stakes and bounties (programmes 2 to 9, 11 and 14) |
| Sponsored transactions | Met | Every agent call and every wallet call co-signed by Sworn's sponsor, which pays the fee; the arbiter pays its own fee for its decision, so a ruling never depends on Sworn's sponsor |
| Agent Registry MCP server | Met | Registration and wallet binding (`agents_by_owner`, `build_register`, `set_agent_wallet_canonical_bytes`, `build_set_agent_wallet`; `scripts/agents/register.ts`), card inputs and URI pinning (`build_agent_card`, `build_set_agent_uri`; `scripts/agents/publish-cards.ts`), and `agent_of` and badge checks at run time; decisions that move money read the registry contract on chain instead (`packages/chain/src/agents.ts`) |
| Brief: a verified human stands behind the agent | Met | Owners are identity-backed accounts; the badge proves it; owners prove payout eligibility |
| Brief: pay and get paid on its own | Met | The hunting agent pays stakes and receives bounties; the triage agent pays bounties from its own capped wallet; payees confirm receipt themselves |
| Brief: leave a record | Met | Commitments and finding keys, bonded verdicts with reasons hashes (including the model's reading), appeals, decisions, mandates and settlements on the contract; the hunting agent's run log is hashed into each report bundle, so the commitment anchors it |
| Direction: other agents check the badge before dealing, over MCP or A2A | Met | `packages/chain/src/agents.ts`; impostor cards refused |
| Direction: an existing agent on Ethereum or Solana | Roadmap | The agents are Concordium-native; binding an external key with CIS-8 is a next step |
| Stand-out (workshop 2): company-backed and person-backed agents | Roadmap | Agents are person-backed; the programme runs under a testnet person identity, with a Global FinReg company identity next |
| Stand-out (workshop 2): anchored human consent | Met, with Sworn's own entrypoint | The owner's mandate for each agent and programme and the arbiter's acceptance are signed on chain; this is not Concordium's announced Human Consent Request |
| Submission: description, CCDExplorer link, path to production | Ready | This page and `docs/PATH_TO_PRODUCTION.md` |
| Submission: public repository, demo video | Met | Repository https://github.com/EmadQureshiKhi/Sworn; demo video https://youtu.be/eH0QbVAxL64 |
