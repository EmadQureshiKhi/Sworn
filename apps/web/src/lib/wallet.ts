/**
 * Wallets, through @concordium/wallet-connectors:
 * - Concordium Wallet for Web, the browser extension: sendSponsoredTransaction for calls Sworn has already
 *   co-signed as fee sponsor, and requestVerifiablePresentationV1 for anchored eligibility proofs.
 * - The Concordium mobile wallet (or CryptoX) over WalletConnect: signAndSendSponsoredTransaction when the wallet
 *   offers it. Proofs from a phone (the Concordium ID App) go through Concordium's verification modal; see idapp.ts.
 * The page never holds a key: Sworn builds and sponsors each call, the wallet shows it to its owner, signs and submits.
 */
import type { WalletApi } from '@concordium/browser-wallet-api-helpers';
import type { WalletConnectConnection, WalletConnectConnector } from '@concordium/wallet-connectors';
import { plainJson } from './json';

export const TESTNET_GENESIS = '4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796';

export class WalletError extends Error {
  constructor(
    readonly code: 'WALLET_NOT_FOUND' | 'WALLET_REJECTED' | 'WALLET_WRONG_NETWORK' | 'WALLET_ERROR' | 'WALLET_UNSUPPORTED',
    message: string,
  ) {
    super(message);
  }
}

/** Wallet errors arrive as Error objects, strings, WalletConnect error objects or undefined: give them a code. */
export function walletError(e: unknown): WalletError {
  if (e instanceof WalletError) return e;
  const message = typeof e === 'string' ? e : e instanceof Error ? e.message : e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : '';
  if (/not detected|no provider/i.test(message)) return new WalletError('WALLET_NOT_FOUND', message);
  if (/reject|denied|declin|cancel|closed|user disconnected/i.test(message)) return new WalletError('WALLET_REJECTED', message || 'Declined in the wallet.');
  if (/unsupported|not supported|unknown method|method not found|missing or invalid/i.test(message)) return new WalletError('WALLET_UNSUPPORTED', message);
  return new WalletError('WALLET_ERROR', message || 'The wallet did not complete the request.');
}

export type WalletKind = 'web' | 'mobile';

/** The subset of the Wallet for Web API this page uses (a development stand-in implements the same). */
export type WebApi = Pick<WalletApi, 'sendSponsoredTransaction' | 'requestVerifiablePresentationV1' | 'signMessage'>;

/** A connected wallet: Wallet for Web (`api`) or a mobile wallet over WalletConnect (`connection`). */
export type WalletSession =
  | { kind: 'web'; api: WebApi; account: string; chain: string | undefined; onTestnet: boolean; label: string }
  | { kind: 'mobile'; connection: WalletConnectConnection; account: string; chain: string; onTestnet: true; label: string; methods: string[] };

type Listener = (s: WalletSession | undefined) => void;

let session: WalletSession | undefined;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l(session));

export const currentSession = () => session;
export function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const isTestnet = (chain: string | undefined) => String(chain ?? '').toLowerCase() === TESTNET_GENESIS;

/** Connects Wallet for Web and checks that it is on Concordium testnet. */
export async function connectWalletForWeb(): Promise<WalletSession> {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('standin')) {
    // Development only (stripped from production builds): a stand-in wallet that forwards to a local test signer.
    const { connectStandIn } = await import('../dev/standin');
    const standIn = await connectStandIn();
    session = standIn;
    emit();
    return standIn;
  }
  let connector;
  try {
    const { BrowserWalletConnector } = await import('@concordium/wallet-connectors');
    connector = await BrowserWalletConnector.create({
      onAccountChanged: (_c, address) => {
        if (session?.kind !== 'web') return;
        session = address ? { ...session, account: address } : undefined;
        emit();
      },
      onChainChanged: (_c, genesisHash) => {
        if (session?.kind !== 'web') return;
        session = { ...session, chain: genesisHash, onTestnet: isTestnet(genesisHash) };
        emit();
      },
      onConnected: () => undefined,
      onDisconnected: () => {
        if (session?.kind !== 'web') return;
        session = undefined;
        emit();
      },
    });
  } catch {
    throw new WalletError('WALLET_NOT_FOUND', 'Concordium Wallet for Web was not found in this browser.');
  }
  try {
    await connector.connect();
    const api = connector.client as unknown as WalletApi;
    const account = (await api.getMostRecentlySelectedAccount()) ?? (await connector.getConnectedAccount());
    if (!account) throw new WalletError('WALLET_REJECTED', 'No account was connected.');
    const chain = await api.getSelectedChain();
    session = { kind: 'web', api, account, chain, onTestnet: isTestnet(chain), label: 'Wallet for Web' };
    emit();
    return session;
  } catch (e) {
    throw walletError(e);
  }
}

/* ---------- Mobile wallet over WalletConnect ---------- */

let mobileConnector: Promise<WalletConnectConnector> | undefined;

/** The WalletConnect project id: VITE_WALLETCONNECT_PROJECT_ID, else the one Concordium publishes for dApps in wallet-connectors. */
export async function walletConnectProjectId(): Promise<string> {
  const own = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID?.trim();
  if (own) return own;
  const { CONCORDIUM_WALLET_CONNECT_PROJECT_ID } = await import('@concordium/wallet-connectors');
  return CONCORDIUM_WALLET_CONNECT_PROJECT_ID;
}

export const appMetadata = () => ({
  name: 'Sworn',
  description: 'Accountable security reporting for AI agents, on Concordium testnet',
  url: location.origin,
  icons: [`${location.origin}${location.pathname.replace(/[^/]*$/, '')}favicon.svg`],
});

async function getMobileConnector(): Promise<WalletConnectConnector> {
  mobileConnector ??= (async () => {
    const wc = await import('@concordium/wallet-connectors');
    const network = wc.withGenesisChainId(wc.TESTNET);
    const projectId = await walletConnectProjectId();
    return wc.WalletConnectConnector.create(
      // A storage prefix of its own, so this client never touches the sessions of the ID App modal's client.
      { projectId, metadata: appMetadata(), customStoragePrefix: 'sworn-mobile-wallet' },
      {
        onAccountChanged: (_c, address) => {
          if (session?.kind !== 'mobile') return;
          session = address ? { ...session, account: address } : undefined;
          emit();
        },
        onChainChanged: () => undefined,
        onConnected: () => undefined,
        onDisconnected: () => {
          if (session?.kind !== 'mobile') return;
          session = undefined;
          emit();
        },
      },
      network,
      undefined,
      { ...wc.createWalletConnectModalConfig(network), projectId },
    );
  })();
  mobileConnector.catch(() => (mobileConnector = undefined));
  return mobileConnector;
}

/** Opens WalletConnect's QR modal (a deep link on phones). Resolves undefined when the modal is closed. */
export async function connectMobileWallet(): Promise<WalletSession | undefined> {
  let connector;
  try {
    connector = await getMobileConnector();
  } catch (e) {
    throw new WalletError('WALLET_ERROR', `WalletConnect could not start: ${walletError(e).message}`);
  }
  try {
    const connection = await connector.connect();
    if (!connection) return undefined;
    const ns = connection.session.namespaces.ccd as { methods?: string[] } | undefined;
    const peer = (connection.session as { peer?: { metadata?: { name?: string } } }).peer?.metadata?.name;
    session = {
      kind: 'mobile',
      connection,
      account: connection.getConnectedAccount(),
      chain: connection.chainId,
      onTestnet: true,
      label: peer ? `${peer} (WalletConnect)` : 'Mobile wallet (WalletConnect)',
      methods: ns?.methods ?? [],
    };
    emit();
    return session;
  } catch (e) {
    throw walletError(e);
  }
}

export async function disconnectWallet() {
  const s = session;
  session = undefined;
  emit();
  if (s?.kind === 'mobile') await s.connection.disconnect().catch(() => undefined);
}

/* ---------- Operations ---------- */

/** Whether the wallet can sign a transaction Sworn's sponsor has already signed (Sworn pays the fee). */
export const canSendSponsored = (s: WalletSession) => s.kind === 'web' || s.methods.includes('sign_and_send_sponsored_transaction');

/**
 * Sign and submit a Sworn contract call that Sworn's sponsor already signed. The module schema lets the wallet
 * show the call's parameters in readable form. Returns the transaction hash.
 */
export async function sendSponsored(s: WalletSession, txJson: unknown, schemaBase64: string): Promise<string> {
  const { AccountAddress, Transaction } = await import('@concordium/web-sdk');
  const tx = Transaction.signableFromJSON(txJson as Parameters<typeof Transaction.signableFromJSON>[0]);
  try {
    if (s.kind === 'web') return await s.api.sendSponsoredTransaction(s.account, tx as never, { type: 'module', value: schemaBase64 } as never);
    const { moduleSchemaFromBase64 } = await import('@concordium/wallet-connectors');
    return await s.connection.signAndSendSponsoredTransaction(AccountAddress.fromBase58(s.account), tx, moduleSchemaFromBase64(schemaBase64));
  } catch (e) {
    throw walletError(e);
  }
}

/** Sign a text message with the connected account's keys (the account's own signature, not a transaction). */
export async function signText(s: WalletSession, message: string): Promise<unknown> {
  try {
    if (s.kind === 'web') return plainJson(await s.api.signMessage(s.account, message));
    return plainJson(await s.connection.signMessage(s.account, { type: 'StringMessage', value: message }));
  } catch (e) {
    throw walletError(e);
  }
}

/** An anchored V1 proof from Wallet for Web; the request JSON is passed as is. Returns plain JSON. */
export async function requestPresentationV1(s: WalletSession, request: unknown): Promise<unknown> {
  if (s.kind !== 'web') throw new WalletError('WALLET_UNSUPPORTED', 'Use the ID App option for proofs from a phone.');
  try {
    return plainJson(await s.api.requestVerifiablePresentationV1(request as Parameters<WalletApi['requestVerifiablePresentationV1']>[0]));
  } catch (e) {
    throw walletError(e);
  }
}

/** True when two addresses are aliases of one account (their first 29 bytes match). */
export async function sameAccount(a: string, b: string): Promise<boolean> {
  if (a === b) return true;
  try {
    const { AccountAddress } = await import('@concordium/web-sdk');
    const x = AccountAddress.fromBase58(a).decodedAddress;
    const y = AccountAddress.fromBase58(b).decodedAddress;
    for (let i = 0; i < 29; i++) if (x[i] !== y[i]) return false;
    return true;
  } catch {
    return false;
  }
}
