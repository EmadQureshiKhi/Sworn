/**
 * Local key store for testnet wallets and accounts.
 *
 * Layout under SWORN_KEYS_DIR (default <repo>/internal/keys, which is git-ignored):
 *   wallets/<wallet>.mnemonic        24-word BIP39 phrase, one per simulated person or company (0600)
 *   identities/<wallet>-ip<i>-id<n>.json  identity object returned by the identity provider (0600)
 *   accounts/<role>.export           per-account key file in the Concordium wallet export format (0600)
 *   accounts.json                    public index: role -> wallet, derivation path, address
 *
 * Secrets are never printed. Agents receive only their own accounts/<role>.export file.
 */
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { ConcordiumHdWallet } from '@concordium/web-sdk/wasm';
import { AccountAddress, buildAccountSigner, parseWallet, type AccountSigner } from '@concordium/web-sdk';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const keysDir = resolve(process.env.SWORN_KEYS_DIR ?? join(here, '../../../internal/keys'));

function ensureDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

function writeSecret(path: string, data: string) {
  ensureDir(dirname(path));
  writeFileSync(path, data, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export interface AccountRecord {
  role: string;
  wallet: string;
  ipIndex: number;
  identityIndex: number;
  credNumber: number;
  address: string;
  credId: string;
  deployTx?: string;
  dropRequested?: string;
}

const indexPath = () => join(keysDir, 'accounts.json');

export function readAccounts(): Record<string, AccountRecord> {
  return existsSync(indexPath()) ? JSON.parse(readFileSync(indexPath(), 'utf8')) : {};
}

export function saveAccount(rec: AccountRecord) {
  const all = readAccounts();
  all[rec.role] = rec;
  ensureDir(keysDir);
  writeFileSync(indexPath(), JSON.stringify(all, null, 2) + '\n', { mode: 0o600 });
}

export function account(role: string): AccountRecord {
  const rec = readAccounts()[role];
  if (!rec) throw new Error(`No account with role "${role}" in ${indexPath()}`);
  return rec;
}

/** Load a wallet's phrase, creating a fresh 24-word one the first time. Never logs the phrase. */
export function walletPhrase(wallet: string, { create = false } = {}): string {
  const path = join(keysDir, 'wallets', `${wallet}.mnemonic`);
  if (existsSync(path)) {
    const phrase = readFileSync(path, 'utf8').trim();
    if (!validateMnemonic(phrase, wordlist)) throw new Error(`Invalid mnemonic in ${path}`);
    return phrase;
  }
  if (!create) throw new Error(`Wallet "${wallet}" does not exist (${path})`);
  const phrase = generateMnemonic(wordlist, 256);
  writeSecret(path, phrase + '\n');
  return phrase;
}

/** Hex seed as the Concordium wallets derive it from the phrase (BIP39, empty passphrase). */
export function walletSeedHex(wallet: string): string {
  return Buffer.from(mnemonicToSeedSync(walletPhrase(wallet))).toString('hex');
}

export function hdWallet(wallet: string): ConcordiumHdWallet {
  return ConcordiumHdWallet.fromSeedPhrase(walletPhrase(wallet), 'Testnet');
}

export function identityPath(wallet: string, ipIndex: number, identityIndex: number) {
  return join(keysDir, 'identities', `${wallet}-ip${ipIndex}-id${identityIndex}.json`);
}

export function saveIdentity(wallet: string, ipIndex: number, identityIndex: number, idObject: unknown) {
  writeSecret(identityPath(wallet, ipIndex, identityIndex), JSON.stringify(idObject, null, 2));
}

export function loadIdentity<T = any>(wallet: string, ipIndex: number, identityIndex: number): T {
  return JSON.parse(readFileSync(identityPath(wallet, ipIndex, identityIndex), 'utf8'));
}

const exportPath = (role: string) => join(keysDir, 'accounts', `${role}.export`);

/** Write a per-account key file in the Concordium wallet export format, readable by parseWallet and concordium-client. */
export function writeAccountExport(rec: AccountRecord) {
  const w = hdWallet(rec.wallet);
  const signKey = w.getAccountSigningKey(rec.ipIndex, rec.identityIndex, rec.credNumber).toString('hex');
  const verifyKey = w.getAccountPublicKey(rec.ipIndex, rec.identityIndex, rec.credNumber).toString('hex');
  const file = {
    type: 'concordium-browser-wallet-account',
    v: 0,
    environment: 'testnet',
    value: {
      accountKeys: { keys: { '0': { keys: { '0': { signKey, verifyKey } }, threshold: 1 } }, threshold: 1 },
      credentials: { '0': rec.credId },
      address: rec.address,
    },
  };
  writeSecret(exportPath(rec.role), JSON.stringify(file, null, 2));
}

/** Signer for one role, loaded from that role's export file only. */
export function signerFor(role: string): { address: AccountAddress.Type; signer: AccountSigner } {
  const exp = parseWallet(readFileSync(exportPath(role), 'utf8'));
  return { address: AccountAddress.fromBase58(exp.value.address), signer: buildAccountSigner(exp) };
}
