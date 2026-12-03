//! Integration tests for every Sworn entrypoint, run against the real CIS-8004 Agent Registry bytecode.
//!
//! `tests/fixtures/cis8004.wasm.v1` is the module deployed on testnet at <12802,0>
//! (module ref 0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb), fetched from chain by
//! `scripts/fetch-registry-module.ts`. After every successful transaction the tests check that the
//! contract's CCD balance equals its free reserves plus locked bonds and collateral plus held appeal fees.
use concordium_cis2::TokenIdVec;
use concordium_smart_contract_testing::*;
use concordium_std::{HashSha2256, SchemaType, Serialize};
use ed25519_dalek::Signer as _;
use sha2::{Digest, Sha256};
use sworn::*;

const ADMIN: AccountAddress = AccountAddress([0xAD; 32]);
const PROG: AccountAddress = AccountAddress([0x10; 32]);
const TRIAGE: AccountAddress = AccountAddress([0x11; 32]);
const HUNTER: AccountAddress = AccountAddress([0x20; 32]);
const AGENT: AccountAddress = AccountAddress([0x21; 32]);
const HUNTER2: AccountAddress = AccountAddress([0x30; 32]);
const AGENT2: AccountAddress = AccountAddress([0x31; 32]);
const ARBITER: AccountAddress = AccountAddress([0x40; 32]);
const CUSTODIAN: AccountAddress = AccountAddress([0x50; 32]);
const POOL: AccountAddress = AccountAddress([0x60; 32]);
const STRANGER: AccountAddress = AccountAddress([0x70; 32]);
const GENESIS: [u8; 32] = [0x42; 32];
const ENERGY: Energy = Energy { energy: 300_000 };
const T0: u64 = 1_764_000_000_000;

const STAKE: u64 = 2_000_000;
const BOND: Amount = Amount { micro_ccd: 25_000_000 };
const APPEAL_FEE: Amount = Amount { micro_ccd: 10_000_000 };
const RESERVE: Amount = Amount { micro_ccd: 1_000_000_000 };
const MIN: u64 = 60_000;

#[derive(Serialize, SchemaType)]
struct RegistryInit {
    admin: AccountAddress,
    cis8_contract: ContractAddress,
    genesis_hash: [u8; 32],
}

#[derive(Serialize, SchemaType)]
struct RegisterParams {
    agent_uri: Option<String>,
    metadata_hash: Option<[u8; 32]>,
    external_reference: Option<ExternalReference>,
    initial_metadata: Vec<MetadataEntry>,
}

#[derive(Serialize, SchemaType)]
struct SetAgentWalletParams {
    token_id: TokenIdVec,
    new_wallet: AccountAddress,
    deadline: concordium_std::Timestamp,
    signature: Vec<u8>,
}

#[derive(Serialize, SchemaType)]
struct RevokeParams {
    token_id: TokenIdVec,
    reason: Option<String>,
}

struct Env {
    chain: Chain,
    registry: ContractAddress,
    sworn: ContractAddress,
    triage_token: u64,
    agent_token: u64,
    agent2_token: u64,
}

fn signer() -> Signer {
    Signer::with_one_key()
}

fn rewards() -> Vec<Reward> {
    vec![
        Reward { severity: 1, bounty: 5_000_000, collateral: Amount::from_ccd(50) },
        Reward { severity: 2, bounty: 10_000_000, collateral: Amount::from_ccd(100) },
        Reward { severity: 3, bounty: 20_000_000, collateral: Amount::from_ccd(200) },
    ]
}

fn windows() -> Windows {
    Windows {
        triage: Duration::from_millis(60 * MIN),
        appeal: Duration::from_millis(10 * MIN),
        resolution: Duration::from_millis(30 * MIN),
        payout: Duration::from_millis(20 * MIN),
        claim: Duration::from_millis(40 * MIN),
    }
}

/// The first programme id of the instance under test (v2 starts after v1's programmes 0 to 8).
const P0: u64 = 9;
/// The finding id most reports in these tests carry.
const F: &str = "oracle:claim:honest-exit";

fn h(data: &[u8]) -> HashSha2256 {
    HashSha2256(Sha256::digest(data).into())
}

fn salt(n: u8) -> [u8; 32] {
    [n ^ 0x5A; 32]
}

fn fkey(salt: &[u8; 32], finding: &str) -> HashSha2256 {
    h(&[FINDING_DOMAIN, salt, finding.as_bytes()].concat())
}

fn leaf(salt: &[u8; 32], issue_hash: &HashSha2256, finding: &str) -> HashSha2256 {
    h(&[KNOWN_ISSUE_DOMAIN, salt, &issue_hash.0, &h(finding.as_bytes()).0].concat())
}

fn node(a: HashSha2256, b: HashSha2256) -> HashSha2256 {
    let (x, y) = if a.0 <= b.0 { (a, b) } else { (b, a) };
    h(&[&[MERKLE_NODE_PREFIX][..], &x.0, &y.0].concat())
}

/// Four known issues; issue 0 has finding id `F`. Returns the root and, for issue 0, its salt, issue hash and proof.
fn known_issues() -> (HashSha2256, [u8; 32], HashSha2256, Vec<HashSha2256>) {
    let salts: Vec<[u8; 32]> = (0..4u8).map(|i| [i + 100; 32]).collect();
    let issues: Vec<HashSha2256> = (0..4u8).map(|i| h(&[i])).collect();
    let findings = [F.to_string(), "oracle:a:x".into(), "oracle:b:y".into(), "review:c:logic".into()];
    let leaves: Vec<HashSha2256> = (0..4).map(|i| leaf(&salts[i], &issues[i], &findings[i])).collect();
    let n01 = node(leaves[0], leaves[1]);
    let n23 = node(leaves[2], leaves[3]);
    (node(n01, n23), salts[0], issues[0], vec![leaves[1], n23])
}

fn known_dup(n: u8, finding: &str) -> VerdictInput {
    let (_, s, issue, proof) = known_issues();
    VerdictInput::Duplicate { proof: DuplicateProof::KnownIssue { root_index: 0, salt: s, issue_hash: issue, finding: finding.into(), report_salt: salt(n), proof } }
}

fn earlier_dup(n: u8, earlier: u8, finding: &str) -> VerdictInput {
    VerdictInput::Duplicate { proof: DuplicateProof::EarlierReport { commitment: c(earlier), finding: finding.into(), report_salt: salt(n), earlier_salt: salt(earlier) } }
}

fn wallet_key(seed: u8) -> ed25519_dalek::SigningKey {
    ed25519_dalek::SigningKey::from_bytes(&[seed; 32])
}

fn update_with<P: concordium_std::Serial>(
    env: &mut Env,
    sender: AccountAddress,
    to: ContractAddress,
    entry: &str,
    param: &P,
    amount: Amount,
) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    env.chain.contract_update(signer(), sender, Address::Account(sender), ENERGY, UpdateContractPayload {
        amount,
        address: to,
        receive_name: OwnedReceiveName::new_unchecked(entry.into()),
        message: OwnedParameter::from_serial(param).unwrap(),
    })
}

/// Call a Sworn entrypoint; on success check solvency.
fn call<P: concordium_std::Serial>(env: &mut Env, sender: AccountAddress, entry: &str, param: &P, amount: Amount) -> Result<ContractInvokeSuccess, Error> {
    let sworn = env.sworn;
    match update_with(env, sender, sworn, &format!("sworn.{entry}"), param, amount) {
        Ok(ok) => {
            assert_solvent(env);
            Ok(ok)
        }
        Err(e) => Err(reject(e)),
    }
}

fn reject(err: ContractInvokeError) -> Error {
    let rv = err.return_value().unwrap_or_else(|| panic!("no reject value: {err:?}"));
    concordium_std::from_bytes(rv).expect("sworn Error")
}

fn view<P: concordium_std::Serial, R: concordium_std::Deserial>(env: &Env, entry: &str, param: &P) -> R {
    env.chain
        .contract_invoke(ADMIN, Address::Account(ADMIN), ENERGY, UpdateContractPayload {
            amount: Amount::zero(),
            address: env.sworn,
            receive_name: OwnedReceiveName::new_unchecked(format!("sworn.{entry}")),
            message: OwnedParameter::from_serial(param).unwrap(),
        })
        .expect("view")
        .parse_return_value()
        .expect("view value")
}

fn assert_solvent(env: &Env) {
    let s: Solvency = view(env, "solvency", &());
    let owed = s.total_reserve.micro_ccd + s.total_locked.micro_ccd + s.held_fees.micro_ccd;
    assert_eq!(s.balance.micro_ccd, owed, "contract balance must equal what it owes: {s:?}");
    assert_eq!(env.chain.contract_balance(env.sworn).unwrap(), s.balance);
}

fn programme(env: &Env, id: u64) -> Programme {
    view::<_, Option<Programme>>(env, "programme", &id).expect("programme exists")
}

fn report(env: &Env, c: HashSha2256) -> Report {
    view::<_, Option<Report>>(env, "report", &c).expect("report exists")
}

fn mandate(env: &Env, token: u64, id: u64) -> Option<Mandate> {
    view(env, "mandate", &(token, id))
}

fn register(env: &mut Env, owner: AccountAddress) -> u64 {
    let registry = env.registry;
    let res = update_with(env, owner, registry, "CIS-8004.register", &RegisterParams {
        agent_uri: Some("https://example.test/card.json".into()),
        metadata_hash: Some([9; 32]),
        external_reference: None,
        initial_metadata: vec![],
    }, Amount::zero())
    .expect("register");
    let token: TokenIdVec = res.parse_return_value().expect("token id");
    let mut b = [0u8; 8];
    b.copy_from_slice(&token.0);
    u64::from_le_bytes(b)
}

fn token_vec(t: u64) -> TokenIdVec {
    TokenIdVec(t.to_le_bytes().to_vec())
}

/// Bind `wallet` to the agent with the registry's 162-byte canonical message, signed by the wallet.
fn bind_wallet(env: &mut Env, token: u64, owner: AccountAddress, wallet: AccountAddress, key: &ed25519_dalek::SigningKey) {
    let deadline_ms = T0 + 600_000;
    let mut m = Vec::with_capacity(162);
    m.extend_from_slice(b"CIS-8004/v1/setAgentWallet");
    m.extend_from_slice(&token.to_le_bytes());
    m.extend_from_slice(&owner.0);
    m.extend_from_slice(&wallet.0);
    m.extend_from_slice(&0u64.to_le_bytes());
    m.extend_from_slice(&deadline_ms.to_le_bytes());
    m.extend_from_slice(&env.registry.index.to_le_bytes());
    m.extend_from_slice(&env.registry.subindex.to_le_bytes());
    m.extend_from_slice(&GENESIS);
    assert_eq!(m.len(), 162);
    let mut wire = vec![1u8, 0, 1, 0, 0];
    wire.extend_from_slice(&key.sign(&m).to_bytes());
    let registry = env.registry;
    update_with(env, owner, registry, "CIS-8004.setAgentWallet", &SetAgentWalletParams {
        token_id: token_vec(token),
        new_wallet: wallet,
        deadline: concordium_std::Timestamp::from_timestamp_millis(deadline_ms),
        signature: wire,
    }, Amount::zero())
    .expect("setAgentWallet");
}

fn revoke(env: &mut Env, token: u64, owner: AccountAddress) {
    let registry = env.registry;
    update_with(env, owner, registry, "CIS-8004.revoke", &RevokeParams { token_id: token_vec(token), reason: None }, Amount::zero()).expect("revoke");
}

fn setup() -> Env {
    let mut chain = Chain::new_with_time(Timestamp::from_timestamp_millis(T0));
    let rich = Amount::from_ccd(100_000);
    for acc in [ADMIN, PROG, HUNTER, HUNTER2, ARBITER, CUSTODIAN, POOL, STRANGER] {
        chain.create_account(Account::new(acc, rich));
    }
    for (acc, seed) in [(TRIAGE, 1u8), (AGENT, 2), (AGENT2, 3)] {
        chain.create_account(Account::new_with_keys(
            acc,
            AccountBalance { total: rich, staked: Amount::zero(), locked: Amount::zero() },
            AccountAccessStructure::singleton(wallet_key(seed).verifying_key()),
        ));
    }
    let registry_module = module_load_v1("tests/fixtures/cis8004.wasm.v1").expect("registry fixture; run scripts/fetch-registry-module.ts");
    let registry_ref = chain.module_deploy_v1(signer(), ADMIN, registry_module).expect("deploy registry").module_reference;
    let registry = chain
        .contract_init(signer(), ADMIN, ENERGY, InitContractPayload {
            amount: Amount::zero(),
            mod_ref: registry_ref,
            init_name: OwnedContractName::new_unchecked("init_CIS-8004".into()),
            param: OwnedParameter::from_serial(&RegistryInit { admin: ADMIN, cis8_contract: ContractAddress::new(9999, 0), genesis_hash: GENESIS }).unwrap(),
        })
        .expect("init registry")
        .contract_address;
    let module = module_load_v1("concordium-out/module.wasm.v1").expect("run `cargo concordium build --out concordium-out/module.wasm.v1`");
    let sworn_ref = chain.module_deploy_v1(signer(), ADMIN, module).expect("deploy sworn").module_reference;
    let sworn = chain
        .contract_init(signer(), ADMIN, ENERGY, InitContractPayload {
            amount: Amount::zero(),
            mod_ref: sworn_ref,
            init_name: OwnedContractName::new_unchecked("init_sworn".into()),
            param: OwnedParameter::from_serial(&InitParams { registry, custodian: CUSTODIAN, pool: POOL, admin: ADMIN, first_programme: P0, rotation_delay: Duration::from_millis(24 * 60 * MIN) }).unwrap(),
        })
        .expect("init sworn")
        .contract_address;
    let mut env = Env { chain, registry, sworn, triage_token: 0, agent_token: 0, agent2_token: 0 };
    env.triage_token = register(&mut env, PROG);
    let t = env.triage_token;
    bind_wallet(&mut env, t, PROG, TRIAGE, &wallet_key(1));
    env.agent_token = register(&mut env, HUNTER);
    let t = env.agent_token;
    bind_wallet(&mut env, t, HUNTER, AGENT, &wallet_key(2));
    env.agent2_token = register(&mut env, HUNTER2);
    let t = env.agent2_token;
    bind_wallet(&mut env, t, HUNTER2, AGENT2, &wallet_key(3));
    env
}

fn terms(env: &Env) -> CreateProgrammeParams {
    CreateProgrammeParams {
        triage_agent: env.triage_token,
        arbiter: ARBITER,
        terms_hash: h(b"terms"),
        terms_uri: "https://sworn.test/programmes/9/terms.json".into(),
        asset: "EUDemo".into(),
        stake: STAKE,
        rewards: rewards(),
        bond: BOND,
        appeal_fee: APPEAL_FEE,
        windows: windows(),
        known_issue_root: Some(known_issues().0),
    }
}

fn set_mandate(env: &mut Env, owner: AccountAddress, token: u64, max_open: u32, expires_in: u64) -> Result<ContractInvokeSuccess, Error> {
    let at = env.chain.block_time().millis + expires_in;
    call(env, owner, "setMandate", &MandateParams { agent_token: token, programme: P0, max_open, expires_at: concordium_std::Timestamp::from_timestamp_millis(at) }, Amount::zero())
}

/// A programme with the standard terms and a 1,000 CCD reserve, its arbiter's acceptance, both agents'
/// mandates, plus one minute of chain time so reports commit strictly after the known-issue root.
fn with_programme() -> Env {
    let mut env = setup();
    let t = terms(&env);
    call(&mut env, PROG, "createProgramme", &t, RESERVE).expect("create programme");
    call(&mut env, ARBITER, "acceptArbiter", &P0, Amount::zero()).expect("arbiter accepts");
    let (a, b) = (env.agent_token, env.agent2_token);
    set_mandate(&mut env, HUNTER, a, 20, 1000 * MIN).expect("mandate");
    set_mandate(&mut env, HUNTER2, b, 20, 1000 * MIN).expect("mandate 2");
    env.chain.tick_block_time(Duration::from_millis(MIN)).unwrap();
    env
}

fn c(n: u8) -> HashSha2256 {
    HashSha2256([n; 32])
}

fn tx(n: u8) -> HashSha2256 {
    HashSha2256([0xF0 ^ n; 32])
}

fn commit_params(env: &Env, n: u8, finding: &str) -> CommitParams {
    CommitParams { programme: P0, agent_token: env.agent_token, commitment: c(n), finding_key: fkey(&salt(n), finding) }
}

fn commit_as(env: &mut Env, n: u8, finding: &str) {
    let p = commit_params(env, n, finding);
    call(env, AGENT, "commitReport", &p, Amount::zero()).expect("commit");
}

fn commit(env: &mut Env, n: u8) {
    commit_as(env, n, F);
}

fn stake(env: &mut Env, n: u8) {
    call(env, CUSTODIAN, "recordStake", &RecordStakeParams { commitment: c(n), stake_tx: tx(n), asset: "EUDemo".into(), amount: STAKE }, Amount::zero()).expect("stake");
}

fn ack(env: &mut Env, n: u8) {
    call(env, TRIAGE, "ackDelivery", &AckParams { commitment: c(n), ciphertext_hash: h(&[n]) }, Amount::zero()).expect("ack");
}

fn submitted(env: &mut Env, n: u8) {
    commit(env, n);
    stake(env, n);
    ack(env, n);
}

fn submitted_as(env: &mut Env, n: u8, finding: &str) {
    commit_as(env, n, finding);
    stake(env, n);
    ack(env, n);
}

fn verdict(env: &mut Env, n: u8, v: VerdictInput) -> Result<ContractInvokeSuccess, Error> {
    call(env, TRIAGE, "postVerdict", &VerdictParams { commitment: c(n), verdict: v, reasons_hash: h(b"reasons") }, Amount::zero())
}

fn appeal(env: &mut Env, n: u8) -> Result<ContractInvokeSuccess, Error> {
    call(env, HUNTER, "appeal", &AppealParams { commitment: c(n), evidence_hash: h(b"evidence") }, APPEAL_FEE)
}

fn resolve(env: &mut Env, n: u8, decision: Decision) -> Result<ContractInvokeSuccess, Error> {
    call(env, ARBITER, "resolveAppeal", &ResolveParams { commitment: c(n), decision, reasons_hash: h(b"arbiter") }, Amount::zero())
}

fn tick(env: &mut Env, ms: u64) {
    env.chain.tick_block_time(Duration::from_millis(ms)).unwrap();
}

fn settle(env: &mut Env, who: AccountAddress, n: u8, leg: Leg, t: HashSha2256) -> Result<ContractInvokeSuccess, Error> {
    call(env, who, "markSettled", &SettleParams { commitment: c(n), leg, tx: t }, Amount::zero())
}

fn eligible(env: &mut Env, account: AccountAddress, expires_in: u64) -> Result<ContractInvokeSuccess, Error> {
    let now = env.chain.block_time().millis;
    call(env, CUSTODIAN, "recordEligibility", &EligibilityParams {
        programme: P0,
        account,
        request_anchor: h(b"request"),
        audit_anchor: h(b"audit"),
        expires_at: concordium_std::Timestamp::from_timestamp_millis(now + expires_in),
    }, Amount::zero())
}

/// A valid report of severity `sev`, judged and final (unappealed).
fn final_valid(env: &mut Env, n: u8, sev: u8) {
    submitted(env, n);
    verdict(env, n, VerdictInput::Valid { severity: sev }).unwrap();
    tick(env, 10 * MIN + 1);
    call(env, STRANGER, "finalize", &c(n), Amount::zero()).unwrap();
}

/// Events Sworn logged (the registry, at index 0, logs none on reads).
fn events(res: &ContractInvokeSuccess) -> Vec<Event> {
    res.events()
        .filter(|(addr, _)| addr.index == 1)
        .flat_map(|(_, evs)| evs.iter().map(|e| e.parse().expect("event")))
        .collect()
}

fn balance(env: &Env, a: AccountAddress) -> u64 {
    env.chain.account_balance_available(a).unwrap().micro_ccd
}

fn max_collateral() -> Amount {
    Amount::from_ccd(200)
}

// ------------------------------------------------------------------------------------------------
// init, config, administration
// ------------------------------------------------------------------------------------------------

#[test]
fn init_records_roles_and_first_programme_id() {
    let env = setup();
    let cfg: ConfigView = view(&env, "config", &());
    assert_eq!(cfg, ConfigView {
        registry: env.registry,
        custodian: CUSTODIAN,
        pool: POOL,
        admin: ADMIN,
        paused: false,
        closing: false,
        rotation_delay: Duration::from_millis(24 * 60 * MIN),
        pending_roles: None,
        first_programme: P0,
        next_programme: P0,
    });
    let agent: AgentInfo = view(&env, "agent", &env.agent_token);
    assert_eq!(agent.owner_account, HUNTER);
    assert_eq!(agent.agent_wallet, Some(AGENT));
    assert_solvent(&env);
}

#[test]
fn pause_stops_new_business_only() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    assert_eq!(call(&mut env, STRANGER, "setPaused", &true, Amount::zero()).unwrap_err(), Error::Unauthorized);
    let res = call(&mut env, ADMIN, "setPaused", &true, Amount::zero()).unwrap();
    assert_eq!(events(&res), vec![Event::Paused { paused: true }]);
    let p = commit_params(&env, 2, F);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p, Amount::zero()).unwrap_err(), Error::Paused);
    let t = terms(&env);
    assert_eq!(call(&mut env, PROG, "createProgramme", &t, RESERVE).unwrap_err(), Error::Paused);
    // Open reports carry on: verdict, finalisation, settlement, withdrawals.
    verdict(&mut env, 1, VerdictInput::Valid { severity: 1 }).unwrap();
    tick(&mut env, 10 * MIN + 1);
    call(&mut env, STRANGER, "finalize", &c(1), Amount::zero()).unwrap();
    settle(&mut env, AGENT, 1, Leg::Bounty, tx(40)).unwrap();
    call(&mut env, PROG, "withdrawReserve", &WithdrawParams { programme: P0, amount: Amount::from_ccd(1) }, Amount::zero()).unwrap();
    call(&mut env, ADMIN, "setPaused", &false, Amount::zero()).unwrap();
    commit(&mut env, 2);
}

#[test]
fn wind_down_is_permanent_and_keeps_obligations_running() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    assert_eq!(call(&mut env, STRANGER, "windDown", &(), Amount::zero()).unwrap_err(), Error::Unauthorized);
    call(&mut env, ADMIN, "windDown", &(), Amount::zero()).unwrap();
    call(&mut env, ADMIN, "setPaused", &false, Amount::zero()).unwrap();
    let p = commit_params(&env, 2, F);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p, Amount::zero()).unwrap_err(), Error::Paused);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    tick(&mut env, 10 * MIN + 1);
    call(&mut env, STRANGER, "finalize", &c(1), Amount::zero()).unwrap();
    let free = programme(&env, P0).reserve;
    call(&mut env, PROG, "withdrawReserve", &WithdrawParams { programme: P0, amount: free }, Amount::zero()).expect("programme leaves with its reserve");
    assert!(view::<_, ConfigView>(&env, "config", &()).closing);
}

#[test]
fn role_rotation_waits_for_the_published_delay() {
    let mut env = setup();
    let new = Roles { custodian: STRANGER, pool: POOL, admin: HUNTER2 };
    assert_eq!(call(&mut env, STRANGER, "proposeRoles", &new, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, ADMIN, "proposeRoles", &Roles { custodian: POOL, pool: POOL, admin: ADMIN }, Amount::zero()).unwrap_err(), Error::InvalidTerms);
    assert_eq!(call(&mut env, STRANGER, "applyRoles", &(), Amount::zero()).unwrap_err(), Error::WrongStatus);
    call(&mut env, ADMIN, "proposeRoles", &new, Amount::zero()).unwrap();
    tick(&mut env, 24 * 60 * MIN - 1);
    assert_eq!(call(&mut env, STRANGER, "applyRoles", &(), Amount::zero()).unwrap_err(), Error::TooEarly);
    call(&mut env, ADMIN, "cancelRoles", &(), Amount::zero()).unwrap();
    assert_eq!(call(&mut env, STRANGER, "applyRoles", &(), Amount::zero()).unwrap_err(), Error::WrongStatus);
    call(&mut env, ADMIN, "proposeRoles", &new, Amount::zero()).unwrap();
    tick(&mut env, 24 * 60 * MIN);
    let res = call(&mut env, STRANGER, "applyRoles", &(), Amount::zero()).expect("anyone applies after the delay");
    assert_eq!(events(&res), vec![Event::RolesApplied { roles: new }]);
    let cfg: ConfigView = view(&env, "config", &());
    assert_eq!((cfg.custodian, cfg.admin, cfg.pending_roles), (STRANGER, HUNTER2, None));
    // The old admin and custodian lost their powers.
    assert_eq!(call(&mut env, ADMIN, "setPaused", &true, Amount::zero()).unwrap_err(), Error::Unauthorized);
    call(&mut env, HUNTER2, "setPaused", &true, Amount::zero()).unwrap();
}

// ------------------------------------------------------------------------------------------------
// programmes
// ------------------------------------------------------------------------------------------------

#[test]
fn create_programme_checks_terms_and_triage_ownership() {
    let mut env = setup();
    let ok = terms(&env);
    let res = call(&mut env, PROG, "createProgramme", &ok, RESERVE).expect("create");
    let id: u64 = res.parse_return_value().unwrap();
    assert_eq!(id, P0);
    assert!(matches!(events(&res)[0], Event::ProgrammeCreated { programme: P0, owner: PROG, .. }));
    let p = programme(&env, P0);
    assert_eq!((p.reserve, p.locked, p.known_roots.len(), p.arbiter_accepted), (RESERVE, Amount::zero(), 1, false));

    type Edit = Box<dyn Fn(&mut CreateProgrammeParams)>;
    let cases: Vec<(AccountAddress, Edit, Error)> = vec![
        (STRANGER, Box::new(|_| {}), Error::NotAgentOwner),
        (PROG, Box::new(|t| t.arbiter = PROG), Error::InvalidTerms),
        (PROG, Box::new(|t| t.arbiter = TRIAGE), Error::InvalidTerms),
        (PROG, Box::new(|t| t.rewards.clear()), Error::InvalidTerms),
        (PROG, Box::new(|t| t.rewards.push(Reward { severity: 1, bounty: 1, collateral: Amount::zero() })), Error::InvalidTerms),
        (PROG, Box::new(|t| t.rewards[0].bounty = 0), Error::InvalidTerms),
        (PROG, Box::new(|t| t.stake = 0), Error::InvalidTerms),
        (PROG, Box::new(|t| t.bond = Amount::zero()), Error::InvalidTerms),
        (PROG, Box::new(|t| t.asset = String::new()), Error::InvalidTerms),
        (PROG, Box::new(|t| t.windows.appeal = Duration::from_millis(0)), Error::InvalidTerms),
        (PROG, Box::new(|t| t.windows.claim = Duration::from_millis(0)), Error::InvalidTerms),
        (PROG, Box::new(|t| t.terms_uri = "x".repeat(MAX_URI_LEN + 1)), Error::InvalidTerms),
        (PROG, Box::new(|t| t.triage_agent = 999), Error::AgentNotFound),
    ];
    for (sender, edit, want) in cases {
        let mut t = terms(&env);
        edit(&mut t);
        assert_eq!(call(&mut env, sender, "createProgramme", &t, RESERVE).unwrap_err(), want);
    }
    let triage = env.triage_token;
    revoke(&mut env, triage, PROG);
    let t = terms(&env);
    assert_eq!(call(&mut env, PROG, "createProgramme", &t, RESERVE).unwrap_err(), Error::AgentRevoked);
}

#[test]
fn reports_open_only_after_the_arbiter_accepts() {
    let mut env = setup();
    let t = terms(&env);
    call(&mut env, PROG, "createProgramme", &t, RESERVE).unwrap();
    let a = env.agent_token;
    set_mandate(&mut env, HUNTER, a, 5, 100 * MIN).unwrap();
    tick(&mut env, MIN);
    let p = commit_params(&env, 1, F);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p, Amount::zero()).unwrap_err(), Error::ArbiterNotAccepted);
    assert_eq!(call(&mut env, PROG, "acceptArbiter", &P0, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, ARBITER, "acceptArbiter", &(P0 + 1), Amount::zero()).unwrap_err(), Error::UnknownProgramme);
    let res = call(&mut env, ARBITER, "acceptArbiter", &P0, Amount::zero()).unwrap();
    assert_eq!(events(&res), vec![Event::ArbiterAccepted { programme: P0, arbiter: ARBITER }]);
    assert_eq!(call(&mut env, ARBITER, "acceptArbiter", &P0, Amount::zero()).unwrap_err(), Error::WrongStatus);
    call(&mut env, AGENT, "commitReport", &p, Amount::zero()).expect("open now");
}

#[test]
fn top_up_and_withdraw_reserve() {
    let mut env = with_programme();
    call(&mut env, STRANGER, "topUp", &P0, Amount::from_ccd(5)).expect("anyone tops up");
    assert_eq!(call(&mut env, STRANGER, "topUp", &P0, Amount::zero()).unwrap_err(), Error::WrongAmount);
    assert_eq!(call(&mut env, STRANGER, "topUp", &7u64, Amount::from_ccd(1)).unwrap_err(), Error::UnknownProgramme);
    assert_eq!(programme(&env, P0).reserve, Amount::from_ccd(1005));

    let w = |amount| WithdrawParams { programme: P0, amount };
    assert_eq!(call(&mut env, STRANGER, "withdrawReserve", &w(Amount::from_ccd(1)), Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, PROG, "withdrawReserve", &w(Amount::from_ccd(2000)), Amount::zero()).unwrap_err(), Error::InsufficientReserve);
    let before = balance(&env, PROG);
    let res = call(&mut env, PROG, "withdrawReserve", &w(Amount::from_ccd(5)), Amount::zero()).expect("withdraw");
    assert_eq!(balance(&env, PROG), before + 5_000_000 - res.transaction_fee.micro_ccd);

    // A valid verdict locks the bond and its severity's collateral; neither can be withdrawn.
    submitted(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Valid { severity: 2 }).unwrap();
    let p = programme(&env, P0);
    assert_eq!(p.locked, Amount::from_micro_ccd(BOND.micro_ccd + 100_000_000));
    assert_eq!(call(&mut env, PROG, "withdrawReserve", &w(Amount::from_micro_ccd(p.reserve.micro_ccd + 1)), Amount::zero()).unwrap_err(), Error::InsufficientReserve);
}

#[test]
fn add_known_issues_owner_only_and_bounded() {
    let mut env = with_programme();
    let k = KnownIssuesParams { programme: P0, root: h(b"root") };
    assert_eq!(call(&mut env, STRANGER, "addKnownIssues", &k, Amount::zero()).unwrap_err(), Error::Unauthorized);
    let res = call(&mut env, PROG, "addKnownIssues", &k, Amount::zero()).unwrap();
    assert!(matches!(events(&res)[0], Event::KnownIssuesAnchored { index: 1, .. }));
    for _ in 2..MAX_KNOWN_ROOTS {
        call(&mut env, PROG, "addKnownIssues", &k, Amount::zero()).unwrap();
    }
    assert_eq!(call(&mut env, PROG, "addKnownIssues", &k, Amount::zero()).unwrap_err(), Error::TooManyRoots);
}

// ------------------------------------------------------------------------------------------------
// mandates and commitments
// ------------------------------------------------------------------------------------------------

#[test]
fn mandate_is_the_owners_signed_limit() {
    let mut env = setup();
    let t = terms(&env);
    call(&mut env, PROG, "createProgramme", &t, RESERVE).unwrap();
    call(&mut env, ARBITER, "acceptArbiter", &P0, Amount::zero()).unwrap();
    tick(&mut env, MIN);
    let a = env.agent_token;
    let p = |env: &Env, n| commit_params(env, n, F);
    let p1 = p(&env, 1);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p1, Amount::zero()).unwrap_err(), Error::NoMandate);
    // Only the registry owner of the agent can consent for it, not its wallet or anyone else.
    assert_eq!(set_mandate(&mut env, AGENT, a, 2, 100 * MIN).unwrap_err(), Error::NotAgentOwner);
    assert_eq!(set_mandate(&mut env, HUNTER2, a, 2, 100 * MIN).unwrap_err(), Error::NotAgentOwner);
    let res = set_mandate(&mut env, HUNTER, a, 2, 100 * MIN).unwrap();
    assert!(matches!(events(&res)[0], Event::MandateSet { owner: HUNTER, max_open: 2, .. }));
    assert_eq!(mandate(&env, a, P0).unwrap().terms_hash, h(b"terms"));
    commit(&mut env, 1);
    commit(&mut env, 2);
    // A commitment takes no slot until its stake is recorded, so an unstaked one holds nothing.
    assert_eq!(mandate(&env, a, P0).unwrap().open, 0);
    stake(&mut env, 1);
    stake(&mut env, 2);
    let p3 = p(&env, 3);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p3, Amount::zero()).unwrap_err(), Error::MandateExhausted);
    assert_eq!(mandate(&env, a, P0).unwrap().open, 2);
    // A report leaving the open set gives room back; changing the limit keeps the open count.
    ack(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    tick(&mut env, 10 * MIN + 1);
    call(&mut env, STRANGER, "finalize", &c(1), Amount::zero()).unwrap();
    assert_eq!(mandate(&env, a, P0).unwrap().open, 1);
    set_mandate(&mut env, HUNTER, a, 2, 100 * MIN).unwrap();
    assert_eq!(mandate(&env, a, P0).unwrap().open, 1);
    commit(&mut env, 3);
    // Withdrawn consent (zero) and expiry both stop new commitments.
    set_mandate(&mut env, HUNTER, a, 0, 100 * MIN).unwrap();
    let p4 = p(&env, 4);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p4, Amount::zero()).unwrap_err(), Error::MandateExhausted);
    set_mandate(&mut env, HUNTER, a, 9, MIN).unwrap();
    tick(&mut env, MIN + 1);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p4, Amount::zero()).unwrap_err(), Error::MandateExpired);
}

#[test]
fn commit_only_from_the_agent_wallet_once() {
    let mut env = with_programme();
    let token = env.agent_token;
    let p1 = commit_params(&env, 1, F);
    assert_eq!(call(&mut env, HUNTER, "commitReport", &p1, Amount::zero()).unwrap_err(), Error::NotAgentWallet);
    assert_eq!(call(&mut env, STRANGER, "commitReport", &p1, Amount::zero()).unwrap_err(), Error::NotAgentWallet);
    assert_eq!(call(&mut env, AGENT2, "commitReport", &p1, Amount::zero()).unwrap_err(), Error::NotAgentWallet);
    let res = call(&mut env, AGENT, "commitReport", &p1, Amount::zero()).expect("commit");
    println!("commitReport energy {}", res.energy_used.energy);
    assert!(matches!(events(&res)[0], Event::ReportCommitted { agent_wallet: AGENT, .. }));
    let r = report(&env, c(1));
    assert_eq!((r.status, r.agent_owner, r.agent_wallet, r.finding_key), (Status::Committed, HUNTER, AGENT, fkey(&salt(1), F)));
    assert_eq!(r.agent_uri.as_deref(), Some("https://example.test/card.json"));
    assert_eq!(call(&mut env, AGENT, "commitReport", &p1, Amount::zero()).unwrap_err(), Error::DuplicateCommitment);
    // The same commitment from another agent is still a duplicate: first commit wins.
    let token2 = env.agent2_token;
    let other = CommitParams { programme: P0, agent_token: token2, commitment: c(1), finding_key: h(b"k") };
    assert_eq!(call(&mut env, AGENT2, "commitReport", &other, Amount::zero()).unwrap_err(), Error::DuplicateCommitment);
    let wrong = CommitParams { programme: 5, agent_token: token, commitment: c(2), finding_key: h(b"k") };
    assert_eq!(call(&mut env, AGENT, "commitReport", &wrong, Amount::zero()).unwrap_err(), Error::UnknownProgramme);
    revoke(&mut env, token, HUNTER);
    let p3 = commit_params(&env, 3, F);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p3, Amount::zero()).unwrap_err(), Error::AgentRevoked);
    let unknown = CommitParams { programme: P0, agent_token: 999, commitment: c(4), finding_key: h(b"k") };
    assert_eq!(call(&mut env, AGENT, "commitReport", &unknown, Amount::zero()).unwrap_err(), Error::AgentNotFound);
}

#[test]
fn commit_refused_when_the_reserve_cannot_back_another_report() {
    let mut env = with_programme();
    let free = programme(&env, P0).reserve;
    let keep = BOND.micro_ccd + max_collateral().micro_ccd - 1;
    call(&mut env, PROG, "withdrawReserve", &WithdrawParams { programme: P0, amount: Amount::from_micro_ccd(free.micro_ccd - keep) }, Amount::zero()).unwrap();
    let p1 = commit_params(&env, 1, F);
    assert_eq!(call(&mut env, AGENT, "commitReport", &p1, Amount::zero()).unwrap_err(), Error::InsufficientReserve);
    call(&mut env, STRANGER, "topUp", &P0, Amount::from_micro_ccd(1)).unwrap();
    call(&mut env, AGENT, "commitReport", &p1, Amount::zero()).expect("backed now");
}

#[test]
fn record_stake_custodian_only_exact_and_once() {
    let mut env = with_programme();
    commit(&mut env, 1);
    commit(&mut env, 2);
    let s = |asset: &str, amount, t| RecordStakeParams { commitment: c(1), stake_tx: t, asset: asset.into(), amount };
    assert_eq!(call(&mut env, PROG, "recordStake", &s("EUDemo", STAKE, tx(1)), Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, CUSTODIAN, "recordStake", &s("CCD", STAKE, tx(1)), Amount::zero()).unwrap_err(), Error::WrongAsset);
    assert_eq!(call(&mut env, CUSTODIAN, "recordStake", &s("EUDemo", STAKE - 1, tx(1)), Amount::zero()).unwrap_err(), Error::WrongAmount);
    let res = call(&mut env, CUSTODIAN, "recordStake", &s("EUDemo", STAKE, tx(1)), Amount::zero()).expect("stake");
    match &events(&res)[0] {
        Event::StakeRecorded { triage_due, .. } => assert_eq!(triage_due.millis, env.chain.block_time().millis + 60 * MIN),
        e => panic!("{e:?}"),
    }
    assert_eq!(call(&mut env, CUSTODIAN, "recordStake", &s("EUDemo", STAKE, tx(9)), Amount::zero()).unwrap_err(), Error::WrongStatus);
    assert_eq!(
        call(&mut env, CUSTODIAN, "recordStake", &RecordStakeParams { commitment: c(2), stake_tx: tx(1), asset: "EUDemo".into(), amount: STAKE }, Amount::zero()).unwrap_err(),
        Error::TxAlreadyUsed
    );
    assert_eq!(
        call(&mut env, CUSTODIAN, "recordStake", &RecordStakeParams { commitment: c(9), stake_tx: tx(9), asset: "EUDemo".into(), amount: STAKE }, Amount::zero()).unwrap_err(),
        Error::UnknownReport
    );
}

#[test]
fn reading_a_report_locks_the_bond() {
    let mut env = with_programme();
    commit(&mut env, 1);
    let a = AckParams { commitment: c(1), ciphertext_hash: h(b"ct") };
    assert_eq!(call(&mut env, TRIAGE, "ackDelivery", &a, Amount::zero()).unwrap_err(), Error::WrongStatus);
    stake(&mut env, 1);
    assert_eq!(call(&mut env, STRANGER, "ackDelivery", &a, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, AGENT, "ackDelivery", &a, Amount::zero()).unwrap_err(), Error::Unauthorized);
    let res = call(&mut env, TRIAGE, "ackDelivery", &a, Amount::zero()).expect("triage acks");
    assert!(events(&res).contains(&Event::BondLocked { commitment: c(1), amount: BOND }));
    assert_eq!((report(&env, c(1)).bond_locked, programme(&env, P0).locked), (BOND, BOND));
    assert_eq!(call(&mut env, PROG, "ackDelivery", &a, Amount::zero()).unwrap_err(), Error::WrongStatus);
    commit(&mut env, 2);
    stake(&mut env, 2);
    call(&mut env, PROG, "ackDelivery", &AckParams { commitment: c(2), ciphertext_hash: h(b"ct") }, Amount::zero()).expect("owner acks");
    // A programme that cannot put up the bond cannot read.
    commit(&mut env, 3);
    stake(&mut env, 3);
    let free = programme(&env, P0).reserve;
    call(&mut env, PROG, "withdrawReserve", &WithdrawParams { programme: P0, amount: Amount::from_micro_ccd(free.micro_ccd - BOND.micro_ccd + 1) }, Amount::zero()).unwrap();
    assert_eq!(call(&mut env, TRIAGE, "ackDelivery", &AckParams { commitment: c(3), ciphertext_hash: h(b"ct") }, Amount::zero()).unwrap_err(), Error::InsufficientReserve);
}

// ------------------------------------------------------------------------------------------------
// verdicts and duplicates
// ------------------------------------------------------------------------------------------------

#[test]
fn verdict_requires_triage_wallet_delivery_window_and_reserve() {
    let mut env = with_programme();
    commit(&mut env, 1);
    stake(&mut env, 1);
    assert_eq!(verdict(&mut env, 1, VerdictInput::Junk).unwrap_err(), Error::NotDelivered);
    ack(&mut env, 1);
    let p = VerdictParams { commitment: c(1), verdict: VerdictInput::Junk, reasons_hash: h(b"r") };
    assert_eq!(call(&mut env, PROG, "postVerdict", &p, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, STRANGER, "postVerdict", &p, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(verdict(&mut env, 1, VerdictInput::Valid { severity: 9 }).unwrap_err(), Error::UnknownSeverity);
    tick(&mut env, 60 * MIN);
    let res = verdict(&mut env, 1, VerdictInput::Valid { severity: 3 }).expect("verdict at the deadline");
    println!("postVerdict energy {}", res.energy_used.energy);
    assert_eq!(report(&env, c(1)).verdict.unwrap().reserved_collateral, Amount::from_ccd(200));
    assert_eq!(verdict(&mut env, 1, VerdictInput::Junk).unwrap_err(), Error::WrongStatus);
    submitted(&mut env, 2);
    tick(&mut env, 60 * MIN + 1);
    assert_eq!(verdict(&mut env, 2, VerdictInput::Junk).unwrap_err(), Error::TooLate);

    // Junk locks nothing beyond the bond; a valid verdict needs its severity's collateral free.
    let mut env = with_programme();
    submitted(&mut env, 1);
    submitted(&mut env, 2);
    let free = programme(&env, P0).reserve;
    call(&mut env, PROG, "withdrawReserve", &WithdrawParams { programme: P0, amount: Amount::from_micro_ccd(free.micro_ccd - 60_000_000) }, Amount::zero()).unwrap();
    verdict(&mut env, 1, VerdictInput::Junk).expect("junk needs no collateral");
    assert_eq!(report(&env, c(1)).verdict.unwrap().reserved_collateral, Amount::zero());
    assert_eq!(verdict(&mut env, 2, VerdictInput::Valid { severity: 2 }).unwrap_err(), Error::InsufficientReserve);
    verdict(&mut env, 2, VerdictInput::Valid { severity: 1 }).expect("50 CCD fits");
    // A revoked triage agent cannot judge.
    call(&mut env, STRANGER, "topUp", &P0, RESERVE).unwrap();
    submitted_as(&mut env, 3, F);
    let triage = env.triage_token;
    revoke(&mut env, triage, PROG);
    assert_eq!(verdict(&mut env, 3, VerdictInput::Junk).unwrap_err(), Error::AgentRevoked);
}

#[test]
fn reserve_no_longer_runs_out_on_junk() {
    // v1 locked 225 CCD per verdict: a 1,000 CCD reserve stalled after four. v2 locks the 25 CCD bond.
    let mut env = with_programme();
    let token2 = env.agent2_token;
    set_mandate(&mut env, HUNTER2, token2, 40, 100 * MIN).unwrap();
    for n in 1..=30u8 {
        let p = CommitParams { programme: P0, agent_token: token2, commitment: c(n), finding_key: fkey(&salt(n), "oracle:x:y") };
        call(&mut env, AGENT2, "commitReport", &p, Amount::zero()).unwrap();
        stake(&mut env, n);
        ack(&mut env, n);
        verdict(&mut env, n, VerdictInput::Junk).unwrap();
    }
    assert_eq!(programme(&env, P0).locked, Amount::from_micro_ccd(30 * BOND.micro_ccd));
}

#[test]
fn duplicate_of_known_issue_needs_the_same_finding_and_an_earlier_root() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    submitted_as(&mut env, 2, "oracle:withdraw:attacker-profit");
    let (_root, s, issue, proof) = known_issues();
    let dup = |root_index, s, issue, finding: &str, report_salt, proof| VerdictInput::Duplicate { proof: DuplicateProof::KnownIssue { root_index, salt: s, issue_hash: issue, finding: finding.into(), report_salt, proof } };
    assert_eq!(verdict(&mut env, 1, dup(0, [0; 32], issue, F, salt(1), proof.clone())).unwrap_err(), Error::BadDuplicateProof);
    assert_eq!(verdict(&mut env, 1, dup(0, s, h(b"other"), F, salt(1), proof.clone())).unwrap_err(), Error::BadDuplicateProof);
    assert_eq!(verdict(&mut env, 1, dup(0, s, issue, F, salt(1), vec![proof[1], proof[0]])).unwrap_err(), Error::BadDuplicateProof);
    assert_eq!(verdict(&mut env, 1, dup(1, s, issue, F, salt(1), proof.clone())).unwrap_err(), Error::BadDuplicateProof);
    assert_eq!(verdict(&mut env, 1, dup(0, s, issue, F, salt(1), vec![proof[0]; MAX_PROOF_LEN + 1])).unwrap_err(), Error::BadDuplicateProof);
    // The wrong report salt, or a finding id the report did not commit to, does not open its key.
    assert_eq!(verdict(&mut env, 1, dup(0, s, issue, F, salt(7), proof.clone())).unwrap_err(), Error::BadFindingKey);
    // Report 2 found something else: the known issue cannot be stretched over it.
    assert_eq!(verdict(&mut env, 2, known_dup(2, F)).unwrap_err(), Error::BadFindingKey);
    assert_eq!(verdict(&mut env, 2, known_dup(2, "oracle:withdraw:attacker-profit")).unwrap_err(), Error::BadDuplicateProof);
    let res = verdict(&mut env, 1, known_dup(1, F)).expect("same finding as the known issue");
    println!("postVerdict (known-issue duplicate) energy {}", res.energy_used.energy);
    match report(&env, c(1)).verdict.unwrap().verdict {
        Verdict::Duplicate { of: DuplicateOf::KnownIssue { root_index: 0, leaf: l, finding_hash, .. } } => {
            assert_eq!(l, leaf(&s, &issue, F));
            assert_eq!(finding_hash, h(F.as_bytes()));
        }
        v => panic!("{v:?}"),
    }
    // A root anchored in the same block as the commit, or later, cannot support a duplicate.
    let (root2, ..) = known_issues();
    call(&mut env, PROG, "addKnownIssues", &KnownIssuesParams { programme: P0, root: root2 }, Amount::zero()).unwrap();
    submitted(&mut env, 3);
    let late = |i| VerdictInput::Duplicate { proof: DuplicateProof::KnownIssue { root_index: i, salt: s, issue_hash: issue, finding: F.into(), report_salt: salt(3), proof: proof.clone() } };
    assert_eq!(verdict(&mut env, 3, late(1)).unwrap_err(), Error::KnownIssueTooRecent);
}

#[test]
fn duplicate_of_earlier_report_needs_the_same_finding() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    tick(&mut env, 1000);
    commit(&mut env, 3); // committed earlier than report 2 but never staked
    tick(&mut env, 1000);
    submitted(&mut env, 2);
    tick(&mut env, 1000);
    submitted_as(&mut env, 4, "oracle:deposit:honest-exit");
    tick(&mut env, 1000);
    submitted(&mut env, 5);
    // The earlier report must be judged valid (or a duplicate) first.
    assert_eq!(verdict(&mut env, 2, earlier_dup(2, 1, F)).unwrap_err(), Error::BadDuplicateProof);
    verdict(&mut env, 1, VerdictInput::Valid { severity: 3 }).unwrap();
    assert_eq!(verdict(&mut env, 2, earlier_dup(2, 2, F)).unwrap_err(), Error::BadDuplicateProof);
    assert_eq!(verdict(&mut env, 2, earlier_dup(2, 3, F)).unwrap_err(), Error::BadDuplicateProof);
    assert_eq!(verdict(&mut env, 2, earlier_dup(2, 9, F)).unwrap_err(), Error::BadDuplicateProof);
    assert_eq!(verdict(&mut env, 2, earlier_dup(2, 1, "oracle:other:x")).unwrap_err(), Error::BadFindingKey);
    // Report 4 is a different finding from report 1: no duplicate, whatever the triage agent claims.
    assert_eq!(verdict(&mut env, 4, earlier_dup(4, 1, F)).unwrap_err(), Error::BadFindingKey);
    assert_eq!(verdict(&mut env, 4, earlier_dup(4, 1, "oracle:deposit:honest-exit")).unwrap_err(), Error::BadFindingKey);
    let res = verdict(&mut env, 2, earlier_dup(2, 1, F)).expect("same finding as the earlier report");
    assert!(matches!(events(&res)[0], Event::VerdictPosted { verdict: Verdict::Duplicate { of: DuplicateOf::EarlierReport { .. } }, .. }));
    // A junk earlier report does not make a later one a duplicate.
    verdict(&mut env, 4, VerdictInput::Junk).unwrap();
    commit_as(&mut env, 6, "oracle:deposit:honest-exit");
    stake(&mut env, 6);
    ack(&mut env, 6);
    assert_eq!(verdict(&mut env, 6, earlier_dup(6, 4, "oracle:deposit:honest-exit")).unwrap_err(), Error::BadDuplicateProof);
    // A chain of duplicates resolves to the first valid report through either.
    verdict(&mut env, 5, earlier_dup(5, 2, F)).expect("duplicate of a duplicate of the same finding");
}

// ------------------------------------------------------------------------------------------------
// finalisation, obligations and settlement
// ------------------------------------------------------------------------------------------------

#[test]
fn finalize_after_appeal_window_releases_bond_and_opens_obligations() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    submitted(&mut env, 2);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    verdict(&mut env, 2, VerdictInput::Valid { severity: 2 }).unwrap();
    tick(&mut env, 10 * MIN);
    assert_eq!(call(&mut env, STRANGER, "finalize", &c(1), Amount::zero()).unwrap_err(), Error::TooEarly);
    tick(&mut env, 1);
    let res = call(&mut env, STRANGER, "finalize", &c(1), Amount::zero()).expect("anyone finalizes");
    assert!(events(&res).contains(&Event::Finalized { commitment: c(1), verdict: Some(Verdict::Junk), reason: FinalReason::Unappealed, stake: StakeLeg::Forfeit, bounty: 0 }));
    call(&mut env, STRANGER, "finalize", &c(2), Amount::zero()).unwrap();
    assert_eq!(call(&mut env, STRANGER, "finalize", &c(2), Amount::zero()).unwrap_err(), Error::WrongStatus);
    let o = report(&env, c(2)).outcome.unwrap();
    assert_eq!(o.stake, StakeLeg::Refund);
    let b = o.bounty.unwrap();
    assert_eq!((b.severity, b.amount, b.collateral, b.asserted, b.lapsed), (2, 10_000_000, Amount::from_ccd(100), None, false));
    let p = programme(&env, P0);
    assert_eq!(p.locked, Amount::from_ccd(100));
    assert_eq!(p.reserve, Amount::from_micro_ccd(RESERVE.micro_ccd - 100_000_000));
    assert_eq!(mandate(&env, env.agent_token, P0).unwrap().open, 0);
}

#[test]
fn bounty_closes_only_by_the_payee() {
    let mut env = with_programme();
    final_valid(&mut env, 1, 1);
    submitted(&mut env, 2);
    verdict(&mut env, 2, VerdictInput::HonestMistake).unwrap();
    tick(&mut env, 10 * MIN + 1);
    call(&mut env, STRANGER, "finalize", &c(2), Amount::zero()).unwrap();

    assert_eq!(settle(&mut env, PROG, 1, Leg::Stake, tx(50)).unwrap_err(), Error::Unauthorized);
    assert_eq!(settle(&mut env, AGENT, 1, Leg::Stake, tx(50)).unwrap_err(), Error::Unauthorized);
    assert_eq!(settle(&mut env, CUSTODIAN, 1, Leg::Stake, tx(1)).unwrap_err(), Error::TxAlreadyUsed);
    settle(&mut env, CUSTODIAN, 1, Leg::Stake, tx(50)).expect("refund recorded");
    assert_eq!(settle(&mut env, CUSTODIAN, 1, Leg::Stake, tx(51)).unwrap_err(), Error::AlreadySettled);

    // The custodian holds stakes, not bounties: it cannot close one. Nor can the programme.
    assert_eq!(settle(&mut env, CUSTODIAN, 1, Leg::Bounty, tx(60)).unwrap_err(), Error::Unauthorized);
    assert_eq!(settle(&mut env, PROG, 1, Leg::Bounty, tx(60)).unwrap_err(), Error::Unauthorized);
    assert_eq!(settle(&mut env, AGENT, 2, Leg::Bounty, tx(60)).unwrap_err(), Error::NothingOwed);
    assert_eq!(settle(&mut env, AGENT, 1, Leg::Bounty, tx(50)).unwrap_err(), Error::TxAlreadyUsed);
    let res = settle(&mut env, AGENT, 1, Leg::Bounty, tx(60)).expect("payee confirms");
    assert!(events(&res).iter().any(|e| matches!(e, Event::BountySettled { attested_by: AGENT, .. })));
    assert_eq!(settle(&mut env, AGENT, 1, Leg::Bounty, tx(61)).unwrap_err(), Error::AlreadySettled);
    let p = programme(&env, P0);
    assert_eq!((p.locked, p.reserve), (Amount::zero(), RESERVE));
    eligible(&mut env, HUNTER, 100 * MIN).unwrap();
    tick(&mut env, 30 * MIN);
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).unwrap_err(), Error::AlreadySettled);
}

#[test]
fn asserted_payment_closes_after_an_undisputed_window() {
    let mut env = with_programme();
    final_valid(&mut env, 1, 2);
    let a = AssertParams { commitment: c(1), tx: tx(70) };
    assert_eq!(call(&mut env, STRANGER, "assertBountyPaid", &a, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, AGENT, "assertBountyPaid", &a, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, TRIAGE, "assertBountyPaid", &AssertParams { commitment: c(1), tx: tx(1) }, Amount::zero()).unwrap_err(), Error::TxAlreadyUsed);
    let res = call(&mut env, TRIAGE, "assertBountyPaid", &a, Amount::zero()).expect("the paying agent asserts");
    assert!(matches!(events(&res)[0], Event::BountyAsserted { by: TRIAGE, .. }));
    assert_eq!(call(&mut env, PROG, "assertBountyPaid", &a, Amount::zero()).unwrap_err(), Error::WrongStatus);
    // While an assertion is open, no collateral can be claimed.
    eligible(&mut env, HUNTER, 500 * MIN).unwrap();
    assert_eq!(call(&mut env, STRANGER, "settleAsserted", &c(1), Amount::zero()).unwrap_err(), Error::TooEarly);
    tick(&mut env, 30 * MIN + 1);
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).unwrap_err(), Error::Disputed);
    assert_eq!(call(&mut env, AGENT, "disputeBounty", &c(1), Amount::zero()).unwrap_err(), Error::TooLate);
    let res = call(&mut env, STRANGER, "settleAsserted", &c(1), Amount::zero()).expect("undisputed");
    assert!(events(&res).iter().any(|e| matches!(e, Event::BountySettled { attested_by: TRIAGE, .. })));
    assert_eq!(report(&env, c(1)).outcome.unwrap().bounty.unwrap().settled_tx, Some(tx(70)));
    assert_eq!(programme(&env, P0).locked, Amount::zero());
}

#[test]
fn disputed_payment_goes_to_the_arbiter() {
    let mut env = with_programme();
    final_valid(&mut env, 1, 2);
    final_valid(&mut env, 2, 1);
    for n in [1u8, 2] {
        call(&mut env, PROG, "assertBountyPaid", &AssertParams { commitment: c(n), tx: tx(70 + n) }, Amount::zero()).unwrap();
    }
    assert_eq!(call(&mut env, STRANGER, "disputeBounty", &c(1), Amount::zero()).unwrap_err(), Error::Unauthorized);
    call(&mut env, AGENT, "disputeBounty", &c(1), Amount::zero()).expect("payee disputes");
    assert_eq!(call(&mut env, HUNTER, "disputeBounty", &c(1), Amount::zero()).unwrap_err(), Error::Disputed);
    call(&mut env, HUNTER, "disputeBounty", &c(2), Amount::zero()).expect("owner disputes");
    tick(&mut env, 31 * MIN);
    assert_eq!(call(&mut env, STRANGER, "settleAsserted", &c(1), Amount::zero()).unwrap_err(), Error::Disputed);
    let d = |n, paid| DisputeDecision { commitment: c(n), paid, reasons_hash: h(b"d") };
    assert_eq!(call(&mut env, PROG, "resolveBountyDispute", &d(1, true), Amount::zero()).unwrap_err(), Error::Unauthorized);
    // Not paid: the assertion is struck, the bounty stays owed and its collateral is claimable.
    call(&mut env, ARBITER, "resolveBountyDispute", &d(1, false), Amount::zero()).unwrap();
    assert_eq!(report(&env, c(1)).outcome.unwrap().bounty.unwrap().asserted, None);
    eligible(&mut env, HUNTER, 500 * MIN).unwrap();
    tick(&mut env, 20 * MIN + 1);
    call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).expect("collateral after a false assertion");
    // Paid: the bounty closes with the asserted transaction.
    call(&mut env, ARBITER, "resolveBountyDispute", &d(2, true), Amount::zero()).unwrap();
    assert_eq!(report(&env, c(2)).outcome.unwrap().bounty.unwrap().settled_tx, Some(tx(72)));
    assert_eq!(programme(&env, P0).locked, Amount::zero());
}

// ------------------------------------------------------------------------------------------------
// appeals
// ------------------------------------------------------------------------------------------------

#[test]
fn appeal_only_by_agent_owner_with_exact_fee_in_window() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    assert_eq!(appeal(&mut env, 1).unwrap_err(), Error::WrongStatus);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    let a = AppealParams { commitment: c(1), evidence_hash: h(b"e") };
    assert_eq!(call(&mut env, AGENT, "appeal", &a, APPEAL_FEE).unwrap_err(), Error::NotAgentOwner);
    assert_eq!(call(&mut env, STRANGER, "appeal", &a, APPEAL_FEE).unwrap_err(), Error::NotAgentOwner);
    assert_eq!(call(&mut env, HUNTER, "appeal", &a, Amount::from_ccd(1)).unwrap_err(), Error::WrongAmount);
    tick(&mut env, 10 * MIN);
    let res = appeal(&mut env, 1).expect("appeal at the deadline");
    assert!(matches!(events(&res)[0], Event::Appealed { by: HUNTER, .. }));
    assert_eq!(appeal(&mut env, 1).unwrap_err(), Error::WrongStatus);
    let s: Solvency = view(&env, "solvency", &());
    assert_eq!(s.held_fees, APPEAL_FEE);
    // The appeal locked the largest collateral, so an overturn to any severity is backed.
    assert_eq!(report(&env, c(1)).verdict.unwrap().reserved_collateral, max_collateral());
    assert_eq!(programme(&env, P0).locked, Amount::from_micro_ccd(BOND.micro_ccd + max_collateral().micro_ccd));

    let mut env = with_programme();
    submitted(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    tick(&mut env, 10 * MIN + 1);
    assert_eq!(appeal(&mut env, 1).unwrap_err(), Error::TooLate);
}

#[test]
fn appeal_locks_what_the_reserve_has_and_an_overturn_pays_that_much() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    let free = programme(&env, P0).reserve;
    call(&mut env, PROG, "withdrawReserve", &WithdrawParams { programme: P0, amount: Amount::from_micro_ccd(free.micro_ccd - 30_000_000) }, Amount::zero()).unwrap();
    appeal(&mut env, 1).expect("an appeal is never refused for a short reserve");
    assert_eq!(report(&env, c(1)).verdict.unwrap().reserved_collateral, Amount::from_ccd(30));
    resolve(&mut env, 1, Decision::Overturn { verdict: ArbiterVerdict::Valid { severity: 3 } }).unwrap();
    let b = report(&env, c(1)).outcome.unwrap().bounty.unwrap();
    assert_eq!((b.amount, b.collateral), (20_000_000, Amount::from_ccd(30)));
}

#[test]
fn overturned_duplicate_pays_bond_to_agent_and_opens_bounty() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    verdict(&mut env, 1, known_dup(1, F)).unwrap();
    appeal(&mut env, 1).unwrap();
    let overturn = |severity| Decision::Overturn { verdict: ArbiterVerdict::Valid { severity } };
    assert_eq!(call(&mut env, PROG, "resolveAppeal", &ResolveParams { commitment: c(1), decision: overturn(3), reasons_hash: h(b"x") }, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, TRIAGE, "resolveAppeal", &ResolveParams { commitment: c(1), decision: overturn(3), reasons_hash: h(b"x") }, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(resolve(&mut env, 1, overturn(7)).unwrap_err(), Error::UnknownSeverity);
    let (agent0, hunter0, pool0) = (balance(&env, AGENT), balance(&env, HUNTER), balance(&env, POOL));
    let res = resolve(&mut env, 1, overturn(3)).expect("overturn");
    println!("resolveAppeal energy {}", res.energy_used.energy);
    assert!(events(&res).contains(&Event::BondAwarded { commitment: c(1), to: AGENT, amount: BOND }));
    assert_eq!(balance(&env, AGENT), agent0 + BOND.micro_ccd);
    assert_eq!(balance(&env, HUNTER), hunter0 + APPEAL_FEE.micro_ccd);
    assert_eq!(balance(&env, POOL), pool0);
    let r = report(&env, c(1));
    let o = r.outcome.unwrap();
    assert_eq!((r.status, o.reason, o.stake, o.verdict), (Status::Final, FinalReason::AppealOverturned, StakeLeg::Refund, Some(Verdict::Valid { severity: 3 })));
    assert_eq!(o.bounty.unwrap().collateral, Amount::from_ccd(200));
    let p = programme(&env, P0);
    assert_eq!(p.locked, Amount::from_ccd(200));
    assert_eq!(p.reserve, Amount::from_micro_ccd(RESERVE.micro_ccd - BOND.micro_ccd - 200_000_000));
}

#[test]
fn upheld_appeal_sends_fee_to_pool_and_releases_bond_and_collateral() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    appeal(&mut env, 1).unwrap();
    let pool0 = balance(&env, POOL);
    let res = resolve(&mut env, 1, Decision::Uphold).expect("uphold");
    assert!(events(&res).contains(&Event::Finalized { commitment: c(1), verdict: Some(Verdict::Junk), reason: FinalReason::AppealUpheld, stake: StakeLeg::Forfeit, bounty: 0 }));
    assert_eq!(balance(&env, POOL), pool0 + APPEAL_FEE.micro_ccd);
    let p = programme(&env, P0);
    assert_eq!((p.reserve, p.locked), (RESERVE, Amount::zero()));
    assert_eq!(resolve(&mut env, 1, Decision::Uphold).unwrap_err(), Error::WrongStatus);
}

#[test]
fn arbiter_may_only_overturn_to_something_better_for_the_hunter() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Valid { severity: 2 }).unwrap();
    appeal(&mut env, 1).unwrap();
    assert_eq!(resolve(&mut env, 1, Decision::Overturn { verdict: ArbiterVerdict::HonestMistake }).unwrap_err(), Error::NotBetterForHunter);
    assert_eq!(resolve(&mut env, 1, Decision::Overturn { verdict: ArbiterVerdict::Valid { severity: 2 } }).unwrap_err(), Error::NotBetterForHunter);
    assert_eq!(resolve(&mut env, 1, Decision::Overturn { verdict: ArbiterVerdict::Valid { severity: 1 } }).unwrap_err(), Error::NotBetterForHunter);
    resolve(&mut env, 1, Decision::Overturn { verdict: ArbiterVerdict::Valid { severity: 3 } }).expect("severity raised");
    assert_eq!(report(&env, c(1)).outcome.unwrap().bounty.unwrap().collateral, Amount::from_ccd(200));

    let mut env = with_programme();
    submitted(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    appeal(&mut env, 1).unwrap();
    resolve(&mut env, 1, Decision::Overturn { verdict: ArbiterVerdict::HonestMistake }).expect("junk to honest mistake");
    assert_eq!(report(&env, c(1)).outcome.unwrap().stake, StakeLeg::Refund);
    assert_eq!(programme(&env, P0).locked, Amount::zero());
}

#[test]
fn silent_arbiter_costs_the_programme_its_bond() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    verdict(&mut env, 1, VerdictInput::Junk).unwrap();
    appeal(&mut env, 1).unwrap();
    tick(&mut env, 30 * MIN);
    assert_eq!(call(&mut env, STRANGER, "expireAppeal", &c(1), Amount::zero()).unwrap_err(), Error::TooEarly);
    tick(&mut env, 1);
    assert_eq!(resolve(&mut env, 1, Decision::Uphold).unwrap_err(), Error::TooLate);
    let (hunter0, agent0) = (balance(&env, HUNTER), balance(&env, AGENT));
    let res = call(&mut env, STRANGER, "expireAppeal", &c(1), Amount::zero()).expect("anyone expires");
    let evs = events(&res);
    assert!(evs.contains(&Event::BondAwarded { commitment: c(1), to: AGENT, amount: BOND }));
    assert!(evs.contains(&Event::Finalized { commitment: c(1), verdict: Some(Verdict::Junk), reason: FinalReason::AppealExpired, stake: StakeLeg::Forfeit, bounty: 0 }));
    assert_eq!(balance(&env, HUNTER), hunter0 + APPEAL_FEE.micro_ccd);
    assert_eq!(balance(&env, AGENT), agent0 + BOND.micro_ccd);
    let p = programme(&env, P0);
    assert_eq!((p.reserve, p.locked, p.arbiter_lapses), (Amount::from_micro_ccd(RESERVE.micro_ccd - BOND.micro_ccd), Amount::zero(), 1));
    assert_eq!(call(&mut env, STRANGER, "expireAppeal", &c(1), Amount::zero()).unwrap_err(), Error::WrongStatus);
}

// ------------------------------------------------------------------------------------------------
// triage expiry and declines
// ------------------------------------------------------------------------------------------------

#[test]
fn expired_triage_refunds_stake_and_pays_the_bond_if_the_programme_read_it() {
    let mut env = with_programme();
    commit(&mut env, 1);
    assert_eq!(call(&mut env, STRANGER, "expireTriage", &c(1), Amount::zero()).unwrap_err(), Error::WrongStatus);
    stake(&mut env, 1);
    submitted(&mut env, 2);
    tick(&mut env, 60 * MIN);
    assert_eq!(call(&mut env, STRANGER, "expireTriage", &c(1), Amount::zero()).unwrap_err(), Error::TooEarly);
    tick(&mut env, 1);
    // Never read: the stake comes back and the programme's record shows the miss.
    call(&mut env, STRANGER, "expireTriage", &c(1), Amount::zero()).expect("expire");
    let o = report(&env, c(1)).outcome.unwrap();
    assert_eq!((o.verdict, o.reason, o.stake), (None, FinalReason::TriageExpired, StakeLeg::Refund));
    // Read and never judged: the bond goes to the agent too.
    let agent0 = balance(&env, AGENT);
    let res = call(&mut env, STRANGER, "expireTriage", &c(2), Amount::zero()).expect("expire read report");
    assert!(events(&res).contains(&Event::BondAwarded { commitment: c(2), to: AGENT, amount: BOND }));
    assert_eq!(balance(&env, AGENT), agent0 + BOND.micro_ccd);
    let p = programme(&env, P0);
    assert_eq!((p.missed_triage, p.locked), (2, Amount::zero()));
    assert_eq!(mandate(&env, env.agent_token, P0).unwrap().open, 0);
    settle(&mut env, CUSTODIAN, 1, Leg::Stake, tx(70)).expect("refund recorded");
    assert_eq!(call(&mut env, STRANGER, "expireTriage", &c(1), Amount::zero()).unwrap_err(), Error::WrongStatus);
}

#[test]
fn decline_only_when_the_agent_changed_in_the_registry() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    let d = DeclineParams { commitment: c(1), reasons_hash: h(b"why") };
    assert_eq!(call(&mut env, STRANGER, "declineReport", &d, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(call(&mut env, TRIAGE, "declineReport", &d, Amount::zero()).unwrap_err(), Error::AgentUnchanged);
    let token = env.agent_token;
    revoke(&mut env, token, HUNTER);
    let res = call(&mut env, TRIAGE, "declineReport", &d, Amount::zero()).expect("agent revoked");
    assert!(events(&res).contains(&Event::Finalized { commitment: c(1), verdict: None, reason: FinalReason::Declined, stake: StakeLeg::Refund, bounty: 0 }));
    let p = programme(&env, P0);
    assert_eq!((p.declined, p.missed_triage, p.locked, p.reserve), (1, 0, Amount::zero(), RESERVE));
    assert_eq!(call(&mut env, TRIAGE, "declineReport", &d, Amount::zero()).unwrap_err(), Error::WrongStatus);
    settle(&mut env, CUSTODIAN, 1, Leg::Stake, tx(70)).expect("refund");
}

// ------------------------------------------------------------------------------------------------
// eligibility, collateral and lapse
// ------------------------------------------------------------------------------------------------

#[test]
fn record_eligibility_custodian_only_and_in_future() {
    let mut env = with_programme();
    assert_eq!(call(&mut env, PROG, "recordEligibility", &EligibilityParams {
        programme: P0, account: HUNTER, request_anchor: h(b"a"), audit_anchor: h(b"b"),
        expires_at: concordium_std::Timestamp::from_timestamp_millis(T0 + 100 * MIN),
    }, Amount::zero()).unwrap_err(), Error::Unauthorized);
    assert_eq!(eligible(&mut env, HUNTER, 0).unwrap_err(), Error::TooLate);
    eligible(&mut env, HUNTER, MIN).expect("recorded");
    let e: Option<Eligibility> = view(&env, "eligibility", &(P0, HUNTER));
    assert_eq!(e.unwrap().audit_anchor, h(b"audit"));
    let none: Option<Eligibility> = view(&env, "eligibility", &(P0, STRANGER));
    assert!(none.is_none());
}

#[test]
fn unpaid_valid_report_pays_collateral_after_deadline_to_eligible_owner() {
    let mut env = with_programme();
    final_valid(&mut env, 1, 2);
    tick(&mut env, 25 * MIN);
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).unwrap_err(), Error::NotEligible);
    eligible(&mut env, HUNTER, 200 * MIN).unwrap();
    tick(&mut env, 20 * MIN);
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).unwrap_err(), Error::TooEarly);
    tick(&mut env, 1);
    let agent0 = balance(&env, AGENT);
    let res = call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).expect("collateral paid");
    assert!(events(&res).contains(&Event::CollateralClaimed { commitment: c(1), to: AGENT, amount: Amount::from_ccd(100) }));
    assert_eq!(balance(&env, AGENT), agent0 + 100_000_000);
    let p = programme(&env, P0);
    assert_eq!((p.defaults, p.locked), (1, Amount::zero()));
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).unwrap_err(), Error::AlreadySettled);
    assert_eq!(settle(&mut env, AGENT, 1, Leg::Bounty, tx(80)).unwrap_err(), Error::AlreadySettled);
}

#[test]
fn collateral_needs_unexpired_eligibility_and_a_bounty() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    submitted(&mut env, 2);
    verdict(&mut env, 1, VerdictInput::Valid { severity: 1 }).unwrap();
    verdict(&mut env, 2, VerdictInput::HonestMistake).unwrap();
    eligible(&mut env, HUNTER, 15 * MIN).unwrap();
    tick(&mut env, 10 * MIN + 1);
    call(&mut env, STRANGER, "finalize", &c(1), Amount::zero()).unwrap();
    call(&mut env, STRANGER, "finalize", &c(2), Amount::zero()).unwrap();
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(2), Amount::zero()).unwrap_err(), Error::NothingOwed);
    tick(&mut env, 30 * MIN);
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).unwrap_err(), Error::NotEligible);
}

#[test]
fn bounty_lapses_without_an_eligibility_proof_and_frees_the_collateral() {
    let mut env = with_programme();
    submitted(&mut env, 1);
    submitted(&mut env, 2);
    verdict(&mut env, 1, VerdictInput::Valid { severity: 3 }).unwrap();
    verdict(&mut env, 2, VerdictInput::Valid { severity: 1 }).unwrap();
    tick(&mut env, 10 * MIN + 1);
    call(&mut env, STRANGER, "finalize", &c(1), Amount::zero()).unwrap();
    call(&mut env, STRANGER, "finalize", &c(2), Amount::zero()).unwrap();
    // Payout (20 min) plus claim (40 min) from the final verdict.
    tick(&mut env, 60 * MIN);
    assert_eq!(call(&mut env, STRANGER, "releaseCollateral", &c(1), Amount::zero()).unwrap_err(), Error::TooEarly);
    eligible(&mut env, HUNTER2, 100 * MIN).unwrap(); // someone else's proof does not count
    tick(&mut env, 1);
    let res = call(&mut env, STRANGER, "releaseCollateral", &c(1), Amount::zero()).expect("lapsed");
    assert!(events(&res).contains(&Event::BountyLapsed { commitment: c(1), released: Amount::from_ccd(200) }));
    assert!(report(&env, c(1)).outcome.unwrap().bounty.unwrap().lapsed);
    assert_eq!(call(&mut env, STRANGER, "claimCollateral", &c(1), Amount::zero()).unwrap_err(), Error::AlreadySettled);
    assert_eq!(settle(&mut env, AGENT, 1, Leg::Bounty, tx(80)).unwrap_err(), Error::AlreadySettled);
    assert_eq!(programme(&env, P0).locked, Amount::from_ccd(50));
    // A proof made before the deadline keeps the bounty owed, even if released late.
    let mut env = with_programme();
    final_valid(&mut env, 1, 2);
    eligible(&mut env, HUNTER, 500 * MIN).unwrap();
    tick(&mut env, 61 * MIN);
    assert_eq!(call(&mut env, STRANGER, "releaseCollateral", &c(1), Amount::zero()).unwrap_err(), Error::NotLapsed);
}

// ------------------------------------------------------------------------------------------------
// the demo story, end to end
// ------------------------------------------------------------------------------------------------

#[test]
fn demo_story_junk_forfeits_wrongful_duplicate_overturned_valid_paid() {
    let mut env = with_programme();
    // The hunter's finding (report 1) and the junk agent's report (report 2, from the second agent).
    submitted(&mut env, 1);
    let token2 = env.agent2_token;
    call(&mut env, AGENT2, "commitReport", &CommitParams { programme: P0, agent_token: token2, commitment: c(2), finding_key: fkey(&salt(2), "oracle:claim:attacker-profit") }, Amount::zero()).unwrap();
    stake(&mut env, 2);
    ack(&mut env, 2);
    verdict(&mut env, 2, VerdictInput::Junk).unwrap();
    verdict(&mut env, 1, known_dup(1, F)).unwrap();
    appeal(&mut env, 1).unwrap();
    resolve(&mut env, 1, Decision::Overturn { verdict: ArbiterVerdict::Valid { severity: 3 } }).unwrap();
    tick(&mut env, 10 * MIN + 1);
    call(&mut env, STRANGER, "finalize", &c(2), Amount::zero()).unwrap();
    assert_eq!(report(&env, c(2)).outcome.unwrap().stake, StakeLeg::Forfeit);
    settle(&mut env, CUSTODIAN, 2, Leg::Stake, tx(90)).unwrap();
    settle(&mut env, CUSTODIAN, 1, Leg::Stake, tx(91)).unwrap();
    eligible(&mut env, HUNTER, 100 * MIN).unwrap();
    settle(&mut env, AGENT, 1, Leg::Bounty, tx(92)).unwrap();
    let p = programme(&env, P0);
    assert_eq!(p.locked, Amount::zero());
    assert_eq!(p.reserve, Amount::from_micro_ccd(RESERVE.micro_ccd - BOND.micro_ccd));
    assert_eq!((p.defaults, p.missed_triage, p.arbiter_lapses), (0, 0, 0));
}

/// The same vectors are asserted in scripts/verify/unit.test.ts, so the agents' TypeScript and the contract agree
/// byte for byte on the finding key and the v2 known-issue leaf.
#[test]
fn finding_key_and_leaf_match_the_typescript_vectors() {
    let key = fkey(&[7u8; 32], "oracle:claim");
    assert_eq!(hex(&key.0), "87d1b0015b4870050b1a259837ae826a98ca4cd3c1f4395df84020ee432d7b48");
    let l = leaf(&[3u8; 32], &HashSha2256([4u8; 32]), "oracle:claim");
    assert_eq!(hex(&l.0), "21110f8d170ec16d411857c4a583eb05db9b9b46e308c0a3699909eb9afeff6e");
    // The contract's own hashing of these values is exercised by every duplicate test above, which posts
    // verdicts whose keys and leaves were computed with these helpers.
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
