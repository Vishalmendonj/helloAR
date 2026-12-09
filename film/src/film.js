// "Mile 40" — a 30 second documentary-style reenactment, rendered deterministically.
// window.renderFrame(t) draws the frame at time t (seconds). No realtime loop.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const W = 1920, H = 804;
const params = new URLSearchParams(location.search);
if (params.has('thirds')) document.getElementById('thirds').classList.add('on');

const timeline = await (await fetch('./src/timeline.json')).json();
await Promise.all([
  document.fonts.load('96px "Homemade Apple"'),
  document.fonts.load('31px "Special Elite"'),
  document.fonts.load('18px "Courier Prime"'),
]);

// ---------- deterministic randomness ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const R = rng(19741031);
const rr = (a, b) => a + (b - a) * R();

// ---------- renderer ----------
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, W / H, 0.05, 1200);

// Moon sits low, almost straight down the road: the road glows, everything near is backlit.
const MOON_DIR = new THREE.Vector3(-0.05, 0.3, -1).normalize();
const MOON_COL = new THREE.Color(0.62, 0.75, 1.0);

// ---------- canvas texture helpers ----------
function canvasTex(w, h, draw, { srgb = true, repeat = null } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}
function speckle(g, w, h, n, colFn, sizeA, sizeB) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colFn();
    const s = rr(sizeA, sizeB);
    g.fillRect(R() * w, R() * h, s, s * rr(0.6, 1.4));
  }
}

// asphalt: one texture tile covers the 6.6 m road width and 24 m of length
const ROAD_HALF = 3.3;
const roadTex = canvasTex(512, 2048, (g, w, h) => {
  g.fillStyle = '#3a3c3e'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 60000, () => `rgba(${rr(20, 110) | 0},${rr(20, 110) | 0},${rr(25, 115) | 0},${rr(0.2, 0.6)})`, 1, 3);
  for (let i = 0; i < 26; i++) { // repair patches / stains
    g.fillStyle = `rgba(${R() < 0.5 ? '20,22,24' : '80,82,84'},${rr(0.08, 0.22)})`;
    g.beginPath(); g.ellipse(R() * w, R() * h, rr(20, 120), rr(40, 300), rr(0, 3), 0, 7); g.fill();
  }
  g.strokeStyle = 'rgba(12,12,12,0.7)';
  for (let i = 0; i < 30; i++) { // cracks
    g.lineWidth = rr(0.8, 2.2); g.beginPath();
    let x = R() * w, y = R() * h; g.moveTo(x, y);
    for (let k = 0; k < 18; k++) { x += rr(-14, 14); y += rr(-22, 22); g.lineTo(x, y); }
    g.stroke();
  }
  const px = w / (ROAD_HALF * 2);
  const paint = (x0, wid, col, dash) => {
    for (let y = 0; y < h; y += 2) {
      if (dash && (y % 512) > 200) continue;
      const fade = 0.35 + 0.55 * Math.abs(Math.sin(y * 0.013) * Math.sin(y * 0.0041 + 1));
      g.fillStyle = col.replace('A', (fade * rr(0.7, 1)).toFixed(2));
      g.fillRect(x0 * px + rr(-0.8, 0.8), y, wid * px, 2);
    }
  };
  paint(ROAD_HALF - 0.17, 0.11, 'rgba(196,160,60,A)', false); // faded double yellow
  paint(ROAD_HALF + 0.06, 0.11, 'rgba(196,160,60,A)', false);
  paint(0.28, 0.11, 'rgba(205,205,200,A)', false);           // edge lines
  paint(ROAD_HALF * 2 - 0.39, 0.11, 'rgba(205,205,200,A)', false);
  speckle(g, w, h, 30000, () => `rgba(40,40,40,${rr(0.1, 0.4)})`, 1, 2.5); // wear over the paint
}, { repeat: [1, 1] });
const roadBump = canvasTex(256, 1024, (g, w, h) => {
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 40000, () => { const v = rr(60, 200) | 0; return `rgb(${v},${v},${v})`; }, 1, 2);
}, { srgb: false });

const floorTex = canvasTex(1024, 1024, (g, w, h) => {
  g.fillStyle = '#2b2a22'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${rr(30, 70) | 0},${rr(30, 60) | 0},${rr(20, 40) | 0},${rr(0.15, 0.4)})`;
    g.beginPath(); g.ellipse(R() * w, R() * h, rr(4, 40), rr(4, 40), 0, 0, 7); g.fill();
  }
  g.lineCap = 'round';
  for (let i = 0; i < 9000; i++) { // needles and leaf litter
    const x = R() * w, y = R() * h, a = R() * 7, l = rr(3, 14);
    g.strokeStyle = R() < 0.25 ? `rgba(${rr(90, 130) | 0},${rr(60, 80) | 0},${rr(30, 40) | 0},0.6)` : `rgba(${rr(50, 80) | 0},${rr(45, 60) | 0},${rr(30, 40) | 0},0.5)`;
    g.lineWidth = rr(0.6, 1.6);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
}, { repeat: [60, 90] });

const gravelTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#4a4844'; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 26000, () => { const v = rr(30, 140) | 0; return `rgba(${v},${v - 4},${v - 8},0.8)`; }, 1.5, 4.5);
}, { repeat: [1, 40] });

const barkTex = canvasTex(256, 512, (g, w, h) => {
  g.fillStyle = '#d8d6cc'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 130; i++) {
    g.fillStyle = `rgba(20,20,18,${rr(0.5, 0.95)})`;
    g.fillRect(rr(-20, w), R() * h, rr(10, 90), rr(2, 9));
  }
  speckle(g, w, h, 5000, () => `rgba(120,115,100,0.3)`, 1, 3);
}, { repeat: [1, 3] });

// ---------- sky ----------
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false,
  uniforms: { moonDir: { value: MOON_DIR } },
  vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.); gl_Position = p.xyww; }`,
  fragmentShader: `
    varying vec3 vDir; uniform vec3 moonDir;
    float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
    void main(){
      vec3 d = normalize(vDir);
      float el = max(d.y, 0.0);
      vec3 col = mix(vec3(0.030,0.045,0.075), vec3(0.006,0.010,0.022), pow(el, 0.5));
      float c = max(dot(d, moonDir), 0.0);
      col += vec3(0.30,0.40,0.62) * pow(c, 18.0) * 0.35 + vec3(0.25,0.33,0.5) * pow(c, 300.0) * 1.5;
      float disc = smoothstep(0.99985, 0.99992, c);
      // faint maria on the disc
      float m = 0.82 + 0.18 * h(floor(d * 900.0));
      col = mix(col, vec3(5.0,5.6,6.6) * m, disc);
      vec3 sp = floor(d * 380.0);
      float st = step(0.9985, h(sp)) * smoothstep(0.1, 0.4, el) * (1.0 - pow(c, 6.0));
      col += vec3(0.6,0.7,0.9) * st * h(sp + 3.1) * 0.8;
      gl_FragColor = vec4(col, 1.0);
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), skyMat);
sky.frustumCulled = false;
scene.add(sky);

// environment map for paint / chrome / glass reflections
{
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat.clone()));
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(40, 40, 14, 64, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x020304, side: THREE.BackSide }));
  ring.position.y = 9; envScene.add(ring);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(42, 42, 4, 64, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.10, 0.14, 0.22), side: THREE.BackSide }));
  band.position.y = 1; envScene.add(band);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(3, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 3, 4) }));
  glow.position.copy(MOON_DIR).multiplyScalar(45); envScene.add(glow);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(envScene, 0.02).texture;
  scene.environmentIntensity = 0.55;
}

// ---------- lights ----------
const hemi = new THREE.HemisphereLight(new THREE.Color(0.20, 0.28, 0.45), new THREE.Color(0.03, 0.035, 0.045), 0.55);
scene.add(hemi);
const moon = new THREE.DirectionalLight(MOON_COL, 2.4);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
moon.shadow.camera.left = -16; moon.shadow.camera.right = 16;
moon.shadow.camera.top = 16; moon.shadow.camera.bottom = -16;
moon.shadow.camera.near = 1; moon.shadow.camera.far = 260;
moon.shadow.bias = -0.0004; moon.shadow.normalBias = 0.06;
moon.shadow.radius = 3;
scene.add(moon, moon.target);
const fill = new THREE.DirectionalLight(new THREE.Color(0.45, 0.55, 0.8), 0.22); // skylight bounce from the camera side
fill.position.set(-6, 8, 10);
scene.add(fill);

// ---------- ground, road ----------
function terrainHeight(x, z) {
  const ax = Math.abs(x);
  const ditch = -0.28 * Math.exp(-Math.pow((ax - 5.6) / 0.9, 2));
  const rough = (Math.sin(x * 0.31 + z * 0.17) * Math.sin(z * 0.23 - x * 0.11) * 0.35 + Math.sin(x * 1.3 + z * 0.9) * 0.06)
    * THREE.MathUtils.smoothstep(ax, 6.5, 10);
  return ditch + rough - 0.03 * THREE.MathUtils.smoothstep(ax, ROAD_HALF, ROAD_HALF + 1.6);
}
{
  const g = new THREE.PlaneGeometry(240, 520, 240, 260);
  g.rotateX(-Math.PI / 2); g.translate(0, 0, -150);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, terrainHeight(p.getX(i), p.getZ(i)) - 0.02);
  g.computeVertexNormals();
  const ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95, color: 0xb0b0b0 }));
  ground.receiveShadow = true; scene.add(ground);

  const road = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 2, 520, 1, 1),
    new THREE.MeshStandardMaterial({ map: roadTex, bumpMap: roadBump, bumpScale: 0.6, roughness: 0.72, metalness: 0.0, color: 0xc8c8c8 }));
  road.geometry.rotateX(-Math.PI / 2); road.position.set(0, 0.012, -150);
  roadTex.repeat.set(1, 520 / 24); roadBump.repeat.set(1, 520 / 24); roadBump.wrapS = roadBump.wrapT = THREE.RepeatWrapping;
  road.receiveShadow = true; scene.add(road);

  for (const s of [-1, 1]) {
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 520), new THREE.MeshStandardMaterial({ map: gravelTex, roughness: 0.9, color: 0x9a9a9a }));
    sh.geometry.rotateX(-Math.PI / 2); sh.position.set(s * (ROAD_HALF + 0.82), 0.0, -150);
    sh.receiveShadow = true; scene.add(sh);
  }
}

// ---------- forest ----------
// branch spray texture: a twig with needles, drawn on a transparent canvas
const branchTex = canvasTex(256, 512, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.lineCap = 'round';
  const twig = (x0, y0, ang, len, width) => {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12, a = ang + Math.sin(t * 3 + x0) * 0.08;
      pts.push([x0 + Math.cos(a) * len * t, y0 - Math.sin(a) * len * t]);
    }
    g.strokeStyle = 'rgb(48,38,28)'; g.lineWidth = width;
    g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke();
    return pts;
  };
  const needles = (pts, ang, dens, nl) => {
    for (let i = 1; i < pts.length; i++) {
      const [x, y] = pts[i];
      for (let k = 0; k < dens; k++) {
        const a = ang + (R() < 0.5 ? 1 : -1) * rr(0.5, 1.3) + rr(-0.2, 0.2);
        const l = nl * rr(0.6, 1.1) * (1 - i / pts.length * 0.4);
        const v = rr(0.75, 1.25);
        g.strokeStyle = `rgba(${(30 * v) | 0},${(58 * v) | 0},${(40 * v) | 0},${rr(0.8, 1)})`;
        g.lineWidth = rr(1.2, 2.2);
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y - Math.sin(a) * l); g.stroke();
      }
    }
  };
  const main = twig(w / 2, h, Math.PI / 2, h * 0.97, 5);
  for (let i = 1; i < 10; i++) {
    const [x, y] = main[Math.min(12, Math.round(i * 1.2))];
    const len = (w * 0.5) * (1 - i / 11) * rr(0.75, 1.0);
    for (const sd of [-1, 1]) {
      const ang = Math.PI / 2 + sd * rr(0.75, 1.05);
      const pts = twig(x, y, ang, len, 2.5);
      needles(pts, ang, 6, 22);
    }
  }
  needles(main, Math.PI / 2, 5, 24);
});
const needleMat = new THREE.MeshStandardMaterial({ map: branchTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, vertexColors: true, color: new THREE.Color(0.55, 0.62, 0.58) });
const needleDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: branchTex, alphaTest: 0.45, side: THREE.DoubleSide });

// one card: base at `base`, extends along `dir`, card normal `n`; shading normal biased up/out
function card(base, dir, n, len, wid, shade, outward) {
  const g = new THREE.PlaneGeometry(wid, len); g.translate(0, len / 2, 0);
  const side = new THREE.Vector3().crossVectors(dir, n).normalize();
  g.applyMatrix4(new THREE.Matrix4().makeBasis(side, dir, n).setPosition(base));
  const nn = outward.clone().multiplyScalar(0.55).add(new THREE.Vector3(0, 0.85, 0)).normalize();
  const na = g.attributes.normal, c = new Float32Array(na.count * 3);
  for (let i = 0; i < na.count; i++) { na.setXYZ(i, nn.x, nn.y, nn.z); c[i * 3] = shade; c[i * 3 + 1] = shade; c[i * 3 + 2] = shade; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
function conifer(far = false) {
  const parts = [], up = new THREE.Vector3(0, 1, 0);
  const whorls = far ? 7 : 11, top = rr(11, 13.5);
  for (let k = 0; k < whorls; k++) {
    const f = k / whorls;
    const y = 1.6 + f * (top - 2.4);
    const r = 2.5 * Math.pow(1 - f, 1.05) * rr(0.85, 1.1) + 0.35;
    const nb = far ? 4 : (k < 8 ? 6 : 5);
    for (let m = 0; m < nb; m++) {
      const a = (m / nb) * Math.PI * 2 + k * 0.9 + rr(-0.3, 0.3);
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const droop = rr(-0.45, -0.15) * (1 - f) + 0.1 * f;
      const dir = out.clone().multiplyScalar(Math.cos(droop)).add(new THREE.Vector3(0, Math.sin(droop), 0)).normalize();
      const nA = up.clone().addScaledVector(dir, -up.dot(dir)).normalize();
      const nB = new THREE.Vector3().crossVectors(dir, nA).normalize();
      const shade = 0.45 + 0.55 * f + rr(-0.08, 0.08);
      const base = new THREE.Vector3(0, y, 0).addScaledVector(out, 0.05);
      const len = r * (far ? 1.2 : 1.08), wid = r * (far ? 1.3 : 0.95);
      parts.push(card(base, dir, nA, len, wid, shade, out));
      if (!far) parts.push(card(base, dir, nB, len, wid * 0.75, shade * 0.9, out));
    }
  }
  for (let m = 0; m < 2; m++) { // leader
    const a = m * Math.PI / 2;
    parts.push(card(new THREE.Vector3(0, top - 1.4, 0), up, new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), 1.9, 0.9, 1.0, new THREE.Vector3(Math.cos(a), 0, Math.sin(a))));
  }
  const trunk = new THREE.CylinderGeometry(0.06, 0.24, top - 1.0, 7, 1, true); trunk.translate(0, (top - 1.0) / 2, 0);
  const tc = new Float32Array(trunk.attributes.position.count * 3).fill(0.35);
  trunk.setAttribute('color', new THREE.BufferAttribute(tc, 3));
  trunk.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(trunk.attributes.position.count * 2).fill(0.5), 2));
  return mergeGeometries(parts.concat([trunk]).map(g => g.index ? g.toNonIndexed() : g));
}
const coniferGeos = [conifer(), conifer(), conifer(), conifer(true), conifer(true), conifer(true)];
const birchGeo = (() => {
  const t = new THREE.CylinderGeometry(0.11, 0.16, 16, 10, 6);
  const p = t.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + Math.sin(y * 0.4) * 0.12); }
  t.translate(0, 8, 0); t.computeVertexNormals(); return t;
})();
const birchMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.8, color: 0xd0d0d0 });
const bushGeo = (() => {
  const parts = [], up = new THREE.Vector3(0, 1, 0);
  for (let m = 0; m < 9; m++) {
    const a = (m / 9) * Math.PI * 2 + rr(-0.3, 0.3);
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const tilt = rr(0.5, 1.1);
    const dir = out.clone().multiplyScalar(Math.cos(tilt)).add(new THREE.Vector3(0, Math.sin(tilt), 0)).normalize();
    const n = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(-out.z, 0, out.x)).normalize();
    parts.push(card(new THREE.Vector3(0, 0, 0), dir, n, rr(0.8, 1.2), rr(0.6, 0.8), rr(0.4, 0.7), out));
  }
  return mergeGeometries(parts.map(g => g.toNonIndexed()));
})();
const bushMat = needleMat;

{
  const CH = 30; // chunk length along z, so frustum culling works per chunk
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3();
  for (let z0 = 60; z0 > -210; z0 -= CH) {
    const buckets = [[], [], [], [], [], []], birches = [], bushes = [];
    for (const side of [-1, 1]) {
      // trees: dense, start right past the ditch
      const n = Math.floor(CH * 50 / 9);
      for (let i = 0; i < n; i++) {
        const xr = Math.pow(R(), 1.15);
        const x = side * (6.6 + xr * 38 + rr(-0.4, 0.4));
        const z = z0 - R() * CH;
        if (x < 0 && z > 4) continue; // keep the camera side of the S1/S6 setups clear
        buckets[(Math.abs(x) > 16 || z < -60 ? 3 : 0) + ((R() * 3) | 0)].push([x, z, rr(0.75, 1.75) * (1 + xr * 0.25)]);
      }
      for (let i = 0; i < 5; i++) birches.push([side * rr(6.2, 11), z0 - R() * CH, rr(0.8, 1.2)]);
      for (let i = 0; i < 70; i++) bushes.push([side * rr(5.2, 16), z0 - R() * CH, rr(0.5, 1.4)]);
    }
    buckets.forEach((list, k) => {
      const im = new THREE.InstancedMesh(coniferGeos[k], needleMat, list.length);
      list.forEach(([x, z, sc], i) => {
        pos.set(x, terrainHeight(x, z) - 0.1, z);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * 6.28);
        s.set(sc * rr(0.85, 1.15), sc, sc * rr(0.85, 1.15));
        im.setMatrixAt(i, m4.compose(pos, q, s));
      });
      im.customDepthMaterial = needleDepth;
      im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
    });
    const bi = new THREE.InstancedMesh(birchGeo, birchMat, birches.length);
    birches.forEach(([x, z, sc], i) => {
      pos.set(x, terrainHeight(x, z) - 0.1, z);
      q.setFromEuler(new THREE.Euler(rr(-0.06, 0.06), R() * 6, rr(-0.06, 0.06)));
      bi.setMatrixAt(i, m4.compose(pos, q, s.set(sc, sc, sc)));
    });
    bi.castShadow = true; bi.receiveShadow = true; bi.computeBoundingSphere(); scene.add(bi);
    const bu = new THREE.InstancedMesh(bushGeo, bushMat, bushes.length);
    bushes.forEach(([x, z, sc], i) => {
      pos.set(x, terrainHeight(x, z) - 0.05, z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * 6);
      bu.setMatrixAt(i, m4.compose(pos, q, s.set(sc * 1.3, sc, sc * 1.3)));
    });
    bu.customDepthMaterial = needleDepth;
    bu.castShadow = true; bu.receiveShadow = true; bu.computeBoundingSphere(); scene.add(bu);
  }
}

// mile marker post on the right shoulder, just behind the car
{
  const post = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.3, 0.06), new THREE.MeshStandardMaterial({ color: 0x5a5d60, roughness: 0.6, metalness: 0.6 }));
  pole.position.y = 0.65;
  const plateTex = canvasTex(256, 384, (g, w, h) => {
    g.fillStyle = '#1f5e3a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e8e8e0'; g.lineWidth = 10; g.strokeRect(12, 12, w - 24, h - 24);
    g.fillStyle = '#ecece4'; g.textAlign = 'center';
    g.font = 'bold 64px "Courier Prime"'; g.fillText('MILE', w / 2, 120);
    g.font = 'bold 150px "Courier Prime"'; g.fillText('40', w / 2, 290);
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.45), new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4, metalness: 0.1 }));
  plate.position.set(0, 1.12, 0.035);
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, 0.02), new THREE.MeshStandardMaterial({ color: 0x55585a, metalness: 0.7, roughness: 0.5 }));
  back.position.set(0, 1.12, 0.02);
  post.add(pole, plate, back);
  post.position.set(4.75, terrainHeight(4.75, 9), 9);
  post.rotation.y = -0.15;
  post.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(post);
}

// ---------- the car: a pale blue mid-70s sedan ----------
const CAR_POS = new THREE.Vector3(2.62, 0, 0);
const car = new THREE.Group();
car.position.copy(CAR_POS);
car.rotation.y = Math.PI / 2; // local +x (front) -> world -z (down the road)
scene.add(car);

const paint = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#a9c9d9'), metalness: 0.15, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.28, envMapIntensity: 1.0 });
const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe4ea, metalness: 1, roughness: 0.16, envMapIntensity: 1.6 });
const glass = new THREE.MeshPhysicalMaterial({ color: 0x05070a, metalness: 0, roughness: 0.14, clearcoat: 0.6, clearcoatRoughness: 0.12, envMapIntensity: 1.6, side: THREE.DoubleSide });
const rubber = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.85 });
const blackTrim = new THREE.MeshStandardMaterial({ color: 0x070808, roughness: 0.5 });

const BODY_D = 1.8, BODY_BT = 0.07, BODY_BS = 0.05;
const GH_D = 1.36, GH_BT = 0.08, GH_BS = 0.06;
const WIN = { base: new THREE.Vector2(1.05, 0.9), top: new THREE.Vector2(0.36, 1.36) };
const REAR = { top: new THREE.Vector2(-0.86, 1.37), base: new THREE.Vector2(-1.62, 0.9) };
{
  const s = new THREE.Shape();
  const arch = (cx, from, to) => {
    const r = 0.47, cy = 0.36;
    for (let i = 0; i <= 14; i++) { const a = Math.PI - (i / 14) * Math.PI; s.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  };
  s.moveTo(-2.62, 0.34);
  s.lineTo(-2.04, 0.34); arch(-1.55); s.lineTo(1.08, 0.34); arch(1.55);
  s.lineTo(2.6, 0.34);
  s.quadraticCurveTo(2.74, 0.36, 2.74, 0.52); s.lineTo(2.74, 0.74);
  s.quadraticCurveTo(2.74, 0.86, 2.5, 0.89); s.lineTo(1.0, 0.94);
  s.lineTo(-1.6, 0.94); s.lineTo(-2.5, 0.91);
  s.quadraticCurveTo(-2.73, 0.89, -2.73, 0.72); s.lineTo(-2.72, 0.5);
  s.quadraticCurveTo(-2.71, 0.35, -2.62, 0.34);
  const g = new THREE.ExtrudeGeometry(s, { depth: BODY_D, bevelEnabled: true, bevelThickness: BODY_BT, bevelSize: BODY_BS, bevelSegments: 5, curveSegments: 16 });
  g.translate(0, 0, -BODY_D / 2);
  const body = new THREE.Mesh(g, paint); body.name = 'body';
  car.add(body);

  const gs = new THREE.Shape();
  gs.moveTo(REAR.base.x, 0.88); gs.lineTo(WIN.base.x, 0.88);
  gs.lineTo(WIN.top.x + 0.06, WIN.top.y - 0.03);
  gs.quadraticCurveTo(WIN.top.x - 0.02, WIN.top.y + 0.01, WIN.top.x - 0.12, WIN.top.y + 0.01);
  gs.lineTo(REAR.top.x + 0.1, REAR.top.y);
  gs.quadraticCurveTo(REAR.top.x - 0.02, REAR.top.y - 0.005, REAR.top.x - 0.07, REAR.top.y - 0.04);
  gs.lineTo(REAR.base.x, 0.9);
  const gg = new THREE.ExtrudeGeometry(gs, { depth: GH_D, bevelEnabled: true, bevelThickness: GH_BT, bevelSize: GH_BS, bevelSegments: 5, curveSegments: 10 });
  gg.translate(0, 0, -GH_D / 2);
  const gh = new THREE.Mesh(gg, paint); gh.name = 'greenhouse';
  car.add(gh);

  // windshield and backlight: quads lying on the bevel-expanded face
  const slopeGlass = (a, b, nSign, inset) => {
    const d = new THREE.Vector2().subVectors(b, a); const len = d.length(); d.normalize();
    const n = new THREE.Vector2(-d.y, d.x).multiplyScalar(nSign);
    const off = GH_BS + 0.004;
    const p0 = a.clone().addScaledVector(d, inset).addScaledVector(n, off);
    const p1 = a.clone().addScaledVector(d, len - inset).addScaledVector(n, off);
    const zw = GH_D / 2 - 0.02;
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(p0.x, p0.y, -zw), new THREE.Vector3(p0.x, p0.y, zw), new THREE.Vector3(p1.x, p1.y, zw),
      new THREE.Vector3(p0.x, p0.y, -zw), new THREE.Vector3(p1.x, p1.y, zw), new THREE.Vector3(p1.x, p1.y, -zw)]);
    geo.computeVertexNormals();
    return { mesh: new THREE.Mesh(geo, glass), a, d, n, len, off };
  };
  const ws = slopeGlass(WIN.base, WIN.top, -1, 0.05);
  car.add(ws.mesh);
  car.userData.windshield = ws;
  car.add(slopeGlass(REAR.top, REAR.base, -1, 0.06).mesh);

  // side windows (two per side) on the extrusion caps
  const sideWin = (pts, z) => {
    const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
    const m = new THREE.Mesh(new THREE.ShapeGeometry(sh), glass);
    m.position.z = z; if (z < 0) m.rotation.y = Math.PI, m.scale.x = -1;
    return m;
  };
  for (const z of [GH_D / 2 + GH_BT + 0.003, -(GH_D / 2 + GH_BT + 0.003)]) {
    car.add(sideWin([[-0.14, 0.97], [0.86, 0.97], [0.36, 1.3], [-0.14, 1.31]], z));
    car.add(sideWin([[-1.42, 0.97], [-0.26, 0.97], [-0.26, 1.31], [-0.8, 1.31]], z));
  }

  // bumpers, grille, lights
  const bumper = (x) => { const b = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.17, 2.02, 3, 0.05), chrome); b.position.set(x, 0.46, 0); return b; };
  car.add(bumper(2.8), bumper(-2.79));
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 1.62), blackTrim); grille.position.set(2.76, 0.66, 0); car.add(grille);
  for (let i = 0; i < 9; i++) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.012, 1.3), chrome); bar.position.set(2.79, 0.57 + i * 0.022, 0); car.add(bar); }
  const lampGlass = new THREE.MeshPhysicalMaterial({ color: 0x9aa4ad, metalness: 0.2, roughness: 0.05, clearcoat: 1, envMapIntensity: 2.5 });
  for (const z of [-0.78, -0.58, 0.58, 0.78]) {
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.05, 24), lampGlass);
    lamp.rotation.z = Math.PI / 2; lamp.position.set(2.77, 0.665, z); car.add(lamp);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.086, 0.012, 8, 24), chrome);
    ring.rotation.y = Math.PI / 2; ring.position.set(2.795, 0.665, z); car.add(ring);
  }
  const tailMat = new THREE.MeshPhysicalMaterial({ color: 0x5a0a0a, roughness: 0.2, clearcoat: 1, emissive: 0x000000 });
  for (const z of [-0.66, 0.66]) { const tl = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.13, 0.5), tailMat); tl.position.set(-2.76, 0.7, z); car.add(tl); }
  // plate
  const plTex = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#e8e2c8'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1d3b6e'; g.lineWidth = 6; g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = '#1d3b6e'; g.textAlign = 'center'; g.font = 'bold 62px "Courier Prime"'; g.fillText('4K1 220', w / 2, 88);
    g.font = '18px "Courier Prime"'; g.fillText('1974', w / 2, 116);
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.15), new THREE.MeshStandardMaterial({ map: plTex, roughness: 0.5 }));
  plate.rotation.y = -Math.PI / 2; plate.position.set(-2.81, 0.66, 0); car.add(plate);

  // side trim, door seams, handles, mirror
  for (const z of [BODY_D / 2 + BODY_BT + 0.004, -(BODY_D / 2 + BODY_BT + 0.004)]) {
    const tr = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.022, 0.008), chrome); tr.position.set(0, 0.72, z); car.add(tr);
    for (const x of [0.95, -0.22, -1.2]) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.58, 0.004), blackTrim); seam.position.set(x, 0.62, z); car.add(seam);
    }
    for (const x of [-0.05, -1.05]) {
      const hd = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.03, 0.03, 2, 0.01), chrome); hd.position.set(x, 0.86, z); car.add(hd);
    }
    const drip = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.012, 0.012), chrome);
    drip.position.set(-0.4, 1.34, z * (GH_D / 2 + GH_BT + 0.006) / Math.abs(z)); car.add(drip);
  }
  const mirror = new THREE.Group();
  const mArm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.12), chrome); mArm.position.y = 0.06;
  const mHead = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 20), chrome); mHead.rotation.z = Math.PI / 2; mHead.position.y = 0.14;
  mirror.add(mArm, mHead); mirror.position.set(0.88, 0.95, -(BODY_D / 2 + BODY_BT + 0.03)); car.add(mirror);
  

  // wheels
  for (const x of [1.55, -1.55]) for (const z of [0.83, -0.83]) {
    const w = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.355, 0.355, 0.23, 32), rubber); tire.rotation.x = Math.PI / 2;
    const side = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.06, 10, 32), rubber);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.03, 32), chrome); cap.rotation.x = Math.PI / 2;
    const ww = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.025, 6, 32), new THREE.MeshStandardMaterial({ color: 0xbdbdb5, roughness: 0.7 }));
    const sgn = Math.sign(z);
    side.position.z = cap.position.z = ww.position.z = sgn * 0.115;
    w.add(tire, side, cap, ww); w.position.set(x, 0.355, z); car.add(w);
  }
  // wipers
  for (const zc of [-0.38, 0.32]) {
    const p = ws.a.clone().addScaledVector(ws.d, 0.1).addScaledVector(ws.n, ws.off + 0.012);
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.014, 0.6), blackTrim);
    wiper.position.set(p.x, p.y, zc);
    wiper.rotation.z = Math.atan2(ws.d.y, ws.d.x) + Math.PI / 2;
    wiper.name = 'wiper'; car.add(wiper);
  }
  car.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = o.material !== glass; } });
  // the dark cabin: a box inside the greenhouse so glass reads as glass
}

// ---------- handwritten paper props ----------
const INK = '#1a2552';
function paperBase(g, w, h, base, torn) {
  g.clearRect(0, 0, w, h);
  g.save();
  g.beginPath();
  if (torn) {
    g.moveTo(0, 14);
    for (let x = 0; x <= w; x += 8) g.lineTo(x, 8 + R() * 16);
    g.lineTo(w, h); g.lineTo(0, h);
  } else g.rect(0, 0, w, h);
  g.closePath(); g.clip();
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  const grd = g.createRadialGradient(w * 0.5, h * 0.5, w * 0.2, w * 0.5, h * 0.5, w * 0.8);
  grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(90,70,30,0.22)');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 9000, () => `rgba(110,95,60,${rr(0.02, 0.08)})`, 1, 3);
}
const noteTex = canvasTex(1024, 700, (g, w, h) => {
  paperBase(g, w, h, '#ebe6d6', true);
  g.strokeStyle = 'rgba(80,120,190,0.35)'; g.lineWidth = 2;
  for (let y = 120; y < h; y += 72) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.strokeStyle = 'rgba(200,80,80,0.35)'; g.beginPath(); g.moveTo(110, 0); g.lineTo(110, h); g.stroke();
  g.fillStyle = INK; g.translate(150, 330); g.rotate(-0.05);
  g.font = '104px "Homemade Apple"'; g.fillText('Mile 40,', 0, 0);
  g.font = '112px "Homemade Apple"'; g.fillText('alone.', 170, 190);
  g.strokeStyle = INK; g.lineWidth = 5; g.lineCap = 'round';
  g.beginPath(); g.moveTo(180, 236); g.bezierCurveTo(330, 228, 480, 240, 620, 226); g.stroke();
  g.restore();
  // fold creases
  g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 3; g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2 + 6, h); g.stroke();
});
const letterTex = canvasTex(1024, 1320, (g, w, h) => {
  paperBase(g, w, h, '#d9cba5', false);
  g.fillStyle = 'rgba(120,90,40,0.12)'; // coffee ring
  g.beginPath(); g.arc(800, 1120, 120, 0, 7); g.lineWidth = 14; g.strokeStyle = 'rgba(120,85,40,0.12)'; g.stroke();
  for (const y of [440, 880]) { g.fillStyle = 'rgba(70,55,30,0.2)'; g.fillRect(0, y, w, 3); g.fillStyle = 'rgba(255,255,240,0.15)'; g.fillRect(0, y + 3, w, 3); }
  g.fillStyle = INK;
  const lines = [
    ['Walt —', 70, 140, 52],
    ['Ma says you want to sell', 70, 250, 46],
    ['the old car. Don’t. Fix the', 70, 345, 46],
    ['brakes and keep her for me.', 70, 440, 46],
    ['And don’t go up to the lake', 70, 560, 46],
    ['alone this year. I mean it.', 70, 655, 46],
    ['Your brother,', 420, 850, 48],
    ['Danny', 520, 970, 62],
    ['Aug. 9, 1963', 470, 1090, 40],
  ];
  for (const [t, x, y, s] of lines) { g.font = `${s}px "Homemade Apple"`; g.fillText(t, x + rr(-4, 4), y); }
  g.restore();
});
const paperMat = (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.9, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide });

// note tucked under the driver-side wiper (shots 1–3)
const wiperNote = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.116), paperMat(noteTex));
{
  const ws = car.userData.windshield;
  const p = ws.a.clone().addScaledVector(ws.d, 0.168).addScaledVector(ws.n, ws.off + 0.004);
  wiperNote.position.set(p.x, p.y, -0.42);
  // plane faces +z by default; turn it to face along the windshield normal
  const n3 = new THREE.Vector3(ws.n.x, ws.n.y, 0).normalize();
  const up3 = new THREE.Vector3(ws.d.x, ws.d.y, 0).normalize();
  const xAxis = new THREE.Vector3().crossVectors(up3, n3);
  wiperNote.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, up3, n3));
  wiperNote.rotateZ(0.06);
  car.add(wiperNote);
}
// note + old letter laid on the hood (shots 4–6)
const hoodProps = new THREE.Group();
car.add(hoodProps);
function placeOnHood(mesh, lx, lz, yaw) {
  car.updateMatrixWorld(true);
  const body = car.getObjectByName('body');
  const rc = new THREE.Raycaster(new THREE.Vector3(lx, 3, lz).applyMatrix4(car.matrixWorld), new THREE.Vector3(0, -1, 0));
  const hit = rc.intersectObject(body)[0];
  const local = car.worldToLocal(hit.point.clone());
  const nLocal = hit.face.normal.clone(); // object space of body == car space
  mesh.position.copy(local).addScaledVector(nLocal, 0.002);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nLocal);
  mesh.rotateZ(yaw);
  hoodProps.add(mesh);
}
const letter = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.258), paperMat(letterTex));
const hoodNote = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.116), paperMat(noteTex));
// in car-local space: +x toward the front bumper, -z toward the driver side (world -x)
placeOnHood(letter, 1.8, -0.3, Math.PI + 0.1);
placeOnHood(hoodNote, 1.47, -0.33, Math.PI - 0.14);
hoodNote.position.y += 0.002;
hoodProps.traverse(o => { if (o.isMesh) o.receiveShadow = true; });

// ---------- the man ----------
const man = new THREE.Group();
{
  const coat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.11, 0.10, 0.09), roughness: 0.95 });
  const trousers = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.06, 0.06, 0.07), roughness: 0.9 });
  const skin = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.55, 0.40, 0.33), roughness: 0.7 });
  const hair = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.05, 0.04, 0.035), roughness: 0.85 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0x0c0a09, roughness: 0.4 });
  const prof = [[0.0, 0.70], [0.235, 0.72], [0.228, 0.82], [0.212, 1.0], [0.205, 1.1], [0.222, 1.28], [0.232, 1.4], [0.225, 1.45], [0.19, 1.5], [0.12, 1.535], [0.075, 1.55], [0.0, 1.56]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const tg = new THREE.LatheGeometry(prof, 28); tg.scale(1, 1, 0.6);
  const torso = new THREE.Mesh(tg, coat); man.add(torso);
  // coat opening & collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.11, 0.13, 20, 1, true), coat); collar.position.y = 1.58; collar.scale.z = 0.85; man.add(collar);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.12, 12), skin); neck.position.y = 1.6; man.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 28, 20), skin); head.scale.set(0.82, 1.12, 0.95); head.position.y = 1.735; man.add(head);
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.104, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), hair);
  hairCap.scale.set(0.86, 1.1, 1.0); hairCap.position.set(0, 1.748, 0.008); hairCap.rotation.x = -0.25; man.add(hairCap);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), skin); ear.scale.set(0.5, 1.2, 0.9); ear.position.set(s * 0.083, 1.725, 0.005); man.add(ear);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.058, 0.68, 12), trousers); leg.position.set(s * 0.1, 0.39, 0); man.add(leg);
    const sh = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.08, 0.28, 2, 0.03), shoe); sh.position.set(s * 0.1, 0.04, -0.04); man.add(sh);
    const arm = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.215, 1.44, 0.0), new THREE.Vector3(s * 0.25, 1.25, 0.02),
      new THREE.Vector3(s * 0.25, 1.1, -0.04), new THREE.Vector3(s * 0.2, 0.98, -0.08)]);
    const a = new THREE.Mesh(new THREE.TubeGeometry(arm, 16, 0.056, 12), coat); man.add(a);
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), coat); shoulder.position.set(s * 0.215, 1.44, 0); man.add(shoulder);
  }
  // cigarette & ember (he faces local -z)
  const cig = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.07, 8), new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.8 }));
  cig.rotation.x = Math.PI / 2 - 0.25; cig.position.set(0.02, 1.665, -0.12); man.add(cig);
  const ember = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 2.2, 0.4) }));
  ember.position.set(0.02, 1.657, -0.155); ember.name = 'ember'; man.add(ember);
  const emberLight = new THREE.PointLight(new THREE.Color(1, 0.45, 0.15), 0.06, 0.9, 2); emberLight.position.copy(ember.position); emberLight.name = 'emberLight'; man.add(emberLight);
  man.traverse(o => { if (o.isMesh && o !== ember) { o.castShadow = true; o.receiveShadow = true; } });
}
const MAN_POS = new THREE.Vector3(1.2, 0, -0.55);
man.position.copy(MAN_POS);
scene.add(man);

// ---------- Sketchfab models (CC BY): see film/models/CREDITS.md ----------
// The man's materials use KHR_materials_pbrSpecularGlossiness, which GLTFLoader no longer reads;
// this plugin maps the diffuse texture and glossiness onto a standard material.
class SpecGlossPlugin {
  constructor(parser) { this.parser = parser; this.name = 'KHR_materials_pbrSpecularGlossiness'; }
  getMaterialType(i) { return this.parser.json.materials[i].extensions?.[this.name] ? THREE.MeshStandardMaterial : null; }
  extendMaterialParams(i, params) {
    const ext = this.parser.json.materials[i].extensions?.[this.name];
    if (!ext) return Promise.resolve();
    params.color = new THREE.Color().fromArray(ext.diffuseFactor || [1, 1, 1]);
    params.roughness = 1 - (ext.glossinessFactor ?? 0.5) * 0.6;
    params.metalness = 0;
    return ext.diffuseTexture ? this.parser.assignTexture(params, 'map', ext.diffuseTexture, THREE.SRGBColorSpace) : Promise.resolve();
  }
}
const gltfLoader = new GLTFLoader();
gltfLoader.register(p => new SpecGlossPlugin(p));
const [carGltf, manGltf] = await Promise.all([gltfLoader.loadAsync('./models/car.glb'), gltfLoader.loadAsync('./models/man.glb')]);

// fit a loaded scene into a frame: scale to `size` along `axis`, centred on x/z, standing on y = 0
function fitModel(root, axis, size) {
  const wrap = new THREE.Group(); wrap.add(root);
  wrap.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root, true);
  const k = size / box.getSize(new THREE.Vector3())[axis];
  root.scale.multiplyScalar(k);
  wrap.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(root, true);
  const c = box.getCenter(new THREE.Vector3());
  root.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
  wrap.updateMatrixWorld(true);
  return wrap;
}

// --- car: 1971 Oldsmobile Cutlass Supreme sedan, repainted pale blue ---
const CAR_YAW = Number(params.get('caryaw') ?? Math.PI); // the model's nose points down -x; turn it to face +x (down the road)
{
  const root = carGltf.scene;
  root.getObjectByName('ground')?.removeFromParent();
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const m = o.material, n = m.name;
    if (n === 'M_Paint') {
      o.material = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#a9c9d9'), metalness: 0.15, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.28, normalMap: m.normalMap || null, envMapIntensity: 1.0 });
    } else if (n === 'M_Glass') {
      o.material = glass; o.receiveShadow = false;
    } else if (n === 'M_Chrome') {
      m.envMapIntensity = 1.4;
    }
  });
  // orient so the longest horizontal axis is local x
  const probe = new THREE.Box3().setFromObject(root, true).getSize(new THREE.Vector3());
  const yawWrap = new THREE.Group(); yawWrap.add(root);
  yawWrap.rotation.y = (probe.z > probe.x ? Math.PI / 2 : 0) + CAR_YAW;
  const fitted = fitModel(yawWrap, 'x', 5.25);
  fitted.name = 'skfbCar';
  // hide the procedural stand-in, keep the paper props
  for (const ch of car.children) if (ch !== wiperNote && ch !== hoodProps) ch.visible = false;
  car.add(fitted);
}
car.updateMatrixWorld(true);
const carMeshes = [];
car.getObjectByName('skfbCar').traverse(o => { if (o.isMesh) carMeshes.push(o); });

// re-seat the props on the new body
function castDown(lx, lz, filter) {
  const rc = new THREE.Raycaster(new THREE.Vector3(lx, 4, lz).applyMatrix4(car.matrixWorld), new THREE.Vector3(0, -1, 0));
  return rc.intersectObjects(carMeshes, false).find(h => !filter || filter(h));
}
function seat(mesh, hit, yaw, lift = 0.003) {
  const local = car.worldToLocal(hit.point.clone());
  const nWorld = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  const nLocal = nWorld.transformDirection(new THREE.Matrix4().copy(car.matrixWorld).invert()).normalize();
  if (nLocal.y < 0) nLocal.negate();
  mesh.position.copy(local).addScaledVector(nLocal, lift);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nLocal);
  return nLocal;
}
{
  // hood props: find the hood top (paint, roughly flat)
  const isPaintFlat = h => h.object.material.name !== 'M_Glass' && h.object.material !== glass;
  const h1 = castDown(1.8, -0.3, isPaintFlat), h2 = castDown(1.47, -0.33, isPaintFlat);
  seat(letter, h1, 0); letter.rotateZ(Math.PI + 0.1);
  seat(hoodNote, h2, 0, 0.005); hoodNote.rotateZ(Math.PI - 0.14);
  // windshield: walk forward from the roof until the ray lands on glass, then sit low on it
  let glassHits = [];
  for (let x = -0.2; x < 2.0; x += 0.02) {
    const h = castDown(x, -0.36);
    if (h && h.object.material === glass) glassHits.push([x, h]);
  }
  const [gx] = glassHits[glassHits.length - 1]; // lowest, front-most glass point = windshield base
  const target = glassHits.reduce((best, cur) => Math.abs(cur[0] - (gx - 0.16)) < Math.abs(best[0] - (gx - 0.16)) ? cur : best);
  const n = seat(wiperNote, target[1], 0, 0.006);
  // orient: note's "up" runs up the glass toward the roof (-x)
  const upSlope = new THREE.Vector3(-1, 0, 0).addScaledVector(n, n.x).normalize();
  const xAxis = new THREE.Vector3().crossVectors(upSlope, n).normalize();
  wiperNote.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, upSlope, n));
  wiperNote.rotateZ(0.06);
  // a wiper blade lying across the bottom of the note
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.014, 0.016), blackTrim);
  blade.position.copy(wiperNote.position).addScaledVector(upSlope, -0.056).addScaledVector(n, 0.01);
  blade.quaternion.copy(wiperNote.quaternion); blade.rotateZ(-0.06);
  blade.castShadow = true; car.add(blade);
  car.userData.wiperBlade = blade;
}

// --- the man: rigged figure in a long coat and cap ---
{
  const root = manGltf.scene;
  root.traverse(o => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const m = o.material; m.transparent = false; m.alphaTest = 0.5; m.depthWrite = true;
    }
  });
  root.updateMatrixWorld(true);
  const bone = (part) => { let b = null; root.traverse(o => { if (o.isBone && o.name.includes(part) && !b) b = o; }); return b; };
  // aim a bone so the direction to its child bone points along `dir` (model space; model faces +z)
  const aim = (b, child, dir) => {
    root.updateMatrixWorld(true);
    const p0 = b.getWorldPosition(new THREE.Vector3()), p1 = child.getWorldPosition(new THREE.Vector3());
    const q = new THREE.Quaternion().setFromUnitVectors(p1.sub(p0).normalize(), dir.clone().normalize());
    const wq = b.getWorldQuaternion(new THREE.Quaternion());
    const pq = b.parent.getWorldQuaternion(new THREE.Quaternion());
    b.quaternion.copy(pq.invert().multiply(q).multiply(wq));
    root.updateMatrixWorld(true);
  };
  for (const [side, s] of [['Left', 1], ['Right', -1]]) {
    const arm = bone(`${side}Arm_`), fore = bone(`${side}ForeArm_`), hand = bone(`${side}Hand_`);
    // mixamo "Left" is the character's left, which sits at +x when facing +z
    const sx = (arm.getWorldPosition(new THREE.Vector3()).x > 0) ? 1 : -1;
    aim(arm, fore, new THREE.Vector3(sx * 0.2, -1, 0.06));
    aim(fore, hand, new THREE.Vector3(-sx * 0.12, -1, 0.42)); // hands drift forward into the coat pockets
  }
  const head = bone('Head_');
  const yawWrap = new THREE.Group(); yawWrap.add(root);
  yawWrap.rotation.y = Math.PI; // face -z like the rest of the scene expects
  const fitted = fitModel(yawWrap, 'y', 1.8);
  fitted.name = 'skfbMan';
  for (const ch of man.children) if (!['ember', 'emberLight'].includes(ch.name) && !(ch.geometry?.type === 'CylinderGeometry' && ch.geometry.parameters.radiusTop < 0.01)) ch.visible = false;
  man.add(fitted);
  man.updateMatrixWorld(true);
  // cigarette at the mouth: just below and in front of the head bone
  const hp = man.worldToLocal(head.getWorldPosition(new THREE.Vector3()));
  const mouth = hp.clone().add(new THREE.Vector3(0.01, -0.035, -0.11));
  const cigMesh = man.children.find(ch => ch.geometry?.type === 'CylinderGeometry' && ch.geometry.parameters.radiusTop < 0.01);
  if (cigMesh) { cigMesh.position.copy(mouth).add(new THREE.Vector3(0, -0.004, -0.03)); cigMesh.visible = true; }
  man.getObjectByName('ember').position.copy(mouth).add(new THREE.Vector3(0, -0.01, -0.066));
  man.getObjectByName('emberLight').position.copy(man.getObjectByName('ember').position);
}

// ---------- post processing ----------
const sceneRT = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
sceneRT.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
// depth textures can't be multisampled-read directly in all paths; resolve into a second target for sampling
const NOISE_GLSL = `
  float hash3(vec3 p){ p = fract(p * 0.3183099 + vec3(0.1,0.2,0.3)); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
  float vnoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
    return mix(mix(mix(hash3(i+vec3(0,0,0)),hash3(i+vec3(1,0,0)),f.x), mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x), mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y), f.z); }
  float fbm(vec3 p){ float a = 0.5, s = 0.0; for(int i=0;i<3;i++){ s += a*vnoise(p); p = p*2.03 + vec3(1.7,9.2,3.1); a *= 0.5; } return s; }
`;
const fogShader = {
  uniforms: {
    tColor: { value: null }, tDepth: { value: null },
    projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, camPos: { value: new THREE.Vector3() },
    moonDir: { value: MOON_DIR }, time: { value: 0 },
    density: { value: 0.05 }, falloff: { value: 0.22 }, haze: { value: 0.0035 },
    fogAmb: { value: new THREE.Color(0.030, 0.045, 0.072) }, fogMoon: { value: new THREE.Color(0.20, 0.27, 0.42) },
    resolution: { value: new THREE.Vector2(W, H) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    varying vec2 vUv;
    uniform sampler2D tColor, tDepth; uniform mat4 projInv, camWorld; uniform vec3 camPos, moonDir, fogAmb, fogMoon;
    uniform float time, density, falloff, haze; uniform vec2 resolution;
    ${NOISE_GLSL}
    float dens(vec3 p){
      vec3 q = p * vec3(0.07, 0.22, 0.07) + vec3(time*0.09, 0.0, time*0.035);
      float n = fbm(q);
      float h = exp(-max(p.y, 0.0) * falloff);
      return density * h * smoothstep(0.18, 0.75, n) * 1.8 + density * h * 0.25 + haze;
    }
    void main(){
      vec3 col = texture2D(tColor, vUv).rgb;
      col = min(col, vec3(40.0));
      if (any(isnan(col))) col = vec3(0.0);
      float z = texture2D(tDepth, vUv).x;
      bool isSky = z >= 0.99999;
      vec4 v = projInv * vec4(vUv*2.0-1.0, (isSky ? 0.5 : z)*2.0-1.0, 1.0); v /= v.w;
      vec3 wp = (camWorld * vec4(v.xyz, 1.0)).xyz;
      vec3 rd = wp - camPos; float d = length(rd); rd /= d;
      if (isSky) d = 420.0;
      d = min(d, 420.0);
      float g = 0.5, ct = dot(rd, moonDir);
      float phase = (1.0 - g*g) / pow(1.0 + g*g - 2.0*g*ct, 1.5) * 0.022;
      vec3 Lfog = fogAmb + fogMoon * phase;
      float jit = fract(sin(dot(gl_FragCoord.xy + time*61.0, vec2(12.9898,78.233))) * 43758.5453);
      const int N = 12;
      float T = 1.0; vec3 L = vec3(0.0);
      for (int i = 0; i < N; i++){
        float a = float(i)/float(N), b = float(i+1)/float(N);
        float t0 = d*a*a, t1 = d*b*b;
        vec3 p = camPos + rd * mix(t0, t1, jit);
        float sig = dens(p) * (t1 - t0);
        float tr = exp(-sig);
        L += T * (1.0 - tr) * Lfog;
        T *= tr;
      }
      gl_FragColor = vec4(col * T + L, 1.0);
    }`,
};
const dofShader = {
  uniforms: {
    tDiffuse: { value: null }, tDepth: { value: null }, near: { value: 0.05 }, far: { value: 1200 },
    focus: { value: 10 }, aperture: { value: 0 }, maxBlur: { value: 14 }, resolution: { value: new THREE.Vector2(W, H) },
  },
  vertexShader: fogShader.vertexShader,
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tDiffuse, tDepth; uniform float near, far, focus, aperture, maxBlur; uniform vec2 resolution;
    float lin(float z){ float n = z*2.0-1.0; return 2.0*near*far/(far+near-n*(far-near)); }
    float coc(vec2 uv){ float d = lin(texture2D(tDepth, uv).x); return clamp(aperture * abs(d - focus) / max(d, 0.001) / max(focus,0.01) * focus, 0.0, maxBlur); }
    void main(){
      vec4 base = texture2D(tDiffuse, vUv);
      if (aperture <= 0.0) { gl_FragColor = base; return; }
      float c0 = coc(vUv);
      vec3 acc = base.rgb; float wsum = 1.0;
      const int S = 28;
      for (int i = 1; i < S; i++){
        float r = sqrt(float(i)/float(S)) * maxBlur;
        float a = float(i) * 2.39996;
        vec2 o = vec2(cos(a), sin(a)) * r / resolution;
        float cs = coc(vUv + o);
        float w = smoothstep(r - 1.0, r + 1.0, min(cs, c0 + 2.0) + 0.5);
        acc += texture2D(tDiffuse, vUv + o).rgb * w; wsum += w;
      }
      gl_FragColor = vec4(acc / wsum, 1.0);
    }`,
};
const finalShader = {
  uniforms: { tDiffuse: { value: null }, exposure: { value: 1 }, fade: { value: 1 }, time: { value: 0 }, resolution: { value: new THREE.Vector2(W, H) } },
  vertexShader: fogShader.vertexShader,
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tDiffuse; uniform float exposure, fade, time; uniform vec2 resolution;
    vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 dir = vUv - 0.5;
      float ca = 0.0016 * dot(dir, dir) * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - dir*ca).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + dir*ca).b;
      col *= exposure;
      float l = dot(col, vec3(0.2126,0.7152,0.0722));
      col = mix(vec3(l), col, 0.72);                 // muted, documentary
      col *= vec3(0.86, 0.98, 1.18);                 // cold moonlight grade
      col = aces(col);
      col = pow(col, vec3(1.0/2.2));
      col = col * 0.94 + vec3(0.018, 0.026, 0.038);  // lifted, cool blacks
      float vig = smoothstep(1.05, 0.25, length(dir * vec2(1.25, 1.0)));
      col *= mix(0.55, 1.0, vig);
      float gr = h(vUv * resolution + fract(time * 13.37) * 400.0) - 0.5;
      col += gr * (0.055 - 0.03 * clamp(l, 0.0, 1.0));
      col *= fade;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

const composer = new EffectComposer(renderer);
composer.setPixelRatio(1);
composer.setSize(W, H);
const fogPass = new ShaderPass(fogShader, 'unusedFogInput');
fogPass.uniforms.tColor.value = sceneRT.texture;
fogPass.uniforms.tDepth.value = sceneRT.depthTexture;
const dofPass = new ShaderPass(dofShader);
dofPass.uniforms.tDepth.value = sceneRT.depthTexture;
const bloomPass = new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), 0.4, 0.7, 0.95);
const finalPass = new ShaderPass(finalShader);
composer.addPass(fogPass); composer.addPass(dofPass); composer.addPass(bloomPass); composer.addPass(finalPass);

// ---------- camera direction: rule-of-thirds framing solver ----------
// Rotates the camera (no roll) so world point P lands at screen (sx, sy), measured from top-left in [0,1].
function frame(cam, P, sx, sy) {
  const target = P.clone();
  const right = new THREE.Vector3(), up = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    cam.lookAt(target); cam.updateMatrixWorld(true);
    const p = P.clone().project(cam);
    const ex = (sx * 2 - 1) - p.x, ey = (1 - sy * 2) - p.y;
    const dist = cam.position.distanceTo(target);
    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
    target.addScaledVector(right, -ex * dist * tanV * cam.aspect).addScaledVector(up, -ey * dist * tanV);
  }
}
const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * THREE.MathUtils.clamp(u, 0, 1));
const lerpV = (a, b, u) => new THREE.Vector3().lerpVectors(a, b, u);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const noteWorld = () => wiperNote.getWorldPosition(new THREE.Vector3());
const hoodWorld = (m) => m.getWorldPosition(new THREE.Vector3());
car.updateMatrixWorld(true);

const SHOTS = {
  // wide establishing: car on the right third, road and moon glow toward the left third
  S1: (u) => ({ pos: lerpV(V(-2.9, 2.5, 17.5), V(-2.6, 1.8, 14.0), ease(u)), subject: V(2.5, 0.85, -0.2), sx: 2 / 3, sy: 0.64, fov: 31, aperture: 0, manYaw: 0.25, exposure: 1.0 }),
  // medium: man on the left third, the car receding to the right
  S2: (u) => ({ pos: lerpV(V(-1.3, 1.5, 4.6), V(-1.95, 1.48, 3.75), ease(u)), subject: V(1.2, 1.6, -0.55), sx: 1 / 3, sy: 1 / 3, fov: 27, aperture: 2.2, focusOn: V(1.2, 1.5, -0.55), manYaw: 0.55, exposure: 1.15 }),
  // insert: the note under the wiper, upper-right third, slow push in
  S3: (u) => { const n = noteWorld(); return { pos: lerpV(n.clone().add(V(-0.42, 0.33, -0.78)), n.clone().add(V(-0.3, 0.25, -0.56)), ease(u)), subject: n, sx: 2 / 3, sy: 0.44, fov: 26, aperture: 9, focusOn: n, manYaw: 0.25, exposure: 1.45 }; },
  // over the shoulder: man on the left third, fog-swallowed road on the right third
  S4: (u) => ({ pos: lerpV(V(2.25, 2.05, 4.4), V(2.0, 2.0, 3.15), ease(u)), subject: V(1.2, 1.62, -0.55), sx: 1 / 3, sy: 0.4, fov: 30, aperture: 1.6, focusOn: V(1.2, 1.6, -0.55), manYaw: 0.04, exposure: 0.78 }),
  // insert: the two hands side by side on the hood
  S5: (u) => { const nt = hoodWorld(hoodNote); return { pos: lerpV(nt.clone().add(V(-0.6, 0.52, -0.05)), nt.clone().add(V(-0.52, 0.45, 0.06)), ease(u)), subject: nt, sx: 2 / 3, sy: 0.55, fov: 28, aperture: 6, focusOn: nt.clone().add(V(0, 0, -0.15)), manYaw: 0.04, exposure: 1.2 }; },
  // high crane: tiny figure, endless road
  S6: (u) => ({ pos: lerpV(V(-1.4, 8.0, 12.5), V(-1.7, 10.5, 15.5), ease(u)), subject: V(2.0, 0.8, -0.3), sx: 2 / 3, sy: 2 / 3, fov: 32, aperture: 0, manYaw: 0.04, exposure: 1.05 }),
};

// ---------- captions ----------
const capEl = document.getElementById('cap');
const cardEl = document.getElementById('card');
function typed(text, t0, cps, t) { return text.slice(0, Math.max(0, Math.floor((t - t0) * cps))); }
function drawCaptions(t) {
  let html = '', op = 0;
  for (const c of timeline.captions) {
    if (t < c.start || t > c.end + 0.01) continue;
    op = Math.min(1, (c.end - t) / 0.5);
    let tt = c.start;
    html = c.lines.map(l => { const s = typed(l.text, tt, c.cps, t); tt += l.text.length / c.cps + 0.35; return `<span class="${l.cls}">${s || '&nbsp;'}</span>`; }).join(c.lines.length > 1 ? '' : '');
  }
  capEl.innerHTML = html; capEl.style.opacity = op;
  const k = timeline.card;
  if (t >= k.start - 0.3) { cardEl.style.opacity = Math.min(1, (t - (k.start - 0.3)) / 0.3); cardEl.textContent = typed(k.text, k.start, k.cps, t); }
  else { cardEl.style.opacity = 0; cardEl.textContent = ''; }
  document.getElementById('tag').style.opacity = t > 28.2 ? 0 : 1;
}

// ---------- render one frame ----------
const ember = man.getObjectByName('ember'), emberLight = man.getObjectByName('emberLight');
function shotAt(t) {
  for (const s of timeline.shots) if (t >= s.start && t < s.end) return s;
  return timeline.shots[timeline.shots.length - 1];
}
window.renderFrame = (t) => {
  const s = shotAt(t);
  drawCaptions(t);
  if (s.id === 'BLACK') {
    renderer.setRenderTarget(null); renderer.setClearColor(0x000000, 1); renderer.clear();
    return s.id;
  }
  const u = (t - s.start) / (s.end - s.start);
  const sh = SHOTS[s.id](u);

  man.rotation.y = sh.manYaw;
  wiperNote.visible = ['S1', 'S2', 'S3'].includes(s.id);
  hoodProps.visible = s.id === 'S5' || s.id === 'S6';
  const glow = 0.75 + 0.25 * Math.sin(t * 2.1) * Math.sin(t * 0.7 + 1.0);
  ember.material.color.setRGB(9 * glow, 2.2 * glow, 0.4 * glow);
  emberLight.intensity = 0.06 * glow;

  camera.fov = sh.fov; camera.aspect = W / H; camera.updateProjectionMatrix();
  // gentle steadicam breathing
  const bt = t * 0.9;
  const breath = V(Math.sin(bt * 0.7) * 0.006 + Math.sin(bt * 1.9) * 0.002, Math.sin(bt * 0.9 + 1) * 0.005, Math.sin(bt * 0.5 + 2) * 0.004);
  camera.position.copy(sh.pos).add(breath.multiplyScalar(s.id === 'S3' || s.id === 'S5' ? 0.35 : 1));
  frame(camera, sh.subject, sh.sx, sh.sy);
  camera.rotateZ(Math.sin(t * 0.37) * 0.0025);
  camera.updateMatrixWorld(true);

  // moon shadow frustum follows the action
  const focusPt = V(2.0, 0, -0.5);
  moon.target.position.copy(focusPt);
  moon.position.copy(focusPt).addScaledVector(MOON_DIR, 120);

  renderer.setRenderTarget(sceneRT);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  renderer.render(scene, camera);

  const fu = fogPass.uniforms;
  fu.projInv.value.copy(camera.projectionMatrixInverse);
  fu.camWorld.value.copy(camera.matrixWorld);
  fu.camPos.value.copy(camera.position);
  fu.time.value = t;
  const du = dofPass.uniforms;
  du.aperture.value = sh.aperture || 0;
  du.focus.value = sh.focusOn ? camera.position.distanceTo(sh.focusOn) : 10;
  du.near.value = camera.near; du.far.value = camera.far;
  finalPass.uniforms.time.value = t;
  finalPass.uniforms.exposure.value = (sh.exposure || 1) * 1.0;
  // fades: open from black, soft dips on cuts, fade out before the title card
  let f = 1;
  if (s.id === 'S1') f = Math.min(1, t / 1.6);
  else f = Math.min(1, (t - s.start) / 0.22);
  if (s.id === 'S6') f *= Math.min(1, (s.end - t) / 0.9);
  else f *= Math.min(1, (s.end - t) / 0.18 + 0.15);
  finalPass.uniforms.fade.value = THREE.MathUtils.clamp(f, 0, 1);
  composer.render();
  return s.id;
};

window.filmReady = true;
document.title = 'ready';
