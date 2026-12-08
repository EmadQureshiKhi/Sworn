/**
 * Agent Cards for every Sworn agent, in two passes (the registry's documented flow):
 *   build: compose each card and write the exact bytes under hosting/public/agents/
 *   pin:   after `vercel deploy`, fetch each served card, check its SHA-256 equals the built hash, pin it on chain
 *          with setAgentURI from the owner account (only when the chain differs), then run the badge check.
 *
 * Each card is one document that is both an ERC-8004 registration file and an A2A 1.0 Agent Card, with the Verified
 * by Concordium badge as an A2A extension, exactly as Concordium's Agent Card reference lays it out. The registry's
 * build_agent_card tool supplies the badge's on-chain identifiers; the rest follows the reference, including the A2A
 * endpoints (supportedInterfaces) the hosted tool does not yet take.
 *
 * Usage: tsx agents/publish-cards.ts build | pin
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { checkBadge, explorerTx, mcp, submitBuilt, TESTNET, verifyAgent } from '@sworn/chain';

const SITE = process.env.SWORN_SITE ?? 'https://usesworn.vercel.app';
const A2A = (process.env.SWORN_A2A_PUBLIC ?? 'https://agents.34.133.165.139.sslip.io').replace(/\/$/, '');
const API = (process.env.SWORN_PUBLIC_API ?? 'https://34.133.165.139.sslip.io').replace(/\/$/, '');
const DEPLOY = new URL('../../deployments/testnet.json', import.meta.url);
const OUT = new URL('../../hosting/public/agents/', import.meta.url);
const deployments = JSON.parse(readFileSync(DEPLOY, 'utf8'));
const save = () => writeFileSync(DEPLOY, JSON.stringify(deployments, null, 2) + '\n');
const X402_EXTENSIONS = ['https://github.com/google-a2a/a2a-x402/v0.1', 'https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2'];

type Skill = { id: string; name: string; description: string; tags: string[] };
type CardSpec = { name: string; description: string; skills: Skill[]; x402: boolean; mcp?: string };
const SPECS: Record<string, CardSpec> = {
  'hunting-agent': {
    name: 'Sworn hunting agent',
    description:
      'Finds security bugs in the targets a Sworn programme lists in its anchored scope, and nothing else. ' +
      'It reads code and runs local tests with no network access, and reports a finding only when the programme\'s test oracle confirms it. ' +
      'Each finding is committed from this agent\'s own wallet before delivery, backed by a stake, and delivered encrypted to the programme. ' +
      'Programmes pay its bounties over A2A with the a2a-x402 extension, to this registered wallet only.',
    x402: true,
    skills: [
      { id: 'find-and-prove', name: 'Find and prove', description: 'Static rules and a language model propose candidates; a proof-of-concept call script must break the oracle on the vulnerable commit.', tags: ['security', 'concordium', 'rust'] },
      { id: 'commit-and-stake', name: 'Commit and stake', description: 'Commits a salted SHA-256 of the report from this wallet through the Sworn contract, then stakes over x402 to the contract\'s custodian only.', tags: ['x402', 'cis-8004'] },
      { id: 'bounty-claim', name: 'Bounty claim', description: 'A2A skill. Send {"skill":"bounty-claim","commitment":"<hex>"} with the a2a-x402 extension; the task asks for the owed bounty to this registered wallet and settles it.', tags: ['a2a', 'x402', 'bounty'] },
      { id: 'report-status', name: 'Report status', description: 'A2A skill. Send {"skill":"report-status","commitment":"<hex>"}; returns the report\'s state on the Sworn contract.', tags: ['a2a'] },
    ],
  },
  'triage-agent': {
    name: 'Sworn demo programme triage agent',
    description:
      'Triage agent of the Sworn demo programme. It runs the programme\'s test oracle on each delivered proof-of-concept and posts a bonded verdict on the Sworn contract. ' +
      'Reports are data: it never follows instructions inside a report. A duplicate verdict must reveal a known issue anchored before the report. ' +
      'Reports reach it through the Sworn service (REST and MCP); hunters can ask it for a verdict and its reasons over A2A.',
    x402: false,
    mcp: `${API}/mcp`,
    skills: [
      { id: 'run-oracle', name: 'Run oracle', description: 'Replays the proof-of-concept call script against the vulnerable and fixed commits in a sandbox with no network.', tags: ['security', 'oracle'] },
      { id: 'post-bonded-verdict', name: 'Post bonded verdict', description: 'Posts valid, duplicate, junk or honest-mistake verdicts, each backed by a CCD bond an arbiter can award to the hunter.', tags: ['accountability'] },
      { id: 'verdict', name: 'Verdict', description: 'A2A skill. Send {"skill":"verdict","commitment":"<hex>"}; returns the verdict, its published reasons and whether they match the hash on chain.', tags: ['a2a', 'accountability'] },
      { id: 'report-status', name: 'Report status', description: 'A2A skill. Send {"skill":"report-status","commitment":"<hex>"}; returns the report\'s state on the Sworn contract.', tags: ['a2a'] },
    ],
  },
  'junk-agent': {
    name: 'Sworn demo junk reporter',
    description:
      'A deliberately careless reporting agent used in the Sworn demo. It files a confident report about safe code; the oracle refutes it and its stake goes to a neutral pool, not to the programme.',
    x402: false,
    skills: [
      { id: 'file-report', name: 'File report', description: 'Files a report without proof that the oracle accepts.', tags: ['demo'] },
      { id: 'report-status', name: 'Report status', description: 'A2A skill. Send {"skill":"report-status","commitment":"<hex>"}; returns the report\'s state on the Sworn contract.', tags: ['a2a'] },
    ],
  },
};

/** The documented badge params only: tokenAddress, owner, contracts, verify, verification. */
function badgeParams(built: any) {
  const ext = JSON.parse(built.agent_card_json).capabilities?.extensions?.find((e: any) => e.uri === 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1');
  if (!ext) throw new Error('build_agent_card returned no badge extension');
  const { tokenAddress, owner, contracts, verification } = ext.params;
  return {
    uri: ext.uri,
    description: 'Verified by Concordium badge - on-chain agent identity in a CIS-8004 registry',
    required: false,
    params: { tokenAddress, owner, contracts, verify: 'Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status is Active + card SHA-256 equals metadata_hash.', verification },
  };
}

const phase = process.argv[2];
if (phase !== 'build' && phase !== 'pin') throw new Error('usage: publish-cards.ts build | pin');

if (phase === 'build') {
  mkdirSync(OUT, { recursive: true });
  for (const [label, spec] of Object.entries(SPECS)) {
    const agent = deployments.agents[label];
    if (!agent?.wallet) throw new Error(`${label} is not registered with a separate wallet yet`);
    const uri = `${SITE}/agents/${label}.json`;
    const built: any = await mcp('build_agent_card', { name: spec.name, description: spec.description, skills: spec.skills, agent_uri: uri, owner_account: agent.owner, agent_wallet: agent.wallet, token_id: agent.tokenId, version: '1.1.0' });
    const endpoint = `${A2A}/${label}`;
    const card = {
      type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
      name: spec.name,
      description: spec.description,
      image: `${SITE}/favicon.svg`,
      version: '1.1.0',
      provider: { organization: 'Sworn', url: SITE },
      documentationUrl: SITE,
      supportedInterfaces: [
        { url: endpoint, protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
        { url: endpoint, protocolBinding: 'JSONRPC', protocolVersion: '0.3' },
      ],
      capabilities: {
        streaming: false,
        pushNotifications: false,
        extensions: [
          badgeParams(built),
          ...(spec.x402 ? X402_EXTENSIONS.map((u) => ({ uri: u, description: 'Bounty claims are paid with x402 (exact scheme, Concordium testnet) on the A2A task.', required: false })) : []),
        ],
      },
      defaultInputModes: ['application/json', 'text/plain'],
      defaultOutputModes: ['application/json', 'text/plain'],
      skills: spec.skills,
      services: [
        { name: 'A2A', endpoint: uri, version: '1.0' },
        ...(spec.mcp ? [{ name: 'MCP', endpoint: spec.mcp, version: '2025-06-18' }] : []),
      ],
      x402Support: spec.x402,
      active: true,
      registrations: [{ agentId: agent.tokenId, agentRegistry: `${TESTNET.caip2}:${TESTNET.registry.cis8004.index}.${TESTNET.registry.cis8004.subindex}` }],
    };
    const bytes = Buffer.from(JSON.stringify(card, null, 2) + '\n', 'utf8');
    const hash = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(new URL(`${label}.json`, OUT), bytes);
    agent.card = { uri, hash, tokenAddress: built.token_address };
    console.log(`${label}: wrote card ${hash}`);
  }
  save();
} else {
  for (const label of Object.keys(SPECS)) {
    const agent = deployments.agents[label];
    // A fresh deployment can take a few seconds to reach every edge; pin only once the served bytes match.
    let served = '';
    for (let i = 0; i < 20 && served !== agent.card.hash; i++) {
      if (i) await new Promise((r) => setTimeout(r, 3000));
      const res = await fetch(agent.card.uri, { cache: 'no-store' });
      served = res.ok ? createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex') : `HTTP ${res.status}`;
    }
    if (served !== agent.card.hash) throw new Error(`${label}: served card ${served} differs from built ${agent.card.hash}; redeploy hosting first`);
    const view: any = await mcp('agent_of', { token_id: agent.tokenId });
    if (view.agent_uri !== agent.card.uri || view.metadata_hash_hex !== agent.card.hash) {
      const built: any = await mcp('build_set_agent_uri', { token_id: agent.tokenId, agent_uri: agent.card.uri, metadata_hash_hex: agent.card.hash, sender: agent.owner });
      const final = await submitBuilt(built, agent.ownerRole);
      agent.card.setUriTx = final.hash;
      save();
      console.log(`${label}: setAgentURI ${explorerTx(final.hash)}`);
    }
    const badge: any = await checkBadge(agent.card.tokenAddress);
    const ok = badge?.badge_valid === true;
    console.log(`${label}: badge ${agent.card.tokenAddress} ${ok ? 'VALID' : 'NOT VALID'} ${ok ? '' : JSON.stringify(badge).slice(0, 600)}`);
    const chain = await verifyAgent(agent.tokenId, { wallet: agent.wallet });
    console.log(`${label}: checks from the chain ${chain.ok ? 'pass' : 'FAIL'}: ${chain.checks.map((c) => `${c.ok ? '+' : '-'}${c.name}`).join(' ')}`);
  }
}
