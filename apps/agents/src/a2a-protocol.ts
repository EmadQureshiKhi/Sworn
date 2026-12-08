/**
 * The A2A wire shapes Sworn's agents speak, in one place. A server answers both A2A 1.0 (`SendMessage`, `GetTask`,
 * `ROLE_*` and `TASK_STATE_*` names, result wrapped as {task}) and A2A 0.3 (`message/send`, `tasks/get`, `kind`
 * fields), at the same URL, as the 1.0 specification allows. Payments follow the a2a-x402 extension: a task waits in
 * input-required with `x402.payment.required`, the client answers with `x402.payment.payload`, and the merchant's
 * final message carries `x402.payment.receipts`.
 */
export const A2A_X402_EXTENSIONS = ['https://github.com/google-a2a/a2a-x402/v0.1', 'https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2'];

export type TaskState = 'submitted' | 'working' | 'input-required' | 'completed' | 'failed' | 'rejected' | 'canceled';
export type Wire = '1.0' | '0.3';

export interface Part {
  text?: string;
  data?: unknown;
}

export interface Task {
  id: string;
  contextId: string;
  state: TaskState;
  text: string;
  metadata?: Record<string, unknown>;
  artifacts: { artifactId: string; name: string; data: unknown }[];
  updatedAt: string;
}

const V1_STATE: Record<TaskState, string> = {
  submitted: 'TASK_STATE_SUBMITTED',
  working: 'TASK_STATE_WORKING',
  'input-required': 'TASK_STATE_INPUT_REQUIRED',
  completed: 'TASK_STATE_COMPLETED',
  failed: 'TASK_STATE_FAILED',
  rejected: 'TASK_STATE_REJECTED',
  canceled: 'TASK_STATE_CANCELED',
};
const FROM_V1 = Object.fromEntries(Object.entries(V1_STATE).map(([k, v]) => [v, k])) as Record<string, TaskState>;

/** A task in the framing the caller used. */
export function taskOnWire(t: Task, wire: Wire) {
  const messageId = `${t.id}-${t.updatedAt}`;
  if (wire === '1.0') {
    return {
      id: t.id,
      contextId: t.contextId,
      status: { state: V1_STATE[t.state], timestamp: t.updatedAt, message: { messageId, taskId: t.id, contextId: t.contextId, role: 'ROLE_AGENT', parts: [{ text: t.text }], metadata: t.metadata } },
      artifacts: t.artifacts.map((a) => ({ artifactId: a.artifactId, name: a.name, parts: [{ data: a.data, mediaType: 'application/json' }] })),
    };
  }
  return {
    kind: 'task',
    id: t.id,
    contextId: t.contextId,
    status: { state: t.state, timestamp: t.updatedAt, message: { kind: 'message', messageId, taskId: t.id, contextId: t.contextId, role: 'agent', parts: [{ kind: 'text', text: t.text }], metadata: t.metadata } },
    artifacts: t.artifacts.map((a) => ({ artifactId: a.artifactId, name: a.name, parts: [{ kind: 'data', data: a.data }] })),
  };
}

/** A task read back from either framing. */
export function taskFromWire(raw: any): Task {
  const t = raw?.task ?? raw;
  const state = (FROM_V1[t?.status?.state] ?? t?.status?.state) as TaskState;
  const msg = t?.status?.message;
  return {
    id: t?.id,
    contextId: t?.contextId,
    state,
    text: (msg?.parts ?? []).map((p: any) => p.text ?? '').join(''),
    metadata: msg?.metadata,
    artifacts: (t?.artifacts ?? []).map((a: any) => ({ artifactId: a.artifactId, name: a.name, data: (a.parts ?? []).find((p: any) => p.data !== undefined)?.data })),
    updatedAt: t?.status?.timestamp,
  };
}

/** The data part of a message (the skill and its input), whichever framing it came in. */
export function dataOf(message: any): any {
  const parts: any[] = message?.parts ?? [];
  const data = parts.find((p) => p?.data !== undefined)?.data;
  if (data !== undefined) return data;
  const text = parts.map((p) => p?.text ?? '').join('');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

/** A client message in 0.3 framing (the framing every a2a-x402 source specifies). */
export function message03(parts: Part[], extra: { taskId?: string; contextId?: string; metadata?: Record<string, unknown> } = {}) {
  return {
    kind: 'message',
    role: 'user',
    messageId: crypto.randomUUID(),
    parts: parts.map((p) => (p.data !== undefined ? { kind: 'data', data: p.data } : { kind: 'text', text: p.text ?? '' })),
    ...extra,
  };
}

/** Call an A2A JSON-RPC endpoint with message/send (0.3) and the a2a-x402 extension activated. */
export async function sendMessage(endpoint: string, message: unknown): Promise<Task> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-A2A-Extensions': A2A_X402_EXTENSIONS.join(', ') },
    body: JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method: 'message/send', params: { message } }),
  });
  const body: any = await res.json().catch(() => ({}));
  if (body.error) throw new Error(`A2A ${endpoint}: ${body.error.message} (${body.error.code})`);
  if (!res.ok || !body.result) throw new Error(`A2A ${endpoint}: HTTP ${res.status}`);
  return taskFromWire(body.result);
}

/** The JSON-RPC A2A endpoint an agent card names (A2A 1.0 `supportedInterfaces`, or a 0.3 top-level `url`). */
export function a2aEndpoint(card: any): string | undefined {
  const iface = (card?.supportedInterfaces ?? []).find((i: any) => i?.protocolBinding === 'JSONRPC');
  return iface?.url;
}
