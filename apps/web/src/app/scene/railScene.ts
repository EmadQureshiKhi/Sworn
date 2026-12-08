import * as THREE from 'three';
import { GATES, MAP, STAGE_Z, channelCenter, channelHalfWidth, type Stage } from './terrain';
import { SEAL_RADIUS, beam, rippleSeeds, sealHalf, type Cloud } from './seals';

export type LayerKey = 'open' | 'settled' | 'overturned' | 'forfeit' | 'gates';
export type Tone = 'open' | 'settled' | 'hot';
export interface SceneMarker {
  id: string;
  stage: Stage;
  tone: Tone;
  layers: LayerKey[];
}
export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}
export interface FrameInfo {
  width: number;
  height: number;
  ship: { x: number; y: number; w: number; h: number; visible: boolean };
  north: ScreenPoint;
  gates: (ScreenPoint & { id: string })[];
  markers: (ScreenPoint & { id: string })[];
  bearing: number;
  heading: number;
  ready: boolean;
}
export interface SceneOptions {
  reducedMotion: boolean;
  onFrame: (f: FrameInfo) => void;
  onPick: (id: string) => void;
  onHover: (id: string | undefined) => void;
}

const SEAL_Y = 7.4;
const SMALL_RADIUS = 2.1;
const SMALL_Y = 2.9;
const HEIGHT_W = 640;
const HEIGHT_H = 1110;
const LIGHT = 'vec3(-0.55, 0.62, 0.55)';

const TERRAIN_VS = /* glsl */ `
  attribute vec2 aCell;
  uniform vec2 uOrigin;
  uniform float uSpacing;
  uniform sampler2D uHeight;
  uniform vec2 uMapMin;
  uniform vec2 uMapSize;
  uniform vec2 uFocus;
  uniform float uPatch;
  uniform float uPx;
  uniform float uDpr;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uReveal;
  uniform float uFade;
  varying float vB;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float H(vec2 xz) { return texture2D(uHeight, (xz - uMapMin) / uMapSize).r; }

  void main() {
    vec2 cell = aCell + floor(uOrigin / uSpacing + 0.5);
    vec2 j = vec2(hash(cell), hash(cell + 17.31)) - 0.5;
    vec2 xz = (cell + j * 0.92) * uSpacing;
    float h = H(xz);
    float b = 0.0;
    float y = 0.0;
    if (h < 0.0) {
      vec2 m = mod(cell, 3.0);
      b = (uPatch == 0.0 && m.x < 0.5 && m.y < 0.5) ? 0.075 : 0.0;
    } else {
      float e = 0.75;
      float hl = max(H(xz - vec2(e, 0.0)), 0.0);
      float hr = max(H(xz + vec2(e, 0.0)), 0.0);
      float hd = max(H(xz - vec2(0.0, e)), 0.0);
      float hu = max(H(xz + vec2(0.0, e)), 0.0);
      vec3 n = normalize(vec3(hl - hr, 2.0 * e, hd - hu));
      float lam = max(dot(n, normalize(${LIGHT})), 0.0);
      float shade = 0.1 + 0.9 * pow(lam, 1.2);
      // rock grain: a little relief and brightness from finer noise than the height map carries
      float grain = vnoise(xz * 1.7) * 0.6 + vnoise(xz * 4.3) * 0.4;
      b = 1.45 * shade * (0.7 + 0.3 * clamp(h / 40.0, 0.0, 1.0)) * (0.45 + 0.75 * grain) * (0.75 + 0.5 * hash(cell + 3.7));
      y = h + (grain - 0.5) * 0.9;
    }
    vec2 edge = min(xz - uMapMin, uMapMin + uMapSize - xz);
    b *= smoothstep(0.0, 34.0, min(edge.x, edge.y));
    float fd = distance(xz, uFocus);
    if (uPatch > 0.0) b *= smoothstep(uPatch, uPatch * 0.55, fd);
    b *= smoothstep(uReveal, uReveal * 0.7, fd);
    vec4 mv = modelViewMatrix * vec4(xz.x, y, xz.y, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = -mv.z;
    b *= smoothstep(uFogFar, uFogNear, d) * uFade;
    vB = b;
    gl_PointSize = b > 0.006 ? clamp(0.095 * uPx / d, 1.0, 2.5) * uDpr : 0.0;
  }
`;

const POINT_FS = /* glsl */ `
  varying float vB;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    if (dot(c, c) > 0.25) discard;
    gl_FragColor = vec4(vec3(vB) * vec3(1.0, 0.985, 0.96), 1.0);
  }
`;

const CLOUD_VS = /* glsl */ `
  attribute vec3 aColor;
  uniform float uPx;
  uniform float uDpr;
  uniform float uSize;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uAlpha;
  varying vec3 vC;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = -mv.z;
    vC = aColor * smoothstep(uFogFar, uFogNear, d) * uAlpha;
    gl_PointSize = clamp(uSize * uPx / d, 1.0, 3.2) * uDpr;
  }
`;

const CLOUD_FS = /* glsl */ `
  varying vec3 vC;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    if (dot(c, c) > 0.25) discard;
    gl_FragColor = vec4(vC, 1.0);
  }
`;

const RIPPLE_VS = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime;
  uniform float uPx;
  uniform float uDpr;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uAlpha;
  varying vec3 vC;
  void main() {
    float ph = fract(uTime * 0.2 + aSeed.y / 3.0);
    float rad = 1.2 + ph * 12.0 + aSeed.z * 0.22;
    vec4 mv = modelViewMatrix * vec4(cos(aSeed.x) * rad, 0.04, sin(aSeed.x) * rad, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = -mv.z;
    float b = pow(1.0 - ph, 1.7) * (0.3 + 0.45 * aSeed.w);
    vC = vec3(b) * smoothstep(uFogFar, uFogNear, d) * uAlpha;
    gl_PointSize = clamp(0.08 * uPx / d, 1.0, 2.2) * uDpr;
  }
`;

const POST_VS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const POST_FS = /* glsl */ `
  uniform sampler2D tScene;
  uniform vec2 uRes;
  uniform float uAmount;
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vec2 c = vUv - 0.5;
    c.x *= uRes.x / uRes.y;
    float r = length(c);
    vec2 dir = (vUv - 0.5) * uAmount * (0.35 + 2.4 * r * r);
    float R = texture2D(tScene, vUv + dir).r;
    float G = texture2D(tScene, vUv + dir * 0.15).g;
    float B = texture2D(tScene, vUv - dir).b;
    vec3 col = vec3(R, G, B);
    col *= smoothstep(1.25, 0.32, r);
    float g = fract(sin(dot(vUv * uRes + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453);
    col += (g - 0.5) * 0.028;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Where a marker sits: stage slots along the channel, settled reports in rows across the anchorage. */
function slots(markers: SceneMarker[]) {
  const byStage = new Map<Stage, SceneMarker[]>();
  for (const m of markers) byStage.set(m.stage, [...(byStage.get(m.stage) ?? []), m]);
  const out = new Map<string, THREE.Vector3>();
  for (const [stage, list] of byStage) {
    if (stage === 'final') {
      const cols = 6;
      list.forEach((m, i) => {
        const row = Math.floor(i / cols);
        const col = i % cols;
        const z = STAGE_Z.final - 6 + row * 11 + (col % 2) * 3;
        const w = channelHalfWidth(z) * 0.78;
        const x = channelCenter(z) - w + (col + 0.5) * ((2 * w) / cols);
        out.set(m.id, new THREE.Vector3(x, 0, z));
      });
    } else {
      list.forEach((m, i) => {
        const z = STAGE_Z[stage] - i * 13;
        const lane = i === 0 ? 0 : (i % 2 ? 1 : -1) * 0.42;
        out.set(m.id, new THREE.Vector3(channelCenter(z) + lane * channelHalfWidth(z), 0, z));
      });
    }
  }
  return out;
}

function cloudGeometry(c: Cloud) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(c.pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(c.col, 3));
  return g;
}

function gridGeometry(nx: number, nz: number) {
  const cells = new Float32Array(nx * nz * 2);
  let k = 0;
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      cells[k++] = i;
      cells[k++] = j;
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('aCell', new THREE.BufferAttribute(cells, 2));
  // three needs a position attribute to size the draw call; the shader computes the real position
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nx * nz * 3), 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

export class RailScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.5, 2000);
  private target: THREE.WebGLRenderTarget;
  private post: { scene: THREE.Scene; camera: THREE.OrthographicCamera; material: THREE.ShaderMaterial };
  private shared: { uPx: THREE.IUniform<number>; uDpr: THREE.IUniform<number>; uFogNear: THREE.IUniform<number>; uFogFar: THREE.IUniform<number>; uTime: THREE.IUniform<number> };
  private terrain: { global: THREE.ShaderMaterial; patch: THREE.ShaderMaterial; patchSpan: number; patchSpacing: number } | undefined;
  private ship = new THREE.Group();
  private shipMaterial: THREE.ShaderMaterial;
  private rippleMaterial: THREE.ShaderMaterial;
  private spin = new THREE.Group();
  private halves: [THREE.Points, THREE.Points] | undefined;
  private gap = 0.9;
  private boats = new THREE.Group();
  private smallSeals = new Map<string, [THREE.BufferGeometry, THREE.BufferGeometry]>();
  private boatMaterial: THREE.ShaderMaterial;
  private markers: SceneMarker[] = [];
  private slotOf = new Map<string, THREE.Vector3>();
  private boatOf = new Map<string, THREE.Group>();
  private layers: Record<LayerKey, boolean> = { open: true, settled: true, overturned: true, forfeit: true, gates: true };
  private selected: string | undefined;
  private shipPos = new THREE.Vector3(channelCenter(STAGE_Z.commit), 0, STAGE_Z.commit);
  private shipFrom = this.shipPos.clone();
  private shipTo = this.shipPos.clone();
  private shipMove = 1;
  private view = { theta: -0.24, phi: 1.06, dist: 74 };
  private defaultDist = 58;
  private drag: { x: number; y: number; moved: number; theta: number; phi: number } | undefined;
  private lastInput = -1e9;
  private intro = 0;
  private start = performance.now();
  private last = 0;
  private raf = 0;
  private visible = true;
  private ready = false;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private hover: string | undefined;
  private screen: FrameInfo['markers'] = [];
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  private worker: Worker | undefined;
  private disposed = false;

  constructor(private host: HTMLElement, private opts: SceneOptions) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x050505, 1);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'pan-y';
    host.appendChild(this.renderer.domElement);
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.shared = {
      uPx: { value: 800 },
      uDpr: { value: 1 },
      uFogNear: { value: 60 },
      uFogFar: { value: 220 },
      uTime: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: POST_VS,
      fragmentShader: POST_FS,
      uniforms: { tScene: { value: this.target.texture }, uRes: { value: new THREE.Vector2(1, 1) }, uAmount: { value: 0.0075 }, uTime: this.shared.uTime },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    this.post = { scene: new THREE.Scene(), camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), material };
    this.post.scene.add(quad);

    const additive = { blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true };
    this.shipMaterial = new THREE.ShaderMaterial({ vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, uniforms: { ...this.shared, uSize: { value: 0.07 }, uAlpha: { value: 1 } }, ...additive });
    this.boatMaterial = new THREE.ShaderMaterial({ vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, uniforms: { ...this.shared, uSize: { value: 0.07 }, uAlpha: { value: 1 } }, ...additive });
    this.rippleMaterial = new THREE.ShaderMaterial({ vertexShader: RIPPLE_VS, fragmentShader: CLOUD_FS, uniforms: { ...this.shared, uAlpha: { value: 1 } }, ...additive });
    const small = Math.min(window.innerWidth, window.innerHeight) < 700;
    // the seal in focus: two halves on a slow turn, a thread of light to the water and ripples spreading under it
    const left = new THREE.Points(cloudGeometry(sealHalf(0, SEAL_RADIUS, small ? 0.75 : 1.25)), this.shipMaterial);
    const right = new THREE.Points(cloudGeometry(sealHalf(1, SEAL_RADIUS, small ? 0.75 : 1.25)), this.shipMaterial);
    left.frustumCulled = right.frustumCulled = false;
    this.halves = [left, right];
    this.spin.add(left, right);
    this.spin.position.y = SEAL_Y;
    const thread = new THREE.Points(cloudGeometry(beam(SEAL_Y - SEAL_RADIUS)), this.shipMaterial);
    thread.frustumCulled = false;
    const seeds = rippleSeeds(small ? 900 : 1500);
    const rippleGeometry = new THREE.BufferGeometry();
    rippleGeometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    rippleGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((seeds.length / 4) * 3), 3));
    rippleGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const ripples = new THREE.Points(rippleGeometry, this.rippleMaterial);
    ripples.frustumCulled = false;
    this.ship.add(this.spin, thread, ripples);
    this.scene.add(this.ship, this.boats);
    this.defaultDist = small ? 72 : 60;
    this.view.dist = this.defaultDist;

    this.buildTerrain(small);
    this.bindInput();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(([e]) => (this.visible = e?.isIntersecting ?? true));
    this.io.observe(host);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resize();
    if (opts.reducedMotion) this.intro = 1;
    this.raf = requestAnimationFrame(this.frame);
    if (import.meta.env.DEV) (window as unknown as { __rail: RailScene }).__rail = this;
  }

  private onVisibility = () => {
    if (document.visibilityState === 'visible') this.start = performance.now() - this.shared.uTime.value * 1000;
  };

  private buildTerrain(small: boolean) {
    const tex = new THREE.DataTexture(new Uint16Array(HEIGHT_W * HEIGHT_H), HEIGHT_W, HEIGHT_H, THREE.RedFormat, THREE.HalfFloatType);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    const common = () => ({
      uHeight: { value: tex },
      uMapMin: { value: new THREE.Vector2(MAP.x0, MAP.z0) },
      uMapSize: { value: new THREE.Vector2(MAP.x1 - MAP.x0, MAP.z1 - MAP.z0) },
      uFocus: { value: new THREE.Vector2() },
      uReveal: { value: 1e5 },
      uFade: { value: 1 },
    });
    const make = (spacing: number, patch: number) =>
      new THREE.ShaderMaterial({
        vertexShader: TERRAIN_VS,
        fragmentShader: POINT_FS,
        uniforms: { ...this.shared, ...common(), uOrigin: { value: new THREE.Vector2(MAP.x0, MAP.z0) }, uSpacing: { value: spacing }, uPatch: { value: patch } },
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        transparent: true,
      });
    const gSpacing = small ? 0.8 : 0.5;
    const pSpacing = small ? 0.3 : 0.19;
    const patchSpan = small ? 120 : 176;
    const global = make(gSpacing, 0);
    const patch = make(pSpacing, patchSpan / 2);
    const g = new THREE.Points(gridGeometry(Math.ceil((MAP.x1 - MAP.x0) / gSpacing), Math.ceil((MAP.z1 - MAP.z0) / gSpacing)), global);
    const p = new THREE.Points(gridGeometry(Math.ceil(patchSpan / pSpacing), Math.ceil(patchSpan / pSpacing)), patch);
    g.frustumCulled = p.frustumCulled = false;
    g.renderOrder = -2;
    p.renderOrder = -1;
    g.visible = p.visible = false;
    this.scene.add(g, p);
    this.terrain = { global, patch, patchSpan, patchSpacing: pSpacing };
    this.worker = new Worker(new URL('./height.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<Uint16Array>) => {
      if (this.disposed) return;
      (tex.image.data as Uint16Array).set(e.data);
      tex.needsUpdate = true;
      g.visible = p.visible = true;
      this.ready = true;
      this.start = performance.now();
      this.worker?.terminate();
      this.worker = undefined;
    };
    this.worker.postMessage({ w: HEIGHT_W, h: HEIGHT_H });
  }

  private bindInput() {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY, moved: 0, theta: this.view.theta, phi: this.view.phi };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const rect = el.getBoundingClientRect();
      const drag = this.drag;
      if (drag && (e.pointerType !== 'mouse' || e.buttons & 1)) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
        if (drag.moved > 4) {
          this.view.theta = drag.theta - dx * 0.005;
          this.view.phi = clamp(drag.phi - dy * 0.004, 0.42, 1.22);
          this.lastInput = performance.now();
        }
        return;
      }
      this.pickAt(e.clientX - rect.left, e.clientY - rect.top, false);
    });
    el.addEventListener('pointerup', (e) => {
      const rect = el.getBoundingClientRect();
      if (this.drag && this.drag.moved <= 4) this.pickAt(e.clientX - rect.left, e.clientY - rect.top, true);
      this.drag = undefined;
    });
    el.addEventListener('pointerleave', () => this.setHover(undefined));
    el.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey && Math.abs(e.deltaY) < 1) return;
        e.preventDefault();
        this.view.dist = clamp(this.view.dist * (1 + e.deltaY * 0.0012), 20, 240);
        this.lastInput = performance.now();
      },
      { passive: false },
    );
    el.addEventListener('dblclick', () => {
      this.view = { theta: -0.24, phi: 1.06, dist: this.defaultDist };
    });
  }

  private pickAt(x: number, y: number, click: boolean) {
    let best: string | undefined;
    let bestD = 22;
    for (const m of this.screen) {
      if (!m.visible) continue;
      const d = Math.hypot(m.x - x, m.y - y);
      if (d < bestD) {
        bestD = d;
        best = m.id;
      }
    }
    if (click && best) this.opts.onPick(best);
    this.setHover(best);
  }

  private setHover(id: string | undefined) {
    if (id === this.hover) return;
    this.hover = id;
    this.renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
    this.opts.onHover(id);
  }

  private inset = 0;

  /** Pixels at the bottom covered by panels: the view centres the seal in the space above them. */
  setInset(px: number) {
    this.inset = Math.max(0, Math.round(px));
    this.resize();
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.target.setSize(Math.round(w * this.dpr), Math.round(h * this.dpr));
    const p = Math.min(this.inset, h * 0.6);
    this.camera.aspect = w / (h + p);
    if (p > 0) this.camera.setViewOffset(w, h + p, 0, p, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.shared.uPx.value = (h + p) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.shared.uDpr.value = this.dpr;
    (this.post.material.uniforms.uRes!.value as THREE.Vector2).set(w, h);
  }

  setMarkers(markers: SceneMarker[]) {
    this.markers = markers;
    this.slotOf = slots(markers);
    // small seal geometries are shared per tone and kept; only the groups go
    for (const g of this.boatOf.values()) this.boats.remove(g);
    this.boatOf.clear();
    markers.forEach((m, i) => {
      const [gl, gr] = this.smallSeal(m.tone);
      const seal = new THREE.Group();
      const l = new THREE.Points(gl, this.boatMaterial);
      const r = new THREE.Points(gr, this.boatMaterial);
      l.frustumCulled = r.frustumCulled = false;
      // open reports stand with their halves apart; settled ones are closed
      const apart = m.stage === 'final' ? 0.06 : 0.38;
      l.position.x = -apart;
      r.position.x = apart;
      seal.add(l, r);
      const at = this.slotOf.get(m.id)!;
      seal.position.set(at.x, SMALL_Y, at.z);
      seal.rotation.y = i * 0.7;
      seal.frustumCulled = false;
      this.boats.add(seal);
      this.boatOf.set(m.id, seal);
    });
    this.applyVisibility();
    if (this.selected) this.select(this.selected, true);
  }

  private smallSeal(tone: Tone): [THREE.BufferGeometry, THREE.BufferGeometry] {
    const hit = this.smallSeals.get(tone);
    if (hit) return hit;
    const light: [number, number, number] = [1, 0.97, 0.93];
    const accent: [number, number, number] = [1, 0.36, 0.13];
    const grey: [number, number, number] = [0.62, 0.6, 0.57];
    const tints: Record<Tone, [[number, number, number], [number, number, number]]> = { open: [light, accent], settled: [light.map((c) => c * 0.62) as [number, number, number], grey], hot: [accent.map((c) => c * 0.8) as [number, number, number], accent] };
    const [a, b] = tints[tone];
    const out: [THREE.BufferGeometry, THREE.BufferGeometry] = [cloudGeometry(sealHalf(0, SMALL_RADIUS, 0.28, a, 7)), cloudGeometry(sealHalf(1, SMALL_RADIUS, 0.28, b, 7))];
    this.smallSeals.set(tone, out);
    return out;
  }

  setLayers(layers: Record<LayerKey, boolean>) {
    this.layers = layers;
    this.applyVisibility();
  }

  private shown(m: SceneMarker) {
    return m.layers.some((l) => this.layers[l]);
  }

  private applyVisibility() {
    for (const m of this.markers) {
      const boat = this.boatOf.get(m.id);
      if (boat) boat.visible = m.id !== this.selected && this.shown(m);
    }
  }

  select(id: string | undefined, instant = false) {
    this.selected = id;
    this.applyVisibility();
    const to = (id && this.slotOf.get(id)) || new THREE.Vector3(channelCenter(STAGE_Z.commit), 0, STAGE_Z.commit);
    this.shipFrom.copy(this.shipPos);
    this.shipTo.copy(to);
    this.shipMove = instant || this.opts.reducedMotion ? 1 : 0;
    if (this.shipMove === 1) this.shipPos.copy(to);
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    if (!this.visible || document.visibilityState === 'hidden') return;
    const t = (now - this.start) / 1000;
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.shared.uTime.value = t;
    const motion = !this.opts.reducedMotion;

    // the seal travels to the report in focus, turning slowly; its halves part while the report is open
    if (this.shipMove < 1) {
      this.shipMove = Math.min(1, this.shipMove + dt / 1.8);
      this.shipPos.lerpVectors(this.shipFrom, this.shipTo, ease(this.shipMove));
    }
    this.ship.position.set(this.shipPos.x, motion ? Math.sin(t * 0.9) * 0.22 : 0, this.shipPos.z);
    this.spin.rotation.y = motion ? t * 0.32 : 0.6;
    const focused = this.markers.find((m) => m.id === this.selected);
    const wantGap = focused && focused.stage === 'final' ? 0.1 : 0.95;
    this.gap += (wantGap - this.gap) * Math.min(1, dt * 2.5);
    if (this.halves) {
      this.halves[0].position.x = -this.gap / 2;
      this.halves[1].position.x = this.gap / 2;
    }
    if (motion) this.boats.children.forEach((g, i) => (g.rotation.y = t * 0.28 + i * 0.7));

    // camera: the intro flies down from above the whole strait, then holds an oblique view with a slow drift
    if (this.ready && this.intro < 1) this.intro = Math.min(1, this.intro + dt / 3.4);
    const k = ease(this.intro);
    const idle = motion && now - this.lastInput > 3500;
    const drift = idle ? 0.07 * Math.sin(t * 0.045) : 0;
    const theta = THREE.MathUtils.lerp(this.view.theta - 1.1, this.view.theta, k) + drift;
    const phi = THREE.MathUtils.lerp(0.12, this.view.phi, k) + (idle ? 0.03 * Math.sin(t * 0.06) : 0);
    const dist = THREE.MathUtils.lerp(420, this.view.dist, k);
    const focus = new THREE.Vector3(0, 0, 0).lerp(new THREE.Vector3(this.shipPos.x, SEAL_Y - 1.5, this.shipPos.z), k);
    this.camera.position.set(focus.x + dist * Math.sin(phi) * Math.sin(theta), focus.y + dist * Math.cos(phi), focus.z - dist * Math.sin(phi) * Math.cos(theta));
    this.camera.lookAt(focus);
    this.shared.uFogNear.value = dist * 0.9;
    this.shared.uFogFar.value = dist * 3.4 + 60;

    if (this.terrain) {
      const { global, patch, patchSpan, patchSpacing } = this.terrain;
      // the detailed patch sits a little ahead of the focus, where the oblique view looks
      const ahead = new THREE.Vector2(focus.x - Math.sin(theta) * dist * 0.45, focus.z + Math.cos(theta) * dist * 0.45);
      const origin = new THREE.Vector2(Math.floor((ahead.x - patchSpan / 2) / patchSpacing) * patchSpacing, Math.floor((ahead.y - patchSpan / 2) / patchSpacing) * patchSpacing);
      (patch.uniforms.uOrigin!.value as THREE.Vector2).copy(origin);
      (patch.uniforms.uFocus!.value as THREE.Vector2).copy(ahead);
      (global.uniforms.uFocus!.value as THREE.Vector2).set(focus.x, focus.z);
      const reveal = motion ? 40 + 900 * ease(Math.min(1, this.intro * 1.6)) : 1e5;
      global.uniforms.uReveal!.value = reveal;
      patch.uniforms.uReveal!.value = 1e5;
      // the detailed patch only fades in as the camera comes down to it
      patch.uniforms.uFade!.value = motion ? THREE.MathUtils.smoothstep(this.intro, 0.55, 1) : 1;
    }
    const fade = this.ready ? 1 : 0;
    this.shipMaterial.uniforms.uAlpha!.value = fade;
    this.rippleMaterial.uniforms.uAlpha!.value = fade;
    this.boatMaterial.uniforms.uAlpha!.value = fade * Math.min(1, this.intro * 2);

    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.post.scene, this.post.camera);

    this.report();
  };

  private project(v: THREE.Vector3): ScreenPoint {
    const p = v.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height, visible: p.z < 1 && p.x > -1.2 && p.x < 1.2 && p.y > -1.2 && p.y < 1.2 };
  }

  private report() {
    // screen box of the seal: its centre plus a radius along the camera's own right and up
    this.spin.updateMatrixWorld();
    const centre = new THREE.Vector3().setFromMatrixPosition(this.spin.matrixWorld);
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(SEAL_RADIUS * 1.05);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1).multiplyScalar(SEAL_RADIUS * 1.05);
    const corners = [centre.clone().add(right), centre.clone().sub(right), centre.clone().add(up), centre.clone().sub(up)].map((v) => this.project(v));
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    const ship = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), visible: corners.every((c) => c.visible) };
    const north = this.project(new THREE.Vector3(this.shipPos.x, 0, this.shipPos.z + 26));
    this.screen = this.markers
      .filter((m) => m.id !== this.selected && this.shown(m))
      .map((m) => ({ id: m.id, ...this.project(this.slotOf.get(m.id)!.clone().setY(SMALL_Y)) }));
    const gates = this.layers.gates
      ? GATES.map((g) => ({ id: g.id, ...this.project(new THREE.Vector3(channelCenter(g.z) + channelHalfWidth(g.z) + 4, 6, g.z)) }))
      : [];
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const bearing = (THREE.MathUtils.radToDeg(Math.atan2(dir.x, dir.z)) + 360) % 360;
    this.opts.onFrame({
      width: this.width,
      height: this.height,
      ship,
      north,
      gates,
      markers: this.screen,
      bearing,
      heading: bearing,
      ready: this.ready && this.intro > 0.85,
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    this.worker?.terminate();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.scene.traverse((o) => {
      if (o instanceof THREE.Points) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.target.dispose();
    this.post.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
