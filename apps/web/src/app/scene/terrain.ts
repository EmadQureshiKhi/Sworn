/**
 * The rail drawn as a strait: a channel that runs south to north between rocky shores. Reports travel up it
 * stage by stage, narrow through the verdict (the chokepoint) and come to rest in the anchorage at the north end.
 * Shared by the height worker and the scene, so markers sit in the same channel the terrain is carved around.
 */
export const MAP = { x0: -150, x1: 150, z0: -260, z1: 260 } as const;

export type Stage = 'commit' | 'staked' | 'judged' | 'appealed' | 'final';

/** Where each stage sits along the channel (z, south to north). */
export const STAGE_Z: Record<Stage, number> = { commit: -205, staked: -120, judged: 18, appealed: 82, final: 170 };

/** Gates drawn as labels in the scene. */
export const GATES = [
  { id: 'commit', label: 'S-GATE', sub: 'COMMIT', z: -232 },
  { id: 'verdict', label: 'NARROWS', sub: 'VERDICT', z: -40 },
  { id: 'appeal', label: 'MID-CH', sub: 'APPEAL', z: 55 },
  { id: 'settled', label: 'N-GATE', sub: 'ANCHORAGE', z: 142 },
] as const;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const channelCenter = (z: number) => 14 * Math.sin(z * 0.011 + 0.4) + 7 * Math.sin(z * 0.027 + 1.9);
export const channelSlope = (z: number) => 14 * 0.011 * Math.cos(z * 0.011 + 0.4) + 7 * 0.027 * Math.cos(z * 0.027 + 1.9);
export const channelHalfWidth = (z: number) =>
  17 + 3.5 * Math.sin(z * 0.021 + 2.1) - 7 * Math.exp(-(((z + 40) / 30) ** 2)) + 30 * smooth(125, 195, z);

/** 2D simplex noise (Gustavson), seeded, in [-1, 1]. */
export function simplex(seed = 7) {
  const gx = [1, -1, 1, -1, 1, -1, 0, 0];
  const gy = [1, 1, -1, -1, 0, 0, 1, -1];
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = p[i]!;
    p[i] = p[j]!;
    p[j] = tmp;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255]!;
  const P = (i: number) => perm[i]!;
  const dot = (h: number, x: number, y: number) => gx[h & 7]! * x + gy[h & 7]! * y;
  const F2 = 0.5 * (Math.sqrt(3) - 1);
  const G2 = (3 - Math.sqrt(3)) / 6;
  return (xin: number, yin: number) => {
    const sk = (xin + yin) * F2;
    const i = Math.floor(xin + sk);
    const j = Math.floor(yin + sk);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      t0 *= t0;
      n += t0 * t0 * dot(P(ii + P(jj)), x0, y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      t1 *= t1;
      n += t1 * t1 * dot(P(ii + i1 + P(jj + j1)), x1, y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      t2 *= t2;
      n += t2 * t2 * dot(P(ii + 1 + P(jj + 1)), x2, y2);
    }
    return 70 * n;
  };
}

/** Heights on a w x h grid over MAP, row-major from (x0, z0). Water is -1. */
export function buildHeights(w: number, h: number): Float32Array {
  const n = simplex(11);
  const out = new Float32Array(w * h);
  const ridged = (x: number, z: number) => {
    let sum = 0;
    let amp = 0.5;
    let f = 1;
    let norm = 0;
    let prev = 1;
    for (let o = 0; o < 6; o++) {
      let v = 1 - Math.abs(n(x * f, z * f));
      v *= v;
      sum += v * amp * prev;
      prev = v;
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  };
  for (let r = 0; r < h; r++) {
    const z = MAP.z0 + ((MAP.z1 - MAP.z0) * r) / (h - 1);
    const c = channelCenter(z);
    const hw = channelHalfWidth(z);
    for (let k = 0; k < w; k++) {
      const x = MAP.x0 + ((MAP.x1 - MAP.x0) * k) / (w - 1);
      const coast = Math.abs(x - c) - hw + 5 * n(x * 0.03 + 3.1, z * 0.03 - 1.7) + 2.5 * n(x * 0.09 - 5, z * 0.09 + 2);
      if (coast <= 0) {
        out[r * w + k] = -1;
        continue;
      }
      const shore = smooth(0, 7, coast);
      const inland = 0.55 + 0.45 * smooth(0, 60, coast);
      const hills = 8 + 46 * ridged(x * 0.013, z * 0.013) * inland;
      const rough = 2.4 * n(x * 0.11 + 9, z * 0.11 - 4) + 1.2 * n(x * 0.27, z * 0.27);
      out[r * w + k] = Math.max(0.05, shore * (hills + rough));
    }
  }
  return out;
}

/** IEEE half float, enough for heights (no subnormals). */
export function toHalf(values: Float32Array): Uint16Array {
  const f = new Float32Array(1);
  const u = new Uint32Array(f.buffer);
  const out = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) {
    f[0] = values[i]!;
    const x = u[0]!;
    const sign = (x >>> 16) & 0x8000;
    const e = ((x >>> 23) & 0xff) - 127 + 15;
    const m = x & 0x7fffff;
    out[i] = e <= 0 ? sign : e >= 31 ? sign | 0x7c00 : sign | (e << 10) | (m >>> 13);
  }
  return out;
}
