/**
 * Sealed delivery: anyone can encrypt to a recipient's X25519 public key; only the recipient can open.
 * ECIES over node:crypto: ephemeral X25519, HKDF-SHA256 (salt = ephemeral pub || recipient pub,
 * info = "sworn/v1/seal"), AES-256-GCM with the info string as associated data.
 */
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from 'node:crypto';

const INFO = Buffer.from('sworn/v1/seal');
const b64u = (b: Buffer) => b.toString('base64url');

export interface X25519KeyPair {
  /** Raw 32-byte public key, base64url. */
  publicKey: string;
  /** PKCS#8 DER private key, base64url. Secret. */
  privateKey: string;
}

export interface Sealed {
  v: 1;
  alg: 'X25519-HKDF-SHA256-AES256GCM';
  epk: string;
  iv: string;
  ct: string;
  tag: string;
}

export function generateX25519(): X25519KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { publicKey: rawPublic(publicKey), privateKey: b64u(privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer) };
}

function rawPublic(k: KeyObject): string {
  return (k.export({ format: 'jwk' }) as { x: string }).x;
}

const publicFromRaw = (raw: string) => createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: raw }, format: 'jwk' });
const privateFromDer = (der: string) => createPrivateKey({ key: Buffer.from(der, 'base64url'), format: 'der', type: 'pkcs8' });

function key(shared: Buffer, epk: string, rpk: string): Buffer {
  return Buffer.from(hkdfSync('sha256', shared, Buffer.concat([Buffer.from(epk, 'base64url'), Buffer.from(rpk, 'base64url')]), INFO, 32));
}

export function seal(recipientPublicKey: string, plaintext: Uint8Array): Sealed {
  const eph = generateKeyPairSync('x25519');
  const epk = rawPublic(eph.publicKey);
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: publicFromRaw(recipientPublicKey) });
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(shared, epk, recipientPublicKey), iv);
  c.setAAD(INFO);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return { v: 1, alg: 'X25519-HKDF-SHA256-AES256GCM', epk, iv: b64u(iv), ct: b64u(ct), tag: b64u(c.getAuthTag()) };
}

export function open(pair: X25519KeyPair, sealed: Sealed): Buffer {
  if (sealed.v !== 1 || sealed.alg !== 'X25519-HKDF-SHA256-AES256GCM') throw new Error('Unsupported sealed envelope');
  const shared = diffieHellman({ privateKey: privateFromDer(pair.privateKey), publicKey: publicFromRaw(sealed.epk) });
  const d = createDecipheriv('aes-256-gcm', key(shared, sealed.epk, pair.publicKey), Buffer.from(sealed.iv, 'base64url'));
  d.setAAD(INFO);
  d.setAuthTag(Buffer.from(sealed.tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(sealed.ct, 'base64url')), d.final()]);
}
