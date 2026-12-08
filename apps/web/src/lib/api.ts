/** The Sworn service's public API. Every fact it returns links to the chain, where it can be checked. */
export const API = (import.meta.env.VITE_SWORN_API as string | undefined)?.replace(/\/$/, '') ?? 'http://localhost:4300';
export const EXPLORER = 'https://ccdexplorer.io/testnet';
export const explorerTx = (h: string) => `${EXPLORER}/transaction/${h}`;
export const explorerAccount = (a: string) => `${EXPLORER}/account/${a}`;
export const explorerInstance = (i: number, s = 0) => `${EXPLORER}/instance/${i}/${s}`;

export async function get<T = any>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? `${res.status}`);
  return body as T;
}

/** Schema JSON helpers: options are {Some:[x]} or {None:[]}, enums are {Variant: ...}. */
export const opt = <T = any>(o: any): T | undefined => (o && typeof o === 'object' && 'Some' in o ? (o.Some[0] as T) : undefined);
export const tag = (v: any): string => (v && typeof v === 'object' ? Object.keys(v)[0] ?? '' : String(v ?? ''));
export const ccd = (micro: string | number | bigint | undefined) => (micro === undefined ? '' : `${(Number(micro) / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 6 })} CCD`);
export const asset = (amount: string | number | undefined, symbol: string, decimals = 6) =>
  amount === undefined ? '' : `${(Number(amount) / 10 ** decimals).toLocaleString('en-GB', { maximumFractionDigits: decimals })} ${symbol}`;
/** Times read in UTC everywhere, as on the dashboard. */
export const when = (ts: string | number | undefined) => (ts === undefined ? '' : `${new Date(ts).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' })} UTC`);
