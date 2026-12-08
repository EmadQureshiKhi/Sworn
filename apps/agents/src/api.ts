/** Client side of the Sworn service: REST calls and sponsor-first transactions signed locally. */
import { AccountAddress, CcdAmount, Energy, ReceiveName, signMessage, Transaction, TransactionExpiry } from '@concordium/web-sdk';
import { blockItemHash, encode, grpc, signerFor, sponsorRequestMessage, swornAddress, swornEvents, swornView, txShape, waitFinal, type SwornFinal } from '@sworn/chain';
import { API } from './common.js';

export async function api<T = any>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init?.method ?? (init?.body === undefined ? 'GET' : 'POST'),
    headers: init?.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body, (_k, v) => (typeof v === 'bigint' ? (v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString()) : v)),
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${path} -> ${res.status} ${body?.error ?? text}`);
  return body as T;
}

let sponsorAddress: string | undefined;

/**
 * Call the Sworn contract from `role`'s own account with Sworn's sponsor paying the fee: build the
 * transaction, have the service add the sponsor signature, sign as sender here, submit, and confirm the
 * locally computed hash on the node.
 */
export async function sponsoredCall(entry: string, value: unknown, role: string, opts: { amount?: bigint; agentToken?: number } = {}): Promise<SwornFinal> {
  sponsorAddress ??= (await api('/health')).sponsor.address as string;
  const me = signerFor(role);
  const amount = opts.amount ?? 0n;
  const dry = await swornView(entry, value, me.address.toString(), amount);
  const { nonce } = await grpc().getNextAccountNonce(me.address);
  const built = (
    Transaction.updateContract(
      { amount: CcdAmount.fromMicroCcd(amount), address: swornAddress(), receiveName: ReceiveName.fromString(`sworn.${entry}`), message: encode(entry, value) },
      Energy.create((dry.usedEnergy * 13n) / 10n + 500n),
    ) as any
  )
    .addMetadata({ sender: me.address, nonce, expiry: TransactionExpiry.futureMinutes(5) })
    .addSponsor(AccountAddress.fromBase58(sponsorAddress))
    .build();
  // The request is signed with the sender's account keys, so nobody else can spend this account's sponsorship.
  const sender_signature = await signMessage(me.address, sponsorRequestMessage(built), me.signer);
  const { transaction } = await api('/sponsor', { body: { transaction: Transaction.toJSON(built), agent_token: opts.agentToken, sender_signature } });
  const sponsored = Transaction.signableFromJSON(transaction);
  // Sign only what was built here: the sponsor adds its own signature and nothing else. A changed payload, energy,
  // nonce, expiry or sponsor from a compromised or buggy service is refused before the agent's key touches it.
  if (txShape(sponsored) !== txShape(built)) throw new Error(`the sponsor returned a different transaction from the one built for ${entry}; not signing`);
  const finalized = Transaction.finalize(await Transaction.sign(sponsored as any, me.signer));
  const hash = blockItemHash(finalized);
  const remote = (await grpc().sendTransaction(finalized)).toString();
  if (remote !== hash) throw new Error(`hash mismatch: local ${hash} node ${remote}`);
  const final = await waitFinal(hash);
  return { ...final, events: swornEvents(final) };
}
