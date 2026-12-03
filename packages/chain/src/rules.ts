/**
 * Small shared rules the service, the agents and the verifier must agree on.
 */
import { agentOnChain } from './agents.js';

/**
 * Who may pay a programme's bounties: the programme's paying agent, which is its triage agent's registry wallet (an
 * agent paying an agent, from a low-balance wallet with a spend cap), and the programme owner as a fallback.
 */
export async function bountyPayers(p: { owner: string; triage_agent: number | bigint | string }): Promise<string[]> {
  const triage = await agentOnChain(Number(p.triage_agent)).catch(() => undefined);
  return [p.owner, ...(triage?.agentWallet && triage.status === 'Active' ? [triage.agentWallet] : [])];
}

/** The message an agent owner signs to ask for an eligibility proof request (it costs the operator an anchor). */
export const eligibilityRequestMessage = (programme: number, account: string, issuedAt: string) =>
  `Sworn eligibility request v1\nprogramme ${programme}\naccount ${account}\nissued ${issuedAt}`;

/** A claims address worth showing: public https only (early reports carried an unused local fallback). */
export function publicClaimsUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !/^(localhost|127\.|\[::1\])/.test(u.hostname) ? url : undefined;
  } catch {
    return undefined;
  }
}
