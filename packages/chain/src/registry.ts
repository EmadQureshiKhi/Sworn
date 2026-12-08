/**
 * Client for Concordium's hosted Agent Registry MCP (JSON-RPC over HTTP) and its REST twin.
 * Every call passes network "testnet" explicitly: the tool schemas default to mainnet.
 */
import { CcdAmount, ContractAddress, Energy, Parameter, ReceiveName, Transaction } from '@concordium/web-sdk';
import { withRetries } from './client.js';
import { TESTNET } from './network.js';
import { submitAs, waitFinal, type Final } from './tx.js';

let rpcId = 0;

async function mcpOnce<T = any>(tool: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(TESTNET.registry.mcp, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: { network: 'testnet', ...args } } }),
  });
  if (res.status === 429) throw new Error(`Registry MCP rate limited; retry after ${res.headers.get('retry-after')} s`);
  let text = await res.text();
  if (text.startsWith('event:') || text.startsWith('data:')) {
    text = text
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5))
      .join('');
  }
  const body = JSON.parse(text);
  if (body.error) throw new Error(`MCP ${tool}: ${JSON.stringify(body.error)}`);
  const result = body.result;
  if (result?.isError) throw new Error(`MCP ${tool} failed: ${JSON.stringify(result.content)}`);
  if (result?.structuredContent !== undefined) return result.structuredContent as T;
  const textPart = result?.content?.find((c: any) => c.type === 'text')?.text;
  try {
    return JSON.parse(textPart) as T;
  } catch {
    return textPart as T;
  }
}

const mcpWithRetries = withRetries({ call: mcpOnce });

export async function mcp<T = any>(tool: string, args: Record<string, unknown>): Promise<T> {
  return mcpWithRetries.call(tool, args);
}

export interface BuiltCall {
  contract_address: { index: number; subindex: number };
  receive_name: string;
  parameter_hex: string;
  suggested_energy: number;
}

/** Sign and submit a payload built by one of the MCP `build_*` tools. */
export async function submitBuilt(built: BuiltCall, role: string): Promise<Final> {
  const tx = Transaction.updateContract(
    {
      amount: CcdAmount.zero(),
      address: ContractAddress.create(built.contract_address.index, built.contract_address.subindex),
      receiveName: ReceiveName.fromString(built.receive_name),
      message: Parameter.fromHexString(built.parameter_hex),
    },
    Energy.create(built.suggested_energy),
  );
  const sub = await submitAs(tx as any, role);
  return waitFinal(sub.hash);
}

export async function checkBadge(badge: string): Promise<any> {
  const res = await fetch(`${TESTNET.registry.rest}/check-badge/${badge}?network=testnet`);
  return res.json();
}
