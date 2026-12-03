//! Sworn: a reporting rail where both sides of a security report answer for their decisions.
//!
//! The contract is the public state machine for bug bounty programmes, reports, bonded verdicts,
//! appeals, payout obligations and collateral. It holds CCD only: each programme's reserve, from which
//! verdict bonds and bounty collateral are locked, and appeal fees while an appeal is open.
//! Stablecoin stakes and bounties move outside the contract (contracts cannot hold protocol-level
//! tokens); the contract records each one as an obligation that a single settlement closes.
//!
//! Roles:
//! - programme owner: creates the programme, funds its reserve, anchors known-issue roots;
//! - triage agent: a CIS-8004 agent owned by the programme owner; its registry wallet acknowledges
//!   deliveries, posts verdicts and may assert bounty payments;
//! - hunting agent: a CIS-8004 agent; its registry wallet commits reports, within a mandate its owner
//!   signed on chain;
//! - agent owner: the human (or company) owning the hunting agent in the registry; sets the agent's
//!   mandate per programme and is the only one who appeals;
//! - arbiter: named in the programme, accepts the appointment on chain before the programme opens,
//!   resolves appeals and bounty disputes;
//! - custodian: Sworn's operator account; holds stablecoin stakes, records and settles them, and records
//!   eligibility proofs it verified. It cannot close a bounty;
//! - pool: neutral account that receives forfeited stakes and the fees of failed appeals;
//! - admin: may pause new business, wind the contract down, and rotate the custodian, pool and admin
//!   behind a published delay. It cannot move funds or change any report.
//!
//! Version 2 changes against v1 (instance <13215,0>): the bond is at risk from the moment the programme
//! reads a report; a verdict locks only what it can cost; an appeal locks the rest; a silent arbiter pays
//! the bond to the hunter; unclaimed collateral is released after an eligibility deadline; bounties close
//! only by the payee or by an undisputed assertion; duplicates are tied to a finding key fixed at commit
//! time; a report whose agent changed in the registry can be declined without penalty.
#![no_std]

use concordium_cis2::TokenIdVec;
use concordium_std::*;

/// Domain tag of the first-discovery commitment (computed off chain, see `packages/chain/src/commitment.ts`).
pub const COMMIT_DOMAIN: &[u8] = b"sworn/v1/commit";
/// Domain tag of a known-issue leaf:
/// `SHA-256(KNOWN_ISSUE_DOMAIN || salt || issue_hash || SHA-256(finding id))`.
pub const KNOWN_ISSUE_DOMAIN: &[u8] = b"sworn/v2/known-issue";
/// Domain tag of a report's finding key: `SHA-256(FINDING_DOMAIN || report salt || finding id)`.
pub const FINDING_DOMAIN: &[u8] = b"sworn/v2/finding";
/// Prefix of an inner Merkle node: `SHA-256(0x01 || min(a, b) || max(a, b))`.
pub const MERKLE_NODE_PREFIX: u8 = 0x01;

pub const MAX_REWARDS: usize = 8;
pub const MAX_KNOWN_ROOTS: usize = 32;
pub const MAX_PROOF_LEN: usize = 16;
pub const MAX_ASSET_LEN: usize = 32;
pub const MAX_URI_LEN: usize = 200;
pub const MAX_FINDING_LEN: usize = 200;

// ---------------------------------------------------------------------------------------------
// Registry layout (CIS-8004 `agentOf`), field for field as in the registry's embedded schema
// (module 0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb).
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct AgentInfo {
    pub token_id: TokenIdVec,
    pub owner_account: AccountAddress,
    pub agent_uri: Option<String>,
    pub metadata_hash: Option<[u8; 32]>,
    pub external_reference: Option<ExternalReference>,
    pub agent_wallet: Option<AccountAddress>,
    pub status: AgentStatus,
    pub registered_at: Timestamp,
    pub revoked_at: Option<Timestamp>,
    pub revocation_reason: Option<String>,
    pub on_chain_metadata: Vec<MetadataEntry>,
}

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct ExternalReference {
    pub contract_address: ContractAddress,
    pub kind: ExternalReferenceKind,
}

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub enum ExternalReferenceKind {
    Cis8 { namespace: String, key_type: String, public_key: Vec<u8> },
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum AgentStatus {
    Active,
    Revoked,
}

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct MetadataEntry {
    pub key: String,
    pub value: Vec<u8>,
}

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

/// Bounty and collateral for one severity. `bounty` is in the programme's asset (atomic units, paid
/// outside the contract); `collateral` is CCD locked in the contract while the bounty is unpaid.
#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Reward {
    pub severity: u8,
    pub bounty: u64,
    pub collateral: Amount,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Windows {
    /// From the recorded stake to the latest verdict.
    pub triage: Duration,
    /// From the verdict to the latest appeal.
    pub appeal: Duration,
    /// From the appeal to the arbiter's latest decision.
    pub resolution: Duration,
    /// From the final valid verdict (or the later eligibility proof) to the latest bounty payment.
    pub payout: Duration,
    /// After the payout window: the time the owner has to prove eligibility before the bounty lapses and
    /// its collateral goes back to the reserve.
    pub claim: Duration,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct KnownRoot {
    pub root: HashSha2256,
    pub anchored_at: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct Programme {
    pub owner: AccountAddress,
    pub triage_agent: u64,
    pub arbiter: AccountAddress,
    /// SHA-256 of the canonical terms document published at `terms_uri`.
    pub terms_hash: HashSha2256,
    pub terms_uri: String,
    /// "CCD" or a protocol-level token id such as "EUDemo".
    pub asset: String,
    /// Stake per report, in `asset` atomic units.
    pub stake: u64,
    pub rewards: Vec<Reward>,
    pub bond: Amount,
    pub appeal_fee: Amount,
    pub windows: Windows,
    pub known_roots: Vec<KnownRoot>,
    /// Free CCD.
    pub reserve: Amount,
    /// CCD locked behind open verdicts and unpaid bounties.
    pub locked: Amount,
    pub created_at: Timestamp,
    /// The arbiter accepted the appointment on chain; no report can be committed before.
    pub arbiter_accepted: bool,
    /// Reports whose triage window passed without a verdict.
    pub missed_triage: u32,
    /// Valid reports whose bounty went unpaid and were paid from collateral.
    pub defaults: u32,
    /// Appeals whose resolution window passed without a decision.
    pub arbiter_lapses: u32,
    /// Reports declined because their agent changed in the registry after the commitment.
    pub declined: u32,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Committed,
    Staked,
    Judged,
    Appealed,
    Final,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum DuplicateOf {
    /// A known issue, revealed: its leaf is under `known_roots[root_index]`, anchored strictly before the
    /// report's commit time, and the issue's finding id opens the report's finding key.
    KnownIssue { root_index: u32, salt: [u8; 32], issue_hash: HashSha2256, leaf: HashSha2256, finding_hash: HashSha2256 },
    /// An earlier staked report in the same programme whose finding key opens to the same finding id.
    EarlierReport { commitment: HashSha2256, finding_hash: HashSha2256 },
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Valid { severity: u8 },
    Duplicate { of: DuplicateOf },
    Junk,
    HonestMistake,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Delivery {
    pub ciphertext_hash: HashSha2256,
    pub acked_at: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct VerdictRecord {
    pub verdict: Verdict,
    pub reasons_hash: HashSha2256,
    pub posted_at: Timestamp,
    pub bond: Amount,
    /// Collateral locked for the bounty this verdict can cost: a valid verdict's severity at posting, and on
    /// appeal topped up towards the largest collateral in the reward table, as far as the reserve allows.
    pub reserved_collateral: Amount,
    pub appeal_due: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct AppealRecord {
    pub by: AccountAddress,
    pub fee: Amount,
    pub evidence_hash: HashSha2256,
    pub filed_at: Timestamp,
    pub resolution_due: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum StakeLeg {
    /// The custodian returns the stake to the agent wallet.
    Refund,
    /// The custodian sends the stake to the pool.
    Forfeit,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum FinalReason {
    Unappealed,
    AppealUpheld,
    AppealOverturned,
    AppealExpired,
    TriageExpired,
    /// The triage agent declined the report because the reporting agent changed in the registry.
    Declined,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounty {
    pub severity: u8,
    pub amount: u64,
    pub collateral: Amount,
    /// The payout window runs from the later of this time and the owner's eligibility proof.
    pub window_start: Timestamp,
    pub settled_tx: Option<HashSha2256>,
    pub collateral_paid: bool,
    /// A payment the programme asserted; it closes the bounty once its dispute window passes undisputed.
    pub asserted: Option<Assertion>,
    /// No eligibility proof arrived before the claim deadline; the collateral went back to the reserve.
    pub lapsed: bool,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Assertion {
    pub tx: HashSha2256,
    pub by: AccountAddress,
    pub at: Timestamp,
    pub dispute_due: Timestamp,
    pub disputed: bool,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Outcome {
    /// None when the triage window passed without a verdict.
    pub verdict: Option<Verdict>,
    pub reason: FinalReason,
    pub stake: StakeLeg,
    pub stake_settled_tx: Option<HashSha2256>,
    pub bounty: Option<Bounty>,
    pub finalized_at: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct Report {
    pub programme: u64,
    pub agent_token: u64,
    pub agent_wallet: AccountAddress,
    pub agent_owner: AccountAddress,
    /// The registry card the agent had at commit time (URI and metadata hash).
    pub agent_uri: Option<String>,
    pub agent_metadata: Option<[u8; 32]>,
    /// `SHA-256(FINDING_DOMAIN || salt || finding id)`: fixes at commit time which finding the report is.
    pub finding_key: HashSha2256,
    pub committed_at: Timestamp,
    pub status: Status,
    pub stake_tx: Option<HashSha2256>,
    pub triage_due: Option<Timestamp>,
    pub delivery: Option<Delivery>,
    /// The bond locked when the programme acknowledged delivery.
    pub bond_locked: Amount,
    pub verdict: Option<VerdictRecord>,
    pub appeal: Option<AppealRecord>,
    pub outcome: Option<Outcome>,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Eligibility {
    /// Transaction hash of the Verify and Access request anchor.
    pub request_anchor: HashSha2256,
    /// Transaction hash of the Verify and Access audit anchor.
    pub audit_anchor: HashSha2256,
    pub verified_at: Timestamp,
    pub expires_at: Timestamp,
}

/// An agent owner's signed consent for one agent in one programme, under the terms anchored at the time:
/// at most `max_open` staked reports open at once, until `expires_at`. A report takes a slot when its stake is
/// recorded and gives it back when it is final, so a commitment never staked holds nothing.
#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Mandate {
    pub owner: AccountAddress,
    pub terms_hash: HashSha2256,
    pub max_open: u32,
    pub open: u32,
    pub expires_at: Timestamp,
    pub set_at: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Roles {
    pub custodian: AccountAddress,
    pub pool: AccountAddress,
    pub admin: AccountAddress,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub struct PendingRoles {
    pub roles: Roles,
    pub effective_at: Timestamp,
}

#[derive(Serial, DeserialWithState)]
#[concordium(state_parameter = "S")]
pub struct State<S: HasStateApi = StateApi> {
    registry: ContractAddress,
    custodian: AccountAddress,
    pool: AccountAddress,
    admin: AccountAddress,
    paused: bool,
    closing: bool,
    rotation_delay: Duration,
    pending_roles: Option<PendingRoles>,
    first_programme: u64,
    next_programme: u64,
    mandates: StateMap<(u64, u64), Mandate, S>,
    programmes: StateMap<u64, Programme, S>,
    reports: StateMap<HashSha2256, Report, S>,
    /// Every stake and settlement transaction hash ever accepted, so none closes two obligations.
    used_txs: StateSet<HashSha2256, S>,
    eligibility: StateMap<(u64, AccountAddress), Eligibility, S>,
    total_reserve: Amount,
    total_locked: Amount,
    held_fees: Amount,
}

// ---------------------------------------------------------------------------------------------
// Parameters, events, errors
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, SchemaType, Debug)]
pub struct InitParams {
    pub registry: ContractAddress,
    pub custodian: AccountAddress,
    pub pool: AccountAddress,
    pub admin: AccountAddress,
    /// Programme ids start here, so ids never repeat across contract versions.
    pub first_programme: u64,
    /// Delay between proposing and applying a change of custodian, pool or admin.
    pub rotation_delay: Duration,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct CreateProgrammeParams {
    pub triage_agent: u64,
    pub arbiter: AccountAddress,
    pub terms_hash: HashSha2256,
    pub terms_uri: String,
    pub asset: String,
    pub stake: u64,
    pub rewards: Vec<Reward>,
    pub bond: Amount,
    pub appeal_fee: Amount,
    pub windows: Windows,
    pub known_issue_root: Option<HashSha2256>,
}

#[derive(Serialize, SchemaType, Debug)]
pub struct WithdrawParams {
    pub programme: u64,
    pub amount: Amount,
}

#[derive(Serialize, SchemaType, Debug)]
pub struct KnownIssuesParams {
    pub programme: u64,
    pub root: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct CommitParams {
    pub programme: u64,
    pub agent_token: u64,
    pub commitment: HashSha2256,
    pub finding_key: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct MandateParams {
    pub agent_token: u64,
    pub programme: u64,
    pub max_open: u32,
    pub expires_at: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct DeclineParams {
    pub commitment: HashSha2256,
    pub reasons_hash: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct AssertParams {
    pub commitment: HashSha2256,
    pub tx: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct DisputeDecision {
    pub commitment: HashSha2256,
    /// True: the asserted payment did reach the payee and closes the bounty.
    pub paid: bool,
    pub reasons_hash: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct RecordStakeParams {
    pub commitment: HashSha2256,
    pub stake_tx: HashSha2256,
    pub asset: String,
    pub amount: u64,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct AckParams {
    pub commitment: HashSha2256,
    pub ciphertext_hash: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub enum DuplicateProof {
    /// `finding` is the known issue's finding id; `report_salt` opens the report's finding key with it.
    KnownIssue { root_index: u32, salt: [u8; 32], issue_hash: HashSha2256, finding: String, report_salt: [u8; 32], proof: Vec<HashSha2256> },
    /// Both reports' salts open their finding keys to the same finding id.
    EarlierReport { commitment: HashSha2256, finding: String, report_salt: [u8; 32], earlier_salt: [u8; 32] },
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub enum VerdictInput {
    Valid { severity: u8 },
    Duplicate { proof: DuplicateProof },
    Junk,
    HonestMistake,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct VerdictParams {
    pub commitment: HashSha2256,
    pub verdict: VerdictInput,
    pub reasons_hash: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct AppealParams {
    pub commitment: HashSha2256,
    pub evidence_hash: HashSha2256,
}

/// What an arbiter may award when overturning: only a verdict strictly better for the hunter.
#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArbiterVerdict {
    Valid { severity: u8 },
    HonestMistake,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Uphold,
    Overturn { verdict: ArbiterVerdict },
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct ResolveParams {
    pub commitment: HashSha2256,
    pub decision: Decision,
    pub reasons_hash: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Leg {
    Stake,
    Bounty,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct SettleParams {
    pub commitment: HashSha2256,
    pub leg: Leg,
    pub tx: HashSha2256,
}

#[derive(Serialize, SchemaType, Clone, Debug)]
pub struct EligibilityParams {
    pub programme: u64,
    pub account: AccountAddress,
    pub request_anchor: HashSha2256,
    pub audit_anchor: HashSha2256,
    pub expires_at: Timestamp,
}

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct ConfigView {
    pub registry: ContractAddress,
    pub custodian: AccountAddress,
    pub pool: AccountAddress,
    pub admin: AccountAddress,
    pub paused: bool,
    pub closing: bool,
    pub rotation_delay: Duration,
    pub pending_roles: Option<PendingRoles>,
    pub first_programme: u64,
    pub next_programme: u64,
}

#[derive(Serialize, SchemaType, Clone, Debug, PartialEq, Eq)]
pub struct Solvency {
    pub balance: Amount,
    pub total_reserve: Amount,
    pub total_locked: Amount,
    pub held_fees: Amount,
}

#[derive(Serialize, SchemaType, Debug, PartialEq, Eq)]
pub enum Event {
    ProgrammeCreated { programme: u64, owner: AccountAddress, triage_agent: u64, arbiter: AccountAddress, terms_hash: HashSha2256 },
    ReserveChanged { programme: u64, reserve: Amount, locked: Amount },
    KnownIssuesAnchored { programme: u64, index: u32, root: HashSha2256, anchored_at: Timestamp },
    ReportCommitted { commitment: HashSha2256, programme: u64, agent_token: u64, agent_wallet: AccountAddress, finding_key: HashSha2256, committed_at: Timestamp },
    StakeRecorded { commitment: HashSha2256, stake_tx: HashSha2256, amount: u64, triage_due: Timestamp },
    DeliveryAcked { commitment: HashSha2256, ciphertext_hash: HashSha2256 },
    VerdictPosted { commitment: HashSha2256, verdict: Verdict, reasons_hash: HashSha2256, bond: Amount, appeal_due: Timestamp },
    Appealed { commitment: HashSha2256, by: AccountAddress, fee: Amount, evidence_hash: HashSha2256, resolution_due: Timestamp },
    AppealResolved { commitment: HashSha2256, decision: Decision, reasons_hash: HashSha2256 },
    BondAwarded { commitment: HashSha2256, to: AccountAddress, amount: Amount },
    Finalized { commitment: HashSha2256, verdict: Option<Verdict>, reason: FinalReason, stake: StakeLeg, bounty: u64 },
    StakeSettled { commitment: HashSha2256, leg: StakeLeg, tx: HashSha2256 },
    BountySettled { commitment: HashSha2256, tx: HashSha2256, attested_by: AccountAddress },
    CollateralClaimed { commitment: HashSha2256, to: AccountAddress, amount: Amount },
    EligibilityRecorded { programme: u64, account: AccountAddress, audit_anchor: HashSha2256, expires_at: Timestamp },
    ArbiterAccepted { programme: u64, arbiter: AccountAddress },
    MandateSet { agent_token: u64, programme: u64, owner: AccountAddress, terms_hash: HashSha2256, max_open: u32, expires_at: Timestamp },
    BondLocked { commitment: HashSha2256, amount: Amount },
    ReportDeclined { commitment: HashSha2256, reasons_hash: HashSha2256 },
    BountyAsserted { commitment: HashSha2256, tx: HashSha2256, by: AccountAddress, dispute_due: Timestamp },
    BountyDisputed { commitment: HashSha2256, by: AccountAddress },
    BountyDisputeResolved { commitment: HashSha2256, paid: bool, reasons_hash: HashSha2256 },
    BountyLapsed { commitment: HashSha2256, released: Amount },
    Paused { paused: bool },
    WindingDown,
    RolesProposed { roles: Roles, effective_at: Timestamp },
    RolesApplied { roles: Roles },
    RolesCancelled,
}

#[derive(Serialize, SchemaType, Debug, PartialEq, Eq, Reject)]
pub enum Error {
    #[from(ParseError)]
    ParseParams,
    #[from(LogError)]
    LogFailed,
    OnlyAccounts,
    Unauthorized,
    RegistryCallFailed,
    AgentNotFound,
    AgentRevoked,
    AgentWalletNotSet,
    NotAgentWallet,
    NotAgentOwner,
    UnknownProgramme,
    UnknownReport,
    InvalidTerms,
    DuplicateCommitment,
    WrongStatus,
    WrongAmount,
    WrongAsset,
    TxAlreadyUsed,
    NotDelivered,
    TooLate,
    TooEarly,
    InsufficientReserve,
    UnknownSeverity,
    BadDuplicateProof,
    KnownIssueTooRecent,
    NotBetterForHunter,
    AlreadySettled,
    NothingOwed,
    NotEligible,
    TooManyRoots,
    Overflow,
    TransferFailed,
    Paused,
    ArbiterNotAccepted,
    NoMandate,
    MandateExhausted,
    MandateExpired,
    BadFindingKey,
    AgentUnchanged,
    Disputed,
    NotLapsed,
}

impl From<TransferError> for Error {
    fn from(_: TransferError) -> Self { Error::TransferFailed }
}

pub type ContractResult<A> = Result<A, Error>;

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const AGENT_OF: EntrypointName<'static> = EntrypointName::new_unchecked("agentOf");

fn token_id(token: u64) -> TokenIdVec { TokenIdVec(token.to_le_bytes().to_vec()) }

/// Read one agent from the registry (read-only invoke: the registry cannot change our state).
fn agent_of(host: &Host<State>, token: u64) -> ContractResult<AgentInfo> {
    let registry = host.state().registry;
    let mut response = host
        .invoke_contract_read_only(&registry, &token_id(token), AGENT_OF, Amount::zero())
        .map_err(|_| Error::RegistryCallFailed)?
        .ok_or(Error::RegistryCallFailed)?;
    let info: Option<AgentInfo> = response.get().map_err(|_| Error::RegistryCallFailed)?;
    info.ok_or(Error::AgentNotFound)
}

/// The registry wallet of an Active agent.
fn active_wallet(agent: &AgentInfo) -> ContractResult<AccountAddress> {
    ensure!(agent.status == AgentStatus::Active, Error::AgentRevoked);
    agent.agent_wallet.ok_or(Error::AgentWalletNotSet)
}

fn sender_account(ctx: &ReceiveContext) -> ContractResult<AccountAddress> {
    match ctx.sender() {
        Address::Account(a) => Ok(a),
        Address::Contract(_) => Err(Error::OnlyAccounts),
    }
}

fn add(a: Amount, b: Amount) -> ContractResult<Amount> {
    a.micro_ccd.checked_add(b.micro_ccd).map(Amount::from_micro_ccd).ok_or(Error::Overflow)
}

fn sub(a: Amount, b: Amount) -> ContractResult<Amount> {
    a.micro_ccd.checked_sub(b.micro_ccd).map(Amount::from_micro_ccd).ok_or(Error::Overflow)
}

fn min(a: Amount, b: Amount) -> Amount { if a < b { a } else { b } }

fn after(t: Timestamp, d: Duration) -> ContractResult<Timestamp> { t.checked_add(d).ok_or(Error::Overflow) }

fn max_collateral(p: &Programme) -> Amount {
    p.rewards.iter().map(|r| r.collateral).max().unwrap_or(Amount::zero())
}

fn reward(p: &Programme, severity: u8) -> ContractResult<Reward> {
    p.rewards.iter().find(|r| r.severity == severity).copied().ok_or(Error::UnknownSeverity)
}

/// Order of outcomes for the hunter: an arbiter may only overturn to something strictly better.
fn rank(v: &Verdict) -> u16 {
    match v {
        Verdict::Junk => 0,
        Verdict::Duplicate { .. } | Verdict::HonestMistake => 1,
        Verdict::Valid { severity } => 2 + *severity as u16,
    }
}

pub fn known_issue_leaf(crypto: &impl HasCryptoPrimitives, salt: &[u8; 32], issue_hash: &HashSha2256, finding_hash: &HashSha2256) -> HashSha2256 {
    let mut buf = Vec::with_capacity(KNOWN_ISSUE_DOMAIN.len() + 96);
    buf.extend_from_slice(KNOWN_ISSUE_DOMAIN);
    buf.extend_from_slice(salt);
    buf.extend_from_slice(&issue_hash.0);
    buf.extend_from_slice(&finding_hash.0);
    crypto.hash_sha2_256(&buf)
}

pub fn finding_key(crypto: &impl HasCryptoPrimitives, salt: &[u8; 32], finding: &str) -> HashSha2256 {
    let mut buf = Vec::with_capacity(FINDING_DOMAIN.len() + 32 + finding.len());
    buf.extend_from_slice(FINDING_DOMAIN);
    buf.extend_from_slice(salt);
    buf.extend_from_slice(finding.as_bytes());
    crypto.hash_sha2_256(&buf)
}

pub fn merkle_root(crypto: &impl HasCryptoPrimitives, leaf: HashSha2256, proof: &[HashSha2256]) -> HashSha2256 {
    let mut node = leaf;
    for sibling in proof {
        let (a, b) = if node.0 <= sibling.0 { (node, *sibling) } else { (*sibling, node) };
        let mut buf = [0u8; 65];
        buf[0] = MERKLE_NODE_PREFIX;
        buf[1..33].copy_from_slice(&a.0);
        buf[33..65].copy_from_slice(&b.0);
        node = crypto.hash_sha2_256(&buf);
    }
    node
}

fn load_programme(host: &Host<State>, id: u64) -> ContractResult<Programme> {
    host.state().programmes.get(&id).map(|p| p.clone()).ok_or(Error::UnknownProgramme)
}

fn load_report(host: &Host<State>, c: &HashSha2256) -> ContractResult<Report> {
    host.state().reports.get(c).map(|r| r.clone()).ok_or(Error::UnknownReport)
}

/// Mark a transaction hash as used; a hash closes at most one obligation.
fn use_tx(host: &mut Host<State>, tx: HashSha2256) -> ContractResult<()> {
    ensure!(host.state_mut().used_txs.insert(tx), Error::TxAlreadyUsed);
    Ok(())
}

fn ensure_open_for_business(state: &State) -> ContractResult<()> {
    ensure!(!state.paused && !state.closing, Error::Paused);
    Ok(())
}

/// Move CCD between a programme's free reserve and its locked balance, keeping the global totals.
fn lock(state: &mut State, p: &mut Programme, amount: Amount) -> ContractResult<()> {
    ensure!(p.reserve >= amount, Error::InsufficientReserve);
    p.reserve = sub(p.reserve, amount)?;
    p.locked = add(p.locked, amount)?;
    state.total_reserve = sub(state.total_reserve, amount)?;
    state.total_locked = add(state.total_locked, amount)?;
    Ok(())
}

fn unlock(state: &mut State, p: &mut Programme, amount: Amount) -> ContractResult<()> {
    p.locked = sub(p.locked, amount)?;
    p.reserve = add(p.reserve, amount)?;
    state.total_locked = sub(state.total_locked, amount)?;
    state.total_reserve = add(state.total_reserve, amount)?;
    Ok(())
}

/// Take CCD out of a programme's locked balance to pay it out of the contract.
fn spend_locked(state: &mut State, p: &mut Programme, amount: Amount) -> ContractResult<()> {
    p.locked = sub(p.locked, amount)?;
    state.total_locked = sub(state.total_locked, amount)?;
    Ok(())
}

/// A report left the open set: its agent's mandate for the programme has room again.
fn release_mandate(state: &mut State, r: &Report) {
    if let Some(mut m) = state.mandates.get_mut(&(r.agent_token, r.programme)) {
        m.open = m.open.saturating_sub(1);
    }
}

/// Close a judged report: release what the verdict reserved, open the stake and bounty obligations.
/// `bond_paid` is true when the bond went to the hunter rather than back to the reserve.
#[allow(clippy::too_many_arguments)]
fn finalize_report(
    c: HashSha2256,
    state: &mut State,
    p: &mut Programme,
    r: &mut Report,
    verdict: Verdict,
    reason: FinalReason,
    bond_paid: bool,
    now: Timestamp,
) -> ContractResult<Event> {
    let v = r.verdict.ok_or(Error::WrongStatus)?;
    if !bond_paid {
        unlock(state, p, r.bond_locked)?;
    }
    let mut bounty = None;
    let mut release = v.reserved_collateral;
    if let Verdict::Valid { severity } = verdict {
        let rw = reward(p, severity)?;
        // Collateral backs the bounty as far as the reserve allowed when it was locked.
        let collateral = min(rw.collateral, v.reserved_collateral);
        release = sub(release, collateral)?;
        bounty = Some(Bounty {
            severity,
            amount: rw.bounty,
            collateral,
            window_start: now,
            settled_tx: None,
            collateral_paid: false,
            asserted: None,
            lapsed: false,
        });
    }
    unlock(state, p, release)?;
    release_mandate(state, r);
    let stake = if verdict == Verdict::Junk { StakeLeg::Forfeit } else { StakeLeg::Refund };
    r.status = Status::Final;
    r.outcome = Some(Outcome { verdict: Some(verdict), reason, stake, stake_settled_tx: None, bounty, finalized_at: now });
    Ok(Event::Finalized { commitment: c, verdict: Some(verdict), reason, stake, bounty: bounty.map(|b| b.amount).unwrap_or(0) })
}

/// Close an open bounty with a payment transaction: release its collateral to the reserve.
fn close_bounty(host: &mut Host<State>, c: HashSha2256, mut r: Report, tx: HashSha2256, by: AccountAddress, logger: &mut Logger) -> ContractResult<()> {
    let mut outcome = r.outcome.ok_or(Error::WrongStatus)?;
    let mut bounty = outcome.bounty.ok_or(Error::NothingOwed)?;
    let mut p = load_programme(host, r.programme)?;
    let state = host.state_mut();
    unlock(state, &mut p, bounty.collateral)?;
    bounty.settled_tx = Some(tx);
    outcome.bounty = Some(bounty);
    r.outcome = Some(outcome);
    logger.log(&Event::BountySettled { commitment: c, tx, attested_by: by })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(c, r);
    Ok(())
}

/// The bounty of a final report that is still open: not settled, not paid from collateral, not lapsed.
fn open_bounty(r: &Report) -> ContractResult<(Outcome, Bounty)> {
    ensure!(r.status == Status::Final, Error::WrongStatus);
    let outcome = r.outcome.ok_or(Error::WrongStatus)?;
    let bounty = outcome.bounty.ok_or(Error::NothingOwed)?;
    ensure!(bounty.settled_tx.is_none() && !bounty.collateral_paid && !bounty.lapsed, Error::AlreadySettled);
    Ok((outcome, bounty))
}

// ---------------------------------------------------------------------------------------------
// Entrypoints: setup and administration
// ---------------------------------------------------------------------------------------------

#[init(contract = "sworn", parameter = "InitParams", event = "Event")]
fn init(ctx: &InitContext, state_builder: &mut StateBuilder) -> InitResult<State> {
    let p: InitParams = ctx.parameter_cursor().get()?;
    ensure!(p.custodian != p.pool);
    Ok(State {
        registry: p.registry,
        custodian: p.custodian,
        pool: p.pool,
        admin: p.admin,
        paused: false,
        closing: false,
        rotation_delay: p.rotation_delay,
        pending_roles: None,
        first_programme: p.first_programme,
        next_programme: p.first_programme,
        mandates: state_builder.new_map(),
        programmes: state_builder.new_map(),
        reports: state_builder.new_map(),
        used_txs: state_builder.new_set(),
        eligibility: state_builder.new_map(),
        total_reserve: Amount::zero(),
        total_locked: Amount::zero(),
        held_fees: Amount::zero(),
    })
}

/// Admin: stop or resume new programmes and new reports. Everything already open continues, so no
/// obligation and no fund can be held up by a pause.
#[receive(contract = "sworn", name = "setPaused", parameter = "bool", error = "Error", mutable, enable_logger)]
fn set_paused(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let paused: bool = ctx.parameter_cursor().get()?;
    ensure!(ctx.sender().matches_account(&host.state().admin), Error::Unauthorized);
    host.state_mut().paused = paused;
    logger.log(&Event::Paused { paused })?;
    Ok(())
}

/// Admin: wind the contract down for a migration. New programmes and reports stop for good; every open
/// report runs to its end and every programme can withdraw its free reserve, then moves to the next version.
#[receive(contract = "sworn", name = "windDown", error = "Error", mutable, enable_logger)]
fn wind_down(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    ensure!(ctx.sender().matches_account(&host.state().admin), Error::Unauthorized);
    host.state_mut().closing = true;
    logger.log(&Event::WindingDown)?;
    Ok(())
}

/// Admin: propose a new custodian, pool and admin; they take effect only after the rotation delay, so
/// everyone can see a change coming and leave before it applies.
#[receive(contract = "sworn", name = "proposeRoles", parameter = "Roles", error = "Error", mutable, enable_logger)]
fn propose_roles(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let roles: Roles = ctx.parameter_cursor().get()?;
    ensure!(ctx.sender().matches_account(&host.state().admin), Error::Unauthorized);
    ensure!(roles.custodian != roles.pool, Error::InvalidTerms);
    let effective_at = after(ctx.metadata().slot_time(), host.state().rotation_delay)?;
    host.state_mut().pending_roles = Some(PendingRoles { roles, effective_at });
    logger.log(&Event::RolesProposed { roles, effective_at })?;
    Ok(())
}

/// Admin: withdraw a proposed rotation.
#[receive(contract = "sworn", name = "cancelRoles", error = "Error", mutable, enable_logger)]
fn cancel_roles(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    ensure!(ctx.sender().matches_account(&host.state().admin), Error::Unauthorized);
    ensure!(host.state().pending_roles.is_some(), Error::WrongStatus);
    host.state_mut().pending_roles = None;
    logger.log(&Event::RolesCancelled)?;
    Ok(())
}

/// Anyone, after the rotation delay: apply the proposed roles.
#[receive(contract = "sworn", name = "applyRoles", error = "Error", mutable, enable_logger)]
fn apply_roles(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let pending = host.state().pending_roles.ok_or(Error::WrongStatus)?;
    ensure!(ctx.metadata().slot_time() >= pending.effective_at, Error::TooEarly);
    let state = host.state_mut();
    state.custodian = pending.roles.custodian;
    state.pool = pending.roles.pool;
    state.admin = pending.roles.admin;
    state.pending_roles = None;
    logger.log(&Event::RolesApplied { roles: pending.roles })?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Entrypoints: programmes
// ---------------------------------------------------------------------------------------------

/// Create a programme. The sender owns the programme and must own its triage agent in the registry.
/// The attached CCD is the programme's reserve. Reports open once the arbiter accepts.
#[receive(contract = "sworn", name = "createProgramme", parameter = "CreateProgrammeParams", return_value = "u64", error = "Error", payable, mutable, enable_logger)]
fn create_programme(ctx: &ReceiveContext, host: &mut Host<State>, amount: Amount, logger: &mut Logger) -> ContractResult<u64> {
    ensure_open_for_business(host.state())?;
    let owner = sender_account(ctx)?;
    let p: CreateProgrammeParams = ctx.parameter_cursor().get()?;
    let triage = agent_of(host, p.triage_agent)?;
    let triage_wallet = active_wallet(&triage)?;
    ensure!(triage.owner_account == owner, Error::NotAgentOwner);
    ensure!(p.arbiter != owner && p.arbiter != triage_wallet, Error::InvalidTerms);
    ensure!(!p.rewards.is_empty() && p.rewards.len() <= MAX_REWARDS, Error::InvalidTerms);
    for (i, r) in p.rewards.iter().enumerate() {
        ensure!(r.bounty > 0, Error::InvalidTerms);
        ensure!(p.rewards[..i].iter().all(|o| o.severity != r.severity), Error::InvalidTerms);
    }
    ensure!(p.stake > 0 && p.bond.micro_ccd > 0, Error::InvalidTerms);
    ensure!(!p.asset.is_empty() && p.asset.len() <= MAX_ASSET_LEN, Error::InvalidTerms);
    ensure!(p.terms_uri.len() <= MAX_URI_LEN, Error::InvalidTerms);
    let w = p.windows;
    ensure!(
        w.triage.millis() > 0 && w.appeal.millis() > 0 && w.resolution.millis() > 0 && w.payout.millis() > 0 && w.claim.millis() > 0,
        Error::InvalidTerms
    );
    let now = ctx.metadata().slot_time();
    let mut known_roots = Vec::new();
    if let Some(root) = p.known_issue_root {
        known_roots.push(KnownRoot { root, anchored_at: now });
    }
    let programme = Programme {
        owner,
        triage_agent: p.triage_agent,
        arbiter: p.arbiter,
        terms_hash: p.terms_hash,
        terms_uri: p.terms_uri,
        asset: p.asset,
        stake: p.stake,
        rewards: p.rewards,
        bond: p.bond,
        appeal_fee: p.appeal_fee,
        windows: w,
        known_roots,
        reserve: amount,
        locked: Amount::zero(),
        created_at: now,
        arbiter_accepted: false,
        missed_triage: 0,
        defaults: 0,
        arbiter_lapses: 0,
        declined: 0,
    };
    let state = host.state_mut();
    let id = state.next_programme;
    state.next_programme = id.checked_add(1).ok_or(Error::Overflow)?;
    state.total_reserve = add(state.total_reserve, amount)?;
    logger.log(&Event::ProgrammeCreated { programme: id, owner, triage_agent: programme.triage_agent, arbiter: programme.arbiter, terms_hash: programme.terms_hash })?;
    if let Some(root) = programme.known_roots.first() {
        logger.log(&Event::KnownIssuesAnchored { programme: id, index: 0, root: root.root, anchored_at: now })?;
    }
    logger.log(&Event::ReserveChanged { programme: id, reserve: amount, locked: Amount::zero() })?;
    let _ = state.programmes.insert(id, programme);
    Ok(id)
}

/// Arbiter: accept the appointment, on the programme's anchored terms. Until then no report can be committed.
#[receive(contract = "sworn", name = "acceptArbiter", parameter = "u64", error = "Error", mutable, enable_logger)]
fn accept_arbiter(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let id: u64 = ctx.parameter_cursor().get()?;
    let mut p = load_programme(host, id)?;
    ensure!(ctx.sender().matches_account(&p.arbiter), Error::Unauthorized);
    ensure!(!p.arbiter_accepted, Error::WrongStatus);
    p.arbiter_accepted = true;
    logger.log(&Event::ArbiterAccepted { programme: id, arbiter: p.arbiter })?;
    let _ = host.state_mut().programmes.insert(id, p);
    Ok(())
}

/// Add CCD to a programme's reserve. Anyone may top up.
#[receive(contract = "sworn", name = "topUp", parameter = "u64", error = "Error", payable, mutable, enable_logger)]
fn top_up(ctx: &ReceiveContext, host: &mut Host<State>, amount: Amount, logger: &mut Logger) -> ContractResult<()> {
    let id: u64 = ctx.parameter_cursor().get()?;
    ensure!(amount.micro_ccd > 0, Error::WrongAmount);
    let mut p = load_programme(host, id)?;
    p.reserve = add(p.reserve, amount)?;
    let state = host.state_mut();
    state.total_reserve = add(state.total_reserve, amount)?;
    logger.log(&Event::ReserveChanged { programme: id, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(id, p);
    Ok(())
}

/// Owner: take free reserve back. Locked CCD (open bonds and collateral) cannot be withdrawn.
#[receive(contract = "sworn", name = "withdrawReserve", parameter = "WithdrawParams", error = "Error", mutable, enable_logger)]
fn withdraw_reserve(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let w: WithdrawParams = ctx.parameter_cursor().get()?;
    let mut p = load_programme(host, w.programme)?;
    ensure!(ctx.sender().matches_account(&p.owner), Error::Unauthorized);
    ensure!(w.amount.micro_ccd > 0, Error::WrongAmount);
    ensure!(p.reserve >= w.amount, Error::InsufficientReserve);
    p.reserve = sub(p.reserve, w.amount)?;
    let owner = p.owner;
    let state = host.state_mut();
    state.total_reserve = sub(state.total_reserve, w.amount)?;
    logger.log(&Event::ReserveChanged { programme: w.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(w.programme, p);
    host.invoke_transfer(&owner, w.amount)?;
    Ok(())
}

/// Owner: anchor a new Merkle root of salted known issues. Only roots anchored strictly before a
/// report's commit time can support a duplicate verdict on it.
#[receive(contract = "sworn", name = "addKnownIssues", parameter = "KnownIssuesParams", error = "Error", mutable, enable_logger)]
fn add_known_issues(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let k: KnownIssuesParams = ctx.parameter_cursor().get()?;
    let mut p = load_programme(host, k.programme)?;
    ensure!(ctx.sender().matches_account(&p.owner), Error::Unauthorized);
    ensure!(p.known_roots.len() < MAX_KNOWN_ROOTS, Error::TooManyRoots);
    let now = ctx.metadata().slot_time();
    let index = p.known_roots.len() as u32;
    p.known_roots.push(KnownRoot { root: k.root, anchored_at: now });
    logger.log(&Event::KnownIssuesAnchored { programme: k.programme, index, root: k.root, anchored_at: now })?;
    let _ = host.state_mut().programmes.insert(k.programme, p);
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Entrypoints: reports
// ---------------------------------------------------------------------------------------------

/// Agent owner: consent, on chain, to the agent reporting to a programme under its anchored terms, with at
/// most `max_open` reports open at once until `expires_at`. Setting `max_open` to 0 withdraws consent.
#[receive(contract = "sworn", name = "setMandate", parameter = "MandateParams", error = "Error", mutable, enable_logger)]
fn set_mandate(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let m: MandateParams = ctx.parameter_cursor().get()?;
    let owner = sender_account(ctx)?;
    let p = load_programme(host, m.programme)?;
    let agent = agent_of(host, m.agent_token)?;
    ensure!(agent.owner_account == owner, Error::NotAgentOwner);
    let now = ctx.metadata().slot_time();
    let key = (m.agent_token, m.programme);
    let open = host.state().mandates.get(&key).map(|x| x.open).unwrap_or(0);
    let mandate = Mandate { owner, terms_hash: p.terms_hash, max_open: m.max_open, open, expires_at: m.expires_at, set_at: now };
    let _ = host.state_mut().mandates.insert(key, mandate);
    logger.log(&Event::MandateSet { agent_token: m.agent_token, programme: m.programme, owner, terms_hash: p.terms_hash, max_open: m.max_open, expires_at: m.expires_at })?;
    Ok(())
}

/// Record a first-discovery commitment. Only the agent's registered wallet may send it, while the agent is
/// Active, within its owner's mandate for the programme, and only while the programme's free reserve can
/// back one more report. The block's slot time is the commitment's time.
#[receive(contract = "sworn", name = "commitReport", parameter = "CommitParams", error = "Error", mutable, enable_logger)]
fn commit_report(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    ensure_open_for_business(host.state())?;
    let c: CommitParams = ctx.parameter_cursor().get()?;
    let p = load_programme(host, c.programme)?;
    ensure!(p.arbiter_accepted, Error::ArbiterNotAccepted);
    ensure!(p.reserve >= add(p.bond, max_collateral(&p))?, Error::InsufficientReserve);
    let agent = agent_of(host, c.agent_token)?;
    let wallet = active_wallet(&agent)?;
    ensure!(ctx.sender() == Address::Account(wallet), Error::NotAgentWallet);
    ensure!(!host.state().reports.get(&c.commitment).is_some(), Error::DuplicateCommitment);
    let now = ctx.metadata().slot_time();
    let key = (c.agent_token, c.programme);
    let mandate = host.state().mandates.get(&key).map(|m| *m).ok_or(Error::NoMandate)?;
    ensure!(mandate.owner == agent.owner_account && mandate.terms_hash == p.terms_hash, Error::NoMandate);
    ensure!(now <= mandate.expires_at, Error::MandateExpired);
    ensure!(mandate.open < mandate.max_open, Error::MandateExhausted);
    let report = Report {
        programme: c.programme,
        agent_token: c.agent_token,
        agent_wallet: wallet,
        agent_owner: agent.owner_account,
        agent_uri: agent.agent_uri,
        agent_metadata: agent.metadata_hash,
        finding_key: c.finding_key,
        committed_at: now,
        status: Status::Committed,
        stake_tx: None,
        triage_due: None,
        delivery: None,
        bond_locked: Amount::zero(),
        verdict: None,
        appeal: None,
        outcome: None,
    };
    let _ = host.state_mut().reports.insert(c.commitment, report);
    logger.log(&Event::ReportCommitted { commitment: c.commitment, programme: c.programme, agent_token: c.agent_token, agent_wallet: wallet, finding_key: c.finding_key, committed_at: now })?;
    Ok(())
}

/// Custodian: record that the report's stake arrived in the stake account (checked on the node).
#[receive(contract = "sworn", name = "recordStake", parameter = "RecordStakeParams", error = "Error", mutable, enable_logger)]
fn record_stake(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let s: RecordStakeParams = ctx.parameter_cursor().get()?;
    ensure!(ctx.sender().matches_account(&host.state().custodian), Error::Unauthorized);
    let mut r = load_report(host, &s.commitment)?;
    let p = load_programme(host, r.programme)?;
    ensure!(r.status == Status::Committed, Error::WrongStatus);
    ensure!(s.asset == p.asset, Error::WrongAsset);
    ensure!(s.amount == p.stake, Error::WrongAmount);
    use_tx(host, s.stake_tx)?;
    let due = after(ctx.metadata().slot_time(), p.windows.triage)?;
    // The staked report takes a slot in its owner's mandate (a paid stake is never refused for it).
    if let Some(mut m) = host.state_mut().mandates.get_mut(&(r.agent_token, r.programme)) {
        m.open = m.open.saturating_add(1);
    }
    r.status = Status::Staked;
    r.stake_tx = Some(s.stake_tx);
    r.triage_due = Some(due);
    let _ = host.state_mut().reports.insert(s.commitment, r);
    logger.log(&Event::StakeRecorded { commitment: s.commitment, stake_tx: s.stake_tx, amount: s.amount, triage_due: due })?;
    Ok(())
}

/// Programme owner or triage agent: acknowledge receipt of the encrypted report. Reading a report puts the
/// bond at risk: it is locked now, and it goes to the hunter if no verdict follows in the triage window.
#[receive(contract = "sworn", name = "ackDelivery", parameter = "AckParams", error = "Error", mutable, enable_logger)]
fn ack_delivery(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let a: AckParams = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &a.commitment)?;
    let mut p = load_programme(host, r.programme)?;
    let is_owner = ctx.sender().matches_account(&p.owner);
    if !is_owner {
        let wallet = active_wallet(&agent_of(host, p.triage_agent)?)?;
        ensure!(ctx.sender().matches_account(&wallet), Error::Unauthorized);
    }
    ensure!(r.status == Status::Staked, Error::WrongStatus);
    ensure!(r.delivery.is_none(), Error::WrongStatus);
    let bond = p.bond;
    let state = host.state_mut();
    lock(state, &mut p, bond)?;
    r.bond_locked = bond;
    r.delivery = Some(Delivery { ciphertext_hash: a.ciphertext_hash, acked_at: ctx.metadata().slot_time() });
    logger.log(&Event::DeliveryAcked { commitment: a.commitment, ciphertext_hash: a.ciphertext_hash })?;
    logger.log(&Event::BondLocked { commitment: a.commitment, amount: bond })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(a.commitment, r);
    Ok(())
}

/// Triage agent: decline a staked report because the reporting agent changed in the registry since the
/// commitment (revoked, another wallet, or another card). The registry is read now, so a decline is only
/// possible when it is true. The stake is refunded, any locked bond goes back, no missed triage is counted.
#[receive(contract = "sworn", name = "declineReport", parameter = "DeclineParams", error = "Error", mutable, enable_logger)]
fn decline_report(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let d: DeclineParams = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &d.commitment)?;
    let mut p = load_programme(host, r.programme)?;
    let wallet = active_wallet(&agent_of(host, p.triage_agent)?)?;
    ensure!(ctx.sender().matches_account(&wallet), Error::Unauthorized);
    ensure!(r.status == Status::Staked, Error::WrongStatus);
    let changed = match agent_of(host, r.agent_token) {
        Err(Error::AgentNotFound) => true,
        Err(e) => return Err(e),
        Ok(now) => {
            now.status != AgentStatus::Active || now.agent_wallet != Some(r.agent_wallet) || now.agent_uri != r.agent_uri || now.metadata_hash != r.agent_metadata
        }
    };
    ensure!(changed, Error::AgentUnchanged);
    let now = ctx.metadata().slot_time();
    let state = host.state_mut();
    if r.bond_locked.micro_ccd > 0 {
        unlock(state, &mut p, r.bond_locked)?;
    }
    release_mandate(state, &r);
    p.declined = p.declined.checked_add(1).ok_or(Error::Overflow)?;
    r.status = Status::Final;
    r.outcome = Some(Outcome { verdict: None, reason: FinalReason::Declined, stake: StakeLeg::Refund, stake_settled_tx: None, bounty: None, finalized_at: now });
    logger.log(&Event::ReportDeclined { commitment: d.commitment, reasons_hash: d.reasons_hash })?;
    logger.log(&Event::Finalized { commitment: d.commitment, verdict: None, reason: FinalReason::Declined, stake: StakeLeg::Refund, bounty: 0 })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(d.commitment, r);
    Ok(())
}

/// Triage agent: post a verdict. The bond is already locked from the acknowledgement; a valid verdict also
/// locks its severity's collateral. A duplicate must prove it, against the finding key fixed at commit time.
#[receive(contract = "sworn", name = "postVerdict", parameter = "VerdictParams", error = "Error", mutable, enable_logger, crypto_primitives)]
fn post_verdict(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger, crypto: &CryptoPrimitives) -> ContractResult<()> {
    let v: VerdictParams = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &v.commitment)?;
    let mut p = load_programme(host, r.programme)?;
    let wallet = active_wallet(&agent_of(host, p.triage_agent)?)?;
    ensure!(ctx.sender().matches_account(&wallet), Error::Unauthorized);
    ensure!(r.status == Status::Staked, Error::WrongStatus);
    ensure!(r.delivery.is_some(), Error::NotDelivered);
    let now = ctx.metadata().slot_time();
    ensure!(now <= r.triage_due.ok_or(Error::WrongStatus)?, Error::TooLate);
    let mut collateral = Amount::zero();
    let verdict = match v.verdict {
        VerdictInput::Valid { severity } => {
            collateral = reward(&p, severity)?.collateral;
            Verdict::Valid { severity }
        }
        VerdictInput::Junk => Verdict::Junk,
        VerdictInput::HonestMistake => Verdict::HonestMistake,
        VerdictInput::Duplicate { proof: DuplicateProof::KnownIssue { root_index, salt, issue_hash, finding, report_salt, proof } } => {
            ensure!(proof.len() <= MAX_PROOF_LEN && finding.len() <= MAX_FINDING_LEN, Error::BadDuplicateProof);
            let root = p.known_roots.get(root_index as usize).ok_or(Error::BadDuplicateProof)?;
            ensure!(root.anchored_at < r.committed_at, Error::KnownIssueTooRecent);
            ensure!(finding_key(crypto, &report_salt, &finding) == r.finding_key, Error::BadFindingKey);
            let finding_hash = crypto.hash_sha2_256(finding.as_bytes());
            let leaf = known_issue_leaf(crypto, &salt, &issue_hash, &finding_hash);
            ensure!(merkle_root(crypto, leaf, &proof) == root.root, Error::BadDuplicateProof);
            Verdict::Duplicate { of: DuplicateOf::KnownIssue { root_index, salt, issue_hash, leaf, finding_hash } }
        }
        VerdictInput::Duplicate { proof: DuplicateProof::EarlierReport { commitment, finding, report_salt, earlier_salt } } => {
            ensure!(commitment != v.commitment && finding.len() <= MAX_FINDING_LEN, Error::BadDuplicateProof);
            let earlier = load_report(host, &commitment).map_err(|_| Error::BadDuplicateProof)?;
            ensure!(earlier.programme == r.programme, Error::BadDuplicateProof);
            ensure!(earlier.committed_at < r.committed_at, Error::BadDuplicateProof);
            ensure!(earlier.stake_tx.is_some(), Error::BadDuplicateProof);
            // An earlier report judged junk, or closed without a verdict, does not make a later one a duplicate.
            let earlier_verdict = earlier.outcome.and_then(|o| o.verdict).or(earlier.verdict.map(|x| x.verdict));
            ensure!(matches!(earlier_verdict, Some(Verdict::Valid { .. }) | Some(Verdict::Duplicate { .. })), Error::BadDuplicateProof);
            ensure!(finding_key(crypto, &report_salt, &finding) == r.finding_key, Error::BadFindingKey);
            ensure!(finding_key(crypto, &earlier_salt, &finding) == earlier.finding_key, Error::BadFindingKey);
            Verdict::Duplicate { of: DuplicateOf::EarlierReport { commitment, finding_hash: crypto.hash_sha2_256(finding.as_bytes()) } }
        }
    };
    let state = host.state_mut();
    lock(state, &mut p, collateral)?;
    let appeal_due = after(now, p.windows.appeal)?;
    r.status = Status::Judged;
    r.verdict = Some(VerdictRecord { verdict, reasons_hash: v.reasons_hash, posted_at: now, bond: r.bond_locked, reserved_collateral: collateral, appeal_due });
    logger.log(&Event::VerdictPosted { commitment: v.commitment, verdict, reasons_hash: v.reasons_hash, bond: r.bond_locked, appeal_due })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(v.commitment, r);
    Ok(())
}

/// Agent owner: appeal a verdict to the programme's arbiter, paying the appeal fee. The appeal locks more
/// collateral, up to the largest in the reward table as far as the free reserve allows, so an overturn is backed.
#[receive(contract = "sworn", name = "appeal", parameter = "AppealParams", error = "Error", payable, mutable, enable_logger)]
fn appeal(ctx: &ReceiveContext, host: &mut Host<State>, amount: Amount, logger: &mut Logger) -> ContractResult<()> {
    let a: AppealParams = ctx.parameter_cursor().get()?;
    let by = sender_account(ctx)?;
    let mut r = load_report(host, &a.commitment)?;
    let mut p = load_programme(host, r.programme)?;
    let agent = agent_of(host, r.agent_token)?;
    ensure!(agent.owner_account == by, Error::NotAgentOwner);
    ensure!(r.status == Status::Judged, Error::WrongStatus);
    let now = ctx.metadata().slot_time();
    let mut verdict = r.verdict.ok_or(Error::WrongStatus)?;
    ensure!(now <= verdict.appeal_due, Error::TooLate);
    ensure!(amount == p.appeal_fee, Error::WrongAmount);
    let wanted = sub(max_collateral(&p), min(max_collateral(&p), verdict.reserved_collateral))?;
    let extra = min(wanted, p.reserve);
    let resolution_due = after(now, p.windows.resolution)?;
    let state = host.state_mut();
    lock(state, &mut p, extra)?;
    verdict.reserved_collateral = add(verdict.reserved_collateral, extra)?;
    r.verdict = Some(verdict);
    r.status = Status::Appealed;
    r.appeal = Some(AppealRecord { by, fee: amount, evidence_hash: a.evidence_hash, filed_at: now, resolution_due });
    state.held_fees = add(state.held_fees, amount)?;
    logger.log(&Event::Appealed { commitment: a.commitment, by, fee: amount, evidence_hash: a.evidence_hash, resolution_due })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(a.commitment, r);
    Ok(())
}

/// Arbiter: uphold the verdict (the appeal fee goes to the pool) or overturn it to a verdict strictly
/// better for the hunter (the bond goes to the agent wallet and the fee back to the appellant).
#[receive(contract = "sworn", name = "resolveAppeal", parameter = "ResolveParams", error = "Error", mutable, enable_logger)]
fn resolve_appeal(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let d: ResolveParams = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &d.commitment)?;
    let mut p = load_programme(host, r.programme)?;
    ensure!(ctx.sender().matches_account(&p.arbiter), Error::Unauthorized);
    ensure!(r.status == Status::Appealed, Error::WrongStatus);
    let now = ctx.metadata().slot_time();
    let ap = r.appeal.ok_or(Error::WrongStatus)?;
    ensure!(now <= ap.resolution_due, Error::TooLate);
    let original = r.verdict.ok_or(Error::WrongStatus)?;
    let pool = host.state().pool;
    let mut transfers: Vec<(AccountAddress, Amount)> = Vec::new();
    let bond = r.bond_locked;
    let state = host.state_mut();
    state.held_fees = sub(state.held_fees, ap.fee)?;
    let fin = match d.decision {
        Decision::Uphold => {
            if ap.fee.micro_ccd > 0 {
                transfers.push((pool, ap.fee));
            }
            finalize_report(d.commitment, state, &mut p, &mut r, original.verdict, FinalReason::AppealUpheld, false, now)?
        }
        Decision::Overturn { verdict } => {
            let new = match verdict {
                ArbiterVerdict::Valid { severity } => {
                    reward(&p, severity)?;
                    Verdict::Valid { severity }
                }
                ArbiterVerdict::HonestMistake => Verdict::HonestMistake,
            };
            ensure!(rank(&new) > rank(&original.verdict), Error::NotBetterForHunter);
            spend_locked(state, &mut p, bond)?;
            transfers.push((r.agent_wallet, bond));
            if ap.fee.micro_ccd > 0 {
                transfers.push((ap.by, ap.fee));
            }
            finalize_report(d.commitment, state, &mut p, &mut r, new, FinalReason::AppealOverturned, true, now)?
        }
    };
    logger.log(&Event::AppealResolved { commitment: d.commitment, decision: d.decision, reasons_hash: d.reasons_hash })?;
    if let Decision::Overturn { .. } = d.decision {
        logger.log(&Event::BondAwarded { commitment: d.commitment, to: r.agent_wallet, amount: bond })?;
    }
    logger.log(&fin)?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(d.commitment, r);
    for (to, amount) in transfers {
        host.invoke_transfer(&to, amount)?;
    }
    Ok(())
}

/// Anyone, after the appeal window: make an unappealed verdict final and release its bond.
#[receive(contract = "sworn", name = "finalize", parameter = "HashSha2256", error = "Error", mutable, enable_logger)]
fn finalize(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &c)?;
    let mut p = load_programme(host, r.programme)?;
    ensure!(r.status == Status::Judged, Error::WrongStatus);
    let v = r.verdict.ok_or(Error::WrongStatus)?;
    let now = ctx.metadata().slot_time();
    ensure!(now > v.appeal_due, Error::TooEarly);
    let state = host.state_mut();
    let fin = finalize_report(c, state, &mut p, &mut r, v.verdict, FinalReason::Unappealed, false, now)?;
    logger.log(&fin)?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(c, r);
    Ok(())
}

/// Anyone, after the arbiter's window: the arbiter the programme chose did not decide. The verdict stands,
/// but the programme answers for its arbiter's silence: the bond goes to the agent wallet, the appeal fee
/// back to the appellant, and the programme's arbiter-lapse count goes up.
#[receive(contract = "sworn", name = "expireAppeal", parameter = "HashSha2256", error = "Error", mutable, enable_logger)]
fn expire_appeal(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &c)?;
    let mut p = load_programme(host, r.programme)?;
    ensure!(r.status == Status::Appealed, Error::WrongStatus);
    let ap = r.appeal.ok_or(Error::WrongStatus)?;
    let v = r.verdict.ok_or(Error::WrongStatus)?;
    let now = ctx.metadata().slot_time();
    ensure!(now > ap.resolution_due, Error::TooEarly);
    let bond = r.bond_locked;
    let to = r.agent_wallet;
    let state = host.state_mut();
    state.held_fees = sub(state.held_fees, ap.fee)?;
    spend_locked(state, &mut p, bond)?;
    p.arbiter_lapses = p.arbiter_lapses.checked_add(1).ok_or(Error::Overflow)?;
    let fin = finalize_report(c, state, &mut p, &mut r, v.verdict, FinalReason::AppealExpired, true, now)?;
    logger.log(&Event::BondAwarded { commitment: c, to, amount: bond })?;
    logger.log(&fin)?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(c, r);
    host.invoke_transfer(&to, bond)?;
    if ap.fee.micro_ccd > 0 {
        host.invoke_transfer(&ap.by, ap.fee)?;
    }
    Ok(())
}

/// Anyone, after the triage window: no verdict came, so the stake is owed back and the programme's
/// missed-triage count goes up. If the programme had read the report, its bond goes to the agent wallet.
#[receive(contract = "sworn", name = "expireTriage", parameter = "HashSha2256", error = "Error", mutable, enable_logger)]
fn expire_triage(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &c)?;
    let mut p = load_programme(host, r.programme)?;
    ensure!(r.status == Status::Staked, Error::WrongStatus);
    let now = ctx.metadata().slot_time();
    ensure!(now > r.triage_due.ok_or(Error::WrongStatus)?, Error::TooEarly);
    p.missed_triage = p.missed_triage.checked_add(1).ok_or(Error::Overflow)?;
    let bond = r.bond_locked;
    let to = r.agent_wallet;
    let state = host.state_mut();
    if bond.micro_ccd > 0 {
        spend_locked(state, &mut p, bond)?;
    }
    release_mandate(state, &r);
    r.status = Status::Final;
    r.outcome = Some(Outcome { verdict: None, reason: FinalReason::TriageExpired, stake: StakeLeg::Refund, stake_settled_tx: None, bounty: None, finalized_at: now });
    if bond.micro_ccd > 0 {
        logger.log(&Event::BondAwarded { commitment: c, to, amount: bond })?;
    }
    logger.log(&Event::Finalized { commitment: c, verdict: None, reason: FinalReason::TriageExpired, stake: StakeLeg::Refund, bounty: 0 })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(c, r);
    if bond.micro_ccd > 0 {
        host.invoke_transfer(&to, bond)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Entrypoints: settlement
// ---------------------------------------------------------------------------------------------

/// Close one obligation with the transaction that paid it. Stake legs: the custodian, which holds the
/// stakes. Bounty: only the payee's own wallet, confirming what it received. Each hash closes one obligation.
#[receive(contract = "sworn", name = "markSettled", parameter = "SettleParams", error = "Error", mutable, enable_logger)]
fn mark_settled(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let s: SettleParams = ctx.parameter_cursor().get()?;
    let custodian = host.state().custodian;
    let mut r = load_report(host, &s.commitment)?;
    ensure!(r.status == Status::Final, Error::WrongStatus);
    let mut outcome = r.outcome.ok_or(Error::WrongStatus)?;
    match s.leg {
        Leg::Stake => {
            ensure!(ctx.sender().matches_account(&custodian), Error::Unauthorized);
            ensure!(outcome.stake_settled_tx.is_none(), Error::AlreadySettled);
            use_tx(host, s.tx)?;
            outcome.stake_settled_tx = Some(s.tx);
            r.outcome = Some(outcome);
            logger.log(&Event::StakeSettled { commitment: s.commitment, leg: outcome.stake, tx: s.tx })?;
            let _ = host.state_mut().reports.insert(s.commitment, r);
        }
        Leg::Bounty => {
            let by = sender_account(ctx)?;
            ensure!(by == r.agent_wallet, Error::Unauthorized);
            open_bounty(&r)?;
            use_tx(host, s.tx)?;
            close_bounty(host, s.commitment, r, s.tx, by, logger)?;
        }
    }
    Ok(())
}

/// Programme owner or triage agent: assert that a transaction paid the bounty. The payee can dispute it to
/// the arbiter within the resolution window; undisputed, anyone can close the bounty with it afterwards.
#[receive(contract = "sworn", name = "assertBountyPaid", parameter = "AssertParams", error = "Error", mutable, enable_logger)]
fn assert_bounty_paid(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let a: AssertParams = ctx.parameter_cursor().get()?;
    let by = sender_account(ctx)?;
    let mut r = load_report(host, &a.commitment)?;
    let p = load_programme(host, r.programme)?;
    if by != p.owner {
        let wallet = active_wallet(&agent_of(host, p.triage_agent)?)?;
        ensure!(by == wallet, Error::Unauthorized);
    }
    let (mut outcome, mut bounty) = open_bounty(&r)?;
    ensure!(bounty.asserted.is_none(), Error::WrongStatus);
    ensure!(!host.state().used_txs.contains(&a.tx), Error::TxAlreadyUsed);
    let now = ctx.metadata().slot_time();
    let dispute_due = after(now, p.windows.resolution)?;
    bounty.asserted = Some(Assertion { tx: a.tx, by, at: now, dispute_due, disputed: false });
    outcome.bounty = Some(bounty);
    r.outcome = Some(outcome);
    let _ = host.state_mut().reports.insert(a.commitment, r);
    logger.log(&Event::BountyAsserted { commitment: a.commitment, tx: a.tx, by, dispute_due })?;
    Ok(())
}

/// Payee: dispute an asserted bounty payment that did not arrive. The arbiter decides.
#[receive(contract = "sworn", name = "disputeBounty", parameter = "HashSha2256", error = "Error", mutable, enable_logger)]
fn dispute_bounty(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    let by = sender_account(ctx)?;
    let mut r = load_report(host, &c)?;
    ensure!(by == r.agent_wallet || by == r.agent_owner, Error::Unauthorized);
    let (mut outcome, mut bounty) = open_bounty(&r)?;
    let mut asserted = bounty.asserted.ok_or(Error::WrongStatus)?;
    ensure!(!asserted.disputed, Error::Disputed);
    ensure!(ctx.metadata().slot_time() <= asserted.dispute_due, Error::TooLate);
    asserted.disputed = true;
    bounty.asserted = Some(asserted);
    outcome.bounty = Some(bounty);
    r.outcome = Some(outcome);
    let _ = host.state_mut().reports.insert(c, r);
    logger.log(&Event::BountyDisputed { commitment: c, by })?;
    Ok(())
}

/// Arbiter: decide a disputed payment. Paid: the bounty closes with the asserted transaction. Not paid:
/// the assertion is struck and the bounty stays owed, its collateral claimable after the payout window.
#[receive(contract = "sworn", name = "resolveBountyDispute", parameter = "DisputeDecision", error = "Error", mutable, enable_logger)]
fn resolve_bounty_dispute(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let d: DisputeDecision = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &d.commitment)?;
    let p = load_programme(host, r.programme)?;
    ensure!(ctx.sender().matches_account(&p.arbiter), Error::Unauthorized);
    let (mut outcome, mut bounty) = open_bounty(&r)?;
    let asserted = bounty.asserted.ok_or(Error::WrongStatus)?;
    ensure!(asserted.disputed, Error::WrongStatus);
    logger.log(&Event::BountyDisputeResolved { commitment: d.commitment, paid: d.paid, reasons_hash: d.reasons_hash })?;
    if d.paid {
        use_tx(host, asserted.tx)?;
        let arbiter = p.arbiter;
        return close_bounty(host, d.commitment, r, asserted.tx, arbiter, logger);
    }
    bounty.asserted = None;
    outcome.bounty = Some(bounty);
    r.outcome = Some(outcome);
    let _ = host.state_mut().reports.insert(d.commitment, r);
    Ok(())
}

/// Anyone, after an asserted payment's dispute window passed without a dispute: close the bounty with it.
#[receive(contract = "sworn", name = "settleAsserted", parameter = "HashSha2256", error = "Error", mutable, enable_logger)]
fn settle_asserted(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    let r = load_report(host, &c)?;
    let (_, bounty) = open_bounty(&r)?;
    let asserted = bounty.asserted.ok_or(Error::WrongStatus)?;
    ensure!(!asserted.disputed, Error::Disputed);
    ensure!(ctx.metadata().slot_time() > asserted.dispute_due, Error::TooEarly);
    use_tx(host, asserted.tx)?;
    close_bounty(host, c, r, asserted.tx, asserted.by, logger)
}

/// Anyone, after the payout window of a valid report whose owner proved eligibility: pay the bounty's
/// collateral from the programme's locked CCD to the agent wallet and count a default. Not while a payment
/// assertion is open.
#[receive(contract = "sworn", name = "claimCollateral", parameter = "HashSha2256", error = "Error", mutable, enable_logger)]
fn claim_collateral(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &c)?;
    let mut p = load_programme(host, r.programme)?;
    let (mut outcome, mut bounty) = open_bounty(&r)?;
    ensure!(bounty.asserted.is_none(), Error::Disputed);
    let now = ctx.metadata().slot_time();
    let elig = host.state().eligibility.get(&(r.programme, r.agent_owner)).map(|e| *e).ok_or(Error::NotEligible)?;
    ensure!(now <= elig.expires_at, Error::NotEligible);
    let start = if elig.verified_at > bounty.window_start { elig.verified_at } else { bounty.window_start };
    ensure!(now > after(start, p.windows.payout)?, Error::TooEarly);
    let state = host.state_mut();
    spend_locked(state, &mut p, bounty.collateral)?;
    p.defaults = p.defaults.checked_add(1).ok_or(Error::Overflow)?;
    bounty.collateral_paid = true;
    outcome.bounty = Some(bounty);
    r.outcome = Some(outcome);
    let to = r.agent_wallet;
    logger.log(&Event::CollateralClaimed { commitment: c, to, amount: bounty.collateral })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(c, r);
    host.invoke_transfer(&to, bounty.collateral)?;
    Ok(())
}

/// Anyone, once the payout and claim windows passed with no eligibility proof from the owner: the bounty
/// lapses and its collateral goes back to the programme's reserve.
#[receive(contract = "sworn", name = "releaseCollateral", parameter = "HashSha2256", error = "Error", mutable, enable_logger)]
fn release_collateral(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    let mut r = load_report(host, &c)?;
    let mut p = load_programme(host, r.programme)?;
    let (mut outcome, mut bounty) = open_bounty(&r)?;
    ensure!(bounty.asserted.is_none(), Error::Disputed);
    let now = ctx.metadata().slot_time();
    let deadline = after(after(bounty.window_start, p.windows.payout)?, p.windows.claim)?;
    ensure!(now > deadline, Error::TooEarly);
    let proved = host.state().eligibility.get(&(r.programme, r.agent_owner)).map(|e| e.verified_at <= deadline).unwrap_or(false);
    ensure!(!proved, Error::NotLapsed);
    let state = host.state_mut();
    unlock(state, &mut p, bounty.collateral)?;
    bounty.lapsed = true;
    outcome.bounty = Some(bounty);
    r.outcome = Some(outcome);
    logger.log(&Event::BountyLapsed { commitment: c, released: bounty.collateral })?;
    logger.log(&Event::ReserveChanged { programme: r.programme, reserve: p.reserve, locked: p.locked })?;
    let _ = state.programmes.insert(r.programme, p);
    let _ = state.reports.insert(c, r);
    Ok(())
}

/// Custodian: record an eligibility proof it verified (Verify and Access V1, bound to `account`). The
/// request and audit anchors it names are on chain, so anyone can re-verify the proof.
#[receive(contract = "sworn", name = "recordEligibility", parameter = "EligibilityParams", error = "Error", mutable, enable_logger)]
fn record_eligibility(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let e: EligibilityParams = ctx.parameter_cursor().get()?;
    ensure!(ctx.sender().matches_account(&host.state().custodian), Error::Unauthorized);
    load_programme(host, e.programme)?;
    let now = ctx.metadata().slot_time();
    ensure!(e.expires_at > now, Error::TooLate);
    let record = Eligibility { request_anchor: e.request_anchor, audit_anchor: e.audit_anchor, verified_at: now, expires_at: e.expires_at };
    let _ = host.state_mut().eligibility.insert((e.programme, e.account), record);
    logger.log(&Event::EligibilityRecorded { programme: e.programme, account: e.account, audit_anchor: e.audit_anchor, expires_at: e.expires_at })?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------

#[receive(contract = "sworn", name = "config", return_value = "ConfigView", error = "Error")]
fn view_config(_ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<ConfigView> {
    let s = host.state();
    Ok(ConfigView {
        registry: s.registry,
        custodian: s.custodian,
        pool: s.pool,
        admin: s.admin,
        paused: s.paused,
        closing: s.closing,
        rotation_delay: s.rotation_delay,
        pending_roles: s.pending_roles,
        first_programme: s.first_programme,
        next_programme: s.next_programme,
    })
}

#[receive(contract = "sworn", name = "programme", parameter = "u64", return_value = "Option<Programme>", error = "Error")]
fn view_programme(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Option<Programme>> {
    let id: u64 = ctx.parameter_cursor().get()?;
    Ok(host.state().programmes.get(&id).map(|p| p.clone()))
}

#[receive(contract = "sworn", name = "report", parameter = "HashSha2256", return_value = "Option<Report>", error = "Error")]
fn view_report(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Option<Report>> {
    let c: HashSha2256 = ctx.parameter_cursor().get()?;
    Ok(host.state().reports.get(&c).map(|r| r.clone()))
}

#[receive(contract = "sworn", name = "eligibility", parameter = "(u64, AccountAddress)", return_value = "Option<Eligibility>", error = "Error")]
fn view_eligibility(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Option<Eligibility>> {
    let key: (u64, AccountAddress) = ctx.parameter_cursor().get()?;
    Ok(host.state().eligibility.get(&key).map(|e| *e))
}

#[receive(contract = "sworn", name = "mandate", parameter = "(u64, u64)", return_value = "Option<Mandate>", error = "Error")]
fn view_mandate(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Option<Mandate>> {
    let key: (u64, u64) = ctx.parameter_cursor().get()?;
    Ok(host.state().mandates.get(&key).map(|m| *m))
}

/// The contract's CCD balance against what it owes: free reserves, locked bonds and collateral, and
/// held appeal fees. The two sides are equal after every transaction.
#[receive(contract = "sworn", name = "solvency", return_value = "Solvency", error = "Error")]
fn view_solvency(_ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Solvency> {
    let s = host.state();
    Ok(Solvency { balance: host.self_balance(), total_reserve: s.total_reserve, total_locked: s.total_locked, held_fees: s.held_fees })
}

/// Read an agent from the registry as this contract parses it.
#[receive(contract = "sworn", name = "agent", parameter = "u64", return_value = "AgentInfo", error = "Error")]
fn view_agent(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<AgentInfo> {
    let token: u64 = ctx.parameter_cursor().get()?;
    agent_of(host, token)
}
