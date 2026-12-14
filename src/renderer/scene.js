// The living network: your Mac at the center, apps around it, sites around apps, servers at the tips.
//
// Performance design:
//   * Every string (app roots, site branches, server strings) is one instance of a single tube mesh,
//     and its particles are one instance of a single points cloud. Curves are evaluated on the GPU.
//     So the whole network costs a handful of draw calls instead of four per string.
//   * Orbs (apps, sites, server tips) and their soft glows are also single batches.
//   * The per frame loop writes into preallocated typed arrays and reuses scratch vectors,
//     so it creates no garbage and never triggers garbage collection pauses.
//   * Hover picking projects curves with raw matrix math, skips strings by bounding box,
//     and is computed at most once per frame.
//   * Rendering resolution adapts if a Mac struggles to keep up, and recovers when it can.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const APP_PALETTE = ['#5ef2ff', '#7dffb2', '#8fa8ff', '#c08bff', '#ff8be0', '#62c8ff', '#b6ff7d', '#ffd37a', '#7affea', '#ff9e8b', '#9d8bff', '#4dffd2'];
export const PRIVACY = { secure: '#5ef2ff', plain: '#ffb25c', local: '#a98bff', unknown: '#7088aa' };

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const h2 = (s, k) => hash(s + '#' + k);
export const appColor = (name) => APP_PALETTE[Math.floor(hash(name) * APP_PALETTE.length)];
const QUIET = 64; // bytes per second; below this a string is resting
const activity = (rate) => Math.min(1, Math.log10(1 + rate) / 6.2);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SWAY = reduceMotion ? 0.03 : 0.16;
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);

// ---------- shaders ----------

const CURVE = /* glsl */`
attribute vec3 iP0, iP1, iP2, iP3;
attribute vec4 iA; // in, out, radius, hover
attribute vec4 iB; // grow, fade, dim, cut
attribute vec4 iC; // color rgb, seed
attribute float iD; // base brightness
uniform float uTime, uSway;
vec3 bez(float t) { float u = 1.0 - t; return u*u*u*iP0 + 3.0*u*u*t*iP1 + 3.0*u*t*t*iP2 + t*t*t*iP3; }
vec3 dbez(float t) { float u = 1.0 - t; return 3.0*u*u*(iP1-iP0) + 6.0*u*t*(iP2-iP1) + 3.0*t*t*(iP3-iP2); }
void frame(float t, out vec3 T, out vec3 N, out vec3 B) {
  T = normalize(dbez(t) + vec3(1e-5));
  vec3 up = abs(T.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  N = normalize(cross(T, up)); B = cross(T, N);
}
vec3 sway(float t, vec3 N, vec3 B) {
  float cut = iB.w, seed = iC.a;
  float env = sin(3.14159 * t);
  float a = uSway * (1.0 + cut * 5.0);
  vec3 s = (N * sin(t * 5.3 + uTime * 0.8 + seed * 6.0) + B * cos(t * 3.9 + uTime * 0.63 + seed * 4.0)) * a * env;
  // after a cut both halves curl back like a severed tendril
  s += N * cut * cut * 2.2 * (t - 0.5) * sin(t * 9.0 + uTime * 2.0);
  return s;
}`;

const strandVert = /* glsl */`
${CURVE}
attribute vec2 aParam;
varying float vT; varying vec3 vN; varying vec3 vView;
varying vec4 vA; varying vec4 vB; varying vec4 vC; varying float vD;
void main() {
  vA = iA; vB = iB; vC = iC; vD = iD;
  if (iB.y < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float t = aParam.x; vec3 T, N, B; frame(t, T, N, B);
  vec3 c = bez(t) + sway(t, N, B);
  float r = iA.z * mix(1.0, 0.45, t) * (1.0 + iA.w * 0.45);
  vec3 n = N * cos(aParam.y) + B * sin(aParam.y);
  vec4 mv = modelViewMatrix * vec4(c + n * r, 1.0);
  vN = normalize(normalMatrix * n); vView = normalize(-mv.xyz); vT = t;
  gl_Position = projectionMatrix * mv;
}`;

const strandFrag = /* glsl */`
uniform float uTime;
varying float vT; varying vec3 vN; varying vec3 vView;
varying vec4 vA; varying vec4 vB; varying vec4 vC; varying float vD;
void main() {
  float uIn = vA.x, uOut = vA.y, uHover = vA.w, uGrow = vB.x, uFade = vB.y, uDim = vB.z, uCut = vB.w, uSeed = vC.a;
  vec3 uColor = vC.rgb;
  if (vT > uGrow) discard;
  float gap = uCut * 0.5;
  if (abs(vT - 0.5) < gap) discard;
  float core = pow(abs(dot(normalize(vN), normalize(vView))), 1.5);
  // light travelling toward your Mac = data coming in; outward = data going out
  float pin = pow(fract(vT * 3.0 + uTime * (0.18 + uIn * 0.8) + uSeed), 12.0) * (0.12 + uIn * 1.8);
  float pout = pow(fract(-vT * 2.4 + uTime * (0.15 + uOut * 0.8) + uSeed * 1.7), 12.0) * (0.08 + uOut * 1.8);
  float tip = smoothstep(uGrow - 0.05, uGrow, vT) * (1.0 - step(0.999, uGrow)) * 2.5;
  float cutGlow = uCut > 0.001 ? exp(-abs(abs(vT - 0.5) - gap) * 28.0) * 3.0 * (1.0 - uCut) : 0.0;
  vec3 col = uColor * (vD * (0.35 + core)) + uColor * pout * 1.3 + mix(uColor, vec3(1.0), 0.5) * pin + vec3(1.0) * (tip + cutGlow) * 0.5;
  col *= 1.0 + uHover * 0.65;
  float a = (0.3 + 0.7 * core) * uFade * mix(1.0, 0.14, uDim) * smoothstep(0.0, 0.035, vT);
  gl_FragColor = vec4(col * a, 1.0);
}`;

const sparkVert = /* glsl */`
${CURVE}
attribute float aT, aDir, aSize, aRand;
uniform float uPixel;
varying float vAlpha; varying float vWhite; varying vec3 vColor;
void main() {
  vColor = iC.rgb;
  float uIn = iA.x, uOut = iA.y, uHover = iA.w, uGrow = iB.x, uFade = iB.y, uDim = iB.z, uCut = iB.w;
  if (uFade < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vAlpha = 0.0; vWhite = 0.0; return; }
  float rate = aDir > 0.0 ? uOut : uIn;
  float t = fract(aT + aDir * uTime * (0.035 + rate * 0.32) * (0.8 + aRand * 0.4));
  vec3 T, N, B; frame(t, T, N, B);
  vec3 p = bez(t) + sway(t, N, B) + (N * sin(aRand * 40.0 + uTime) + B * cos(aRand * 31.0 + uTime)) * 0.07;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixel * (0.7 + rate * 1.3) * (1.0 + uHover * 0.6) * 18.0 / -mv.z;
  vAlpha = (0.06 + rate * 0.95) * sin(3.14159 * t) * uFade * mix(1.0, 0.12, uDim) * step(t, uGrow);
  if (uCut > 0.001 && abs(t - 0.5) < uCut * 0.5) vAlpha = 0.0;
  vWhite = aDir < 0.0 ? 0.55 : 0.15;
}`;

const sparkFrag = /* glsl */`
varying float vAlpha; varying float vWhite; varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float g = smoothstep(0.5, 0.0, d); g *= g;
  gl_FragColor = vec4(mix(vColor, vec3(1.0), vWhite) * g * vAlpha, 1.0);
}`;

// One shader for the heart and for every batched orb.
const orbVertBatch = /* glsl */`
attribute vec4 iPos;  // xyz, scale
attribute vec4 iCol;  // rgb, pulse
attribute vec4 iP;    // glow, fade, dim, wobble
uniform float uTime;
varying vec3 vN; varying vec3 vView; varying vec4 vCol; varying vec4 vP;
void main() {
  vCol = iCol; vP = iP;
  if (iP.y < 0.002 || iPos.w < 1e-4) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 p = position * (1.0 + iP.w * sin(position.x * 3.0 + uTime * 1.7) * sin(position.y * 2.7 + uTime * 1.3) * sin(position.z * 3.3 + uTime));
  vec4 mv = modelViewMatrix * vec4(p * iPos.w + iPos.xyz, 1.0);
  vN = normalize(normalMatrix * normal); vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const orbFragBatch = /* glsl */`
uniform float uTime;
varying vec3 vN; varying vec3 vView; varying vec4 vCol; varying vec4 vP;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vView)));
  float beat = 0.85 + 0.15 * sin(uTime * 2.2 + vCol.a * 6.0);
  vec3 col = vCol.rgb * (0.18 + pow(f, 2.2) * 1.9) * vP.x * beat + vec3(1.0) * pow(1.0 - f, 6.0) * 0.25 * vP.x;
  gl_FragColor = vec4(col * vP.y * mix(1.0, 0.2, vP.z), 1.0);
}`;

// single orb (the heart, the ripple) with uniforms
const orbVert = /* glsl */`
uniform float uTime, uWobble;
varying vec3 vN; varying vec3 vView;
void main() {
  vec3 p = position * (1.0 + uWobble * sin(position.x * 3.0 + uTime * 1.7) * sin(position.y * 2.7 + uTime * 1.3) * sin(position.z * 3.3 + uTime));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * normal); vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const orbFrag = /* glsl */`
uniform vec3 uColor; uniform float uGlow, uFade, uDim, uTime, uPulse;
varying vec3 vN; varying vec3 vView;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vView)));
  float beat = 0.85 + 0.15 * sin(uTime * 2.2 + uPulse * 6.0);
  vec3 col = uColor * (0.18 + pow(f, 2.2) * 1.9) * uGlow * beat + vec3(1.0) * pow(1.0 - f, 6.0) * 0.25 * uGlow;
  gl_FragColor = vec4(col * uFade * mix(1.0, 0.2, uDim), 1.0);
}`;

// Soft glows: same falloff as the old sprite texture, drawn as one points batch.
const haloVert = /* glsl */`
attribute float aSize; attribute vec4 aColor;
uniform float uProj;
varying vec4 vColor;
void main() {
  vColor = aColor;
  if (aColor.a < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uProj / -mv.z;
}`;
const haloFrag = /* glsl */`
varying vec4 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float g = d < 0.2 ? mix(1.0, 0.45, d / 0.2) : d < 0.5 ? mix(0.45, 0.1, (d - 0.2) / 0.3) : mix(0.1, 0.0, clamp((d - 0.5) / 0.5, 0.0, 1.0));
  gl_FragColor = vec4(vColor.rgb * g * vColor.a, 1.0);
}`;

const skyVert = /* glsl */`varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const skyFrag = /* glsl */`
uniform float uTime; varying vec3 vDir;
float hsh(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float noise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hsh(i), hsh(i+vec3(1,0,0)), f.x), mix(hsh(i+vec3(0,1,0)), hsh(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hsh(i+vec3(0,0,1)), hsh(i+vec3(1,0,1)), f.x), mix(hsh(i+vec3(0,1,1)), hsh(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main() {
  vec3 d = normalize(vDir);
  vec3 col = mix(vec3(0.0004, 0.0009, 0.0022), vec3(0.0016, 0.0045, 0.009), smoothstep(-0.7, 0.9, d.y));
  float n = fbm(d * 2.2 + vec3(0.0, uTime * 0.01, uTime * 0.006));
  float m = fbm(d * 3.7 - vec3(uTime * 0.008, 0.0, 0.0));
  col += vec3(0.0, 0.016, 0.02) * pow(n, 3.0) + vec3(0.008, 0.004, 0.018) * pow(m, 3.5);
  gl_FragColor = vec4(col, 1.0);
}`;

const sporeVert = /* glsl */`
attribute float aSpeed, aRand, aSize;
uniform float uTime, uPixel;
varying float vA; varying vec3 vC;
void main() {
  vec3 p = position;
  p.y = mod(p.y + uTime * aSpeed + 70.0, 140.0) - 70.0;
  p.x += sin(uTime * 0.21 + aRand * 20.0) * 1.4; p.z += cos(uTime * 0.17 + aRand * 13.0) * 1.4;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixel * 24.0 / -mv.z;
  vA = (0.25 + 0.75 * pow(0.5 + 0.5 * sin(uTime * (0.6 + aRand) + aRand * 30.0), 3.0)) * smoothstep(140.0, 30.0, -mv.z);
  vC = mix(mix(vec3(0.37, 0.95, 1.0), vec3(0.49, 1.0, 0.7), step(0.6, aRand)), vec3(0.66, 0.55, 1.0), step(0.86, aRand));
}`;
const sporeFrag = /* glsl */`
varying float vA; varying vec3 vC;
void main() { float d = length(gl_PointCoord - 0.5); float g = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vC * g * g * vA * 0.4, 1.0); }`;

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

// ---------- batches ----------

/** A growable set of instances sharing typed arrays, with a free list. */
class Batch {
  constructor(layout, capacity, geometries) {
    this.layout = layout; this.cap = capacity; this.geos = geometries;
    this.high = 0; this.freeList = [];
    this.attrs = {};
    for (const [name, size] of Object.entries(layout)) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      this.attrs[name] = a;
      for (const g of geometries) g.setAttribute(name, a);
    }
    for (const g of geometries) g.instanceCount = 0;
  }
  arr(name) { return this.attrs[name].array; }
  alloc() {
    if (this.freeList.length) return this.freeList.pop();
    if (this.high >= this.cap) this.grow();
    return this.high++;
  }
  free(i, fadeAttr, fadeOffset) {
    if (i == null || i < 0) return;
    this.arr(fadeAttr)[i * this.layout[fadeAttr] + fadeOffset] = 0;
    this.freeList.push(i);
  }
  grow() {
    const cap = this.cap * 2;
    for (const [name, size] of Object.entries(this.layout)) {
      const old = this.attrs[name];
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      a.array.set(old.array);
      this.attrs[name] = a;
      for (const g of this.geos) g.setAttribute(name, a);
    }
    this.cap = cap;
  }
  /** Upload only the part of the arrays that is in use. */
  commit() {
    for (const [name, size] of Object.entries(this.layout)) {
      const a = this.attrs[name];
      a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, this.high) * size); a.needsUpdate = true;
    }
    for (const g of this.geos) g.instanceCount = this.high;
  }
}

function tubeGeometry(seg = 72, rad = 8) {
  const params = [], index = [];
  for (let i = 0; i <= seg; i++) for (let j = 0; j <= rad; j++) params.push(i / seg, (j / rad) * Math.PI * 2);
  for (let i = 0; i < seg; i++) for (let j = 0; j < rad; j++) {
    const a = i * (rad + 1) + j, b = a + rad + 1;
    index.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('aParam', new THREE.Float32BufferAttribute(params, 2));
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((seg + 1) * (rad + 1) * 3), 3));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

function sparkGeometry(n = 30) {
  const t = [], dir = [], size = [], rnd = [];
  for (let i = 0; i < n; i++) { t.push(Math.random()); dir.push(i % 2 ? 1 : -1); size.push(0.6 + Math.random() * 1.1); rnd.push(Math.random()); }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(t, 1));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 1));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  g.setAttribute('aRand', new THREE.Float32BufferAttribute(rnd, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

function haloTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.2, 'rgba(255,255,255,.45)');
  g.addColorStop(0.5, 'rgba(255,255,255,.1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// scratch objects reused every frame (no allocations in the loop)
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _vp = new THREE.Matrix4();
const _proj = { x: 0, y: 0, behind: false };

// ---------- labels ----------
// Each name is drawn once into a small bitmap (text, glow and icon). Every frame we only stamp the
// bitmaps onto one transparent canvas: no DOM style changes, no layout, no garbage.
const LABEL_STYLE = {
  '': { size: 11, weight: 500, color: 'rgba(255,255,255,0.9)' },
  core: { size: 12, weight: 600, color: 'rgba(255,255,255,0.92)' },
  group: { size: 10.5, weight: 500, color: 'rgba(255,255,255,0.8)' },
};
class LabelLayer {
  constructor(host) {
    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.items = new Set();
    this.font = getComputedStyle(document.body).fontFamily || '-apple-system, sans-serif';
    this.dpr = 1;
  }
  resize(w, h, dpr) {
    this.dpr = dpr; this.w = w; this.h = h;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    for (const l of this.items) this.render(l);
  }
  make(text, cls = '') {
    const l = { text, cls, icon: null, x: 0, y: 0, o: 0, vis: 1, center: cls === 'core', bmp: document.createElement('canvas'), bw: 0, bh: 0, tw: 0 };
    this.items.add(l); this.render(l);
    return l;
  }
  setText(l, text) { if (l.text !== text) { l.text = text; this.render(l); } }
  setIcon(l, url) {
    if (!url) { l.icon = null; return this.render(l); }
    const img = new Image();
    img.onload = () => { l.icon = img; this.render(l); };
    img.src = url;
  }
  remove(l) { this.items.delete(l); }
  render(l) {
    const st = LABEL_STYLE[l.cls] || LABEL_STYLE[''], d = this.dpr || 1, pad = 10;
    const font = `${st.weight} ${st.size}px ${this.font}`;
    const m = this.ctx; m.font = font;
    const tw = Math.ceil(m.measureText(l.text).width), iw = l.icon ? 21 : 0;
    l.tw = tw + iw; l.bw = l.tw + pad * 2; l.bh = 18 + pad * 2;
    const c = l.bmp; c.width = Math.ceil(l.bw * d); c.height = Math.ceil(l.bh * d);
    const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0);
    x.font = font; x.textBaseline = 'middle';
    const cy = pad + 9;
    if (l.icon) {
      x.save(); x.shadowColor = 'rgba(0,0,0,0.8)'; x.shadowBlur = 4; x.shadowOffsetY = 1;
      x.beginPath(); x.roundRect(pad, cy - 8, 16, 16, 4); x.clip(); x.drawImage(l.icon, pad, cy - 8, 16, 16); x.restore();
    }
    // the same soft dark glow the old text-shadow gave, so names stay readable over bright strings
    x.fillStyle = '#01040a';
    for (const [blur, alpha] of [[14, 0.9], [6, 1], [2, 1]]) { x.shadowColor = `rgba(1,4,10,${alpha})`; x.shadowBlur = blur; x.fillText(l.text, pad + iw, cy); }
    x.shadowBlur = 0; x.fillStyle = st.color; x.fillText(l.text, pad + iw, cy);
  }
  place(l, x, y, o) { l.x = x; l.y = y; l.o = o; }
  draw() {
    const c = this.ctx, d = this.dpr;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    // labels that would cover a more important one fade out, so names never pile up.
    // Order: the Mac, then whatever is lit up (hovered or selected), then apps, then groups.
    const list = this.list || (this.list = []); list.length = 0;
    for (const l of this.items) if (l.o >= 0.005) { l.rank = (l.cls === 'core' ? 30 : l.cls === 'group' ? 10 : 20) + Math.round(Math.min(1, l.o) * 9); list.push(l); }
    list.sort((a, b) => b.rank - a.rank);
    const taken = this.taken || (this.taken = []); taken.length = 0;
    for (const l of list) {
      const x0 = l.center ? l.x - l.tw / 2 : l.x, y0 = l.y - 9, x1 = x0 + l.tw, y1 = y0 + 18;
      let hit = false;
      for (let i = 0; i < taken.length; i += 4) {
        if (x0 < taken[i + 2] && x1 > taken[i] && y0 < taken[i + 3] && y1 > taken[i + 1]) { hit = true; break; }
      }
      l.vis += ((hit ? 0 : 1) - l.vis) * 0.18;
      if (!hit) taken.push(x0 - 6, y0 - 3, x1 + 6, y1 + 3);
      const a = Math.min(1, l.o) * l.vis;
      if (a < 0.01) continue;
      c.globalAlpha = a;
      c.drawImage(l.bmp, Math.round((x0 - 10) * d), Math.round((l.y - 10) * d));
    }
    c.globalAlpha = 1;
  }
}

// ---------- the scene ----------

export class NetScene {
  constructor(canvas, labelsEl) {
    this.canvas = canvas; this.labelsEl = labelsEl;
    this.labels = new LabelLayer(labelsEl);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.maxRatio = Math.min(devicePixelRatio, 2);
    this.ratio = this.maxRatio;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setClearColor(0x03070f, 1);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 2000);
    this.camera.position.set(0, 34, 110);
    this.camStart = new THREE.Vector3(0, 44, 145);
    this.camTarget = new THREE.Vector3(0, 10, 53);
    this.intro = 0;

    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.055, enablePan: false, minDistance: 14, maxDistance: 105, rotateSpeed: 0.55, zoomSpeed: 0.7, autoRotate: true, autoRotateSpeed: reduceMotion ? 0.08 : 0.35 });
    this.controls.enabled = false;
    this.lastInteract = 0;
    this.controls.addEventListener('start', () => { this.lastInteract = performance.now(); this.userDragging = true; });
    this.controls.addEventListener('end', () => { this.lastInteract = performance.now(); this.userDragging = false; });

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.72, 0.6, 0.12);
    this.composer.addPass(this.bloom);
    // brightness: scales the final picture without changing its colors
    this.gain = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, gain: { value: 0.92 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; uniform float gain; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = vec4(c.rgb * gain, c.a); }',
    });
    this.composer.addPass(this.gain);
    this.composer.addPass(new OutputPass());

    this.time = 0;
    this.colorMode = 'app';
    this.apps = new Map();
    this.strands = new Map();
    this.groups = new Map(); // 'app|group' -> site node between an app and its servers
    this.hover = null; this.selected = null;
    this.viewOffset = 0; this.viewOffsetTarget = 0;
    this.first = true;
    this.frameNo = 0;
    this.perf = { ema: 1 / 60, slowFor: 0, fastFor: 0 };

    this.buildWorld();
    this.buildBatches();
    this.resize();
    addEventListener('resize', () => this.resize());
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.w = w; this.h = h;
    this.renderer.setPixelRatio(this.ratio);
    this.composer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pixel = this.ratio * Math.min(1.4, h / 800);
    this.labels.resize(w, h, Math.min(devicePixelRatio, 2));
  }

  buildWorld() {
    this.skyMat = new THREE.ShaderMaterial({ vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, uniforms: { uTime: { value: 0 } }, depthWrite: false });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(600, 48, 32), this.skyMat));

    const n = 1600, pos = new Float32Array(n * 3), sp = new Float32Array(n), rnd = new Float32Array(n), sz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = 18 + Math.pow(Math.random(), 0.7) * 95, th = Math.random() * Math.PI * 2;
      pos[i * 3] = Math.cos(th) * r; pos[i * 3 + 1] = Math.random() * 140 - 70; pos[i * 3 + 2] = Math.sin(th) * r;
      sp[i] = 0.15 + Math.random() * 0.6; rnd[i] = Math.random(); sz[i] = 0.4 + Math.pow(Math.random(), 4) * 3.2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSpeed', new THREE.BufferAttribute(sp, 1));
    g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    this.sporeMat = new THREE.ShaderMaterial({ vertexShader: sporeVert, fragmentShader: sporeFrag, uniforms: { uTime: { value: 0 }, uPixel: { value: 1 } }, ...additive });
    const spores = new THREE.Points(g, this.sporeMat); spores.frustumCulled = false;
    this.scene.add(spores);

    this.halo = haloTexture();
    this.coreMat = this.orbMaterial('#9ff6ff', 0.75, 0.06);
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(1.45, 5), this.coreMat);
    this.scene.add(this.core);
    this.coreHalo = this.sprite('#5ef2ff', 9, 0.16); this.scene.add(this.coreHalo);
    this.coreInner = this.sprite('#e8fdff', 2.2, 0.28); this.scene.add(this.coreInner);
    this.rings = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(i === 1 ? '#7dffb2' : '#5ef2ff').multiplyScalar(0.22), ...additive });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.3 + i * 0.55, 0.012, 8, 160), m);
      ring.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      ring.userData.spin = new THREE.Vector3((Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3, 0.1);
      this.scene.add(ring); this.rings.push(ring);
    }
    this.rippleMat = this.orbMaterial('#5ef2ff', 0, 0);
    this.ripple = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.rippleMat);
    this.ripple.visible = false; this.scene.add(this.ripple);
    this.rippleT = 1;
    this.coreLabel = this.makeLabel('This Mac', 'core');
  }

  buildBatches() {
    // strings and their particles share one set of per string attributes
    const tube = tubeGeometry(), sparks = sparkGeometry();
    this.strandBatch = new Batch({ iP0: 3, iP1: 3, iP2: 3, iP3: 3, iA: 4, iB: 4, iC: 4, iD: 1 }, 512, [tube, sparks]);
    const shared = { uTime: { value: 0 }, uSway: { value: SWAY } };
    this.strandMat = new THREE.ShaderMaterial({ vertexShader: strandVert, fragmentShader: strandFrag, uniforms: shared, ...additive });
    this.sparkMat = new THREE.ShaderMaterial({ vertexShader: sparkVert, fragmentShader: sparkFrag, uniforms: { ...shared, uPixel: { value: 1 } }, ...additive });
    const tubeMesh = new THREE.Mesh(tube, this.strandMat); tubeMesh.frustumCulled = false;
    const sparkPts = new THREE.Points(sparks, this.sparkMat); sparkPts.frustumCulled = false;
    this.scene.add(tubeMesh, sparkPts);

    // orbs for apps, sites and server tips
    const ico = new THREE.IcosahedronGeometry(1, 3);
    const orbGeo = new THREE.InstancedBufferGeometry();
    orbGeo.index = ico.index; orbGeo.setAttribute('position', ico.getAttribute('position')); orbGeo.setAttribute('normal', ico.getAttribute('normal'));
    orbGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.orbBatch = new Batch({ iPos: 4, iCol: 4, iP: 4 }, 512, [orbGeo]);
    this.orbMat = new THREE.ShaderMaterial({ vertexShader: orbVertBatch, fragmentShader: orbFragBatch, uniforms: { uTime: shared.uTime }, ...additive });
    const orbMesh = new THREE.Mesh(orbGeo, this.orbMat); orbMesh.frustumCulled = false;
    this.scene.add(orbMesh);

    // soft glows
    this.haloCap = 1024;
    this.haloGeo = new THREE.BufferGeometry();
    this.haloPos = new THREE.BufferAttribute(new Float32Array(this.haloCap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.haloSize = new THREE.BufferAttribute(new Float32Array(this.haloCap), 1).setUsage(THREE.DynamicDrawUsage);
    this.haloCol = new THREE.BufferAttribute(new Float32Array(this.haloCap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.haloGeo.setAttribute('position', this.haloPos); this.haloGeo.setAttribute('aSize', this.haloSize); this.haloGeo.setAttribute('aColor', this.haloCol);
    this.haloGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.haloHigh = 0; this.haloFree = [];
    this.haloMat = new THREE.ShaderMaterial({ vertexShader: haloVert, fragmentShader: haloFrag, uniforms: { uProj: { value: 1 } }, ...additive });
    const halos = new THREE.Points(this.haloGeo, this.haloMat); halos.frustumCulled = false;
    this.scene.add(halos);
  }

  haloAlloc() {
    if (this.haloFree.length) return this.haloFree.pop();
    if (this.haloHigh >= this.haloCap) {
      const cap = this.haloCap * 2;
      const grow = (old, size) => { const a = new THREE.BufferAttribute(new Float32Array(cap * size), size).setUsage(THREE.DynamicDrawUsage); a.array.set(old.array); return a; };
      this.haloPos = grow(this.haloPos, 3); this.haloSize = grow(this.haloSize, 1); this.haloCol = grow(this.haloCol, 4);
      this.haloGeo.setAttribute('position', this.haloPos); this.haloGeo.setAttribute('aSize', this.haloSize); this.haloGeo.setAttribute('aColor', this.haloCol);
      this.haloCap = cap;
    }
    return this.haloHigh++;
  }
  haloFreeSlot(i) { if (i == null) return; this.haloCol.array[i * 4 + 3] = 0; this.haloFree.push(i); }
  writeHalo(i, p, size, color, opacity) {
    const P = this.haloPos.array, C = this.haloCol.array;
    P[i * 3] = p.x; P[i * 3 + 1] = p.y; P[i * 3 + 2] = p.z;
    this.haloSize.array[i] = size;
    C[i * 4] = color.r; C[i * 4 + 1] = color.g; C[i * 4 + 2] = color.b; C[i * 4 + 3] = opacity;
  }

  writeOrb(i, p, scale, color, pulse, glow, fade, dim, wobble) {
    const P = this.orbBatch.arr('iPos'), C = this.orbBatch.arr('iCol'), Q = this.orbBatch.arr('iP'), o = i * 4;
    P[o] = p.x; P[o + 1] = p.y; P[o + 2] = p.z; P[o + 3] = scale;
    C[o] = color.r; C[o + 1] = color.g; C[o + 2] = color.b; C[o + 3] = pulse;
    Q[o] = glow; Q[o + 1] = fade; Q[o + 2] = dim; Q[o + 3] = wobble;
  }

  /** s holds cur[0..3], color, seed, base and the animated values. */
  writeStrand(s) {
    const B = this.strandBatch, i = s.slot;
    const p0 = B.arr('iP0'), p1 = B.arr('iP1'), p2 = B.arr('iP2'), p3 = B.arr('iP3'), A = B.arr('iA'), Bb = B.arr('iB'), C = B.arr('iC'), D = B.arr('iD');
    const o3 = i * 3, o4 = i * 4, c = s.cur;
    p0[o3] = c[0].x; p0[o3 + 1] = c[0].y; p0[o3 + 2] = c[0].z;
    p1[o3] = c[1].x; p1[o3 + 1] = c[1].y; p1[o3 + 2] = c[1].z;
    p2[o3] = c[2].x; p2[o3 + 1] = c[2].y; p2[o3 + 2] = c[2].z;
    p3[o3] = c[3].x; p3[o3 + 1] = c[3].y; p3[o3 + 2] = c[3].z;
    A[o4] = s.vin; A[o4 + 1] = s.vout; A[o4 + 2] = s.radius; A[o4 + 3] = s.hover;
    Bb[o4] = s.grow; Bb[o4 + 1] = s.fade; Bb[o4 + 2] = s.dim; Bb[o4 + 3] = s.cut;
    C[o4] = s.color.r; C[o4 + 1] = s.color.g; C[o4 + 2] = s.color.b; C[o4 + 3] = s.seed;
    D[i] = s.base;
  }

  /** Animated state for one string drawn by the batch. */
  newCurve(seed, base, radius) {
    return {
      slot: this.strandBatch.alloc(), seed, base, radius, vin: 0, vout: 0, hover: 0, grow: 0, fade: 1, dim: 0, cut: 0,
      color: new THREE.Color(), cur: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
    };
  }

  orbMaterial(color, glow, wobble) {
    return new THREE.ShaderMaterial({
      vertexShader: orbVert, fragmentShader: orbFrag,
      uniforms: { uColor: { value: new THREE.Color(color) }, uGlow: { value: glow }, uFade: { value: 1 }, uDim: { value: 0 }, uTime: { value: 0 }, uWobble: { value: wobble }, uPulse: { value: Math.random() } },
      ...additive,
    });
  }
  sprite(color, scale, opacity) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.halo, color: new THREE.Color(color), opacity, ...additive }));
    s.scale.setScalar(scale); return s;
  }
  makeLabel(text, cls = '') { return this.labels.make(text, cls); }

  // ---------- data ----------

  update(data) {
    const seenApps = new Set(), seenStrands = new Set(), seenGroups = new Set();
    const appStrands = new Map();
    for (const s of data.strands) { if (!appStrands.has(s.app)) appStrands.set(s.app, []); appStrands.get(s.app).push(s); }
    const appData = new Map(data.apps.map((a) => [a.name, a]));

    // When names arrive (switching to Advanced), a string gets a new id. Hand the old string
    // to the new id so it glides to its new place instead of vanishing and regrowing.
    const newIds = new Set(data.strands.map((s) => s.id));
    const reuse = new Map();
    for (const st of this.strands.values()) {
      if (newIds.has(st.id) || st.cutTarget) continue;
      const k = `${st.data.app}|${st.data.remoteIp}`;
      if (!reuse.has(k)) reuse.set(k, st);
    }
    for (const s of data.strands) {
      if (this.strands.has(s.id)) continue;
      const k = `${s.app}|${s.remoteIp}`, st = reuse.get(k);
      if (!st) continue;
      reuse.delete(k);
      this.strands.delete(st.id); st.id = s.id; st.data = s; st.state = 'alive';
      this.strands.set(s.id, st);
    }

    let order = 0;
    for (const [name, list] of appStrands) {
      seenApps.add(name);
      const a = this.ensureApp(name, list[0].system);
      a.data = appData.get(name) || { name, rateIn: 0, rateOut: 0, strands: list.length };
      a.count = list.length;
      list.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
      // apps that talk to several sites get a node per site: Mac, then app, then site, then servers
      const byGroup = new Map();
      for (const s of list) { const g = s.group || 'Other'; if (!byGroup.has(g)) byGroup.set(g, []); byGroup.get(g).push(s); }
      const useGroups = byGroup.size >= 2;
      const names = [...byGroup.keys()].sort();
      if (useGroups) names.forEach((g, gi) => {
        const key = `${name}|${g}`, members = byGroup.get(g);
        seenGroups.add(key);
        const G = this.ensureGroup(key, a, g);
        G.index = gi; G.count = names.length; G.alive = true;
        let rin = 0, rout = 0; for (const x of members) { rin += x.rateIn; rout += x.rateOut; }
        G.data.rateIn = rin; G.data.rateOut = rout; G.data.n = members.length;
      });
      list.forEach((s, i) => {
        seenStrands.add(s.id);
        const st = this.ensureStrand(s, a, this.first ? order++ * 0.05 : 0);
        st.data = s; st.index = i;
        st.grp = useGroups ? this.groups.get(`${name}|${s.group || 'Other'}`) : null;
        st.siblings = st.grp ? byGroup.get(s.group || 'Other').length : list.length;
        if (st.state === 'dying') st.state = 'alive';
      });
    }
    for (const [key, g] of this.groups) if (!seenGroups.has(key)) g.alive = false;
    for (const st of this.strands.values()) if (!seenStrands.has(st.id) && st.state === 'alive') st.state = 'dying';
    for (const [name, a] of this.apps) a.alive = seenApps.has(name);
    if (this.first && data.strands.length) this.first = false;
    this.refreshColors();
  }

  ensureApp(name, system) {
    let a = this.apps.get(name);
    if (a) return a;
    const lon = h2(name, 'lon') * Math.PI * 2, lat = (h2(name, 'lat') - 0.5) * 1.3;
    const home = new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
    const root = this.newCurve(h2(name, 'seed'), 0.5, 0.06);
    a = {
      name, system, home, dir: home.clone(), pos: home.clone().multiplyScalar(8.4), e1: new THREE.Vector3(), e2: new THREE.Vector3(), ready: false,
      color: new THREE.Color(appColor(name)), colorTarget: new THREE.Color(appColor(name)), fade: 0, alive: true, size: 0.4, glow: 1, dim: 0, lbl: 1,
      pulse: Math.random(), orb: this.orbBatch.alloc(), halo: this.haloAlloc(), root, cut: 0, cutTarget: 0,
      label: this.makeLabel(name), data: null, count: 0, push: new THREE.Vector3(),
      r1: h2(name, 'r1') - 0.5, r2: h2(name, 'r2') - 0.5, beat: hash(name) * 9, spin: hash(name) * 6.283,
    };
    if (this.icons && this.icons[name]) this.labels.setIcon(a.label, this.icons[name]);
    this.apps.set(name, a);
    return a;
  }

  ensureGroup(key, app, name) {
    let g = this.groups.get(key);
    if (g) return g;
    g = {
      key, name, app, dir: app.dir.clone(), pos: app.pos.clone(), e1: new THREE.Vector3(), e2: new THREE.Vector3(), ready: false,
      fade: 0, size: 0.18, alive: true, index: 0, count: 1, data: { rateIn: 0, rateOut: 0, n: 0 }, cut: 0, cutTarget: 0, glow: 0.9, dim: 0, lbl: 0, pulse: Math.random(),
      orb: this.orbBatch.alloc(), halo: this.haloAlloc(), branch: this.newCurve(h2(key, 'seed'), 0.55, 0.04),
      label: this.makeLabel(name, 'group'), b1: h2(key, 'b1') - 0.5, b2: h2(key, 'b2') - 0.5,
    };
    this.groups.set(key, g);
    return g;
  }

  ensureStrand(s, app, delay) {
    let st = this.strands.get(s.id);
    if (st) return st;
    st = {
      id: s.id, app, grp: null, curve: this.newCurve(h2(s.id, 'seed'), 0.6, 0.028), tip: this.orbBatch.alloc(), tipHalo: this.haloAlloc(),
      state: 'alive', born: this.time + delay, cutTarget: 0, ox: h2(s.id, 'x') * 2 - 1, oy: h2(s.id, 'y') * 2 - 1, rr: 13 + h2(s.id, 'r') * 9,
      k1: h2(s.id, 'k1') * 2 - 1, k2: h2(s.id, 'k2') * 2 - 1, k3: h2(s.id, 'k3') * 2 - 1, k4: h2(s.id, 'k4') * 2 - 1,
      colorTarget: new THREE.Color(), data: s, p: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      siblings: 1, index: 0, fresh: true,
    };
    this.strands.set(s.id, st);
    return st;
  }

  setColorMode(m) { this.colorMode = m; this.refreshColors(); }
  strandColor(s) { return this.colorMode === 'privacy' ? PRIVACY[s.category] || PRIVACY.unknown : appColor(s.app); }
  appColorNow(name) { return this.colorMode === 'privacy' ? '#5f8aa6' : appColor(name); }
  refreshColors() {
    for (const st of this.strands.values()) st.colorTarget.set(this.strandColor(st.data));
    for (const a of this.apps.values()) a.colorTarget.set(this.appColorNow(a.name));
  }

  setBrightness(v) {
    this.gain.uniforms.gain.value = 0.92 * v;
    this.bloom.strength = 0.72 * Math.min(1.5, Math.max(0.5, v));
  }
  setIcon(name, url) {
    this.icons = this.icons || {};
    this.icons[name] = url;
    const a = this.apps.get(name);
    if (a) this.labels.setIcon(a.label, url);
  }

  // ---------- effects ----------

  rippleOut(color) { this.rippleMat.uniforms.uColor.value.set(color); this.ripple.visible = true; this.rippleT = 0; }
  cut(id) { const st = this.strands.get(id); if (st) st.cutTarget = 1; }
  heal(id) { const st = this.strands.get(id); if (st) st.cutTarget = 0; }
  /** Snap every string of an app (quitting it) or of one site inside it (closing its tabs). */
  cutApp(name, on = true) {
    const a = this.apps.get(name); if (a) a.cutTarget = on ? 1 : 0;
    for (const st of this.strands.values()) if (st.app.name === name) st.cutTarget = on ? 1 : 0;
    for (const g of this.groups.values()) if (g.app.name === name) g.cutTarget = on ? 1 : 0;
  }
  cutGroup(key, on = true) {
    const g = this.groups.get(key); if (g) g.cutTarget = on ? 1 : 0;
    for (const st of this.strands.values()) if (st.grp && st.grp.key === key) st.cutTarget = on ? 1 : 0;
  }
  setPanelOpen(open) { this.viewOffsetTarget = open ? Math.min(180, this.w * 0.12) : 0; } // panel on the right: shift the scene left

  // ---------- projection and picking ----------

  /** World point to screen pixels, with plain matrix math and no allocations. */
  projectXY(x, y, z, out = _proj) {
    const e = _vp.elements;
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    const px = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w;
    const py = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
    const pz = (e[2] * x + e[6] * y + e[10] * z + e[14]) / w;
    out.x = (px * 0.5 + 0.5) * this.w; out.y = (-py * 0.5 + 0.5) * this.h; out.behind = w <= 0 || pz > 1;
    return out;
  }
  updateViewProj() {
    this.camera.updateMatrixWorld();
    _vp.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
  }
  project(v) { this.updateViewProj(); const p = this.projectXY(v.x, v.y, v.z); return { x: p.x, y: p.y, behind: p.behind }; }
  bezAt(p, t, out) {
    const u = 1 - t;
    return out.set(0, 0, 0).addScaledVector(p[0], u * u * u).addScaledVector(p[1], 3 * u * u * t).addScaledVector(p[2], 3 * u * t * t).addScaledVector(p[3], t * t * t);
  }

  /** Screen space polylines of every string, built at most once per frame and only when needed. */
  pickCache() {
    if (this._pick && this._pick.frame === this.frameNo) return this._pick;
    this.updateViewProj();
    const SEG = 16, list = [];
    for (const st of this.strands.values()) {
      if (st.state !== 'alive' || st.cutTarget > 0) continue;
      const pts = new Float32Array((SEG + 1) * 2); let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9, ok = true;
      const p = st.p;
      for (let i = 0; i <= SEG; i++) {
        const t = i / SEG, u = 1 - t, b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
        const r = this.projectXY(
          p[0].x * b0 + p[1].x * b1 + p[2].x * b2 + p[3].x * b3,
          p[0].y * b0 + p[1].y * b1 + p[2].y * b2 + p[3].y * b3,
          p[0].z * b0 + p[1].z * b1 + p[2].z * b2 + p[3].z * b3);
        if (r.behind) { ok = false; break; }
        pts[i * 2] = r.x; pts[i * 2 + 1] = r.y;
        if (r.x < minX) minX = r.x; if (r.x > maxX) maxX = r.x; if (r.y < minY) minY = r.y; if (r.y > maxY) maxY = r.y;
      }
      if (ok) list.push({ id: st.id, pts, minX, minY, maxX, maxY });
    }
    this._pick = { frame: this.frameNo, list };
    return this._pick;
  }

  pick(x, y) {
    this.updateViewProj();
    const c = this.projectXY(0, 0, 0); const cx = c.x, cy = c.y;
    const e = this.projectXY(this.camera.up.x * 1.6, this.camera.up.y * 1.6, this.camera.up.z * 1.6);
    const coreR = Math.max(18, Math.hypot(e.x - cx, e.y - cy));
    if (Math.hypot(x - cx, y - cy) < coreR) return { type: 'core', id: 'core' };

    let best = null, bestD = 14;
    for (const a of this.apps.values()) {
      if (!a.alive) continue;
      const s = this.projectXY(a.pos.x, a.pos.y, a.pos.z);
      if (s.behind) continue;
      const d = Math.hypot(x - s.x, y - s.y);
      if (d < bestD) { bestD = d; best = { type: 'app', id: a.name }; }
    }
    if (best) return best;
    bestD = 12;
    for (const g of this.groups.values()) {
      if (!g.alive || g.fade < 0.3) continue;
      const s = this.projectXY(g.pos.x, g.pos.y, g.pos.z);
      if (s.behind) continue;
      const d = Math.hypot(x - s.x, y - s.y);
      if (d < bestD) { bestD = d; best = { type: 'group', id: g.key }; }
    }
    if (best) return best;

    const R = 9;
    bestD = R;
    for (const it of this.pickCache().list) {
      const pts = it.pts, n = pts.length / 2;
      // server tip first: it is the easiest target
      const tx = pts[(n - 1) * 2], ty = pts[(n - 1) * 2 + 1];
      if (Math.hypot(x - tx, y - ty) < 12) return { type: 'strand', id: it.id };
      if (x < it.minX - R || x > it.maxX + R || y < it.minY - R || y > it.maxY + R) continue;
      for (let i = 1; i < n; i++) {
        const ax = pts[i * 2 - 2], ay = pts[i * 2 - 1], dx = pts[i * 2] - ax, dy = pts[i * 2 + 1] - ay;
        const len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
        const d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
        if (d < bestD) { bestD = d; best = { type: 'strand', id: it.id }; }
      }
    }
    return best;
  }

  screenOf(target) {
    if (!target) return null;
    if (target.type === 'core') return this.project(_a.set(0, 0, 0));
    if (target.type === 'app') { const a = this.apps.get(target.id); return a && this.project(a.pos); }
    if (target.type === 'group') { const g = this.groups.get(target.id); return g && this.project(g.pos); }
    const st = this.strands.get(target.id); return st && this.project(this.bezAt(st.p, 0.6, _b));
  }

  // ---------- per frame ----------

  layoutApps(dt) {
    const list = [];
    for (const a of this.apps.values()) if (a.alive) { list.push(a); a.push.set(0, 0, 0); }
    const n = Math.max(1, list.length);
    const minAng = Math.min(1.2, Math.max(0.5, 3.0 / Math.sqrt(n)));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const ang = a.dir.angleTo(b.dir);
      if (ang < minAng) {
        const f = (minAng - ang) / minAng;
        _a.subVectors(a.dir, b.dir).normalize().multiplyScalar(f * 0.9);
        a.push.add(_a); b.push.sub(_a);
      }
    }
    for (const a of list) {
      // pull home, keep the network wide rather than tall
      _a.subVectors(a.home, a.dir).multiplyScalar(0.25);
      a.push.add(_a); a.push.y -= a.dir.y * 0.35;
      a.dir.addScaledVector(a.push, Math.min(1, dt * 1.6)).normalize();
    }
  }

  basis(d, e1, e2) {
    e1.crossVectors(d, Math.abs(d.y) > 0.9 ? RIGHT : UP).normalize();
    e2.crossVectors(d, e1);
  }

  frame() {
    const raw = this.clock.getDelta();
    this.adaptQuality(raw);
    this.step(Math.min(0.05, raw));
    this.composer.render();
    if (!this.readyFired && this.time > 0.2) { this.readyFired = true; this.onReady && this.onReady(); }
  }

  /** Lower the rendering resolution if frames are slow for a while, raise it back when there is headroom. */
  adaptQuality(dt) {
    if (dt <= 0 || dt > 0.25) return; // window was hidden or paused
    const p = this.perf;
    p.ema = p.ema * 0.95 + dt * 0.05;
    if (p.ema > 1 / 40) { p.slowFor += dt; p.fastFor = 0; } else if (p.ema < 1 / 57) { p.fastFor += dt; p.slowFor = 0; } else { p.slowFor = 0; p.fastFor = 0; }
    if (p.slowFor > 2 && this.ratio > 1) { this.ratio = Math.max(1, this.ratio - 0.25); p.slowFor = 0; this.resize(); }
    else if (p.fastFor > 12 && this.ratio < this.maxRatio) { this.ratio = Math.min(this.maxRatio, this.ratio + 0.25); p.fastFor = 0; this.resize(); }
  }

  /** Test helper: run the animation forward without drawing every frame. */
  advance(seconds) { for (let i = 0; i < seconds / 0.05; i++) this.step(0.05); }

  step(dt) {
    this.time += dt; this.frameNo++;
    const t = this.time;
    const k = 1 - Math.exp(-dt * 6), kSlow = 1 - Math.exp(-dt * 2.2), kCut = 1 - Math.exp(-dt * 2.2), kHeal = 1 - Math.exp(-dt * 5);

    // intro flight, then hand control to the person
    if (this.intro < 1) {
      this.intro = Math.min(1, this.intro + dt / 3.2);
      const e = 1 - Math.pow(1 - this.intro, 3);
      this.camera.position.lerpVectors(this.camStart, this.camTarget, e);
      this.camera.lookAt(0, 0, 0);
      if (this.intro >= 1) this.controls.enabled = true;
    } else {
      const idle = performance.now() - this.lastInteract > 4000;
      this.controls.autoRotate = idle && !this.hover && !this.selected;
      this.controls.update();
    }

    // the sidebar opening slides the world aside
    this.viewOffset += (this.viewOffsetTarget - this.viewOffset) * kSlow;
    if (Math.abs(this.viewOffset) > 0.5) this.camera.setViewOffset(this.w, this.h, this.viewOffset, 0, this.w, this.h);
    else if (this.camera.view && this.camera.view.enabled) this.camera.clearViewOffset();

    this.skyMat.uniforms.uTime.value = t;
    this.sporeMat.uniforms.uTime.value = t; this.sporeMat.uniforms.uPixel.value = this.pixel;
    this.strandMat.uniforms.uTime.value = t;
    this.sparkMat.uniforms.uPixel.value = this.pixel;
    // glow size in drawing buffer pixels per world unit at distance 1
    this.haloMat.uniforms.uProj.value = (this.h * this.ratio) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));

    const focus = this.hover || this.selected;
    const focusStrand = focus && focus.type === 'strand' ? this.strands.get(focus.id) : null;
    const focusGroupObj = focus && focus.type === 'group' ? this.groups.get(focus.id) : null;
    const focusApp = focus ? (focus.type === 'app' ? focus.id : focusStrand ? focusStrand.app.name : focusGroupObj ? focusGroupObj.app.name : null) : null;
    const focusGroup = focusGroupObj ? focusGroupObj.key : focusStrand && focusStrand.grp ? focusStrand.grp.key : null;
    const dimOthers = !!focus && focus.type !== 'core';

    // heart
    this.coreMat.uniforms.uTime.value = t;
    this.core.scale.setScalar(1 + Math.sin(t * 1.6) * 0.03);
    this.coreHalo.scale.setScalar(9 + Math.sin(t * 1.6) * 0.6);
    for (const r of this.rings) { r.rotation.x += r.userData.spin.x * dt; r.rotation.y += r.userData.spin.y * dt; r.rotation.z += r.userData.spin.z * dt; }

    if (this.rippleT < 1) {
      this.rippleT = Math.min(1, this.rippleT + dt / 1.6);
      const e = 1 - Math.pow(1 - this.rippleT, 3);
      this.ripple.scale.setScalar(1.5 + e * 40);
      this.rippleMat.uniforms.uGlow.value = (1 - this.rippleT) * 1.4;
      if (this.rippleT >= 1) this.ripple.visible = false;
    }

    // apps
    this.layoutApps(dt);
    for (const [name, a] of this.apps) {
      a.fade += ((a.alive ? 1 : 0) - a.fade) * kSlow;
      if (!a.alive && a.fade < 0.01) { this.disposeApp(a); continue; }
      _a.copy(a.dir).multiplyScalar(8.4); a.pos.lerp(_a, k);
      const act = a.data ? activity(a.data.rateIn + a.data.rateOut) : 0;
      a.size += (0.32 + act * 0.42 + Math.min(a.count, 8) * 0.02 - a.size) * kSlow;
      a.color.lerp(a.colorTarget, k);
      // macOS background services step back while they are quiet
      const aQuiet = a.system && (!a.data || a.data.rateIn + a.data.rateOut < QUIET);
      a.dim += ((focusApp && focusApp !== name ? 1 : aQuiet && focusApp !== name ? 0.5 : 0) - a.dim) * k;
      a.lbl += ((focusApp ? (focusApp === name ? 1 : 0.15) : aQuiet ? 0 : 1) - a.lbl) * 0.12;
      a.glow += ((focusApp === name ? 1.5 : 0.85) - a.glow) * k;
      this.writeOrb(a.orb, a.pos, a.size * (1 + Math.sin(t * 2 + a.beat) * 0.04), a.color, a.pulse, a.glow, a.fade, a.dim, 0.05);
      this.writeHalo(a.halo, a.pos, a.size * 7.5, a.color, 0.13 * a.fade * (1 - a.dim * 0.8));

      // root from the heart to the app
      const r = a.root, d = a.dir;
      this.basis(d, a.e1, a.e2); a.ready = true;
      r.cur[0].copy(d).multiplyScalar(1.3);
      r.cur[1].copy(d).multiplyScalar(3.0).addScaledVector(a.e1, a.r1 * 2.2);
      r.cur[2].copy(a.pos).addScaledVector(d, -1.8).addScaledVector(a.e2, a.r2 * 1.8);
      r.cur[3].copy(a.pos);
      r.color.copy(a.color);
      r.radius += (0.06 + act * 0.1 - r.radius) * kSlow;
      r.vin += ((a.data ? activity(a.data.rateIn) : 0) - r.vin) * kSlow;
      r.vout += ((a.data ? activity(a.data.rateOut) : 0) - r.vout) * kSlow;
      r.grow = Math.min(1, r.grow + dt * 0.9);
      r.fade = a.fade; r.dim = a.dim;
      r.hover += ((focusApp === name ? 0.6 : 0) - r.hover) * k;
      a.cut += (a.cutTarget - a.cut) * kCut; r.cut = a.cut;
      this.writeStrand(r);
    }

    // site nodes between apps and their servers
    for (const g of this.groups.values()) {
      const a = g.app;
      g.fade += ((g.alive && a.alive ? 1 : 0) - g.fade) * kSlow;
      if (!g.alive && g.fade < 0.01) { this.disposeGroup(g); continue; }
      if (!a.ready) continue;
      const ang = (g.index / Math.max(1, g.count)) * Math.PI * 2 + a.spin;
      const spread = 0.55 + Math.min(0.45, g.count * 0.055);
      _a.copy(a.dir).addScaledVector(a.e1, Math.cos(ang) * spread).addScaledVector(a.e2, Math.sin(ang) * spread * 0.85).normalize();
      g.dir.lerp(_a, k).normalize();
      _a.copy(g.dir).multiplyScalar(13.4); g.pos.lerp(_a, k);
      this.basis(g.dir, g.e1, g.e2); g.ready = true;
      const act = activity(g.data.rateIn + g.data.rateOut);
      g.size += (0.17 + act * 0.22 - g.size) * kSlow;
      const isFocus = focusGroup === g.key || (focus && focus.type === 'app' && focusApp === a.name);
      const gQuiet = g.data.rateIn + g.data.rateOut < QUIET;
      g.dim += ((dimOthers && !isFocus ? 1 : gQuiet && !isFocus ? 0.5 : 0) - g.dim) * k;
      g.glow += ((isFocus ? 1.4 : 0.8) - g.glow) * k;
      g.cut += (g.cutTarget - g.cut) * kCut;
      this.writeOrb(g.orb, g.pos, g.size, a.color, g.pulse, g.glow, g.fade * (1 - g.cut), g.dim, 0.04);
      this.writeHalo(g.halo, g.pos, g.size * 7, a.color, 0.12 * g.fade * (1 - g.dim * 0.85) * (1 - g.cut));
      const b = g.branch;
      b.cur[0].copy(a.pos);
      b.cur[1].copy(a.pos).addScaledVector(a.dir, 1.6).addScaledVector(a.e1, g.b1 * 1.4);
      b.cur[2].copy(g.pos).addScaledVector(g.dir, -1.5).addScaledVector(g.e2, g.b2 * 1.2);
      b.cur[3].copy(g.pos);
      b.color.copy(a.color);
      b.radius += (0.04 + act * 0.07 - b.radius) * kSlow;
      b.vin += (activity(g.data.rateIn) - b.vin) * kSlow;
      b.vout += (activity(g.data.rateOut) - b.vout) * kSlow;
      b.grow = Math.min(1, b.grow + dt * 0.9);
      b.fade = g.fade; b.dim = g.dim; b.cut = g.cut;
      b.hover += ((isFocus ? 0.7 : 0) - b.hover) * k;
      this.writeStrand(b);
    }

    // server strings
    for (const st of this.strands.values()) {
      const a = st.app, c = st.curve;
      const base = st.grp && st.grp.ready && st.grp.alive ? st.grp : a;
      if (!base.ready) continue;
      const spread = st.grp ? 0.42 + Math.min(0.5, st.siblings * 0.075) : 0.7 + Math.min(0.7, st.siblings * 0.09);
      const P3 = st.p[3].copy(base.dir).addScaledVector(base.e1, st.ox * spread).addScaledVector(base.e2, st.oy * spread * 0.8).normalize().multiplyScalar(st.grp ? st.rr + 5.5 : st.rr);
      const P0 = st.p[0].copy(base.pos);
      _a.subVectors(P3, P0); const len = _a.length(); _a.divideScalar(len || 1);
      st.p[1].copy(P0).addScaledVector(base.dir, len * 0.32).addScaledVector(base.e1, st.k1 * 1.5).addScaledVector(base.e2, st.k2 * 1.2);
      st.p[2].copy(P3).addScaledVector(_a, -len * 0.32).addScaledVector(base.e1, st.k3 * 1.9).addScaledVector(base.e2, st.k4 * 1.6);
      if (st.fresh) { for (let i = 0; i < 4; i++) c.cur[i].copy(st.p[i]); st.fresh = false; c.grow = 0; c.color.copy(st.colorTarget); }
      else for (let i = 0; i < 4; i++) c.cur[i].lerp(st.p[i], k);

      const s = st.data;
      if (t > st.born) c.grow = Math.min(1, c.grow + dt * 0.75);
      c.fade += ((st.state === 'dying' ? 0 : 1) - c.fade) * (st.state === 'dying' ? kSlow * 0.8 : k);
      c.vin += (activity(s.rateIn) - c.vin) * kSlow;
      c.vout += (activity(s.rateOut) - c.vout) * kSlow;
      c.radius += (0.028 + activity(s.rateIn + s.rateOut) * 0.07 + Math.min(s.count || 1, 6) * 0.004 - c.radius) * kSlow;
      c.color.lerp(st.colorTarget, k);
      const isFocus = focus && ((focus.type === 'strand' && focus.id === st.id) || (focus.type === 'app' && focus.id === a.name) || (focus.type === 'group' && st.grp && st.grp.key === focus.id));
      c.hover += ((isFocus ? 1 : 0) - c.hover) * k;
      const sQuiet = s.rateIn + s.rateOut < QUIET;
      c.dim += ((dimOthers && !isFocus ? 1 : sQuiet && !isFocus ? 0.55 : 0) - c.dim) * k;
      c.cut += (st.cutTarget - c.cut) * (st.cutTarget ? kCut : kHeal);
      this.writeStrand(c);

      // seed pod at the server end
      const vis = Math.max(0, c.grow - 0.92) / 0.08 * c.fade * (1 - c.cut);
      this.writeOrb(st.tip, c.cur[3], (0.11 + activity(s.rateIn + s.rateOut) * 0.12) * (1 + c.hover * 0.8) * vis, c.color, 0, 1.2, vis > 0.001 ? 1 : 0, c.dim, 0);
      this.writeHalo(st.tipHalo, c.cur[3], 1.3 + c.hover * 1.2, c.color, 0.28 * vis * (1 - c.dim * 0.85));

      if ((st.state === 'dying' && c.fade < 0.01) || (c.cut > 0.985 && st.cutTarget === 1)) this.disposeStrand(st);
    }

    this.strandBatch.commit();
    this.orbBatch.commit();
    for (const a of [this.haloPos, this.haloSize, this.haloCol]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, this.haloHigh) * a.itemSize); a.needsUpdate = true; }
    this.haloGeo.setDrawRange(0, this.haloHigh);

    this.updateLabels(focusApp);
  }

  updateLabels(focusApp) {
    this.updateViewProj();
    const L = this.labels;
    const c = this.projectXY(0, -2.4, 0);
    L.place(this.coreLabel, c.x, c.y, focusApp ? 0.35 : 0.9);
    const cam = this.camera.position, cl = cam.length() || 1, up = this.camera.up;
    const showAll = this.intro > 0.6;
    for (const a of this.apps.values()) {
      const s = this.projectXY(a.pos.x, a.pos.y, a.pos.z); const sx = s.x, sy = s.y;
      if (s.behind || a.fade <= 0.05 || !showAll) { a.label.o = 0; continue; }
      // apps on the far side of the heart fade their names so labels never pile up on it
      const back = Math.min(1, Math.max(0, (-(a.dir.x * cam.x + a.dir.y * cam.y + a.dir.z * cam.z) / cl - 0.15) / 0.45));
      const sz = a.size * 1.6;
      const pr = this.projectXY(a.pos.x + up.x * sz, a.pos.y + up.y * sz, a.pos.z + up.z * sz);
      L.place(a.label, sx + 12 + Math.abs(sy - pr.y), sy - 9, (focusApp ? 1 : 0.88 * (1 - back * 0.9)) * a.lbl * a.fade);
    }
    for (const g of this.groups.values()) {
      const s = this.projectXY(g.pos.x, g.pos.y, g.pos.z);
      if (s.behind || g.fade <= 0.05 || !showAll) { g.label.o = 0; continue; }
      const back = Math.min(1, Math.max(0, (-(g.dir.x * cam.x + g.dir.y * cam.y + g.dir.z * cam.z) / cl - 0.15) / 0.45));
      const mine = focusApp === g.app.name;
      const busy = g.data.rateIn + g.data.rateOut > 2048;
      g.lbl += (((focusApp ? mine : busy) ? 1 : 0) - g.lbl) * 0.12;
      L.place(g.label, s.x + 10, s.y - 9, (focusApp ? 0.95 : 0.62 * (1 - back * 0.9)) * g.lbl * g.fade * (1 - g.cut));
    }
    L.draw();
  }

  disposeStrand(st) {
    this.strandBatch.free(st.curve.slot, 'iB', 1);
    this.orbBatch.free(st.tip, 'iP', 1);
    this.haloFreeSlot(st.tipHalo);
    this.strands.delete(st.id);
  }
  disposeGroup(g) {
    for (const st of this.strands.values()) if (st.grp === g) st.grp = null;
    this.strandBatch.free(g.branch.slot, 'iB', 1);
    this.orbBatch.free(g.orb, 'iP', 1);
    this.haloFreeSlot(g.halo);
    this.labels.remove(g.label);
    this.groups.delete(g.key);
  }
  disposeApp(a) {
    for (const st of this.strands.values()) if (st.app === a) this.disposeStrand(st);
    for (const g of this.groups.values()) if (g.app === a) this.disposeGroup(g);
    this.strandBatch.free(a.root.slot, 'iB', 1);
    this.orbBatch.free(a.orb, 'iP', 1);
    this.haloFreeSlot(a.halo);
    this.labels.remove(a.label);
    this.apps.delete(a.name);
  }
}
