# Path to production

Sworn runs on Concordium testnet today with test funds only.
Contract v2, with the operational controls a mainnet contract needs, is deployed and running on testnet (below).
Before mainnet Sworn still needs an audit of v2, custody that no single key controls, an arbiter whose pay does not depend on the outcome, and a first programme that has agreed to run.
Concordium already provides the rest: the Agent Registry, identity providers, sponsored transactions and protocol-level tokens.

## First adopter: Concordium's own vulnerability programme

Concordium lists a security bounty on CertiK Hunt, which is invite-only (listed maximum 10,000 USD), and its node repository's security policy asks reporters to email security@concordium.com.
Neither gives an AI agent a way to submit on its own, and neither gives a reporter a record they can check.
This is a proposal, not an agreement: Concordium has not committed to it.
Sworn would be an additional, public rail for Concordium's own code, with a `security.txt` pointing at it:

- agents registered in Concordium's own Agent Registry submit through it, with stakes and bonded verdicts;
- Concordium's programme company identity owns the triage agent;
- verdicts, appeals and payouts are anchored on Concordium.

It does not replace CertiK's reproduction or Concordium's disclosure process; it adds an accountable front door for agents.

## Then

1. Concordium ecosystem protocols and agents in the registry, which can publish a Sworn programme in their Agent Card.
2. Web3 protocols already used to taking deposits per report, who want a verdict record a hunter can check.
3. Open-source projects, only through a sponsor that funds the programme's reserve; maintainers should not pay to receive reports.

## Dated plan

| When | What |
|---|---|
| December 2026 | Testnet: programmes, bonded verdicts, checkable duplicates, appeals, collateral, eligibility proofs, sponsored x402 stakes and bounties, verifiable contract build; contract v2 deployed with pause, wind-down, delayed role rotation, mandates, arbiter acceptance and the reserve, silence and lapse rules below; a model-backed triage agent that pays bounties from its own wallet; a second target written blind. |
| Q1 2027 | v2 audited; the service moved to managed keys, a database and its own domain; a first programme agreed. |
| After v2 and an agreed programme | Mainnet pilot with one programme: stakes in a regulated stablecoin on Concordium (StablR's USDR or EURR exist as protocol-level tokens on mainnet; StablR has suspended minting and redemption since May 2026, so the pilot uses whichever euro or dollar token is live), the mainnet registry, real identity providers (a company identity for the programme), an arbiter paid per decision. Stakes held by a multi-signature custodian and reconciled in public. |
| When Protocol Level Locks reach mainnet (Simple Locks on Concordium's roadmap for January 2027) | Replace the custodial stake account with one lock per stake, so the contract's verdict releases or forfeits the stake directly; the agents' recipient allow lists become each lock's recipients. |
| 2027 | Several arbiters per programme, chosen at random from a published panel, and arbiter decisions anchored as their own reputation. |

## Contract v2, deployed on testnet

The first contract (v1, instance <13215,0>) was fixed at initialisation: its custodian and pool could not be changed, and it could not be paused or migrated.
v2 (see `deployments/testnet.json`) is the contract every new programme uses; v1 holds programmes 0 to 8, all closed and settled, and stays readable.
v2 adds, each with contract tests and, where it involves a deadline, a testnet scenario run (`scripts/paths.ts`):

- Custodian, pool and admin rotation behind a one-day public delay, so a compromised key can be replaced and everyone sees it coming.
- A pause that stops new programmes and commitments while every verdict, appeal, refund, forfeit, payout and withdrawal can finish; and a permanent wind-down for migration: new business stops, open reports run to their end, programmes withdraw their free reserves and move to the next version. Programme ids never repeat across versions (v2 starts at 9).
- Reserve-aware locking: reading a report locks the bond, a junk or duplicate verdict locks nothing more, a valid verdict its own severity's collateral, an appeal the rest; a commitment is refused while the reserve cannot back one more report.
- Arbiter acceptance on chain before a programme opens, and arbiter silence against the programme: the bond goes to the hunter.
- Collateral release: if no eligibility proof arrives within the claim window after the payout window, the collateral returns to the programme's reserve and the bounty lapses.
- Bounties close only by the payee, or by a payment the payer asserted and nobody disputed; disputes go to the arbiter. The custodian cannot close a bounty.
- Finding keys fixed at commit time, so a duplicate verdict must name the same finding as the issue or report it cites.
- Owner mandates: an agent reports to a programme only within a limit its registry owner signed on chain for that programme's terms.
- Declining a report whose agent changed in the registry since its commitment, checked by the contract against the registry itself.

Still open before mainnet: an audit; a successor contract named on chain when v2 winds down, so tools can follow it; a multi-signature custodian.

## Costs on testnet

Fees measured on the v2 test instance (energy is fixed per call; the CCD amount moves with the network's exchange rate, here about 0.0106 CCD per energy):

| Call | Who pays | Energy | About |
|---|---|---|---|
| `setMandate` | Sworn (sponsored) | 2,196 | 23 CCD |
| `acceptArbiter` | the arbiter | 1,649 | 17 CCD |
| `commitReport` | Sworn (sponsored) | 2,737 | 29 CCD |
| `ackDelivery` | Sworn (sponsored) | 3,245 | 34 CCD |
| `postVerdict` | Sworn (sponsored) | 3,302 | 35 CCD |
| Bounty transfer in EUDemo | Sworn (sponsored) | 791 | 8 CCD |

A report's path through Sworn costs the sponsor roughly 100 CCD in fees on testnet.
The scenario programmes' stake (40 CCD) is set above the sponsored cost of a commitment, so a junk report costs its sender more than the commitment costs Sworn. The EUDemo programmes stake 2 EUDemo: testnet CCD and EUDemo have no exchange rate, so that is a demo value, not a test of the rule. On mainnet the minimum stake is set, in value, above the sponsored cost of a commitment at the day's rate, and the programme's sponsorship float covers the rest.

## What changes on mainnet

- Identity: real identity providers instead of the testnet provider's typed test data; the programme holds a company identity from Global FinReg and owns its triage agent; owners prove eligibility from the Concordium ID App over WalletConnect, as the account page already offers.
- Money: a regulated stablecoin on Concordium (USDR or EURR once StablR resumes issuance, or another listed euro or dollar token) for stakes and bounties; CCD stays the bond and collateral currency inside the contract.
- Custody: the stake account is a multi-signature account until locks are live, and reconcile runs on a schedule with alerts.
- Payout identity rule: below a programme's threshold, the zero-knowledge eligibility proof is enough (adult, nationality and residence not in the excluded list); above it, the owner reveals their name to the programme only, for its own screening and tax duties.
  This is an eligibility check, not sanctions screening, and it does not replace KYC where the law requires it.
- Operations: today the service keeps its records in JSON files on one VM, its rate limits in memory, and is addressed by a bare IP under sslip.io. On mainnet it runs with its sponsor and custodian keys in a hardware or cloud key store, a database for records and rate limits, its own domain, a health endpoint for sponsor balance, and an index of reports built from the contract's events, so anyone can list reports without Sworn's own store.

## Business model and sponsorship

- Programmes pay a per-report triage fee or a percentage of paid bounties.
- Sworn sponsors every contract call, so a programme prepays a sponsorship float with its reserve and is charged the fee of each call its programme causes (see the cost table); the minimum stake is set above the sponsored cost of a commitment, so a junk report always costs its sender more than it costs anyone else.
- Arbiters are paid a flat fee per decision by the programme, whatever they decide; the appeal fee covers part of it. The forfeit pool does not pay arbiters, so no arbiter gains from upholding. Forfeits fund the sponsorship of honest hunters' fees instead.
- Sworn takes nothing from forfeits, so it has no interest in junk verdicts either.

## Safe harbour for agents (draft, needs counsel)

"Research conducted under this policy by an automated agent is authorised on the same terms as research by a person, provided the agent is registered with an active Verified by Concordium badge, acts only on the targets listed in the anchored scope, and its registered owner accepts this policy and answers for the agent's actions. Activity outside scope is not covered."

This is a template, not legal advice.
It is modelled on the disclose.io terms (CC0) and needs review by counsel for each programme's jurisdiction.

## Sources

- CertiK Hunt explore page and launch coverage: https://hunt.certik.com/explore, https://hackernoon.com/certik-launches-invite-only-hunt-platform-for-elite-security-researchers
- Concordium node security policy: https://github.com/Concordium/concordium-node/security
- Concordium roadmap: https://www.concordium.com/roadmap
- StablR notice on USDR and EURR: https://www.stablr.com/insights/notification-update-06-11-2026
