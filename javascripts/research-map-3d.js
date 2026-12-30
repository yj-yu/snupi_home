/*
 * The small 3D scenes that stand inside the clusters of the Research Map.
 *
 * Everything is modelled here in code. The scenes are original illustrations of what
 * the papers are about, not figures or assets taken from them. research-map.js loads
 * this file when the map is near the screen. Each scene is posed now and then and kept in
 * a texture on the GPU; compose() then draws all scenes, stars and lines in five calls. _data/research_map.yml says which topics a scene
 * belongs to and holds its caption.
 *
 * A scene is a function (kit) that adds meshes to kit.root, about one unit in radius
 * with the floor at y = -0.78, and returns a function (t) that poses it at t seconds.
 */
import * as T from './vendor/three.subset.min.js';

const FLOOR = -0.78, TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
const v3 = (x, y, z) => new T.Vector3(x, y, z);

// A fixed random sequence, so every visitor sees the same scene.
function dice(seed) { return () => (seed = seed * 16807 % 2147483647) / 2147483647; }

function makeKit(color, env) {
  const scene = new T.Scene(), root = new T.Group(), hue = new T.Color(color);
  scene.environment = env; scene.environmentIntensity = 0.55;
  scene.add(root);
  const sun = new T.DirectionalLight('#fff4e4', 2.6);
  sun.position.set(-2.2, 3.4, 2.6); sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512); sun.shadow.radius = 5; sun.shadow.bias = -0.0015; sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 1, far: 8 });
  const rim = new T.DirectionalLight(hue, 2.4); rim.position.set(2.5, 1.2, -2.6);
  scene.add(sun, rim);

  sun.shadow.autoUpdate = false;
  const kit = {
    scene, root, sun, hue, color,
    paint(c, o) { return new T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.38, metalness: 0.05 }, o)); },
    light(c, k = 1.6) { return new T.MeshStandardMaterial({ color: '#000', emissive: c, emissiveIntensity: k, roughness: 1 }); },
    add(geo, mat, x = 0, y = 0, z = 0, to = root) {
      const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = !mat.transparent; m.receiveShadow = true; to.add(m); return m;
    },
    group(x = 0, y = 0, z = 0, to = root) { const g = new T.Group(); g.position.set(x, y, z); to.add(g); return g; },
    // A round stage with a lit edge that every scene stands on.
    plinth(r = 0.92) {
      kit.add(new T.CylinderGeometry(r, r * 0.95, 0.07, 72), kit.stage, 0, FLOOR - 0.035, 0);
      const ring = kit.add(new T.TorusGeometry(r, 0.012, 10, 96), kit.light(hue, 1.8), 0, FLOOR - 0.004, 0);
      ring.rotation.x = Math.PI / 2; ring.castShadow = false;
    }
  };
  // The page is white, so white parts carry a little blue and thin lines are ink.
  kit.shell = kit.paint('#dfe6f5'); kit.ink = kit.light('#3a5190', 1); kit.stage = kit.paint(hue.clone().lerp(new T.Color('#eef2fb'), 0.72), { roughness: 0.6 }); kit.navy = kit.paint('#22335f', { roughness: 0.5 }); kit.dark = kit.paint('#101b3a', { roughness: 0.18, metalness: 0.3 });
  kit.tint = kit.paint(hue); kit.soft = kit.paint(hue.clone().lerp(new T.Color('#fff'), 0.45)); kit.glow = kit.light(hue);
  return kit;
}

const capsule = (r, l) => new T.CapsuleGeometry(r, l, 8, 20);
const box = (w, h, d, r = 0.03) => {
  // A box with rounded edges.
  const s = new T.Shape(), a = w / 2 - r, b = h / 2 - r;
  s.moveTo(-a, -b - r); s.lineTo(a, -b - r); s.absarc(a, -b, r, -Math.PI / 2, 0); s.lineTo(a + r, b); s.absarc(a, b, r, 0, Math.PI / 2);
  s.lineTo(-a, b + r); s.absarc(-a, b, r, Math.PI / 2, Math.PI); s.lineTo(-a - r, -b); s.absarc(-a, -b, r, Math.PI, Math.PI * 1.5);
  const e = Math.min(r, d / 3), g = new T.ExtrudeGeometry(s, { depth: d - e * 2, bevelEnabled: true, bevelSize: 0, bevelThickness: e, bevelSegments: 3, curveSegments: 6, bevelOffset: 0 });
  g.translate(0, 0, -d / 2 + e); return g;
};
function picture(w, h, paint) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t;
}
// Point a rod (built along y, one unit long) from a to b.
const UP = v3(0, 1, 0), tmp = v3();
function rod(m, a, b) {
  tmp.subVectors(b, a); const l = tmp.length() || 1e-4;
  m.position.addVectors(a, b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(UP, tmp.multiplyScalar(1 / l)); m.scale.y = l;
}
// Elbow or knee between two ends, for bones of length l, bent towards `out`.
function joint(a, b, l, out) {
  const d = b.clone().sub(a), n = Math.min(d.length(), l * 1.98), mid = a.clone().addScaledVector(d.normalize(), n / 2);
  const side = out.clone().addScaledVector(d, -out.dot(d)).normalize();
  return mid.addScaledVector(side, Math.sqrt(Math.max(0, l * l - n * n / 4)));
}

const scenes = {
  // A humanoid carries a box between two tables while a delivery robot drives its route.
  robot(k) {
    k.plinth();
    const body = k.group(0, FLOOR, 0), up = k.group(0, 0.62, 0, body), hand = k.paint('#33456f');
    const legs = [-1, 1].map(s => {
      k.add(box(0.13, 0.055, 0.23, 0.025), k.shell, s * 0.115, 0.03, 0.03, body);
      k.add(capsule(0.052, 0.16), k.shell, s * 0.11, 0.17, 0, body); k.add(new T.SphereGeometry(0.052, 20, 14), hand, s * 0.108, 0.31, 0.012, body);
      return k.add(capsule(0.066, 0.14), k.shell, s * 0.1, 0.44, 0, body);
    });
    k.add(box(0.3, 0.13, 0.19, 0.05), hand, 0, -0.05, 0, up);
    k.add(box(0.4, 0.38, 0.24, 0.09), k.shell, 0, 0.22, 0, up);
    k.add(new T.CircleGeometry(0.05, 28), k.glow, 0, 0.27, 0.1215, up).castShadow = false;
    k.add(new T.CylinderGeometry(0.045, 0.05, 0.08, 20), hand, 0, 0.44, 0, up);
    const head = k.group(0, 0.58, 0, up);
    k.add(box(0.27, 0.23, 0.23, 0.09), k.shell, 0, 0, 0, head); k.add(box(0.215, 0.12, 0.05, 0.05), k.dark, 0, -0.005, 0.1, head);
    const eyes = [-1, 1].map(s => k.add(capsule(0.014, 0.022), k.light(k.hue, 2.6), s * 0.05, 0, 0.128, head));
    [-1, 1].forEach(s => { const e = k.add(new T.CylinderGeometry(0.045, 0.045, 0.03, 20), k.tint, s * 0.145, 0, 0, head); e.rotation.z = Math.PI / 2; });
    const arms = [-1, 1].map(s => {
      k.add(new T.SphereGeometry(0.075, 24, 18), k.tint, s * 0.245, 0.34, 0, up);
      const upper = k.add(new T.CylinderGeometry(0.045, 0.042, 1, 18), k.shell, 0, 0, 0, up), low = k.add(new T.CylinderGeometry(0.04, 0.034, 1, 18), k.shell, 0, 0, 0, up);
      return { s, upper, low, elbow: k.add(new T.SphereGeometry(0.05, 18, 14), hand, 0, 0, 0, up), fist: k.add(new T.SphereGeometry(0.052, 18, 14), hand, 0, 0, 0, up), from: v3(s * 0.245, 0.34, 0) };
    });
    const parcel = k.add(box(0.2, 0.17, 0.2, 0.025), k.tint, 0, 0, 0), tape = k.add(box(0.045, 0.176, 0.206, 0.01), k.soft, 0, 0, 0, parcel);
    tape.castShadow = false;
    const turnTo = 0.98, reach = 0.47, high = 0.62;
    [-1, 1].forEach(s => { const x = Math.sin(s * turnTo) * reach, z = Math.cos(turnTo) * reach; k.add(new T.CylinderGeometry(0.15, 0.17, high - 0.1, 40), k.navy, x, FLOOR + (high - 0.1) / 2, z); k.add(new T.CylinderGeometry(0.152, 0.152, 0.012, 40), k.soft, x, FLOOR + high - 0.095, z); });
    const route = new T.InstancedMesh(new T.SphereGeometry(0.011, 8, 6), k.glow, 60), m4 = new T.Matrix4();
    for (let i = 0; i < 60; i++) route.setMatrixAt(i, m4.makeTranslation(Math.cos(i / 60 * TAU) * 0.79, FLOOR + 0.012, Math.sin(i / 60 * TAU) * 0.79));
    k.root.add(route);
    const cart = k.group();
    k.add(box(0.13, 0.11, 0.19, 0.03), k.shell, 0, 0.1, 0, cart); k.add(box(0.134, 0.025, 0.194, 0.01), k.tint, 0, 0.15, 0, cart); k.add(box(0.09, 0.04, 0.02, 0.01), k.dark, 0, 0.105, 0.092, cart);
    const wheels = []; [-1, 1].forEach(s => [-1, 0, 1].forEach(q => { const w = k.add(new T.CylinderGeometry(0.033, 0.033, 0.025, 18), k.dark, s * 0.068, 0.034, q * 0.066, cart); w.rotation.z = Math.PI / 2; wheels.push(w); }));
    const pole = k.add(new T.CylinderGeometry(0.004, 0.004, 0.16, 6), k.shell, -0.045, 0.23, -0.07, cart); k.add(new T.SphereGeometry(0.014, 12, 10), k.glow, 0, 0.085, 0, pole);
    return t => {
      // Eight seconds: take the box from one table to the other, look up and wave, then the way back.
      const c = t % 16, back = c >= 8 ? -1 : 1, u = c % 8;
      const side = back * (u < 2 ? -smooth(0, 1.1, u) : u < 5 ? -1 + 2 * smooth(2.1, 3.7, u) : 1 - smooth(5, 6, u));
      const hold = u > 1.75 && u < 4.25, dip = smooth(0.9, 1.6, u) - smooth(1.9, 2.5, u) + smooth(3.5, 4.1, u) - smooth(4.4, 5, u);
      const near = smooth(0.3, 1.5, u) - smooth(4.4, 5.3, u), wave = smooth(5.7, 6.2, u) - smooth(7.4, 7.9, u);
      up.rotation.y = side * turnTo; up.position.y = 0.62 - 0.02 * dip + Math.sin(t * 2.2) * 0.004;
      legs.forEach(l => { l.scale.y = 1 - 0.05 * dip; });
      const py = high - 0.62 + 0.0 + 0.12 * (1 - dip), at = v3(0, py, reach);
      if (hold) { parcel.position.copy(at.clone().applyAxisAngle(UP, side * turnTo)).add(v3(0, FLOOR + up.position.y, 0)); parcel.rotation.y = side * turnTo; }
      else { const s = (u <= 2 ? -1 : 1) * back; parcel.position.set(Math.sin(s * turnTo) * reach, FLOOR + high - 0.003, Math.cos(turnTo) * reach); parcel.rotation.y = s * turnTo; }
      arms.forEach(a => {
        const rest = v3(a.s * 0.31, -0.07 + Math.sin(t * 2.2) * 0.005, 0.07), grip = v3(a.s * 0.125, py, reach - 0.05), hi = v3(0.42 + Math.sin(t * 9) * 0.07, 0.62, 0.12);
        const h = rest.lerp(grip, near); if (a.s > 0) h.lerp(hi, wave);
        const e = joint(a.from, h, 0.235, v3(a.s * 0.9, -0.7, -0.3));
        rod(a.upper, a.from, e); rod(a.low, e, h); a.elbow.position.copy(e); a.fist.position.copy(h);
      });
      head.rotation.set(0.25 * near * (1 - wave) - 0.08 * wave, -0.15 * side, 0.12 * wave * Math.sin(t * 3));
      const blink = t % 3.4 < 0.12 ? 0.15 : 1; eyes.forEach(e => { e.scale.y = blink; });
      const g = t * 0.32; cart.position.set(Math.cos(g) * 0.79, FLOOR, Math.sin(g) * 0.79); cart.rotation.y = -g; wheels.forEach(w => { w.rotation.x = -t * 7; });
    };
  },

  // A double helix rises out of a mathematical surface.
  science(k) {
    k.plinth();
    const R = 0.86, RINGS = 34, ARC = 84, geo = new T.BufferGeometry(), pos = [0, 0, 0], ix = [];
    for (let r = 1; r <= RINGS; r++) for (let a = 0; a < ARC; a++) pos.push(Math.cos(a / ARC * TAU) * R * r / RINGS, 0, Math.sin(a / ARC * TAU) * R * r / RINGS);
    for (let a = 0; a < ARC; a++) ix.push(0, 1 + (a + 1) % ARC, 1 + a);
    for (let r = 1; r < RINGS; r++) for (let a = 0; a < ARC; a++) { const p = 1 + (r - 1) * ARC, q = p + ARC, b = (a + 1) % ARC; ix.push(p + a, p + b, q + a, p + b, q + b, q + a); }
    geo.setIndex(ix); geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(pos.length), 3));
    const land = k.add(geo, k.paint('#fff', { vertexColors: true, side: T.DoubleSide, roughness: 0.42 })); land.castShadow = false;
    const wire = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: '#fff', transparent: true, opacity: 0.2 })), lines = [];
    for (let r = 4; r <= RINGS; r += 5) for (let a = 0; a < ARC; a++) lines.push(1 + (r - 1) * ARC + a, 1 + (r - 1) * ARC + (a + 1) % ARC);
    for (let a = 0; a < ARC; a += 7) for (let r = 1; r < RINGS; r++) lines.push(1 + (r - 1) * ARC + a, 1 + r * ARC + a);
    wire.geometry.setAttribute('position', geo.attributes.position); wire.geometry.setIndex(lines); wire.position.y = 0.004; k.root.add(wire);
    const low = new T.Color('#2b4a9b'), mid = k.hue.clone(), top = new T.Color('#fff3df'), c = new T.Color();
    const helix = k.group(0, 0.16, 0), H = 1.42, TURNS = 1.75, r0 = 0.25, N = 22;
    [0, 2.5].forEach((ph, s) => {
      const pts = []; for (let i = 0; i <= 80; i++) { const u = i / 80; pts.push(v3(Math.cos(u * TURNS * TAU + ph) * r0, (u - 0.5) * H, Math.sin(u * TURNS * TAU + ph) * r0)); }
      k.add(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 150, 0.034, 14), s ? k.tint : k.shell, 0, 0, 0, helix);
      [pts[0], pts[80]].forEach(p => k.add(new T.SphereGeometry(0.034, 18, 12), s ? k.tint : k.shell, p.x, p.y, p.z, helix));
    });
    const base = ['#ffd166', '#63d8ea', '#a898ff', '#ff8f5e'].map(x => k.paint(x)), rung = new T.CylinderGeometry(0.02, 0.02, 1, 12);
    for (let i = 0; i < N; i++) {
      const u = (i + 0.5) / N, g = u * TURNS * TAU, y = (u - 0.5) * H, a = v3(Math.cos(g) * r0, y, Math.sin(g) * r0), b = v3(Math.cos(g + 2.5) * r0, y, Math.sin(g + 2.5) * r0), m = a.clone().lerp(b, 0.5), q = [0, 1, 2, 3, 2, 0, 3, 1][i % 8];
      rod(k.add(rung, base[q], 0, 0, 0, helix), a, m); rod(k.add(rung, base[q ^ 1], 0, 0, 0, helix), m, b);
    }
    const solids = [new T.IcosahedronGeometry(0.085), new T.OctahedronGeometry(0.08), new T.DodecahedronGeometry(0.078)].map((g, i) => {
      const m = k.add(g, k.paint(['#ffd166', '#63d8ea', '#a898ff'][i], { flatShading: true, roughness: 0.25 })); m.castShadow = true; return m;
    });
    return t => {
      const p = geo.attributes.position, col = geo.attributes.color, w = t * 0.55;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) / R, z = p.getZ(i) / R, r2 = x * x + z * z, edge = 1 - r2;
        // The real part of a turning cubic polynomial, flattened at the rim.
        const f = ((x * x * x - 3 * x * z * z) * Math.cos(w) - (3 * x * x * z - z * z * z) * Math.sin(w)) * 2.2 + 0.5 * Math.sin(5 * Math.sqrt(r2) - t * 1.3) * (0.4 + r2);
        const h = f * edge; p.setY(i, FLOOR + 0.13 + h * 0.25);
        const s = clamp(h * 0.95 + 0.5); c.copy(s < 0.5 ? low : mid).lerp(s < 0.5 ? mid : top, s < 0.5 ? s * 2 : s * 2 - 1); col.setXYZ(i, c.r, c.g, c.b);
      }
      p.needsUpdate = col.needsUpdate = true; geo.computeVertexNormals();
      helix.rotation.y = t * 0.5; helix.position.y = 0.17 + Math.sin(t * 0.9) * 0.02;
      solids.forEach((m, i) => { const g = t * 0.4 + i * TAU / 3; m.position.set(Math.cos(g) * 0.66, 0.12 + i * 0.2 + Math.sin(t + i * 2) * 0.05, Math.sin(g) * 0.66); m.rotation.set(t * 0.5, t * 0.7 + i, 0); });
    };
  },

  // A strip of film turns around the sound it was recorded with.
  video(k) {
    k.plinth();
    const N = 12, R = 0.8, film = k.group(0, 0.2, 0), hue = k.color;
    const strip = picture(N * 160, 200, (g, w, h) => {
      g.fillStyle = '#0d1734'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < N; i++) {
        const x = i * 160 + 9, a = i / N, sx = x + 14 + a * 114, sy = 122 - Math.sin(a * Math.PI) * 72, day = Math.sin(a * Math.PI);
        g.save(); g.beginPath(); g.roundRect(x, 30, 142, 140, 7); g.clip();
        const s = g.createLinearGradient(0, 30, 0, 150); s.addColorStop(0, day > 0.5 ? '#5aa6f5' : '#33408f'); s.addColorStop(1, day > 0.5 ? '#e4f3ff' : '#ff9d73'); g.fillStyle = s; g.fillRect(x, 30, 142, 140);
        g.fillStyle = '#fff6cf'; g.beginPath(); g.arc(sx, sy, 13, 0, 7); g.fill();
        [['#7d9ddb', 118, 16, 0.2], ['#3f69b8', 134, 13, 0.6], ['#1d3a7c', 150, 9, 1.4]].forEach(([c, y, amp, sp]) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, 172); for (let q = 0; q <= 142; q += 6) g.lineTo(x + q, y + Math.sin((q + i * 26 * sp) / 19) * amp * 0.6 + Math.sin((q + i * 26 * sp) / 8.3) * amp * 0.25); g.lineTo(x + 142, 172); g.fill(); });
        // A runner crosses the shot, one pose per frame.
        const rx = x + 24 + a * 94, ph = i * 1.35; g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 6; g.lineCap = 'round';
        const seg = (...q) => { g.beginPath(); g.moveTo(rx + q[0], 128 + q[1]); for (let j = 2; j < q.length; j += 2) g.lineTo(rx + q[j], 128 + q[j + 1]); g.stroke(); };
        g.beginPath(); g.arc(rx + 5, 92, 7, 0, 7); g.fill(); seg(3, -26, 0, -2);
        [0, Math.PI].forEach(o => { const s1 = Math.sin(ph + o); seg(0, -2, s1 * 10 + 3, 11, s1 * 15 - 5, 24); g.lineWidth = 5; seg(3, -23, -s1 * 9, -13, -s1 * 9 + 9, -9); g.lineWidth = 6; });
        g.restore();
      }
      g.fillStyle = '#c9d8f5'; for (let i = 0; i < N * 6; i++) { g.beginPath(); g.roundRect(i * 160 / 6 + 7, 8, 13, 13, 3); g.roundRect(i * 160 / 6 + 7, 179, 13, 13, 3); g.fill(); }
    });
    strip.wrapS = T.RepeatWrapping;
    const skin = new T.MeshStandardMaterial({ map: strip, emissiveMap: strip, emissive: '#fff', emissiveIntensity: 0.42, roughness: 0.3, side: T.DoubleSide });
    // The strip climbs a little as it turns, so its two ends pass each other.
    const g = new T.PlaneGeometry(1, 1, 160, 1), p = g.attributes.position, SPAN = TAU * 0.94;
    for (let i = 0; i < p.count; i++) { const u = p.getX(i) + 0.5, a = u * SPAN; p.setXYZ(i, Math.sin(a) * R, p.getY(i) * 0.5 + (u - 0.5) * 0.34, Math.cos(a) * R); }
    g.computeVertexNormals(); k.add(g, skin, 0, 0, 0, film); film.rotation.set(0.14, 0, 0.1);
    const BARS = 61, bars = new T.InstancedMesh(new T.CylinderGeometry(0.03, 0.03, 1, 14), k.paint('#fff'), BARS), m = new T.Matrix4(), at = [], c = new T.Color(); bars.castShadow = true;
    for (let i = 0; i < BARS; i++) { const r = Math.sqrt(i / BARS) * 0.5, a = i * 2.39996; at.push([Math.cos(a) * r, Math.sin(a) * r, r]); bars.setColorAt(i, c.set(hue).lerp(new T.Color('#fff'), clamp(0.6 - r * 1.3))); }
    k.root.add(bars);
    return t => {
      film.rotation.y = t * 0.28;
      at.forEach(([x, z, r], i) => {
        const beat = Math.pow(Math.max(0, Math.sin(t * 2.6 - r * 7)), 2), h = 0.07 + (0.5 - r) * (0.5 + 0.9 * beat) + 0.12 * Math.abs(Math.sin(t * 3.1 + i * 1.9)) * (1 - r);
        m.makeScale(1, h, 1); m.setPosition(x, FLOOR + h / 2, z); bars.setMatrixAt(i, m);
      });
      bars.instanceMatrix.needsUpdate = true;
    };
  },

  // Common sense: a ball rolls towards a cup at the edge of a table. Someone sees the fall
  // before it happens (the pale cups) and slides a cushion to where the cup will land.
  foresee(k) {
    k.plinth();
    const top = FLOOR + 0.62, wood = k.paint('#f3d9b1', { roughness: 0.55 });
    k.add(box(0.98, 0.055, 0.5, 0.025), wood, -0.34, top - 0.028, 0.14);
    [[-0.76, -0.04], [-0.76, 0.32], [0.08, -0.04], [0.08, 0.32]].forEach(([x, z]) => k.add(new T.CylinderGeometry(0.024, 0.018, 0.565, 16), k.shell, x, FLOOR + 0.282, z));
    const line = [[0, -0.1], [0.075, -0.1], [0.09, -0.085], [0.105, 0.1], [0.092, 0.1], [0.078, -0.075], [0, -0.078]].map(([x, y]) => new T.Vector2(x, y)), cupGeo = new T.LatheGeometry(line, 36), handGeo = new T.TorusGeometry(0.05, 0.014, 12, 28, Math.PI);
    const cup = (mat, band) => {
      const g = k.group(), m = [k.add(cupGeo, mat, 0, 0, 0, g), k.add(handGeo, mat, 0.095, 0, 0, g)]; m[1].rotation.z = -Math.PI / 2;
      if (band) k.add(new T.CylinderGeometry(0.1015, 0.0965, 0.05, 36, 1, true), band, 0, 0.02, 0, g);
      return { g, m };
    };
    const real = cup(k.paint('#ffffff', { side: T.DoubleSide, roughness: 0.25 }), k.tint);
    const ghosts = [0.3, 0.55, 0.78, 1].map(s => { const mat = new T.MeshStandardMaterial({ color: '#4c8dff', transparent: true, opacity: 0, depthWrite: false, roughness: 0.4 }), c = cup(mat); c.m.forEach(m => { m.receiveShadow = false; }); return { s, mat, g: c.g }; });
    const ball = k.add(new T.SphereGeometry(0.095, 36, 24), k.paint('#ff7f6b', { roughness: 0.25 })), belt = k.add(new T.TorusGeometry(0.095, 0.009, 8, 48), k.shell, 0, 0, 0, ball); belt.rotation.y = 0.4;
    const pad = k.group(0, FLOOR, 0.14), soft = k.add(new T.SphereGeometry(0.24, 40, 20), k.soft, 0, 0.07, 0, pad); soft.scale.set(1, 0.34, 0.88);
    // The one who thinks ahead stands behind the place where the cup will land.
    const who = k.group(0.5, FLOOR, -0.42), lathe = [[0, 0], [0.2, 0], [0.21, 0.03], [0.2, 0.14], [0.155, 0.33], [0.1, 0.45], [0, 0.48]].map(([x, y]) => new T.Vector2(x, y));
    k.add(new T.LatheGeometry(new T.SplineCurve(lathe).getPoints(36), 44), k.tint, 0, 0, 0, who);
    const head = k.group(0, 0.63, 0, who); k.add(new T.SphereGeometry(0.18, 40, 28), k.tint, 0, 0, 0, head);
    const eyes = [-1, 1].map(q => k.add(new T.SphereGeometry(0.025, 16, 12), k.dark, q * 0.065, 0.02, 0.166, head));
    const arms = [-1, 1].map(q => { const a = k.group(q * 0.14, 0.36, 0.03, who); k.add(capsule(0.034, 0.16), k.tint, 0, -0.1, 0, a); return a; });
    const thought = k.group(0.5, FLOOR + 1.02, -0.4), bulb = k.light('#ffc93c', 1.5);
    k.add(new T.CapsuleGeometry(0.03, 0.1, 8, 16), bulb, 0, 0.07, 0, thought); k.add(new T.SphereGeometry(0.032, 16, 12), bulb, 0, -0.06, 0, thought);
    const from = v3(0.05, top + 0.1, 0.14), end = v3(0.5, FLOOR + 0.235, 0.14);
    const fall = (g, s) => { g.position.set(from.x + (end.x - from.x) * s, from.y + (end.y - from.y) * s * s, from.z); g.rotation.z = -TAU * s; };
    ghosts.forEach(q => fall(q.g, q.s));
    return t => {
      const u = t % 9.5, out = smooth(8.1, 8.7, u), here = smooth(0, 0.5, u) * (1 - out);
      const s = clamp((u - 4.3) / 0.75), hop = u > 5.05 ? Math.abs(Math.sin((u - 5.05) * 7)) * 0.09 * Math.exp(-(u - 5.05) * 3.2) : 0;
      fall(real.g, s); real.g.position.y += hop; real.g.scale.setScalar(Math.max(0.001, here));
      const run = clamp((u - 0.7) / 3.6), x = -0.74 + 0.6 * run * (0.55 + 0.45 * run) + 0.05 * smooth(4.3, 4.8, u);
      ball.position.set(x, top + 0.095, 0.14); ball.rotation.z = -(x + 0.74) / 0.095; ball.scale.setScalar(Math.max(0.001, here));
      ghosts.forEach((q, i) => { const on = smooth(1.3 + i * 0.28, 1.65 + i * 0.28, u) * (1 - smooth(4.15 + i * 0.16, 4.5 + i * 0.16, u)); q.mat.opacity = 0.42 * on; q.g.visible = on > 0.01; q.g.scale.setScalar(0.85 + 0.15 * on); });
      const slide = smooth(2.9, 3.8, u) * (1 - smooth(8.3, 9.2, u)), press = u > 5.05 ? 0.35 * Math.exp(-(u - 5.05) * 4) * Math.cos((u - 5.05) * 13) : 0;
      pad.position.set(0.5, FLOOR, -0.12 + 0.26 * slide); soft.scale.y = 0.34 * (1 - press); pad.scale.setScalar(0.55 + 0.45 * slide);
      const glad = smooth(5.2, 5.5, u) - smooth(7.4, 7.9, u), idea = smooth(1.5, 1.8, u) - smooth(4, 4.3, u);
      who.position.y = FLOOR + Math.abs(Math.sin(t * 7)) * 0.05 * glad;
      head.rotation.set(0.12 + 0.3 * smooth(4.3, 5, u) - 0.3 * glad, -0.75 + 0.6 * smooth(3, 4.9, u) * (1 - out), 0);
      arms.forEach((a, q) => { a.rotation.set(-0.95 * (smooth(2.7, 3.2, u) - smooth(4, 4.4, u)) - 2.5 * glad, 0, (q ? 1 : -1) * 0.35); });
      const b = (t + 0.8) % 3.4 < 0.13 ? 0.12 : 1; eyes.forEach(e => { e.scale.y = b; });
      thought.scale.setScalar(Math.max(0.001, idea * (1 + 0.12 * Math.sin(t * 8)))); thought.position.y = FLOOR + 1.02 + 0.02 * Math.sin(t * 3);
    };
  },

  // Two figures talk: words, a voice and a feeling take turns in their bubbles.
  talk(k) {
    k.plinth();
    const people = [-1, 1].map(s => {
      const g = k.group(s * 0.43, FLOOR, 0.06), skin = s < 0 ? k.shell : k.tint; g.rotation.y = -s * 0.95;
      const lathe = [[0, 0], [0.225, 0], [0.235, 0.03], [0.225, 0.14], [0.17, 0.33], [0.105, 0.45], [0.075, 0.49], [0, 0.5]].map(([x, y]) => new T.Vector2(x, y));
      k.add(new T.LatheGeometry(new T.SplineCurve(lathe).getPoints(40), 48), skin, 0, 0, 0, g);
      const head = k.group(0, 0.64, 0, g); k.add(new T.SphereGeometry(0.185, 40, 28), skin, 0, 0, 0, head);
      const eyes = [-1, 1].map(q => k.add(new T.SphereGeometry(0.024, 16, 12), k.dark, q * 0.065, 0.025, 0.17, head));
      const mouth = k.add(new T.SphereGeometry(0.032, 20, 12), k.dark, 0, -0.06, 0.163, head); mouth.scale.set(1, 0.4, 0.4);
      const arms = [-1, 1].map(q => { const a = k.group(q * 0.15, 0.36, 0.02, g); k.add(capsule(0.036, 0.17), skin, 0, -0.1, 0, a); return a; });
      return { s, g, head, eyes, mouth, arms };
    });
    const bubble = new T.Shape(), w = 0.3, h = 0.19, r = 0.12;
    bubble.moveTo(-w + r, -h); bubble.lineTo(-0.1, -h); bubble.lineTo(-0.16, -h - 0.12); bubble.lineTo(0.03, -h); bubble.lineTo(w - r, -h); bubble.absarc(w - r, -h + r, r, -Math.PI / 2, 0); bubble.lineTo(w, h - r); bubble.absarc(w - r, h - r, r, 0, Math.PI / 2); bubble.lineTo(-w + r, h); bubble.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI); bubble.lineTo(-w, -h + r); bubble.absarc(-w + r, -h + r, r, Math.PI, Math.PI * 1.5);
    const heart = new T.Shape(); heart.moveTo(0, -0.1); heart.bezierCurveTo(-0.17, 0.02, -0.1, 0.13, 0, 0.055); heart.bezierCurveTo(0.1, 0.13, 0.17, 0.02, 0, -0.1);
    const says = [];
    people.forEach((p, n) => {
      const skin = n ? k.soft : k.shell, ink = n ? k.navy : k.tint, g = k.group(p.s * 0.36, 0.42, 0.1), geo = new T.ExtrudeGeometry(bubble, { depth: 0.05, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 4, curveSegments: 14 });
      const shell = k.add(geo, skin, 0, 0, 0, g); shell.scale.x = -p.s;
      const sets = [0, 1, 2].map(() => k.group(0, 0, 0.085, g));
      const dots = [-1, 0, 1].map(q => k.add(new T.SphereGeometry(0.036, 18, 14), ink, q * 0.12, 0, 0, sets[0]));
      const wave = [-3, -2, -1, 0, 1, 2, 3].map(q => k.add(capsule(0.014, 0.1), ink, q * 0.062, 0, 0, sets[1]));
      k.add(new T.ExtrudeGeometry(heart, { depth: 0.03, bevelSize: 0.01, bevelThickness: 0.012, curveSegments: 16 }), n ? k.paint('#ff6b81') : k.tint, 0, 0.005, -0.01, sets[2]);
      says.push({ g, sets, dots, wave });
    });
    return t => {
      const L = 3, turn = Math.floor(t / L), u = t % L, who = turn % 2;
      people.forEach((p, i) => {
        const on = i === who ? smooth(0, 0.3, u) - smooth(2.6, 2.95, u) : 0;
        p.head.rotation.set(on * 0.07 * Math.sin(t * 7) + (1 - on) * 0.09 * Math.max(0, Math.sin(t * 3.2)), Math.sin(t * 0.8 + i) * 0.08, p.s * 0.06 * Math.sin(t * 1.3));
        p.mouth.scale.y = 0.3 + on * 0.75 * Math.abs(Math.sin(t * 9.5) * Math.sin(t * 5.3)); p.g.position.y = FLOOR + Math.abs(Math.sin(t * 3.4)) * 0.012 * on;
        const b = (t + i * 1.3) % 3.7 < 0.13 ? 0.12 : 1; p.eyes.forEach(e => { e.scale.y = b; });
        p.arms.forEach((a, q) => { a.rotation.set(-on * (0.75 + 0.35 * Math.sin(t * 5 + q * 2)), 0, (q ? 1 : -1) * (0.38 + on * 0.25)); });
        // The last thing said stays for a moment while the other one answers.
        const s = says[i], mine = i === who ? turn : turn - 1, size = i === who ? smooth(0.1, 0.45, u) + 0.12 * Math.sin(Math.PI * clamp((u - 0.2) / 0.5)) : mine < 0 ? 0 : 0.8 - 0.8 * smooth(1.1, 1.6, u);
        s.g.scale.setScalar(Math.max(0.001, size)); s.g.position.y = 0.44 + Math.sin(t * 1.6 + i * 2) * 0.02;
        s.sets.forEach((x, q) => { x.visible = q === ((mine % 3) + 3) % 3; });
        s.dots.forEach((d, q) => { d.position.y = 0.03 * Math.max(0, Math.sin(t * 6 - q * 0.9)); }); s.wave.forEach((d, q) => { d.scale.y = 0.35 + 1.1 * Math.abs(Math.sin(t * 6.3 + q * 1.7)); });
      });
    };
  },

  // Two answers are weighed; the preferred one lights up. A shield guards the scale.
  balance(k) {
    k.plinth();
    const gold = k.paint(k.hue, { metalness: 0.55, roughness: 0.25 }), top = 0.5;
    k.add(new T.LatheGeometry(new T.SplineCurve([[0.3, 0], [0.29, 0.04], [0.13, 0.09], [0.045, 0.2], [0.035, 0.7], [0.04, 1.2], [0.03, 1.28]].map(([x, y]) => new T.Vector2(x, y))).getPoints(50), 48), k.shell, 0, FLOOR, 0);
    k.add(new T.SphereGeometry(0.07, 28, 20), gold, 0, top + 0.02, 0);
    const beam = k.group(0, top, 0); const bar = k.add(capsule(0.027, 1.16), gold, 0, 0, 0, beam); bar.rotation.z = Math.PI / 2;
    const cord = new T.CylinderGeometry(0.006, 0.006, 1, 6), sides = [-1, 1].map(s => {
      const pan = k.group(s * 0.6, 0, 0), line = k.paint('#7183b0'); k.add(new T.SphereGeometry(0.036, 18, 14), k.shell, 0, 0, 0, pan);
      [0, 1, 2].forEach(i => { const a = i / 3 * TAU + 0.5; rod(k.add(cord, line, 0, 0, 0, pan), v3(0, 0, 0), v3(Math.cos(a) * 0.235, -0.6, Math.sin(a) * 0.235)); });
      const dish = [[0, -0.07], [0.12, -0.062], [0.21, -0.03], [0.25, 0.012], [0.238, 0.012], [0.2, -0.018], [0.11, -0.045], [0, -0.052]].map(([x, y]) => new T.Vector2(x, y)); k.add(new T.LatheGeometry(dish, 48), gold, 0, -0.6, 0, pan);
      // An answer is a small page of text lines.
      const mat = k.paint('#f4f7ff', { emissive: k.hue, emissiveIntensity: 0 }), page = k.add(box(0.25, 0.32, 0.035, 0.03), mat, 0, -0.45, 0, pan), ink = k.paint(s < 0 ? '#8fa2cc' : k.hue);
      [0.09, 0.045, 0, -0.045, -0.09].forEach((y, i) => k.add(box([0.17, 0.13, 0.17, 0.15, 0.09][s < 0 ? i : 4 - i], 0.018, 0.01, 0.004), ink, 0, y, 0.021, page));
      const halo = k.add(new T.TorusGeometry(0.2, 0.009, 10, 60), k.light(k.hue, 2.2), 0, -0.45, 0, pan); halo.castShadow = false;
      return { s, pan, mat, page, halo };
    });
    const sh = new T.Shape(); sh.moveTo(0, 0.2); sh.bezierCurveTo(0.06, 0.16, 0.12, 0.14, 0.18, 0.14); sh.bezierCurveTo(0.19, -0.02, 0.13, -0.15, 0, -0.22); sh.bezierCurveTo(-0.13, -0.15, -0.19, -0.02, -0.18, 0.14); sh.bezierCurveTo(-0.12, 0.14, -0.06, 0.16, 0, 0.2);
    const shield = k.group(0, -0.34, 0.2); k.add(new T.ExtrudeGeometry(sh, { depth: 0.04, bevelSize: 0.018, bevelThickness: 0.02, bevelSegments: 5, curveSegments: 20 }), k.tint, 0, 0, 0, shield);
    const tick = k.group(0, -0.01, 0.075, shield), a = k.add(capsule(0.018, 0.07), k.shell, -0.043, -0.022, 0, tick), b = k.add(capsule(0.018, 0.15), k.shell, 0.03, 0.012, 0, tick); a.rotation.z = 0.8; b.rotation.z = -0.62;
    return t => {
      const u = t % 10, lean = (smooth(0.4, 1.6, u) - smooth(4.6, 5.2, u)) - (smooth(5.4, 6.6, u) - smooth(9.4, 10, u)), tilt = lean * 0.24 + Math.sin(t * 2.6) * 0.018;
      beam.rotation.z = tilt;
      sides.forEach(s => {
        const win = clamp(-s.s * lean); s.pan.position.set(Math.cos(tilt) * 0.6 * s.s, top + Math.sin(tilt) * 0.6 * s.s, 0); s.pan.rotation.z = Math.sin(t * 2.6 + 1) * 0.03;
        s.mat.emissiveIntensity = win * 0.35; s.page.rotation.y = win * Math.sin(t * 1.5) * 0.4; s.page.position.y = -0.45 + win * 0.02; s.halo.scale.setScalar(0.001 + win * (1 + 0.04 * Math.sin(t * 5))); s.halo.rotation.set(Math.PI / 2, 0, 0); s.halo.position.y = -0.55 + 0.42 * ((t * 0.5) % 1) * win;
      });
      shield.rotation.y = Math.sin(t * 0.9) * 0.3;
    };
  },

  // Noise settles, step by step, into a dancer, who moves and then dissolves again.
  diffusion(k) {
    k.plinth();
    const N = 2100, rnd = dice(11), fine = new T.IcosahedronGeometry(0.0182, 1), plain = new T.IcosahedronGeometry(0.0194, 0), beads = new T.InstancedMesh(plain, k.paint('#fff', { roughness: 0.3 }), N), m = new T.Matrix4(), c = new T.Color(), white = new T.Color('#fff'), deep = new T.Color('#5a49d6');
    beads.castShadow = true; beads.frustumCulled = false; k.root.add(beads);
    // Bones as [from, to, radius at each end, share of the beads].
    const bones = [['hip', 'chest', 0.105, 0.135, 24], ['chest', 'neck', 0.12, 0.05, 8], ['neck', 'head', 0.055, 0.06, 3], ['head', 'crown', 0.105, 0.1, 13], ['hipL', 'kneeL', 0.082, 0.058, 11], ['kneeL', 'footL', 0.056, 0.036, 9], ['hipR', 'kneeR', 0.082, 0.058, 11], ['kneeR', 'footR', 0.056, 0.036, 9], ['armL', 'elbowL', 0.046, 0.038, 6], ['elbowL', 'handL', 0.037, 0.028, 6], ['armR', 'elbowR', 0.046, 0.038, 6], ['elbowR', 'handR', 0.037, 0.028, 6]];
    const total = bones.reduce((s, b) => s + b[4], 0), dots = [];
    bones.forEach((b, q) => { const n = q === bones.length - 1 ? N - dots.length : Math.round(N * b[4] / total); for (let i = 0; i < n; i++) { const a = rnd() * TAU, z = rnd() * 2 - 1, r = Math.cbrt(rnd()) * 0.98, s = Math.sqrt(1 - z * z); dots.push({ b: q, u: (i + 0.5) / n, a: i * 2.39996, wait: rnd(), n: [Math.cos(a) * s * r, z * r * 0.86 + 0.05, Math.sin(a) * s * r], f: rnd() * TAU }); } });
    function pose(t) {
      const b = t * 2.4, s = Math.sin(b), s2 = Math.sin(b * 2), hop = Math.abs(Math.sin(b)) * 0.05, hip = v3(s * 0.07, 0.02 + hop - 0.05, 0), chest = v3(-s * 0.05, 0.33 + hop, 0.02 + s2 * 0.02), j = { hip, chest };
      j.neck = chest.clone().add(v3(s * 0.02, 0.13, 0)); j.head = j.neck.clone().add(v3(s * 0.04, 0.1, 0.01)); j.crown = j.head.clone().add(v3(s * 0.02, 0.06, 0));
      [['L', -1], ['R', 1]].forEach(([n, d]) => {
        const lift = Math.max(0, d * s); j['hip' + n] = hip.clone().add(v3(d * 0.085, -0.03, 0)); j['foot' + n] = v3(d * (0.2 + 0.07 * lift), FLOOR + 0.05 + lift * 0.2, 0.05 - lift * 0.12); j['knee' + n] = joint(j['hip' + n], j['foot' + n], 0.37, v3(d * 0.5, 0, 1));
        j['arm' + n] = chest.clone().add(v3(d * 0.155, 0.07, 0)); const g = 0.75 + d * s * 0.95; j['hand' + n] = j['arm' + n].clone().add(v3(d * Math.cos(g) * 0.42, Math.sin(g) * 0.42, 0.1 * s2 + 0.08)); j['elbow' + n] = joint(j['arm' + n], j['hand' + n], 0.24, v3(d * 0.2, -1, -0.2));
      });
      return bones.map(q => { const a = j[q[0]], d = j[q[1]].clone().sub(a), l = d.length(); d.multiplyScalar(1 / l); const x = Math.abs(d.y) < 0.9 ? v3(0, 1, 0).cross(d).normalize() : v3(1, 0, 0).cross(d).normalize(); return { a, d, l, x, y: d.clone().cross(x), r0: q[2], r1: q[3] }; });
    }
    let last = -1;
    return t => {
      beads.geometry = k.fine ? fine : plain; // small beads need few triangles
      const u = t % 13, made = u < 9.8 ? smooth(0.6, 4.6, u) : 1 - smooth(9.8, 12.2, u), at = pose(t), tint = Math.abs(made - last) > 0.002; last = made;
      dots.forEach((d, i) => {
        const b = at[d.b], cap = d.u < 0.12 ? Math.sqrt(1 - Math.pow(1 - d.u / 0.12, 2)) : d.u > 0.88 ? Math.sqrt(1 - Math.pow((d.u - 0.88) / 0.12, 2)) : 1, r = (b.r0 + (b.r1 - b.r0) * d.u) * cap, e = r * Math.cos(d.a), f = r * Math.sin(d.a);
        // Rounded ends reach a little past the joint.
        const l = b.l * d.u + (d.u < 0.12 ? -(1 - cap) * b.r0 * 0.6 : d.u > 0.88 ? (1 - cap) * b.r1 * 0.6 : 0);
        const x = b.a.x + b.d.x * l + b.x.x * e + b.y.x * f, y = b.a.y + b.d.y * l + b.x.y * e + b.y.y * f, z = b.a.z + b.d.z * l + b.x.z * e + b.y.z * f;
        const w = smooth(d.wait * 0.45, 0.55 + d.wait * 0.45, made), o = 1 - w, j = o * 0.05, q = 0.75 + 0.25 * w;
        const nx = d.n[0] + Math.sin(t * 1.7 + d.f) * j, ny = d.n[1] + Math.sin(t * 2.1 + d.f * 2) * j, nz = d.n[2] + Math.cos(t * 1.9 + d.f) * j;
        m.makeScale(q, q, q); m.setPosition(x * w + nx * o, y * w + ny * o, z * w + nz * o); beads.setMatrixAt(i, m);
        if (tint) beads.setColorAt(i, c.copy(deep).lerp(k.hue, clamp(w * 1.6 + d.wait * 0.3)).lerp(white, clamp(w * 1.5 - 0.8) * (0.12 + 0.3 * d.u)));
      });
      beads.instanceMatrix.needsUpdate = true; if (tint) beads.instanceColor.needsUpdate = true;
    };
  },

  // An eye studies a table of solids and marks the one it is reasoning about.
  vision(k) {
    k.plinth();
    const things = [[new T.BoxGeometry(0.27, 0.27, 0.27), k.tint, -0.42, 0.135, 0.12, 0.27], [new T.SphereGeometry(0.165, 40, 28), k.paint('#63d8ea'), 0.02, 0.165, 0.42, 0.33], [new T.ConeGeometry(0.17, 0.38, 48), k.paint('#ffd166'), 0.45, 0.19, 0.08, 0.38], [new T.TorusGeometry(0.13, 0.055, 20, 48), k.shell, -0.02, 0.185, -0.22, 0.37], [new T.CylinderGeometry(0.1, 0.1, 0.24, 40), k.paint('#5fe3b0'), -0.4, 0.12, -0.42, 0.24], [new T.IcosahedronGeometry(0.15), k.paint('#a898ff', { flatShading: true }), 0.42, 0.13, -0.4, 0.29]].map(([g, m, x, y, z, s]) => ({ mesh: k.add(g, m, x, FLOOR + y, z), s, at: v3(x, FLOOR + y, z), y }));
    things[0].mesh.rotation.y = 0.5;
    const eye = k.group(0, 0.36, -0.3), ball = k.add(new T.SphereGeometry(0.25, 48, 32), k.paint('#f8faff', { roughness: 0.12 }), 0, 0, 0, eye);
    k.add(new T.SphereGeometry(0.2525, 48, 16, 0, TAU, 0, 0.56), k.tint, 0, 0, 0, eye).rotation.x = Math.PI / 2; k.add(new T.SphereGeometry(0.2555, 40, 12, 0, TAU, 0, 0.3), k.dark, 0, 0, 0, eye).rotation.x = Math.PI / 2;
    k.add(new T.SphereGeometry(0.026, 14, 10), k.light('#fff', 2), 0.055, 0.075, 0.235, eye); const orbit = k.add(new T.TorusGeometry(0.34, 0.008, 8, 90), k.glow, 0, 0.36, -0.3); orbit.castShadow = false; ball.castShadow = true;
    const beam = k.add(new T.CylinderGeometry(0.035, 0.2, 1, 40, 1, true), new T.MeshBasicMaterial({ color: k.hue, transparent: true, opacity: 0.24, side: T.DoubleSide, depthWrite: false })); beam.receiveShadow = false;
    const frame = k.group(), corner = k.ink, bar = new T.CylinderGeometry(0.0085, 0.0085, 1, 8);
    [-1, 1].forEach(x => [-1, 1].forEach(y => [-1, 1].forEach(z => { const o = v3(x, y, z).multiplyScalar(0.5); [v3(-x, 0, 0), v3(0, -y, 0), v3(0, 0, -z)].forEach(d => { const b = k.add(bar, corner, 0, 0, 0, frame); rod(b, o, o.clone().addScaledVector(d, 0.27)); b.castShadow = false; }); })));
    const order = [0, 2, 1, 5, 3, 4], look = v3(), to = v3();
    return t => {
      const L = 2.4, n = Math.floor(t / L), u = t % L, a = things[order[n % 6]], b = things[order[(n + 1) % 6]], w = smooth(1.75, 2.35, u);
      look.lerpVectors(a.at, b.at, w); eye.position.y = 0.36 + Math.sin(t * 1.4) * 0.025; eye.lookAt(to.copy(look).add(v3(0, 0.5, 0.75)).applyMatrix4(k.root.matrixWorld)); orbit.position.y = eye.position.y; orbit.rotation.set(1.35 + Math.sin(t * 0.7) * 0.2, t * 0.4, 0);
      rod(beam, look, eye.position); beam.scale.x = beam.scale.z = 1;
      const s = (a.s + (b.s - a.s) * w) * 1.28 * (1 + 0.35 * Math.sin(Math.PI * w)); frame.position.copy(look); frame.scale.setScalar(s); frame.rotation.y = 0.5;
      things.forEach(q => { const on = (q === a ? 1 - w : q === b ? w : 0); q.mesh.position.y = q.at.y + on * 0.035; if (q !== things[0]) q.mesh.rotation.y = t * 0.3 * (q === things[3] || q === things[5] ? 1 : 0); });
    };
  },

  // A small city runs through its day. Behind it, a measured past splits into futures.
  city(k) {
    k.plinth();
    const rnd = dice(5), glass = picture(64, 128, (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); for (let y = 0; y < 12; y++) for (let x = 0; x < 5; x++) if (rnd() > 0.3) { g.fillStyle = rnd() > 0.25 ? '#ffd58a' : '#bfe0ff'; g.fillRect(5 + x * 11.6, 6 + y * 10.2, 7, 5.5); } });
    const wall = ['#eef2fb', '#c9d6f2', k.hue.clone().lerp(new T.Color('#fff'), 0.35)].map(c => k.paint(c, { emissive: '#fff', emissiveMap: glass, emissiveIntensity: 0, roughness: 0.45 })), roof = k.paint('#dbe4f7'), lawn = k.paint('#4fae7d', { roughness: 0.8 }), road = 0.2, half = 0.7;
    const blocks = [];
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const x = i * road, z = j * road + 0.06, d = Math.hypot(x, z); if (d > half || (i > 0 && j < -1)) continue;
      if ((i === -2 && j === 1) || (i === 1 && j === 2)) { k.add(new T.CylinderGeometry(0.068, 0.068, 0.012, 24), lawn, x, FLOOR + 0.006, z); [[-0.03, 0.02], [0.028, 0.028], [0.0, -0.034]].forEach(([p, q]) => k.add(new T.IcosahedronGeometry(0.027, 1), lawn, x + p, FLOOR + 0.045, z + q)); continue; }
      const h = 0.1 + Math.pow(Math.max(0, 1 - d / 0.85), 1.4) * 0.52 * (0.55 + rnd() * 0.8), w = 0.115 + rnd() * 0.025, m = k.add(new T.BoxGeometry(w, h, w), wall[Math.floor(rnd() * 3)], x, FLOOR + h / 2, z); k.add(new T.BoxGeometry(w * 0.55, 0.02, w * 0.55), roof, 0, h / 2 + 0.01, 0, m); blocks.push({ m, h, w: rnd() });
    }
    // A hill with a tower stands at the edge of town.
    const hill = k.add(new T.SphereGeometry(0.27, 32, 16, 0, TAU, 0, Math.PI / 2), lawn, 0.42, FLOOR, -0.42); hill.scale.y = 0.62;
    k.add(new T.CylinderGeometry(0.012, 0.022, 0.24, 14), k.shell, 0.42, FLOOR + 0.28, -0.42); k.add(new T.CylinderGeometry(0.04, 0.026, 0.045, 24), k.shell, 0.42, FLOOR + 0.39, -0.42); k.add(new T.CylinderGeometry(0.003, 0.008, 0.16, 8), k.glow, 0.42, FLOOR + 0.49, -0.42);
    const CARS = 34, cars = new T.InstancedMesh(new T.BoxGeometry(0.032, 0.016, 0.016), k.light('#ffb52e', 1.3), CARS), m4 = new T.Matrix4(), q0 = new T.Quaternion(), q1 = new T.Quaternion().setFromAxisAngle(UP, Math.PI / 2), one = v3(1, 1, 1), lanes = [];
    for (let i = 0; i < CARS; i++) lanes.push({ x: i % 2, line: (Math.floor(rnd() * 6) - 2.5) * road, way: rnd() > 0.5 ? 1 : -1, off: rnd() * 2, v: 0.09 + rnd() * 0.08 });
    k.root.add(cars);
    const sun = k.add(new T.SphereGeometry(0.06, 24, 18), k.light('#ffc04a', 1.4)), moon = k.add(new T.SphereGeometry(0.045, 24, 18), k.light('#9db2de', 1)); sun.castShadow = moon.castShadow = false;
    // The chart: one past, eleven futures that drift apart.
    const past = [], z = -0.72, wob = x => 0.1 * Math.sin(x * 6.1) + 0.05 * Math.sin(x * 13 + 1); for (let i = 0; i <= 30; i++) { const x = -0.85 + i / 30 * 0.75; past.push(v3(x, 0.22 + wob(x), z)); }
    const tube = (pts, r, mat) => { const m = k.add(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 60, r, 8), mat); m.castShadow = false; m.receiveShadow = false; return m; };
    tube(past, 0.011, k.ink); const now = past[30], knot = k.add(new T.SphereGeometry(0.03, 20, 14), k.ink, now.x, now.y, now.z); knot.castShadow = false;
    const futures = []; for (let i = 0; i < 11; i++) { const s = (i - 5) / 5, pts = []; for (let j = 0; j <= 20; j++) { const u = j / 20; pts.push(v3(now.x + u * 0.95, now.y + u * 0.14 + s * 0.36 * Math.pow(u, 1.25) + 0.035 * Math.sin(u * 9 + i * 1.7) * u, z)); } futures.push(tube(pts, i === 5 ? 0.01 : 0.0055, k.light(k.hue, i === 5 ? 2 : 1.1 - Math.abs(s) * 0.7))); }
    const count = futures[0].geometry.index.count;
    return t => {
      const day = t * 0.35, up = Math.sin(day), dark = 1 - smooth(-0.15, 0.35, up);
      wall.forEach(w => { w.emissiveIntensity = dark * 1.1; w.color.setScalar(1).lerp(k.hue, w === wall[2] ? 0.4 : 0.03).multiplyScalar(1 - dark * 0.5); });
      sun.position.set(-Math.cos(day) * 0.88, FLOOR + 0.1 + up * 0.95, 0.25); sun.visible = up > -0.05; moon.position.set(Math.cos(day) * 0.88, FLOOR + 0.1 - up * 0.95, 0.25); moon.visible = up < 0.05;
      lanes.forEach((c, i) => { const u = ((c.off + t * c.v) % 1.36 - 0.68) * c.way, x = c.x ? u : c.line + c.way * 0.018, y = c.x ? c.line + 0.06 - c.way * 0.018 : u, ok = Math.hypot(x, y) < 0.76 && !(x > 0.16 && y < -0.2); m4.compose(tmp.set(x, ok ? FLOOR + 0.012 : -9, y), c.x ? q0 : q1, one); cars.setMatrixAt(i, m4); }); cars.instanceMatrix.needsUpdate = true;
      const u = t % 9, grow = smooth(0.3, 3.4, u) * (1 - smooth(8.2, 8.9, u)); futures.forEach((f, i) => { f.geometry.setDrawRange(0, Math.floor(count * clamp(grow * (1 + 0.12 * Math.sin(i * 2.3))) / 6) * 6); }); knot.scale.setScalar(1 + 0.18 * Math.sin(t * 4));
    };
  },

  // For a cluster that has no scene of its own yet.
  gem(k) {
    const a = k.add(new T.IcosahedronGeometry(0.42), k.paint(k.hue, { flatShading: true, roughness: 0.2 })), b = new T.LineSegments(new T.EdgesGeometry(new T.IcosahedronGeometry(0.72)), new T.LineBasicMaterial({ color: k.hue })); k.root.add(b);
    return t => { a.rotation.set(t * 0.3, t * 0.4, 0); b.rotation.set(-t * 0.2, t * 0.25, 0); };
  }
};

/*
 * create(cell, big): one drawing surface split into small squares of `cell` pixels for
 * the overview and one square of `big` pixels for the open cluster.
 */
// One drawing call for all stars, one for all lines, one per scene. Colours are premultiplied.
const QUAD = `#version 300 es
precision highp float; uniform vec2 view; const vec2 q[4] = vec2[](vec2(-1,-1), vec2(1,-1), vec2(-1,1), vec2(1,1));
vec4 at(vec2 p) { return vec4(p.x / view.x * 2. - 1., 1. - p.y / view.y * 2., 0, 1); }
`;
const STAR = [QUAD + `layout(location=0) in vec4 a; layout(location=1) in vec4 b; layout(location=2) in vec4 c; layout(location=3) in vec4 d;
out vec2 p; flat out vec4 A, B, C, D;
void main() { p = q[gl_VertexID] * (max(max(c.w, a.w), a.z * 2.6) + 1.); A = a; B = b; C = c; D = d; gl_Position = at(a.xy + p); }`, `#version 300 es
precision highp float; in vec2 p; flat in vec4 A, B, C, D; uniform float ratio; out vec4 o;
void put(vec3 c, float a) { o = vec4(c * a, a) + o * (1. - a); }
float edge(float v) { return clamp(v * ratio + .5, 0., 1.); }
void main() {
  float l = length(p), t = l / C.w, r = A.z; o = vec4(0);
  float g = t < .18 ? mix(1., .533, t / .18) : t < .5 ? mix(.533, .133, (t - .18) / .32) : max(0., .133 * (1. - t) / .5);
  put(C.rgb, g * D.x); put(B.rgb, B.a * edge(r - l)); put(vec3(1), B.a * D.z * edge(r * .5 - l));
  put(B.rgb, B.a * D.y * edge(.55 - abs(l - r * 2.3)));
  if (A.w > 0.) { vec2 s = abs(p); if (s.y > s.x) s = s.yx; float w = r * .42; put(B.rgb, B.a * edge(-dot(s - vec2(A.w, 0), normalize(vec2(w, A.w - w))))); }
}`];
const LINE = [QUAD + `layout(location=0) in vec4 a; layout(location=1) in vec4 b; uniform float wide; out float s; flat out vec4 C;
void main() { vec2 k = q[gl_VertexID], d = normalize(a.zw - a.xy + 1e-4); s = k.y * (wide * .5 + 1.); C = b; gl_Position = at(mix(a.xy, a.zw, k.x * .5 + .5) + vec2(-d.y, d.x) * s); }`, `#version 300 es
precision highp float; in float s; flat in vec4 C; uniform float ratio, wide; out vec4 o;
void main() { float a = C.a * clamp((wide * .5 - abs(s)) * ratio + .5, 0., 1.); o = vec4(C.rgb * a, a); }`];
const SCENE = [QUAD + `uniform vec4 spot, part; out vec2 u, e;
void main() { vec2 k = q[gl_VertexID]; e = k; u = part.xy + part.zw * (k * vec2(.5, -.5) + .5); gl_Position = at(spot.xy + k * spot.z); }`, `#version 300 es
precision highp float; in vec2 u, e; uniform sampler2D map; uniform vec4 spot; out vec4 o;
void main() {
  // A soft shadow under the stage, then the scene over it.
  float t = length((e - vec2(0, .74)) / vec2(1.04, .312)), g = .34 * (t < .18 ? mix(1., .533, t / .18) : t < .5 ? mix(.533, .133, (t - .18) / .32) : max(0., .133 * (1. - t) / .5));
  vec4 c = texture(map, u); o = (c + vec4(vec3(.29, .384, .627) * g, g) * (1. - c.a)) * spot.w;
}`];

export function create(names, colors, cell, big, changed) {
  const cols = Math.max(1, Math.min(names.length, Math.max(4, Math.floor(big / cell)))), rows = Math.ceil(names.length / cols);
  const gl = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' }), g = gl.getContext();
  gl.setPixelRatio(1); gl.setClearColor(0, 0); gl.autoClear = false;
  gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = 1.02; gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap;
  const light = () => { const pm = new T.PMREMGenerator(gl), e = pm.fromScene(new T.RoomEnvironment(), 0.04).texture; pm.dispose(); return e; };
  let env = light();
  const camera = new T.PerspectiveCamera(24, 1, 1, 12), made = [];
  camera.position.set(0, 1.0, 5.3); camera.lookAt(0, -0.08, 0);
  const atlasW = Math.max(cols * cell, big), atlasH = rows * cell + big;
  let W = 1, H = 1, ratio = 1, lost = false, line = Promise.resolve();

  let kit = null; // programs, buffers and the texture that keeps the posed scenes
  function setup() {
    const program = pair => {
      const p = g.createProgram(); [g.VERTEX_SHADER, g.FRAGMENT_SHADER].forEach((kind, i) => { const s = g.createShader(kind); g.shaderSource(s, pair[i]); g.compileShader(s); g.attachShader(p, s); });
      g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p));
      const u = {}; ['view', 'ratio', 'wide', 'spot', 'part', 'map'].forEach(n => { u[n] = g.getUniformLocation(p, n); }); return { p, u };
    };
    const flock = vecs => {
      const vao = g.createVertexArray(), buf = g.createBuffer(); g.bindVertexArray(vao); g.bindBuffer(g.ARRAY_BUFFER, buf);
      for (let i = 0; i < vecs; i++) { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, 4, g.FLOAT, false, vecs * 16, i * 16); g.vertexAttribDivisor(i, 1); }
      return { vao, buf, vecs, data: new Float32Array(0) };
    };
    const tex = g.createTexture(); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, tex);
    g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA8, atlasW, atlasH);
    [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]].forEach(q => g.texParameteri(g.TEXTURE_2D, q[0], q[1]));
    kit = { star: program(STAR), line: program(LINE), scene: program(SCENE), stars: flock(4), lines: flock(2), none: g.createVertexArray(), tex };
    g.bindVertexArray(null); gl.resetState();
  }
  setup();
  // Each scene is built and its shaders compiled in turn, away from the drawing of frames.
  names.forEach((name, i) => {
    line = line.then(() => new Promise(go => setTimeout(go, 30))).then(() => {
      const k = makeKit(colors[i], env), tick = (scenes[name] || scenes.gem)(k); tick(0);
      return gl.compileAsync(k.scene, camera).then(() => { made[i] = { k, tick, n: 0 }; changed(); });
    }).catch(e => console.warn('Scene ' + name + ' left out:', e));
  });
  gl.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; changed(); });
  gl.domElement.addEventListener('webglcontextrestored', () => {
    // Phones drop the graphics of a page in the background: the light is made again, too.
    setup(); env = light(); made.forEach(s => { s.k.scene.environment = env; s.n = 0; }); lost = false; changed();
  });

  function place(i, large) { return large ? [0, rows * cell, big] : [i % cols * cell, Math.floor(i / cols) * cell, cell]; }
  function send(f, count, fill) {
    const size = f.vecs * 4; if (f.data.length < count * size) f.data = new Float32Array(count * size * 2);
    fill(f.data); g.bindVertexArray(f.vao); g.bindBuffer(g.ARRAY_BUFFER, f.buf); g.bufferData(g.ARRAY_BUFFER, f.data.subarray(0, count * size), g.DYNAMIC_DRAW);
    g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, count);
  }
  function use(q) { g.useProgram(q.p); g.uniform2f(q.u.view, W, H); g.uniform1f(q.u.ratio, ratio); }
  function stars(list) {
    if (!list.length) return;
    use(kit.star);
    send(kit.stars, list.length, d => list.forEach((s, i) => { d.set([s.x, s.y, s.r, s.ray, s.c[0], s.c[1], s.c[2], s.a, s.g[0], s.g[1], s.g[2], s.gr, s.ga, s.ring, s.core, 0], i * 16); }));
  }
  return {
    canvas: gl.domElement, info: gl.info,
    get lost() { return lost; },
    ready: i => !!made[i],
    size(w, h, d) { W = w; H = h; ratio = d; gl.setSize(Math.max(big, Math.round(w * d)), Math.max(big, Math.round(h * d)), false); fit(); },
    // Pose scene i at time t, turned by yaw and pitch, and keep the picture in the texture.
    draw(i, t, yaw, pitch, large) {
      const s = made[i], [x, y, n] = place(i, large);
      s.k.fine = large; s.k.root.rotation.set(pitch, yaw, 0, 'XYZ'); s.k.root.updateMatrixWorld(); s.tick(t);
      // Shadows move little between two poses, so every second one is enough.
      s.k.sun.shadow.needsUpdate = s.n++ % 2 === 0;
      gl.setScissorTest(true); gl.setViewport(0, 0, n, n); gl.setScissor(0, 0, n, n); gl.clear(); gl.render(s.k.scene, camera);
      gl.state.activeTexture(g.TEXTURE0); gl.state.bindTexture(g.TEXTURE_2D, kit.tex); g.copyTexSubImage2D(g.TEXTURE_2D, 0, x, y, 0, 0, n, n);
    },
    // Draw the whole moving layer: lines, stars behind, scenes, stars in front.
    compose(wires, wide, behind, seats, front) {
      const cw = gl.domElement.width, ch = gl.domElement.height, pw = Math.round(W * ratio), ph = Math.round(H * ratio);
      g.bindFramebuffer(g.FRAMEBUFFER, null); [g.SCISSOR_TEST, g.DEPTH_TEST, g.STENCIL_TEST, g.CULL_FACE, g.POLYGON_OFFSET_FILL].forEach(q => g.disable(q));
      g.colorMask(true, true, true, true); g.depthMask(true); g.clearColor(0, 0, 0, 0); g.viewport(0, 0, cw, ch); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      g.viewport(0, ch - ph, pw, ph); g.enable(g.BLEND); g.blendEquation(g.FUNC_ADD); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      if (wires.length) { use(kit.line); g.uniform1f(kit.line.u.wide, wide); send(kit.lines, wires.length, d => wires.forEach((w, i) => { d.set([w[0], w[1], w[2], w[3], w[4][0], w[4][1], w[4][2], w[5]], i * 8); })); }
      stars(behind);
      if (seats.length) {
        use(kit.scene); g.bindVertexArray(kit.none); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, kit.tex); g.uniform1i(kit.scene.u.map, 0);
        seats.forEach(q => { const [x, y, n] = place(q.i, q.large); g.uniform4f(kit.scene.u.spot, q.x, q.y, q.size / 2, q.on); g.uniform4f(kit.scene.u.part, (x + 0.5) / atlasW, (y + 0.5) / atlasH, (n - 1) / atlasW, (n - 1) / atlasH); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); });
      }
      stars(front);
      g.bindVertexArray(null); gl.resetState();
    }
  };
  // The canvas can be larger than the stage, because a big scene is posed in its corner.
  function fit() { const c = gl.domElement; c.style.width = c.width / ratio + 'px'; c.style.height = c.height / ratio + 'px'; }
}
