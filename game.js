// Charge Ball — 2-player co-op room-scale AR prototype (three.js + WebXR)
import * as THREE from 'three';
import { GLTFLoader } from './lib/GLTFLoader.js';

// ---------- tuning ----------
const CFG = {
  roundTime: 180,      // seconds per round
  g: -5.5,             // gravity (lighter than real, easier to catch)
  ballR: 0.09,
  catchR: 0.3,         // XR hand catch radius
  deskCatchR: 0.65,    // desktop player auto-catch radius
  botCatchR: 0.85,
  holdWarn: 3, holdMax: 5,   // seconds holding/parking ball before combo is lost
  maxCharge: 5,
  areaR: 2.2,          // target spawn radius around the play-area centre
  maxTargets: 6,
  throwBoost: 1.35, maxSpeed: 12,
  assist: 0.55,        // aim-assist blend toward partner (0 = off)
};
const COL = { A: 0x3ee8ff, B: 0xff5fa8, C: 0x7dff6a, D: 0xb08bff, BOT: 0xffc94a };
const GUEST_IDS = ['B', 'C', 'D']; // up to 4 players: host A + 3 guests
const CHARGE_COL = [0x6aa8ff, 0x3ee8ff, 0x4dffa0, 0xd6ff4a, 0xffb13d, 0xff4fd8];
const LVL_COL = [0, 0x58a6ff, 0xb46bff, 0xff4a5e];

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const statusEl = $('status'), hudEl = $('hud');
const setStatus = t => statusEl.textContent = t;

// ---------- three setup ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 60);
camera.position.set(0, 1.6, 1.5);
scene.add(camera);
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(2, 5, 3); scene.add(sun);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// world = shared game frame (calibrated origin = centre of play area, floor at y=0)
const world = new THREE.Group(); scene.add(world);

// desktop-only environment
const deskEnv = new THREE.Group(); scene.add(deskEnv);
{
  const grid = new THREE.GridHelper(12, 24, 0x2c5a80, 0x173450); deskEnv.add(grid);
  const fl = new THREE.Mesh(new THREE.CircleGeometry(8, 48), new THREE.MeshStandardMaterial({ color: 0x0f2236 }));
  fl.rotation.x = -Math.PI / 2; fl.position.y = -0.01; deskEnv.add(fl);
}
// floor markers (play-area centre + boundary), in game frame
{
  const m = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.17, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.005; world.add(m);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 3), m.material);
  arrow.rotation.x = -Math.PI / 2; arrow.position.set(0, 0.005, -0.26); world.add(arrow);
  const b = new THREE.Mesh(new THREE.RingGeometry(CFG.areaR + 0.5, CFG.areaR + 0.53, 96), new THREE.MeshBasicMaterial({ color: 0x3ee8ff, transparent: true, opacity: 0.25 }));
  b.rotation.x = -Math.PI / 2; b.position.y = 0.005; world.add(b);
}

// ---------- optional GLB models (drop Tripo exports into /models and list them in models.json) ----------
const MODEL_SIZE = { ball: 0.22, crystal: 0.4, dual: 0.45, balloon: 0.45, ring: 0.9, glove: 0.16, bot: 1.7 };
const models = {};
fetch('./models/models.json').then(r => r.ok ? r.json() : {}).then(list => {
  const loader = new GLTFLoader();
  for (const [key, file] of Object.entries(list)) {
    if (!file || key.startsWith('_')) continue;
    loader.load('./models/' + file, gltf => {
      const o = gltf.scene, box = new THREE.Box3().setFromObject(o), size = box.getSize(new THREE.Vector3());
      const s = (MODEL_SIZE[key] || 0.4) / Math.max(size.x, size.y, size.z, 1e-6);
      o.scale.setScalar(s); o.position.copy(box.getCenter(new THREE.Vector3()).multiplyScalar(-s));
      const wrap = new THREE.Group(); wrap.add(o); models[key] = wrap;
      console.log('model loaded', key); onModelLoaded(key);
    }, undefined, e => console.warn('model failed', key, e));
  }
}).catch(() => {});
const useModel = key => models[key] ? models[key].clone(true) : null;

// ---------- audio ----------
let actx = null;
function beep(f, d = 0.12, type = 'sine', vol = 0.18, slide = 0) {
  if (!actx) return;
  const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
  o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, f + slide), t + d);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + d);
}
const SFX = {
  catch: c => beep(440 + c * 90, 0.14, 'triangle'),
  throw: () => beep(300, 0.15, 'sine', 0.12, 300),
  drop: () => beep(160, 0.35, 'sawtooth', 0.12, -100),
  shatter: () => { beep(1200, 0.25, 'square', 0.08, -600); beep(1800, 0.2, 'triangle', 0.1, -900); },
  pop: () => beep(700, 0.08, 'square', 0.15, -500),
  ring: () => { beep(660, 0.15, 'sine'); setTimeout(() => beep(990, 0.2, 'sine'), 90); },
  clink: () => beep(2200, 0.06, 'square', 0.06),
  start: () => [523, 659, 784].forEach((f, i) => setTimeout(() => beep(f, 0.2, 'triangle'), i * 120)),
  end: () => [784, 659, 523, 392].forEach((f, i) => setTimeout(() => beep(f, 0.25, 'triangle'), i * 150)),
};

// ---------- game state ----------
let mode = null;          // 'solo' | 'host' | 'guest'
let view = null;          // 'xr' | 'desk'
let myId = 'A';
let conn = null, peer = null;
const conns = new Map(); // host: guest id -> connection
const isAuth = () => mode !== 'guest';
const guestOn = () => mode === 'host' && [...conns.values()].some(c => c.open);
const isGuestId = id => GUEST_IDS.includes(id);
const botOn = () => isAuth() && !guestOn();

const G = { phase: 'lobby', timeLeft: CFG.roundTime, score: 0, combo: 0, best: 0, endT: -10, nextSpawn: 0, tid: 1, msg: 'Grab the energy ball to start', msgT: 0 };
const ball = { p: new THREE.Vector3(0, 1.2, 0), v: new THREE.Vector3(), state: 'hover', holder: null, hand: 0, lastThrower: null, stillT: 0, warned: false, dropped: false, restT: 0 };
const players = {}; // id -> {head:Vector3, hands:[{p,grip,auto}], kind}
function mkPlayer(id, kind) {
  return players[id] = { id, kind, head: new THREE.Vector3(0, 1.6, 1.5), fwd: new THREE.Vector3(0, 0, -1), hands: [0, 1].map(() => ({ p: new THREE.Vector3(0, 1.2, 1.3), grip: false, auto: false, q: new THREE.Quaternion() })), seen: 0 };
}
const charge = () => Math.min(CFG.maxCharge, G.combo);
const targets = new Map(); // id -> target

// ---------- visuals: ball ----------
const ballObj = new THREE.Group(); world.add(ballObj);
const coreMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: CHARGE_COL[0], emissiveIntensity: 1.2, roughness: 0.3 });
const core = new THREE.Mesh(new THREE.SphereGeometry(CFG.ballR, 24, 16), coreMat); ballObj.add(core);
const glowMat = new THREE.MeshBasicMaterial({ color: CHARGE_COL[0], transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false });
const glow = new THREE.Mesh(new THREE.SphereGeometry(CFG.ballR * 1.9, 20, 12), glowMat); ballObj.add(glow);
const ballLight = new THREE.PointLight(CHARGE_COL[0], 1, 2.5); ballObj.add(ballLight);
let ballShell = null;
const trail = Array.from({ length: 10 }, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(CFG.ballR * 0.6, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })); world.add(m); return m; });
let trailI = 0;

// ---------- visuals: avatars ----------
function mkGlove(color) {
  const m = useModel('glove');
  if (m) return m;
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4, roughness: 0.4 }));
  palm.scale.set(1, 0.6, 1.2); g.add(palm);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.008, 6, 24), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6 }));
  ring.rotation.x = Math.PI / 2; g.add(ring); g.userData.ring = ring;
  return g;
}
function mkAvatar(color, isBot) {
  const g = new THREE.Group();
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.25 }));
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 }));
  visor.position.set(0, 0.02, -0.11); head.add(visor);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.7, 16), new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.35 }));
  const hands = [mkGlove(color), mkGlove(color)];
  g.add(head, body, ...hands);
  g.userData = { head, body, hands };
  world.add(g); g.visible = false;
  return g;
}
const avatars = { BOT: mkAvatar(COL.BOT, true) };
const avatarFor = id => avatars[id] || (avatars[id] = mkAvatar(COL[id] || 0xffffff));
function poseAvatar(av, pl) {
  const { head, body, hands } = av.userData;
  head.position.copy(pl.head);
  head.rotation.set(0, Math.atan2(-pl.fwd.x, -pl.fwd.z), 0);
  body.position.set(pl.head.x, Math.max(0.4, pl.head.y - 0.55), pl.head.z);
  pl.hands.forEach((h, i) => { hands[i].position.copy(h.p); hands[i].quaternion.copy(h.q); hands[i].scale.setScalar(h.grip ? 0.8 : 1); });
}
// local XR gloves (scene space, follow controllers)
const myGloves = [mkGlove(COL.A), mkGlove(COL.A)];
myGloves.forEach(g => { g.visible = false; scene.add(g); });

// ---------- visuals: text ----------
function textCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function mkTextSprite(text, color = '#fff', scale = 0.5) {
  const c = textCanvas(512, 128), x = c.getContext('2d');
  x.font = 'bold 64px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.lineWidth = 10; x.strokeStyle = 'rgba(0,0,0,.6)'; x.strokeText(text, 256, 64); x.fillStyle = color; x.fillText(text, 256, 64);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  s.scale.set(scale, scale / 4, 1); s.renderOrder = 10; return s;
}
const popups = [];
function popup(text, p, color = '#fff') {
  const s = mkTextSprite(text, color, 0.6); s.position.copy(p); world.add(s);
  popups.push({ s, t: 0 });
}
// head-locked HUD panel
const hudC = textCanvas(1024, 256), hudX = hudC.getContext('2d');
const hudTex = new THREE.CanvasTexture(hudC);
const hudMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.16), new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, depthTest: false }));
hudMesh.position.set(0, -0.32, -1.1); hudMesh.rotation.x = -0.25; hudMesh.renderOrder = 20; camera.add(hudMesh);
let hudKey = '';
function drawHud() {
  const t = Math.max(0, Math.ceil(G.timeLeft)), mm = Math.floor(t / 60), ss = String(t % 60).padStart(2, '0');
  const line1 = G.phase === 'play' ? `⏱ ${mm}:${ss}   Score ${G.score}   Combo x${G.combo}   ⚡${charge()}` : `Score ${G.score}   Best ${G.best}`;
  const line2 = G.msg || '';
  const key = line1 + '|' + line2;
  if (key === hudKey) return; hudKey = key;
  hudX.clearRect(0, 0, 1024, 256);
  hudX.fillStyle = 'rgba(6,20,32,.55)'; hudX.beginPath(); hudX.roundRect(8, 8, 1008, 240, 40); hudX.fill();
  hudX.textAlign = 'center'; hudX.fillStyle = '#eaf6ff'; hudX.font = 'bold 64px system-ui, sans-serif'; hudX.fillText(line1, 512, 100);
  hudX.fillStyle = '#ffc94a'; hudX.font = 'bold 54px system-ui, sans-serif'; hudX.fillText(line2, 512, 195);
  hudTex.needsUpdate = true;
  hudEl.textContent = line1 + '\n' + line2;
}
function say(msg, dur = 2.5) { G.msg = msg; G.msgT = dur; if (mode === 'host') send({ t: 'msg', m: msg, d: dur }); }

// ---------- visuals: targets ----------
function mkTargetMesh(t) {
  const g = new THREE.Group();
  if (t.type === 'crystal') {
    const m = useModel('crystal') || new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), new THREE.MeshStandardMaterial({ color: LVL_COL[t.level], emissive: LVL_COL[t.level], emissiveIntensity: 0.6, flatShading: true, transparent: true, opacity: 0.9 }));
    if (!models.crystal) m.scale.y = 1.6;
    g.add(m); g.userData.spin = m;
    for (let i = 0; i < t.level; i++) { // level pips
      const pip = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      pip.position.set((i - (t.level - 1) / 2) * 0.08, 0.36, 0); g.add(pip);
    }
  } else if (t.type === 'dual') {
    const mdl = useModel('dual') || useModel('crystal');
    const halves = [COL.A, 0xffffff].map((c, i) => {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), new THREE.MeshStandardMaterial({ color: 0x9b7bff, emissive: 0x6040ff, emissiveIntensity: 0.4, flatShading: true }));
      m.scale.y = 1.7; m.position.x = i ? 0.1 : -0.1; g.add(m); return m;
    });
    if (mdl) { halves.forEach(h => h.visible = false); g.add(mdl); }
    g.userData.halves = halves; g.userData.spin = g;
    const lbl = mkTextSprite('Team hit!', '#c9b6ff', 0.35); lbl.position.y = 0.42; g.add(lbl);
  } else if (t.type === 'balloon') {
    const col = [0xff5f5f, 0xffd24a, 0x5fff9a, 0xff8ae0][t.id % 4];
    const m = useModel('balloon') || new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), new THREE.MeshStandardMaterial({ color: col, roughness: 0.25, emissive: col, emissiveIntensity: 0.15 }));
    if (!models.balloon) m.scale.set(1, 1.2, 1);
    g.add(m);
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.5), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    str.position.y = -0.45; g.add(str);
  } else if (t.type === 'ring') {
    const m = useModel('ring') || new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.04, 10, 40), new THREE.MeshStandardMaterial({ color: 0xffd34a, emissive: 0xffa400, emissiveIntensity: 0.8 }));
    g.add(m); g.userData.ringMesh = m;
  }
  g.position.copy(t.p); g.rotation.y = t.yaw || 0;
  world.add(g);
  return g;
}
function onModelLoaded(key) {
  if (key === 'ball') { if (ballShell) ballObj.remove(ballShell); ballShell = useModel('ball'); ballObj.add(ballShell); }
  if (key === 'glove') myGloves.forEach((g, i) => { scene.remove(g); myGloves[i] = mkGlove(COL[myId] || COL.A); scene.add(myGloves[i]); });
  for (const t of targets.values()) { world.remove(t.mesh); t.mesh = mkTargetMesh(t); }
}
const shards = [];
function burst(p, color, n = 14) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.TetrahedronGeometry(0.03 + Math.random() * 0.03), new THREE.MeshBasicMaterial({ color, transparent: true }));
    m.position.copy(p); world.add(m);
    shards.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 3, (Math.random() - 0.5) * 3), t: 0 });
  }
}
// fx are triggered by authority and mirrored to guest
function fx(kind, p, text, color) {
  doFx(kind, p, text, color);
  if (mode === 'host') send({ t: 'fx', k: kind, p: p.toArray(), x: text, c: color });
}
function doFx(kind, p, text, color) {
  p = new THREE.Vector3().fromArray(p.toArray ? p.toArray() : p);
  if (kind === 'shatter') { SFX.shatter(); burst(p, color || 0x9be8ff, 18); }
  if (kind === 'pop') { SFX.pop(); burst(p, color || 0xff6060, 10); }
  if (kind === 'ring') { SFX.ring(); burst(p, 0xffd34a, 12); }
  if (kind === 'clink') SFX.clink();
  if (kind === 'drop') SFX.drop();
  if (kind === 'throw') SFX.throw();
  if (kind === 'catch') { SFX.catch(charge()); if (text === myId) haptic(0.6, 60); }
  if (kind === 'start') SFX.start();
  if (kind === 'end') SFX.end();
  if (text && kind !== 'catch') popup(text, p.clone().add(new THREE.Vector3(0, 0.25, 0)), '#' + (color || 0xffffff).toString(16).padStart(6, '0'));
}

// ---------- targets (authority) ----------
function spawnTarget() {
  const r = Math.random();
  const elapsed = CFG.roundTime - G.timeLeft;
  let type = r < 0.33 ? 'balloon' : r < 0.7 ? 'crystal' : r < 0.88 ? 'ring' : 'dual';
  const heads = Object.values(players).map(p => p.head);
  for (let tries = 0; tries < 20; tries++) {
    const a = Math.random() * Math.PI * 2, rad = 0.4 + Math.random() * CFG.areaR;
    const p = new THREE.Vector3(Math.cos(a) * rad, 0.8 + Math.random() * 1.3, Math.sin(a) * rad);
    if (heads.some(h => Math.hypot(h.x - p.x, h.z - p.z) < 0.8)) continue;
    if ([...targets.values()].some(t => t.p.distanceTo(p) < 0.7)) continue;
    const maxLvl = elapsed < 40 ? 1 : elapsed < 90 ? 2 : 3;
    const t = { id: G.tid++, type, level: type === 'crystal' ? 1 + Math.floor(Math.random() * maxLvl) : 1, p, base: p.clone(), yaw: Math.atan2(p.x, p.z) + (Math.random() - 0.5) * 0.8, born: now, hitBy: {}, cool: 0 };
    t.mesh = mkTargetMesh(t); targets.set(t.id, t);
    return;
  }
}
function removeTarget(t) { world.remove(t.mesh); targets.delete(t.id); }
const mult = () => 1 + 0.2 * G.combo;
function addScore(base) { const s = Math.round(base * mult()); G.score += s; return s; }

function checkTargets(p0, p1) {
  for (const t of targets.values()) {
    if (now < t.cool) continue;
    if (t.type === 'ring') {
      const n = new THREE.Vector3(Math.sin(t.yaw), 0, Math.cos(t.yaw));
      const d0 = p0.clone().sub(t.p).dot(n), d1 = p1.clone().sub(t.p).dot(n);
      if (d0 * d1 < 0) {
        const x = p0.clone().lerp(p1, d0 / (d0 - d1));
        if (x.distanceTo(t.p) < 0.37) {
          G.combo++; const s = addScore(150);
          fx('ring', t.p, `Ring +${s}  ⚡+1`, 0xffd34a); removeTarget(t);
        }
      }
      continue;
    }
    const rad = t.type === 'balloon' ? 0.2 : 0.2;
    if (p1.distanceTo(t.p) > rad + CFG.ballR) continue;
    t.cool = now + 0.35;
    if (t.type === 'balloon') { const s = addScore(50); fx('pop', t.p, `+${s}`, 0xff8a8a); removeTarget(t); }
    else if (t.type === 'crystal') {
      if (charge() >= t.level) { const s = addScore(100 * t.level); fx('shatter', t.p, `+${s}`, LVL_COL[t.level]); removeTarget(t); }
      else { bounceOff(t.p); fx('clink', t.p, `Need ⚡${t.level}`, 0xffffff); }
    } else if (t.type === 'dual') {
      const who = ball.lastThrower; t.hitBy[who] = now;
      const others = Object.entries(t.hitBy).filter(([k, v]) => k !== who && now - v < 6);
      if (others.length) { const s = addScore(400); fx('shatter', t.p, `Team smash! +${s}`, 0xb69bff); removeTarget(t); }
      else { bounceOff(t.p); fx('clink', t.p, 'Now your partner hits it!', 0xc9b6ff); }
    }
  }
}
function bounceOff(c) {
  const n = ball.p.clone().sub(c).normalize();
  const vn = ball.v.dot(n); if (vn < 0) ball.v.addScaledVector(n, -2 * vn);
  ball.v.multiplyScalar(0.6);
}

// ---------- ball logic (authority) ----------
function catchBall(pid, hand) {
  const pass = ball.state === 'fly' && !ball.dropped && ball.lastThrower && ball.lastThrower !== pid;
  ball.state = 'held'; ball.holder = pid; ball.hand = hand; ball.v.set(0, 0, 0); ball.stillT = 0; ball.warned = false;
  if (G.phase !== 'play' && now > G.endT + 2.5) startRound();
  if (pass && G.phase === 'play') { G.combo++; G.score += 10 * charge(); }
  fx('catch', ball.p, pid, 0);
  if (pass && G.combo > 1) popup(`Combo x${G.combo}`, ball.p.clone().add(new THREE.Vector3(0, 0.25, 0)), '#' + CHARGE_COL[charge()].toString(16).padStart(6, '0'));
}
function aimAssist(from, v, pid) {
  let pt = null, best = Infinity;
  for (const [k, q] of Object.entries(players)) {
    if (k === pid || (k === 'BOT' && !botOn())) continue;
    const dx = q.head.x - from.x, dz = q.head.z - from.z;
    const a = Math.abs(Math.atan2(v.x * dz - v.z * dx, v.x * dx + v.z * dz));
    if (a < best) { best = a; pt = q; }
  }
  if (!pt || CFG.assist <= 0) return v;
  const tgt = pt.head.clone().add(new THREE.Vector3(0, -0.35, 0));
  const d = tgt.clone().sub(from), dh = Math.hypot(d.x, d.z), vh = Math.hypot(v.x, v.z);
  if (vh < 1 || dh < 0.5) return v;
  const ang = Math.acos(THREE.MathUtils.clamp((d.x * v.x + d.z * v.z) / (dh * vh), -1, 1));
  if (ang > 0.45) return v; // not aimed at partner, leave it (maybe aiming at a target)
  const T = THREE.MathUtils.clamp(dh / vh, 0.35, 1.6);
  const ideal = new THREE.Vector3(d.x / T, (d.y - 0.5 * CFG.g * T * T) / T, d.z / T);
  return v.clone().lerp(ideal, CFG.assist);
}
function throwBall(pid, hand, pos, vel) {
  if (ball.holder !== pid) return;
  ball.p.copy(pos);
  let v = vel.clone();
  if (v.length() < 0.8) { // gentle release = park it in the air
    ball.state = 'hover'; ball.holder = null; ball.lastThrower = pid; ball.v.set(0, 0, 0); ball.dropped = false;
    return;
  }
  v = aimAssist(pos, v, pid);
  if (v.length() > CFG.maxSpeed) v.setLength(CFG.maxSpeed);
  ball.v.copy(v); ball.state = 'fly'; ball.holder = null; ball.lastThrower = pid; ball.dropped = false; ball.stillT = 0;
  fx('throw', pos);
}
function loseCombo(reason) {
  if (G.phase === 'play' && G.combo > 0) say(`${reason} - combo lost`, 2);
  G.combo = 0;
}
function stepBall(dt) {
  if (ball.state === 'held') {
    const pl = players[ball.holder];
    if (pl) ball.p.copy(pl.hands[ball.hand].p);
  }
  if (ball.state === 'held' || ball.state === 'hover') {
    ball.stillT += dt;
    if (G.phase === 'play' && ball.stillT > CFG.holdMax && !ball.warned) { ball.warned = true; loseCombo('Held too long'); }
  }
  if (ball.state === 'fly') {
    const p0 = ball.p.clone();
    ball.v.y += CFG.g * dt; ball.v.multiplyScalar(1 - 0.05 * dt);
    ball.p.addScaledVector(ball.v, dt);
    if (G.phase === 'play') checkTargets(p0, ball.p);
    if (ball.p.y < CFG.ballR) {
      ball.p.y = CFG.ballR;
      if (!ball.dropped) { ball.dropped = true; fx('drop', ball.p); loseCombo('Dropped'); }
      ball.v.y = Math.abs(ball.v.y) * 0.4; ball.v.x *= 0.6; ball.v.z *= 0.6;
      if (ball.v.length() < 0.5) { ball.state = 'rest'; ball.restT = 0; }
    }
    if (Math.hypot(ball.p.x, ball.p.z) > 9 || ball.p.y > 8) { ball.state = 'rest'; ball.restT = 0; ball.p.set(0, CFG.ballR, 0); loseCombo('Ball flew away'); }
  }
  if (ball.state === 'rest') { // lie on floor, then float back up to grab height
    ball.restT += dt;
    if (ball.restT > 0.8) { ball.p.y += dt * 0.9; if (ball.p.y >= 1.1) { ball.p.y = 1.1; ball.state = 'hover'; ball.stillT = 0; ball.warned = false; } }
  }
  if (ball.state === 'pull') { // flying to the hand that pulled it
    const pl = players[ball.pull.pid], h = pl && pl.hands[ball.pull.hand];
    if (!h || !h.grip) { ball.state = 'hover'; ball.stillT = 0; }
    else { const d = h.p.clone().sub(ball.p), L = d.length(); ball.p.addScaledVector(d, Math.min(1, (7 * dt) / Math.max(L, 1e-3))); }
  }
  // catching
  if (ball.state !== 'held' && !(ball.state === 'rest' && ball.restT < 0.8)) {
    for (const pl of Object.values(players)) {
      if (pl.id === 'BOT' && !botOn()) continue;
      if (isGuestId(pl.id) && (!(conns.get(pl.id) || {}).open || !pl.posed || now - pl.seen > 3)) continue;
      for (let i = 0; i < pl.hands.length; i++) {
        const h = pl.hands[i];
        const r = pl.kind === 'bot' ? CFG.botCatchR : pl.kind === 'desk' ? CFG.deskCatchR : CFG.catchR;
        if ((h.grip || h.auto) && h.p.distanceTo(ball.p) < r && !(ball.state === 'fly' && ball.lastThrower === pl.id && now - ball.throwT < 0.4)) {
          if (pl.kind === 'desk' && pl.noCatchUntil > now) continue;
          catchBall(pl.id, i); return;
        }
      }
    }
  }
}

// ---------- round flow ----------
function startRound() {
  for (const t of [...targets.values()]) removeTarget(t);
  Object.assign(G, { phase: 'play', timeLeft: CFG.roundTime, score: 0, combo: 0, nextSpawn: now + 1 });
  fx('start', ball.p); say('Go! Pass to charge the ball', 2.5);
}
function endRound() {
  G.phase = 'end'; G.endT = now; G.best = Math.max(G.best, G.score);
  for (const t of [...targets.values()]) removeTarget(t);
  fx('end', ball.p); say(`Time! Score ${G.score}. Grab the ball to replay`, 6);
  if (ball.state !== 'held') { ball.state = 'hover'; ball.p.set(0, 1.2, 0); ball.v.set(0, 0, 0); }
}
function stepRound(dt) {
  if (G.phase !== 'play') return;
  G.timeLeft -= dt;
  if (G.timeLeft <= 0) return endRound();
  if (now > G.nextSpawn && targets.size < CFG.maxTargets) { spawnTarget(); G.nextSpawn = now + 1.5 + Math.random() * 2; }
  for (const t of [...targets.values()]) {
    if (t.type === 'balloon') t.p.y = t.base.y + Math.sin(now * 1.3 + t.id) * 0.12;
    if (now - t.born > 30) removeTarget(t);
  }
}

// ---------- AI partner ----------
const bot = { home: new THREE.Vector3(0, 0, -1.5), pos: new THREE.Vector3(0, 0, -1.5), throwAt: 0 };
function stepBot(dt) {
  const B = players.BOT; if (!B) return;
  avatars.BOT.visible = botOn();
  if (!botOn()) return;
  const A = players.A;
  const ax = A.head.x, az = A.head.z, al = Math.hypot(ax, az);
  const dir = al > 0.3 ? new THREE.Vector3(ax / al, 0, az / al) : new THREE.Vector3(0, 0, 1);
  bot.home.set(ax - dir.x * 3, 0, az - dir.z * 3);
  let goal = bot.home.clone();
  if (ball.state === 'fly' && ball.lastThrower !== 'BOT') { // move to intercept around chest height
    const v = ball.v, p = ball.p;
    const a = 0.5 * CFG.g, b = v.y, c = p.y - 1.2, disc = b * b - 4 * a * c;
    if (disc > 0) { const T = (-b - Math.sqrt(disc)) / (2 * a); if (T > 0) { const land = new THREE.Vector3(p.x + v.x * T, 0, p.z + v.z * T); if (land.distanceTo(bot.home) < 1.6) goal = land; } }
  } else if ((ball.state === 'hover' || ball.state === 'rest') && G.phase === 'play') {
    const bp = new THREE.Vector3(ball.p.x, 0, ball.p.z);
    if (bp.distanceTo(bot.pos) < bp.distanceTo(new THREE.Vector3(ax, 0, az))) goal = bp;
  }
  const step = goal.sub(bot.pos); const sp = 2.2 * dt;
  if (step.length() > sp) step.setLength(sp);
  bot.pos.add(step);
  B.head.set(bot.pos.x, 1.6, bot.pos.z);
  B.fwd.set(ax - bot.pos.x, 0, az - bot.pos.z).normalize();
  const side = new THREE.Vector3(-B.fwd.z, 0, B.fwd.x);
  B.hands.forEach((h, i) => { h.p.copy(B.head).addScaledVector(B.fwd, 0.35).addScaledVector(side, i ? 0.22 : -0.22); h.p.y = 1.15; h.auto = true; });
  // holding → throw after a beat
  if (ball.holder === 'BOT') {
    if (!bot.throwAt) bot.throwAt = now + 0.7 + Math.random() * 0.6;
    if (now > bot.throwAt) { bot.throwAt = 0; botThrow(B); }
  }
}
function botThrow(B) {
  const from = B.hands[ball.hand].p.clone();
  let aim = null, T = 1.0;
  const list = [...targets.values()];
  const dual = list.find(t => t.type === 'dual' && t.hitBy.A && now - t.hitBy.A < 6);
  const crystal = list.find(t => t.type === 'crystal' && t.level <= charge());
  if (dual) aim = dual.p;
  else if (crystal && G.combo >= 2 && Math.random() < 0.35) aim = crystal.p;
  if (aim) T = THREE.MathUtils.clamp(from.distanceTo(aim) / 5, 0.4, 0.9);
  else { const A = players.A; aim = A.head.clone().add(new THREE.Vector3(0, -0.3, 0)); T = THREE.MathUtils.clamp(from.distanceTo(aim) / 3.5, 0.75, 1.25); }
  const d = aim.clone().sub(from);
  const v = new THREE.Vector3(d.x / T, (d.y - 0.5 * CFG.g * T * T) / T, d.z / T);
  ball.v.copy(v); ball.p.copy(from); ball.state = 'fly'; ball.holder = null; ball.lastThrower = 'BOT'; ball.dropped = false; ball.throwT = now;
  fx('throw', from);
}

// ---------- local input ----------
const me = { hist: [[], []], prevGrip: [false, false], prevA: false, prevB: false };
const keys = {};
addEventListener('keydown', e => keys[e.code] = true);
addEventListener('keyup', e => keys[e.code] = false);
let yaw = 0, pitch = 0, mouseDown = false, mouseT = 0;
renderer.domElement.addEventListener('click', () => { if (view === 'desk' && document.pointerLockElement !== renderer.domElement) renderer.domElement.requestPointerLock?.(); });
addEventListener('mousemove', e => { if (document.pointerLockElement === renderer.domElement) { yaw -= e.movementX * 0.0025; pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0025, -1.4, 1.4); } });
addEventListener('mousedown', e => { if (view === 'desk' && e.button === 0 && document.pointerLockElement === renderer.domElement) { mouseDown = true; mouseT = now; } });
addEventListener('mouseup', e => { if (view === 'desk' && e.button === 0 && mouseDown) { mouseDown = false; deskThrow(); } });

function deskThrow() {
  const pl = players[myId];
  if (ball.holder !== myId) return;
  const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  const power = Math.min(1, (now - mouseT) / 0.8);
  const v = dir.multiplyScalar(3 + power * 6).add(new THREE.Vector3(0, 1.6, 0));
  pl.noCatchUntil = now + 0.5;
  localThrow(0, pl.hands[0].p.clone(), v);
}
function localThrow(hand, pos, vel) {
  if (isAuth()) { throwBall(myId, hand, pos, vel); ball.throwT = now; }
  else { send({ t: 'th', i: hand, p: pos.toArray(), v: vel.toArray() }); predictThrow(pos, vel); }
}
function haptic(v, ms) {
  const s = renderer.xr.getSession(); if (!s) return;
  for (const src of s.inputSources) src.gamepad?.hapticActuators?.[0]?.pulse?.(v, ms);
}

const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), worldInvQ = new THREE.Quaternion();
const grips = [renderer.xr.getControllerGrip(0), renderer.xr.getControllerGrip(1)];
grips.forEach((g, i) => { scene.add(g); g.addEventListener('connected', e => g.userData.src = e.data); g.addEventListener('disconnected', () => g.userData.src = null); });
// pointer rays: point at a floating ball and squeeze to pull it to your hand
const rays = [renderer.xr.getController(0), renderer.xr.getController(1)];
rays.forEach(r => {
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -5)]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.15 }));
  r.add(line); r.userData.line = line; scene.add(r);
});
const canPull = () => ball.state === 'hover' || ball.state === 'rest' || ball.state === 'pull';
function aimingAtBall(r) {
  const o = r.getWorldPosition(new THREE.Vector3());
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(r.getWorldQuaternion(new THREE.Quaternion()));
  const to = world.localToWorld(ball.p.clone()).sub(o);
  return to.length() > 0.35 && dir.angleTo(to) < 0.26; // ~15 degrees
}
function requestPull(pid, hand) {
  if (!isAuth()) return send({ t: 'pl', i: hand });
  if (!canPull() || ball.holder) return;
  ball.state = 'pull'; ball.pull = { pid, hand }; ball.v.set(0, 0, 0);
  fx('throw', ball.p);
}

function toGame(v) { return world.worldToLocal(v.clone()); }
function readLocalInput(dt) {
  const pl = players[myId];
  if (view === 'xr') {
    const cam = renderer.xr.getCamera();
    cam.getWorldPosition(tmpV); pl.head.copy(toGame(tmpV));
    cam.getWorldDirection(tmpV); tmpV.y = 0; tmpV.normalize();
    pl.fwd.copy(tmpV).applyQuaternion(worldInvQ.copy(world.quaternion).invert());
    let pressA = false, pressB = false;
    grips.forEach((g, i) => {
      const src = g.userData.src, gp = src && src.gamepad;
      const hi = src && src.handedness === 'left' ? 0 : 1;
      const h = pl.hands[hi];
      myGloves[i].visible = !!src;
      if (!src) return;
      g.getWorldPosition(tmpV); h.p.copy(toGame(tmpV));
      g.getWorldQuaternion(tmpQ); h.q.copy(worldInvQ.copy(world.quaternion).invert().multiply(tmpQ));
      myGloves[i].position.copy(g.getWorldPosition(new THREE.Vector3())); myGloves[i].quaternion.copy(tmpQ);
      const grip = (!!gp && ((gp.buttons[1]?.value || 0) > 0.5 || (gp.buttons[0]?.value || 0) > 0.5)) || !!pinch.get(src);
      if (grip && !me.prevGrip[hi] && mode !== 'solo' && g.getWorldPosition(new THREE.Vector3()).y < 0.2 && h.p.distanceTo(ball.p) > 0.5) calibrateAt(g);
      h.grip = grip;
      if (myGloves[i].userData.ring) myGloves[i].userData.ring.material.opacity = grip ? 1 : 0.4;
      const ray = rays[i], aim = canPull() && aimingAtBall(ray);
      ray.userData.line.material.opacity = aim ? 0.9 : 0.15;
      ray.userData.line.material.color.setHex(aim ? 0xffd34a : 0xffffff);
      if (grip && !me.prevGrip[hi] && aim && h.p.distanceTo(ball.p) > CFG.catchR) requestPull(myId, hi);
      const hist = me.hist[hi]; hist.push({ t: now, p: h.p.clone() }); while (hist.length > 8) hist.shift();
      if (me.prevGrip[hi] && !grip && ball.holder === myId && ball.hand === hi) {
        const old = hist.find(x => now - x.t < 0.1) || hist[0];
        const v = h.p.clone().sub(old.p).divideScalar(Math.max(0.011, now - old.t)).multiplyScalar(CFG.throwBoost);
        localThrow(hi, h.p.clone(), v);
      }
      me.prevGrip[hi] = grip;
      if (gp?.buttons[4]?.pressed) pressA = { g, hi };
      if (gp?.buttons[5]?.pressed) pressB = true;
    });
    if (pressA && !me.prevA) calibrateAt(pressA.g);
    if (pressB && !me.prevB) { if (mode === 'solo') recentre(); else say('B/Y is off in 2-player mode (it would break calibration)', 3); }
    me.prevA = !!pressA; me.prevB = pressB;
  } else {
    const speed = 2.2 * dt;
    const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), r = new THREE.Vector3(-f.z, 0, f.x);
    if (keys.KeyW) camera.position.addScaledVector(f, speed);
    if (keys.KeyS) camera.position.addScaledVector(f, -speed);
    if (keys.KeyD) camera.position.addScaledVector(r, speed);
    if (keys.KeyA) camera.position.addScaledVector(r, -speed);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    pl.head.copy(camera.position); pl.fwd.copy(f);
    const look = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
    pl.hands[0].p.copy(camera.position).addScaledVector(look, 0.8).add(new THREE.Vector3(0, -0.35, 0)).addScaledVector(r, 0.3);
    pl.hands[1].p.copy(pl.hands[0].p);
    pl.hands[0].auto = true; pl.hands[0].grip = mouseDown;
  }
}
// XR calibration: put a controller on the shared floor mark, pointing at the room's "front", press A / X
// ---------- automatic alignment from the Quest room scan (Space Setup) ----------
// Origin = centre of the scanned floor; forward = toward the door (or window, or furniture).
// Both headsets that scanned the same room get the same frame, with no controllers needed.
let roomAligned = false, alignUntil = 0, nextAlign = 0;
const pinch = new Map();
function polyCentroid(pts) { // area-weighted centroid in xz
  let A = 0, cx = 0, cz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], k = a.x * b.z - b.x * a.z;
    A += k; cx += (a.x + b.x) * k; cz += (a.z + b.z) * k;
  }
  if (Math.abs(A) < 1e-6) { const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(pts.length); return { c, area: 0 }; }
  return { c: new THREE.Vector3(cx / (3 * A), 0, cz / (3 * A)), area: Math.abs(A / 2) };
}
function tryRoomAlign() {
  const frame = renderer.xr.getFrame(), ref = renderer.xr.getReferenceSpace();
  const planes = frame && frame.detectedPlanes;
  if (!planes || planes.size === 0) return false;
  let floor = null; const doors = [], windows = [], furn = [];
  for (const pl of planes) {
    const pose = frame.getPose(pl.planeSpace, ref); if (!pose) continue;
    const m = new THREE.Matrix4().fromArray(pose.transform.matrix);
    const pts = pl.polygon.map(q => new THREE.Vector3(q.x, q.y, q.z).applyMatrix4(m));
    if (pts.length < 3) continue;
    const lbl = (pl.semanticLabel || '').toLowerCase();
    const avg = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(pts.length);
    const size = new THREE.Box3().setFromPoints(pts).getSize(new THREE.Vector3()).length();
    const item = { pts, avg, size, lbl, horiz: pl.orientation === 'horizontal' };
    if (lbl === 'floor' || (!lbl && item.horiz && avg.y < 0.15)) { const pc = polyCentroid(pts); if (!floor || pc.area > floor.area) floor = { ...item, ...pc }; }
    else if (lbl.includes('door')) doors.push(item);
    else if (lbl.includes('window')) windows.push(item);
    else if (lbl && !['wall', 'ceiling', 'floor', 'wall art', 'other'].includes(lbl)) furn.push(item);
  }
  if (!floor) return false;
  const pick = list => list.sort((a, b) => b.size - a.size)[0];
  let toward = null, what = '';
  if (doors.length) { toward = pick(doors).avg; what = 'door'; }
  else if (windows.length) { toward = pick(windows).avg; what = 'window'; }
  else if (furn.length) { toward = furn.reduce((s, f) => s.add(f.avg.clone().multiplyScalar(f.size)), new THREE.Vector3()).divideScalar(furn.reduce((s, f) => s + f.size, 0)); what = 'furniture'; }
  if (!toward) return false;
  const f = toward.clone().sub(floor.c); f.y = 0;
  if (f.length() < 0.3) return false;
  f.normalize();
  world.position.set(floor.c.x, 0, floor.c.z); world.rotation.set(0, Math.atan2(-f.x, -f.z), 0); world.updateMatrixWorld(true);
  roomAligned = true;
  say(`Aligned to room scan (${what}). Arrow points to the ${what}`, 5);
  return true;
}

// Two-point calibration: mark 1 = centre, mark 2 = direction. Much more accurate than controller rotation.
let calibP1 = null, calibT = 0;
function calibrateAt(g) {
  const p = g.getWorldPosition(new THREE.Vector3()); p.y = 0;
  if (!calibP1 || now - calibT > 30) {
    calibP1 = p; calibT = now; haptic(0.5, 80);
    return say('Mark 1 saved. Now touch mark 2 the same way', 8);
  }
  const f = p.clone().sub(calibP1); f.y = 0;
  if (f.length() < 0.5) return say('Mark 2 is too close to mark 1 (need 0.5 m+)', 4);
  f.normalize();
  world.position.set(calibP1.x, 0, calibP1.z); world.rotation.set(0, Math.atan2(-f.x, -f.z), 0); world.updateMatrixWorld(true);
  calibP1 = null; say('Calibrated!', 3); haptic(1, 150);
}
function recentre() { // put centre 1 m in front of you (solo / quick reset)
  const cam = renderer.xr.getCamera(); cam.getWorldPosition(tmpV); const h = tmpV.clone();
  cam.getWorldDirection(tmpV); tmpV.y = 0; tmpV.normalize();
  world.position.set(h.x + tmpV.x * 1.0, 0, h.z + tmpV.z * 1.0); world.rotation.set(0, Math.atan2(-tmpV.x, -tmpV.z), 0); world.updateMatrixWorld(true);
  say('Play area centred in front of you', 2);
}

// ---------- networking (PeerJS: WebRTC peer-to-peer, free public signalling) ----------
const PREFIX = 'scouthouse-cb-';
const qs = new URLSearchParams(location.search);
const PEER_OPTS = qs.get('peerhost') ? { host: qs.get('peerhost'), port: +qs.get('peerport') || 9000, path: '/', secure: false } : {};
function send(m) {
  if (mode === 'host') { for (const c of conns.values()) if (c.open) c.send(m); }
  else if (conn && conn.open) conn.send(m);
}
function hostRoom() {
  const code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random() * 32 | 0]).join('');
  setStatus('Creating room...');
  peer = new Peer(PREFIX + code, PEER_OPTS);
  peer.on('open', () => { $('code').textContent = code; $('codeBox').style.display = 'block'; setStatus('Room ready. Waiting for a partner (you can start now)'); });
  peer.on('connection', c => {
    let id = GUEST_IDS.find(g => !conns.has(g));
    if (!id) { // room looks full: free the slot of someone who has been silent (e.g. reconnecting)
      const stale = [...conns.keys()].filter(g => !players[g] || now - (players[g].seen || 0) > 5).sort((x, y) => (players[x]?.seen || 0) - (players[y]?.seen || 0))[0];
      if (stale) { dropGuest(stale, conns.get(stale)); id = stale; }
    }
    if (!id) { c.on('open', () => { c.send({ t: 'full' }); setTimeout(() => c.close(), 500); }); return; }
    conns.set(id, c); mkPlayer(id, 'xr').seen = now;
    const count = () => `${conns.size + 1} players in room`;
    c.on('open', () => { c.send({ t: 'hi', id }); setStatus('Player joined! ' + count()); say('Player joined! ' + count(), 3); });
    c.on('data', m => onHostData(id, m));
    c.on('close', () => dropGuest(id, c));
  });
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
  peer.on('error', e => setStatus('Connection error: ' + e.type));
}
function dropGuest(id, c) {
  if (conns.get(id) !== c) return;
  conns.delete(id); delete players[id]; if (avatars[id]) avatars[id].visible = false;
  try { c.close(); } catch (e) {}
  if (ball.holder === id || (ball.pull && ball.pull.pid === id)) { ball.state = 'hover'; ball.holder = null; }
  const count = `${conns.size + 1} players in room`;
  say(conns.size ? 'A player left. ' + count : 'Partner left - AI partner is back', 3); setStatus(count);
}
let joinCode = '', rejoinTimer = 0;
function joinRoom(code) {
  joinCode = code;
  setStatus('Connecting...');
  if (!peer || peer.destroyed) {
    peer = new Peer(PEER_OPTS);
    peer.on('open', connectToHost);
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
    peer.on('error', e => {
      if (e.type === 'peer-unavailable' && !players[myId]) return setStatus('Room code not found');
      setStatus('Connection error: ' + e.type); scheduleRejoin();
    });
  } else connectToHost();
}
function connectToHost() {
  const c = peer.connect(PREFIX + joinCode.toUpperCase(), { reliable: true });
  conn = c;
  c.on('open', () => setStatus('Connected, waiting for host...'));
  c.on('data', onGuestData);
  c.on('close', () => { if (conn !== c || roomFull) return; G.msg = 'Reconnecting...'; G.msgT = 999; setStatus('Reconnecting...'); scheduleRejoin(); });
  c.on('error', () => scheduleRejoin());
}
function scheduleRejoin() {
  if (rejoinTimer || roomFull || !players[myId]) return;
  rejoinTimer = setTimeout(() => { rejoinTimer = 0; if (!(conn && conn.open)) joinRoom(joinCode); }, 2000);
}
function onHostData(id, m) {
  const B = players[id]; if (!B) return;
  if (m.t === 'ka') { B.seen = now; return; }
  if (m.t === 'p') {
    B.kind = m.k; B.head.fromArray(m.h); B.fwd.fromArray(m.f); B.seen = now; B.posed = true;
    m.hs.forEach((x, i) => { const h = B.hands[i]; h.p.fromArray(x); h.grip = !!m.g[i]; h.auto = m.k === 'desk'; if (m.q) h.q.fromArray(m.q[i]); });
    B.noCatchUntil = m.nc ? now + m.nc : 0;
  }
  if (m.t === 'pl') requestPull(id, m.i);
  if (m.t === 'th') { ball.throwT = now; throwBall(id, m.i, new THREE.Vector3().fromArray(m.p), new THREE.Vector3().fromArray(m.v)); }
}
// guest: mirrors host state
let roomFull = false, lastState = 0;
const net = { p: new THREE.Vector3(0, 1.2, 0), v: new THREE.Vector3(), t: 0 };
function predictThrow(p, v) { ball.state = 'fly'; ball.holder = null; ball.p.copy(p); ball.v.copy(v); net.p.copy(p); net.v.copy(v); net.t = now + 0.25; }
function onGuestData(m) {
  if (m.t === 'hi') {
    const old = players[myId] && myId !== m.id ? players[myId] : null;
    if (old) { delete players[myId]; old.id = m.id; players[m.id] = old; }
    const rejoin = !!players[m.id] || !!old;
    myId = m.id; if (!players[myId]) mkPlayer(myId, view === 'desk' ? 'desk' : 'xr');
    setStatus(`Connected as player ${'ABCD'.indexOf(myId) + 1}!` + (view ? '' : ' Choose how to play'));
    if (rejoin) { G.msg = 'Reconnected!'; G.msgT = 2; }
    if (!view) showStep2();
    return;
  }
  if (m.t === 's') { lastState = now; if (G.msg === 'Waiting for host...') G.msgT = 0.01; }
  if (m.t === 's' && !players[myId]) return;
  if (m.t === 's') {
    const [x, y, z, vx, vy, vz, st, holder, hand] = m.b;
    if (now > net.t) {
      net.p.set(x, y, z); net.v.set(vx, vy, vz);
      ball.state = st; ball.holder = holder; ball.hand = hand;
      if (st !== 'fly') ball.p.set(x, y, z);
    }
    Object.assign(G, { phase: m.ph, timeLeft: m.tl, score: m.sc, combo: m.cb, best: m.be });
    for (const [id, pl] of Object.entries(players)) if (id !== myId && !m.pl[id]) pl.present = false;
    for (const [id, pose] of Object.entries(m.pl)) {
      if (id === myId) continue;
      const pl = players[id] || mkPlayer(id, 'xr');
      pl.head.fromArray(pose[0]); pl.fwd.fromArray(pose[1]); pl.hands[0].p.fromArray(pose[2]); pl.hands[1].p.fromArray(pose[3]); pl.present = true;
      pl.hands[0].q.fromArray(pose[4]); pl.hands[1].q.fromArray(pose[5]); pl.kind = pose[6] || 'xr';
    }
    players.BOT && (players.BOT.present = !!m.pl.BOT);
    const seen = new Set();
    for (const [id, type, level, px, py, pz, yaw, hitA] of m.tg) {
      seen.add(id);
      let t = targets.get(id);
      if (!t) { t = { id, type, level, p: new THREE.Vector3(px, py, pz), yaw, hitBy: {} }; t.mesh = mkTargetMesh(t); targets.set(id, t); }
      t.p.set(px, py, pz); t.hitBy.any = hitA;
    }
    for (const t of [...targets.values()]) if (!seen.has(t.id)) removeTarget(t);
  }
  if (m.t === 'fx') doFx(m.k, m.p, m.k === 'catch' ? m.x : m.x, m.c);
  if (m.t === 'msg') { G.msg = m.m; G.msgT = m.d; }
  if (m.t === 'full') { roomFull = true; setStatus('Room is full (max 4 players)'); }
}
let netAcc = 0;
function netTick(dt) {
  netAcc += dt; if (netAcc < 0.05) return; netAcc = 0;
  if (mode === 'host') for (const [id, c] of conns) { const q = players[id]; if (q && q.seen && now - q.seen > 60) dropGuest(id, c); }
  if (mode === 'guest' && lastState && now - lastState > 4 && G.msg !== 'Waiting for host...') { G.msg = 'Waiting for host...'; G.msgT = 999; }
  if (mode === 'host' && guestOn()) {
    const pose = pl => [pl.head.toArray(), pl.fwd.toArray(), pl.hands[0].p.toArray(), pl.hands[1].p.toArray(), pl.hands[0].q.toArray(), pl.hands[1].q.toArray(), pl.id === myId ? view : pl.kind];
    const r = a => a.map(v => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
    send({
      t: 's', b: r([...ball.p.toArray(), ...ball.v.toArray()]).concat([ball.state, ball.holder, ball.hand]),
      ph: G.phase, tl: G.timeLeft, sc: G.score, cb: G.combo, be: G.best,
      pl: Object.fromEntries(Object.entries(players).filter(([k, q]) => k !== 'BOT' && (!isGuestId(k) || (q.posed && now - q.seen < 3))).map(([k, q]) => [k, pose(q)])),
      tg: [...targets.values()].map(t => [t.id, t.type, t.level, ...r(t.p.toArray()), t.yaw, Object.values(t.hitBy).some(x => now - x < 6)]),
    });
  }
  if (mode === 'guest' && players[myId] && !view) send({ t: 'ka' });
  else if (mode === 'guest' && players[myId]) {
    const B = players[myId];
    send({ t: 'p', k: view, h: B.head.toArray(), f: B.fwd.toArray(), hs: B.hands.map(h => h.p.toArray()), q: B.hands.map(h => h.q.toArray()), g: B.hands.map(h => h.grip), nc: B.noCatchUntil > now ? B.noCatchUntil - now : 0 });
  }
}
function stepGuestBall(dt) {
  if (ball.state === 'held') {
    if (ball.holder === myId) ball.p.copy(players[myId].hands[ball.hand].p);
    else if (players[ball.holder]) ball.p.copy(players[ball.holder].hands[ball.hand].p);
  } else if (ball.state === 'fly') {
    ball.v.y += CFG.g * dt; ball.p.addScaledVector(ball.v, dt);
    net.p.addScaledVector(net.v, dt); net.v.y += CFG.g * dt;
    ball.p.lerp(net.p, 0.2); ball.v.lerp(net.v, 0.2);
    if (ball.p.y < CFG.ballR) ball.p.y = CFG.ballR;
  } else ball.p.lerp(net.p, 0.3);
}

// ---------- render loop ----------
let now = 0;
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.05, clock.getDelta()); now += dt;
  if (!mode || !view) { if (mode) netTick(dt); renderer.render(scene, camera); return; }
  world.updateMatrixWorld(true);
  if (view === 'xr' && !roomAligned && now < alignUntil && now > nextAlign) { nextAlign = now + 0.4; try { tryRoomAlign(); } catch (e) { console.warn(e); } }
  readLocalInput(dt);
  if (isAuth()) { stepBot(dt); stepBall(dt); stepRound(dt); }
  else { stepGuestBall(dt); if (G.phase === 'play') G.timeLeft -= dt; }
  netTick(dt);
  if (G.msgT > 0) { G.msgT -= dt; if (G.msgT <= 0) G.msg = G.phase === 'play' ? '' : G.phase === 'end' ? `Score ${G.score}. Grab the ball to replay` : 'Grab the energy ball to start'; }
  updateVisuals(dt);
  drawHud();
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(frame);

function updateVisuals(dt) {
  // ball look: size + colour by charge, flicker when held too long
  const c = charge(), col = CHARGE_COL[c];
  const s = 1 + c * 0.18;
  ballObj.position.copy(ball.p);
  if (ball.state === 'hover') ballObj.position.y += Math.sin(now * 2.5) * 0.03;
  ballObj.scale.setScalar(s);
  coreMat.emissive.setHex(col); glowMat.color.setHex(col); ballLight.color.setHex(col);
  let bright = 0.8 + c * 0.35;
  if ((ball.state === 'held' || ball.state === 'hover') && ball.stillT > CFG.holdWarn && G.phase === 'play' && !ball.warned) bright *= 0.4 + 0.6 * Math.abs(Math.sin(now * 14));
  coreMat.emissiveIntensity = bright; glowMat.opacity = 0.15 + c * 0.06 + Math.sin(now * 6) * 0.04; ballLight.intensity = bright * 0.8;
  glow.scale.setScalar(1 + Math.sin(now * 5) * 0.08);
  // trail
  if (ball.state === 'fly') { const m = trail[trailI++ % trail.length]; m.position.copy(ball.p); m.material.opacity = 0.5; m.material.color.setHex(col); m.scale.setScalar(s); }
  trail.forEach(m => m.material.opacity = Math.max(0, m.material.opacity - dt * 1.8));
  // avatars
  for (const id of new Set(['BOT', ...Object.keys(players)])) {
    const pl = players[id], av = id === 'BOT' ? avatars.BOT : pl ? avatarFor(id) : null;
    if (!av) continue;
    // in passthrough you see a headset partner for real, so only draw avatars for the bot and desktop players (?avatars=1 to always draw)
    const realPerson = view === 'xr' && id !== 'BOT' && pl && pl.kind === 'xr' && !qs.has('avatars');
    const show = pl && id !== myId && !realPerson && (id === 'BOT' ? (isAuth() ? botOn() : pl.present) : isAuth() ? true : pl.present);
    av.visible = !!show;
    if (show) poseAvatar(av, pl);
  }
  // targets
  for (const t of targets.values()) {
    t.mesh.position.copy(t.p);
    if (t.mesh.userData.spin && t.type !== 'dual') t.mesh.userData.spin.rotation.y += dt * 1.2;
    if (t.type === 'dual') { t.mesh.rotation.y += dt * 0.8; const hs = t.mesh.userData.halves; hs[0].material.emissiveIntensity = (t.hitBy.any || Object.entries(t.hitBy).some(([k, x]) => k !== 'any' && now - x < 6)) ? 2 : 0.4; }
    if (t.type === 'ring') t.mesh.userData.ringMesh.rotation.z += dt * 0.6;
    if (isAuth() && now - t.born > 26) t.mesh.visible = Math.sin(now * 20) > 0;
  }
  // fx
  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i]; s.t += dt; s.v.y += CFG.g * dt; s.m.position.addScaledVector(s.v, dt); s.m.rotation.x += dt * 8; s.m.material.opacity = 1 - s.t / 0.9;
    if (s.t > 0.9) { world.remove(s.m); shards.splice(i, 1); }
  }
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i]; p.t += dt; p.s.position.y += dt * 0.35; p.s.material.opacity = 1 - p.t / 1.4;
    if (p.t > 1.4) { world.remove(p.s); popups.splice(i, 1); }
  }
}

// ---------- menu ----------
function initAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) {} }
function showStep2() { $('step1').style.display = 'none'; $('step2').style.display = 'block'; }
function startMode(m) {
  mode = m; initAudio();
  myId = m === 'guest' ? 'B' : 'A';
  mkPlayer(myId, 'xr');
  if (m !== 'guest') mkPlayer('BOT', 'bot');
  if (m === 'host') hostRoom();
  if (m === 'guest') { /* joining handled before */ }
  if (m !== 'host') showStep2();
}
$('bSolo').onclick = () => startMode('solo');
$('bHost').onclick = () => { startMode('host'); showStep2(); };
$('bJoin').onclick = () => {
  const code = $('inCode').value.trim();
  if (code.length !== 4) return setStatus('Enter the 4-letter room code');
  initAudio(); mode = 'guest'; joinRoom(code);
};

async function checkAR() {
  const ok = navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
  if (!ok) { $('bAR').disabled = true; $('bAR').textContent = 'AR not supported here - open in Quest Browser'; }
}
checkAR();
$('bAR').onclick = async () => {
  initAudio();
  try {
    const session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking', 'plane-detection'] });
    pinch.clear();
    session.addEventListener('selectstart', e => pinch.set(e.inputSource, true));
    session.addEventListener('selectend', e => pinch.set(e.inputSource, false));
    await renderer.xr.setSession(session);
    view = 'xr'; players[myId].kind = 'xr';
    deskEnv.visible = false; scene.background = null; renderer.setClearColor(0x000000, 0);
    $('menu').style.display = 'none';
    session.addEventListener('end', () => { view = null; $('menu').style.display = 'flex'; });
    myGloves.forEach(g => g.traverse(o => { if (o.material) { o.material = o.material.clone(); o.material.color?.setHex(COL[myId]); o.material.emissive?.setHex(COL[myId]); } }));
    // first frame: drop the play-area centre 1 m in front of the player
    let placed = false;
    // try to align to the Quest room scan for a few seconds; otherwise fall back
    roomAligned = false; alignUntil = now + 5;
    const once = () => {
      if (!renderer.xr.isPresenting) return setTimeout(once, 200);
      if (roomAligned) return;
      if (now < alignUntil) return setTimeout(once, 200);
      if (mode === 'solo') { recentre(); say('No room scan found. Grab the ball to start', 5); }
      else { recentre(); say('No room scan. Touch floor mark 1 and pinch/grip, then mark 2', 8); }
    };
    setTimeout(once, 600);
  } catch (e) { setStatus('Could not enter AR: ' + e.message); }
};
$('bDesk').onclick = () => {
  initAudio();
  view = 'desk'; players[myId].kind = 'desk';
  $('menu').style.display = 'none'; ['hud', 'help', 'cross'].forEach(id => $(id).style.display = 'block');
  scene.background = new THREE.Color(0x0d1b2a);
  { const a = 'ABCD'.indexOf(myId) * Math.PI / 2; camera.position.set(Math.sin(a) * 1.5, 1.6, Math.cos(a) * 1.5); yaw = a; }
  hudMesh.visible = false;
};
// debug hook for automated tests
window.__game = { G, ball, players, targets, startMode, localThrow, requestPull, conns, THREE, get myId() { return myId; }, get mode() { return mode; } };
