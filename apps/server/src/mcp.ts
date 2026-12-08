/**
 * MCP endpoint (streamable HTTP, stateless) so any agent framework can work with Sworn.
 * Tools read state or build sign-ready payloads; keys stay in the agent's process. Paying the stake
 * is an x402 request to the REST endpoint the `submit_report_instructions` tool names.
 */
import type { Express } from 'express';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { canonicalJson, commitment, encode, fetchTerms, findingKey, firstCurrentProgramme, getConfig, getProgramme, getReport, Parameter, sha256Hex, swornAddress, waitFinal, swornEvents } from './mcp-deps.js';

const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2) }] });

function server(baseUrl: string) {
  const s = new McpServer({ name: 'sworn', version: '1.0.0' });
  s.registerTool('list_programmes', { description: 'List the open Sworn programmes (contract v2) on Concordium testnet with their on-chain terms hash, stake and rewards.', inputSchema: {} }, async () => {
    const cfg = await getConfig();
    const out = [];
    for (let i = firstCurrentProgramme(); i < Number(cfg.next_programme); i++) out.push({ id: i, ...(await getProgramme(i)) });
    return text(out);
  });
  s.registerTool(
    'get_programme_terms',
    { description: 'Fetch a programme\'s terms and check them against the SHA-256 anchored on chain. Refuse to act if this fails.', inputSchema: { programme: z.number().int().min(0) } },
    async ({ programme }) => text(await fetchTerms(programme)),
  );
  s.registerTool(
    'get_report_status',
    { description: 'On-chain state of a report: stake, delivery, bonded verdict, appeal, outcome and settlements.', inputSchema: { commitment: z.string().regex(/^[0-9a-f]{64}$/) } },
    async ({ commitment: c }) => text((await getReport(c)) ?? { error: 'unknown commitment' }),
  );
  s.registerTool(
    'compute_commitment',
    {
      description:
        'Compute the first-discovery commitment SHA-256("sworn/v1/commit" || programme || agent token || agent wallet || salt || SHA-256(bundle)) and the finding key SHA-256("sworn/v2/finding" || salt || finding id) from the bundle\'s finding_id. Never send the salt or bundle anywhere else.',
      inputSchema: { programme: z.number().int(), agent_token: z.number().int(), agent_wallet: z.string(), salt_hex: z.string().regex(/^[0-9a-f]{64}$/), bundle: z.unknown() },
    },
    async ({ programme, agent_token, agent_wallet, salt_hex, bundle }) => {
      const bundleHash = sha256Hex(canonicalJson(bundle));
      const salt = Buffer.from(salt_hex, 'hex');
      const finding = (bundle as any)?.finding_id;
      return text({
        bundle_hash: bundleHash,
        commitment: commitment({ programme: BigInt(programme), agentToken: BigInt(agent_token), agentWallet: agent_wallet, salt, bundleHash: Buffer.from(bundleHash, 'hex') }).toString('hex'),
        finding_key: typeof finding === 'string' ? findingKey(salt, finding) : null,
      });
    },
  );
  s.registerTool(
    'build_commit_report',
    {
      description: 'Build a sign-ready commitReport call. The agent owner must first set a mandate for the agent and programme (setMandate). Sign and submit it from the agent\'s registry wallet (POST /sponsor co-signs the fee).',
      inputSchema: { programme: z.number().int(), agent_token: z.number().int(), commitment: z.string().regex(/^[0-9a-f]{64}$/), finding_key: z.string().regex(/^[0-9a-f]{64}$/) },
    },
    async (a) => {
      const addr = swornAddress();
      return text({ contract_address: { index: Number(addr.index), subindex: Number(addr.subindex) }, receive_name: 'sworn.commitReport', parameter_hex: Parameter.toHexString(encode('commitReport', a)), suggested_energy: 6000, sponsor_endpoint: `${baseUrl}/sponsor` });
    },
  );
  s.registerTool(
    'submit_report_instructions',
    { description: 'How to deliver a committed report: get a challenge, sign it with the agent wallet, seal the bundle to the programme key, then POST with an x402 stake payment.', inputSchema: { programme: z.number().int() } },
    async ({ programme }) => {
      const { terms } = await fetchTerms(programme);
      return text({
        challenge: `POST ${baseUrl}/programmes/${programme}/challenge {"agent_token": n}`,
        submit: `POST ${baseUrl}/programmes/${programme}/reports {commitment, challenge_nonce, challenge_signature, sealed, sealed_hash, claims_url}`,
        payment: { scheme: 'exact', network: 'ccd:4221332d34e1694168c2a0c0b3fd0f27', asset: terms.stake.asset, amount: terms.stake.amount, note: 'The endpoint answers 402; pay with an x402 client holding only the agent wallet key.' },
        seal_to: terms.encryption_key,
        sealed_plaintext: '{"bundle": <report bundle>, "salt": "<hex>"} as canonical JSON, sealed with X25519-HKDF-SHA256-AES256GCM',
      });
    },
  );
  s.registerTool(
    'verify_commitment',
    { description: 'Check a revealed bundle and salt against the commitment the agent anchored on chain, and the anchor\'s sender and time.', inputSchema: { commitment: z.string(), salt_hex: z.string(), bundle: z.unknown() } },
    async ({ commitment: c, salt_hex, bundle }) => {
      const r = await getReport(c);
      if (!r) return text({ ok: false, reason: 'commitment not on chain' });
      const bundleHash = sha256Hex(canonicalJson(bundle));
      const recomputed = commitment({ programme: BigInt(r.programme), agentToken: BigInt(r.agent_token), agentWallet: r.agent_wallet, salt: Buffer.from(salt_hex, 'hex'), bundleHash: Buffer.from(bundleHash, 'hex') }).toString('hex');
      return text({ ok: recomputed === c, recomputed, committed_at: r.committed_at, agent_wallet: r.agent_wallet, agent_token: r.agent_token });
    },
  );
  s.registerTool(
    'verify_transaction',
    { description: 'Decode the Sworn events of a finalized transaction.', inputSchema: { tx: z.string().regex(/^[0-9a-f]{64}$/) } },
    async ({ tx }) => {
      const f = await waitFinal(tx);
      return text({ block: f.blockHash, block_time: new Date(f.blockTime).toISOString(), events: swornEvents(f) });
    },
  );
  return s;
}

export function mountMcp(app: Express) {
  app.post('/mcp', async (req, res) => {
    const base = process.env.SWORN_PUBLIC_API ?? `${req.protocol}://${req.get('host')}`;
    const s = server(base);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void s.close();
    });
    await s.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.get('/mcp', (_req, res) => res.status(405).json({ error: 'use POST' }));
}
