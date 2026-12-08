/**
 * Point clouds for the reports on the rail, drawn as the Sworn seal: a disc broken along an S into two halves,
 * standing upright over the water. The report in focus is a large seal whose halves part while the report is
 * open and close when it settles; every other report is a small seal. Built once on the CPU in local coordinates
 * (the disc in the x/y plane, facing z, centred on the origin).
 */
export interface Cloud {
  pos: Float32Array;
  col: Float32Array;
}

export const SEAL_RADIUS = 5.6;
const TURN = (-30 * Math.PI) / 180;
const LIGHT: [number, number, number] = [1, 0.97, 0.93];
const ACCENT: [number, number, number] = [1, 0.36, 0.13];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Which half of the seal a point in the disc belongs to (before the turn): the S runs top to bottom. */
function leftHalf(x: number, y: number, R: number) {
  const inUpper = x * x + (y - R / 2) ** 2 <= (R / 2) ** 2;
  const inLower = x * x + (y + R / 2) ** 2 <= (R / 2) ** 2;
  return (x < 0 && !inLower) || (x >= 0 && inUpper);
}

class Builder {
  pos: number[] = [];
  col: number[] = [];
  push(x: number, y: number, z: number, b: number, tint: [number, number, number]) {
    // turn the seal in its own plane to match the logo
    const c = Math.cos(TURN);
    const s = Math.sin(TURN);
    this.pos.push(x * c - y * s, x * s + y * c, z);
    this.col.push(tint[0] * b, tint[1] * b, tint[2] * b);
  }
  done(): Cloud {
    return { pos: new Float32Array(this.pos), col: new Float32Array(this.col) };
  }
}

/**
 * One half of a seal (side 0 = the light half, 1 = the accent half). Faces carry the seal's engraving, a rim and
 * a dashed inner ring, so the disc reads as a seal and not a plain coin.
 */
export function sealHalf(side: 0 | 1, R: number, density: number, tint?: [number, number, number], seed = 3): Cloud {
  const r = rng(seed + side * 101);
  const b = new Builder();
  const T = R * 0.16;
  const color = tint ?? (side === 0 ? LIGHT : ACCENT);
  const mine = (x: number, y: number) => leftHalf(x, y, R) === (side === 0);
  const faces = Math.round(2600 * density);
  for (let i = 0; i < faces; i++) {
    const a = r() * Math.PI * 2;
    const rr = R * Math.sqrt(r());
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (!mine(x, y)) continue;
    const t = rr / R;
    // engraving: a bright rim band, a dashed ring at two thirds, a soft field
    let k = 0.42 + 0.2 * r();
    if (t > 0.86) k = 0.95;
    else if (t > 0.6 && t < 0.68 && Math.floor((a / (Math.PI * 2)) * 36) % 2 === 0) k = 0.9;
    const z = (r() < 0.5 ? -1 : 1) * T / 2;
    b.push(x, y, z, k, color);
  }
  // rim around the outer edge
  for (let i = 0; i < 700 * density; i++) {
    const a = r() * Math.PI * 2;
    const x = Math.cos(a) * R;
    const y = Math.sin(a) * R;
    if (!mine(x, y)) continue;
    b.push(x, y, (r() - 0.5) * T, 0.85, color);
  }
  // the seam wall along the S
  for (let i = 0; i < 420 * density; i++) {
    const u = r();
    const upper = u < 0.5;
    const a = (upper ? u * 2 : (u - 0.5) * 2) * Math.PI;
    const cy = upper ? R / 2 : -R / 2;
    const x = upper ? Math.sin(a) * (R / 2) : -Math.sin(a) * (R / 2);
    const y = cy + Math.cos(a) * (R / 2) * (upper ? 1 : 1);
    b.push(x, y, (r() - 0.5) * T, 0.7, color);
  }
  return b.done();
}

/** Ripple particles under the focused seal: x = angle, y = ring index (0..2), z/w = jitter. */
export function rippleSeeds(n = 1500): Float32Array {
  const r = rng(17);
  const out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = r() * Math.PI * 2;
    out[i * 4 + 1] = i % 3;
    out[i * 4 + 2] = r() * 2 - 1;
    out[i * 4 + 3] = r();
  }
  return out;
}

/** A faint line of points from the seal down to the water. */
export function beam(height: number, n = 160): Cloud {
  const r = rng(29);
  const pos: number[] = [];
  const col: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    pos.push((r() - 0.5) * 0.06, t * height, (r() - 0.5) * 0.06);
    const k = 0.15 + 0.35 * t;
    col.push(k, k * 0.97, k * 0.93);
  }
  return { pos: new Float32Array(pos), col: new Float32Array(col) };
}
