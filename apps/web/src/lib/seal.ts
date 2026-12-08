/**
 * Sealed delivery in the browser, byte-compatible with packages/chain/src/seal.ts: ephemeral X25519,
 * HKDF-SHA256 (salt = ephemeral public key || recipient public key, info = "sworn/v1/seal"), AES-256-GCM with
 * the info string as associated data. Only the holder of the recipient's private key can open it.
 */
import { x25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';

const INFO = new TextEncoder().encode('sworn/v1/seal');

export interface Sealed {
  v: 1;
  alg: 'X25519-HKDF-SHA256-AES256GCM';
  epk: string;
  iv: string;
  ct: string;
  tag: string;
}

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64u(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const concat = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};

/** Encrypt `plaintext` to the recipient's raw X25519 public key (base64url, as in the programme's terms). */
export async function seal(recipientPublicKey: string, plaintext: Uint8Array): Promise<Sealed> {
  const rpk = unb64u(recipientPublicKey);
  if (rpk.length !== 32) throw new Error('the recipient key is not a 32-byte X25519 public key');
  const eph = x25519.utils.randomSecretKey();
  const epk = x25519.getPublicKey(eph);
  const shared = x25519.getSharedSecret(eph, rpk);
  const key = hkdf(sha256, shared, concat(epk, rpk), INFO, 32);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await crypto.subtle.importKey('raw', key as Uint8Array<ArrayBuffer>, 'AES-GCM', false, ['encrypt']);
  // WebCrypto returns the ciphertext with the 16-byte tag appended; the envelope keeps them apart.
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: INFO, tagLength: 128 }, k, plaintext as Uint8Array<ArrayBuffer>));
  return { v: 1, alg: 'X25519-HKDF-SHA256-AES256GCM', epk: b64u(epk), iv: b64u(iv), ct: b64u(out.slice(0, -16)), tag: b64u(out.slice(-16)) };
}
