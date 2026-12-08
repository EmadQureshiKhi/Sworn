/**
 * Development only, never in a production build (wallet.ts imports it behind import.meta.env.DEV).
 * A stand-in for Wallet for Web used to test the account page end to end on testnet without the extension:
 * it forwards each request to scripts/dev/standin-signer.ts on 127.0.0.1, which holds the test keys. No key reaches
 * the browser. Open the page with ?standin=hunter (the hunting agent's owner) or ?standin=programme.
 */
import { TESTNET_GENESIS, type WalletSession, type WebApi } from '../lib/wallet';

const SIGNER = 'http://127.0.0.1:4399';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${SIGNER}${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error ?? `stand-in signer ${res.status}`);
  return out as T;
}

export async function connectStandIn(): Promise<WalletSession> {
  const role = new URLSearchParams(location.search).get('standin') || 'hunter';
  const { account } = await call<{ account: string }>(`/account?role=${encodeURIComponent(role)}`);
  const { Transaction } = await import('@concordium/web-sdk');
  const api = {
    async sendSponsoredTransaction(_account: unknown, tx: unknown) {
      const transaction = JSON.parse(JSON.stringify(Transaction.toJSON(tx as never), (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
      return (await call<{ hash: string }>('/sponsored', { role, transaction })).hash;
    },
    async signMessage(_account: unknown, message: string) {
      return (await call<{ signature: unknown }>('/sign', { role, message })).signature;
    },
    async requestVerifiablePresentationV1(request: unknown) {
      return (await call<{ presentation: unknown }>('/presentation', { role, request: JSON.parse(JSON.stringify(request, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) })).presentation;
    },
  } as unknown as WebApi;
  return { kind: 'web', api, account, chain: TESTNET_GENESIS, onTestnet: true, label: `Stand-in wallet (${role}, local test signer)` };
}
