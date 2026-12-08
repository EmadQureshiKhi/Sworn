/**
 * Scenario runs only: point an agent's registry entry at another URL serving the same card bytes (or back to its
 * pinned URL). The registry entry then differs from the one a report was committed under, which is what lets a
 * triage agent decline that report; the contract reads the registry itself to check it. Signed by the agent's owner.
 *
 * Usage: tsx dev/move-card.ts <agent label> moved|pinned
 */
import { readFileSync } from 'node:fs';
import { explorerTx, mcp, submitBuilt } from '@sworn/chain';

const [label, where] = process.argv.slice(2);
const d = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'));
const agent = d.agents[label!];
if (!agent || (where !== 'moved' && where !== 'pinned')) throw new Error('usage: tsx dev/move-card.ts <agent label> moved|pinned');
const uri = where === 'moved' ? `${agent.card.uri}?moved=1` : agent.card.uri;
const built: any = await mcp('build_set_agent_uri', { token_id: agent.tokenId, agent_uri: uri, metadata_hash_hex: agent.card.hash, sender: agent.owner });
const final = await submitBuilt(built, agent.ownerRole);
console.log(`${label} card URI set to ${uri} ${explorerTx(final.hash)}`);
