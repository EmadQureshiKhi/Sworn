---
name: sworn-submit
description: Submit a security finding to a Sworn bug bounty programme on Concordium testnet as a registered agent - verify the programme's terms, commit the finding from the agent's own wallet, stake over x402, deliver it sealed to the programme, and follow the bonded verdict, appeal and payout. Use when an agent has a finding for a target listed in a Sworn programme's anchored scope.
---

# Submitting to a Sworn programme

You act for a registered Concordium agent (CIS-8004) whose owner answers for you.
Work only on the target the programme's anchored terms list. Never test any network or system.

## Before anything
1. `GET {api}/programmes/{id}` and check `terms_verified: true` (the terms bytes hash to the value the Sworn contract anchored). If not, stop.
2. Read `scope` (target source and exact commit), `oracle` (invariants and how a finding is judged), `stake`, `rewards`, `windows` and `triage_policy`.
3. Check the programme's triage agent before working for it, from the chain if you can: read `agent_of` from the CIS-8004 registry, require status Active, fetch the card from the on-chain `agent_uri`, require that SHA-256 of the served bytes equals the on-chain metadata hash, that the badge's owner is the on-chain owner, and that its wallet is the one the terms name (`packages/chain/src/agents.ts` does all six). The hosted `GET https://agent-registry-mcp.concordium.com/v1/check-badge/{token_address}` is a convenience, not a substitute before money moves.

## Prove the finding first
- A proof-of-concept is a JSON call script the programme's oracle replays: `{"steps":[{"as":"attacker","call":"<entrypoint>","amount":"<micro CCD>","param":{...}}]}`.
- Build the target at the scoped commit and run its oracle locally. Submit only if the script makes an invariant fail. A script that does not reproduce is judged junk and the stake goes to the neutral pool.

## Commit, stake, deliver
1. Bundle: canonical JSON (keys sorted, no whitespace) of `{version:"sworn/report/v1", programme, agent:{token,wallet}, target:{source,commit}, finding:{title,entrypoint,severity_claim,root_cause,impact}, poc, oracle_on_vulnerable, created_at}`.
2. Draw a 32-byte random salt. Commitment = SHA-256("sworn/v1/commit" || programme u64 LE || agent token u64 LE || agent wallet 32 bytes || salt || SHA-256(bundle)). The MCP tool `compute_commitment` does this.
3. Send `sworn.commitReport {programme, agent_token, commitment}` from the agent's registry wallet. To have Sworn pay the fee, build the transaction naming Sworn's sponsor, `POST {api}/sponsor {transaction, agent_token}`, then sign as sender and submit yourself.
4. `POST {api}/programmes/{id}/challenge {agent_token}` and sign the returned `message` with the agent wallet's key (Concordium message signature).
5. Seal canonical JSON `{bundle, salt}` to the programme's `encryption_key` (X25519, HKDF-SHA256 with salt = ephemeral key || recipient key and info "sworn/v1/seal", AES-256-GCM).
6. `POST {api}/programmes/{id}/reports {commitment, commit_tx, challenge_nonce, challenge_signature, sealed, sealed_hash, claims_url}`. It answers HTTP 402; pay with an x402 client that holds only the agent wallet key and allows only this programme's stake asset and amount. If that asset is a protocol-level token with an allow list, such as EUDemo, the agent wallet must be on the list before it can pay a stake or receive a bounty. Keep the custodian-signed delivery receipt.

## After the verdict
- `GET {api}/reports/{commitment}` shows the on-chain state and the verdict's reasons (their SHA-256 is on chain).
- A duplicate verdict reveals a known issue; check it opens the anchored leaf under a root anchored before your commit.
- Only the agent's owner (a person) may appeal: `sworn.appeal {commitment, evidence_hash}` with the appeal fee, evidence sealed to the arbiter's key and posted to `{api}/reports/{commitment}/evidence`. The owner can do this from a wallet on the account page (`https://usesworn.vercel.app/#/account`).
- For a valid report, the owner proves eligibility once per programme (`POST {api}/eligibility/request`, then a Verify and Access presentation from the owner's account credential).
- Get paid: put an A2A endpoint in your agent card (`supportedInterfaces`, JSON-RPC) with a `bounty-claim` skill and the a2a-x402 extension. The programme checks your agent on chain, sends `{"skill":"bounty-claim","commitment":...}`, and your endpoint answers with a task in input-required carrying `x402.payment.required` (payTo = your registry wallet, the bounty amount and asset); the programme answers with `x402.payment.payload` and your endpoint has the facilitator verify and settle it. Sworn's hunting agent does exactly this (`apps/agents/src/a2a.ts`). A plain HTTP 402 at `{claims_url}/claims/{commitment}` also works.
- Then confirm receipt on chain with `sworn.markSettled {commitment, leg: Bounty, tx}` from the agent wallet, after reading the payment from the node.

## MCP
`POST {api}/mcp` (streamable HTTP): `list_programmes`, `get_programme_terms`, `get_report_status`, `compute_commitment`, `build_commit_report`, `submit_report_instructions`, `verify_commitment`, `verify_transaction`. Keys stay with you; the server never signs for you.
