import { decodeGif, isGif } from './gif.js';
import { searchGifs, fetchBytes, loadKeys, saveKeys, providers } from './sources.js';
import { Renderer, hexToRgb } from './renderer.js';
import {
  DEFAULTS, PRESETS, PANELS, clone, deepMerge, setPath, loadState, saveState, store,
} from './state.js';
import { dominantBorderColor, medianPlate, snapshotSmall } from './analysis.js';
import { PersonSegmenter } from './person.js';
import { loadScan, isScanFile, demoRoom } from './scanio.js';
import { SceneRenderer, ScanCamera } from './scene.js';
import { el, icon, toast, segmented, switchEl, Sheet, buildPanel } from './ui.js';

const $ = (id) => document.getElementById(id);
const canvas = $('out');
const card = $('card');
const cardWrap = $('cardWrap');
const stage = $('stage');
const video = $('video');
const ambient = $('ambient');
const actx = ambient.getContext('2d');

// ---------------------------------------------------------------- state
const app = {
  s: loadState(),
  mode: 'gif',
  live: false,
  src: null,
  gifSrc: null,
  playing: true,
  speed: Number(store.get('gl.speed') || 1),
  quality: store.get('gl.quality') || 'balanced',
  showFps: store.get('gl.fps') === '1',
  preset: store.get('gl.preset') ?? 'stack',
  look: 'main', // effect look in use: 'main' (GIF + camera) or 'scan' (room)
  looks: {},
  facing: 'user',
  picking: false,
  recorder: null,
  provider: store.get('gl.provider') || 'commons',
  levels: [0, 1],
  levelsTarget: [0, 1],
  query: store.get('gl.query') || '',
  scanSrc: null,
  orient: null,
};

let renderer;
try {
  renderer = new Renderer(canvas);
} catch (e) {
  document.body.innerHTML = `<p style="padding:40px;font:16px -apple-system,system-ui;color:#fff">Dieses Gerät unterstützt WebGL2 nicht.<br><small style="opacity:.6">${String(e.message || e)}</small></p>`;
  throw e;
}
const segmenter = new PersonSegmenter();
const sheet = new Sheet();
let scene = null; // SceneRenderer, created on first use
const scanCam = new ScanCamera();

// ---------------------------------------------------------------- helpers
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const rgbToHex = (c) => '#' + c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
function dpr() {
  const d = window.devicePixelRatio || 1;
  return Math.min(d, { eco: 1.5, balanced: 2, max: 3 }[app.quality] || 2);
}

// ---------------------------------------------------------------- loader
const loader = $('loader');
const ringFg = $('ringFg');
function showLoader(p, text) {
  loader.hidden = false;
  loader.classList.toggle('indeterminate', p < 0);
  ringFg.style.strokeDashoffset = p < 0 ? '' : String(113.1 * (1 - clamp(p, 0, 1)));
  if (text) $('loaderText').textContent = text;
}
function hideLoader() { loader.hidden = true; }

// ---------------------------------------------------------------- sources
function demoSource() {
  return { kind: 'demo', title: 'Demo', w: 512, h: 512, auto: { mode: 'color', color: [0, 0, 0] }, t: 0 };
}

function gifSource(g, title, credit) {
  const src = {
    kind: 'gif', title, credit, w: g.width, h: g.height,
    frames: g.frames, delays: g.delays, idx: 0, acc: 0, dirty: true,
    loopMs: g.delays.reduce((a, b) => a + b, 0), masks: new Map(),
  };
  const st = dominantBorderColor(g.frames[0]);
  if (st.transparent > 0.5) src.auto = { mode: 'none', why: 'transparent' };
  else if (st.share >= 0.42 || g.frames.length < 4) src.auto = { mode: 'color', color: st.color };
  else src.auto = { mode: 'motion' };
  return src;
}

function imageSource(bmp, title) {
  const small = snapshotSmall(bmp, bmp.width, bmp.height, 160);
  const st = dominantBorderColor(small);
  return {
    kind: 'image', title, w: bmp.width, h: bmp.height, bitmap: bmp, dirty: true, masks: new Map(),
    auto: st.transparent > 0.5 ? { mode: 'none', why: 'transparent' } : { mode: 'color', color: st.color },
  };
}

function scanSource(scan) {
  return { kind: 'scan', title: scan.title, w: 1, h: 1, scan, auto: { mode: 'none', why: 'transparent' }, masks: new Map() };
}

function ensureScene() {
  if (!scene) scene = new SceneRenderer(renderer);
  return scene;
}

function useScan(scan) {
  const sc = ensureScene();
  sc.setUp(app.s.scan.up);
  sc.setScan(scan);
  scanCam.reset();
  app.scanSrc = scanSource(scan);
  if (app.mode === 'scan') setSource(app.scanSrc);
}

const fmtN = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} Mio.` : n >= 1e3 ? `${Math.round(n / 1e3)} Tsd.` : String(n));
const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function loadDemoRoom() {
  showLoader(-1, 'Baue Demo-Raum …');
  await nextFrame();
  try {
    useScan(demoRoom());
  } catch (e) {
    toast(e.message || 'Demo-Raum fehlgeschlagen');
  } finally {
    hideLoader();
  }
}

async function loadScanFiles(files) {
  if (!files.length) return;
  if (app.mode !== 'scan') setMode('scan', { silent: true });
  showLoader(-1, 'Lese Scan …');
  await nextFrame();
  try {
    const scan = await loadScan(files);
    useScan(scan);
    toast(`${scan.title} · ${scan.tris ? `${fmtN(scan.tris)} Dreiecke` : `${fmtN(scan.count)} Punkte`}`, 2600);
  } catch (e) {
    toast(e.message || 'Scan nicht lesbar', 4200);
    if (!app.scanSrc) loadDemoRoom();
  } finally {
    hideLoader();
  }
}

function setSource(src) {
  const prev = app.src;
  if (prev && prev.kind === 'image' && prev !== src && prev.bitmap && prev !== app.gifSrc) prev.bitmap.close?.();
  app.src = src;
  if (src.kind === 'gif' || src.kind === 'image' || src.kind === 'demo') app.gifSrc = src;
  renderer.plateReady = false;
  renderer.maskReady = false;
  renderer.clearPlateOverride();
  if (src.plate) renderer.setPlateImage(src.plate);
  if (src.dirty !== undefined) src.dirty = true;
  const pill = $('srcPill');
  pill.classList.toggle('live', src.kind === 'camera');
  $('srcTitle').textContent = src.title || 'Quelle';
  $('progress').parentElement.classList.toggle('on', src.kind === 'gif' && src.frames.length > 1);
  layout();
  refreshPanel();
}

function ensurePlate() {
  const src = app.src;
  if (!src) return false;
  if (src.kind === 'camera') return !!src.plateCaptured;
  if (renderer.plateReady) return true;
  if (src.kind === 'gif' && src.frames.length > 1) {
    if (!src.plate) src.plate = medianPlate(src.frames);
    renderer.setPlateImage(src.plate);
    return true;
  }
  if (src.kind === 'video' && src.platePending == null) {
    src.platePending = true;
    toast('Für Videos: Freistellen → Farbe oder Person nutzen');
  }
  return false;
}

function ensureSegmenter() {
  if (segmenter.state === 'idle') {
    toast('Personen-Erkennung wird geladen …', 3000);
    segmenter.load().then(() => { toast('Personen-Erkennung bereit'); refreshPanel(); })
      .catch(() => { toast('Personen-Erkennung nicht verfügbar'); refreshPanel(); });
    refreshPanel();
  }
  return segmenter.state === 'ready';
}

let lastAutoSample = 0;
function resolveKey(now) {
  const src = app.src;
  const m = app.s.cutout.mode;
  if (m === 'color') return { mode: 'color', color: hexToRgb(app.s.cutout.color) };
  if (m === 'motion') { ensurePlate(); return { mode: 'motion' }; }
  if (m === 'person') { ensureSegmenter(); return { mode: 'person' }; }
  // auto
  if (src.kind === 'camera' || src.kind === 'video') {
    if (src.plateCaptured) return { mode: 'motion' };
    if (now - lastAutoSample > 700 && video.videoWidth) {
      lastAutoSample = now;
      try {
        const st = dominantBorderColor(snapshotSmall(video, video.videoWidth, video.videoHeight, 72));
        src.auto = st.share > 0.3 ? { mode: 'color', color: st.color } : { mode: 'none', why: 'busy' };
      } catch { /* ignore */ }
    }
  }
  const a = src.auto || { mode: 'none' };
  if (a.mode === 'motion' && !ensurePlate()) return { mode: 'none' };
  return a;
}

// ---------------------------------------------------------------- GIF loading
let loadCtrl = null;
async function loadUrl(url, title, credit, fallback) {
  loadCtrl?.abort();
  const ctrl = new AbortController();
  loadCtrl = ctrl;
  if (app.mode !== 'gif') setMode('gif', { silent: true });
  showLoader(0, 'Lade GIF …');
  try {
    let bytes;
    try {
      bytes = await fetchBytes(url, (p) => showLoader(p, 'Lade GIF …'), ctrl.signal);
    } catch (e) {
      if (!fallback || fallback === url || e.name === 'AbortError') throw e;
      bytes = await fetchBytes(fallback, (p) => showLoader(p, 'Lade GIF …'), ctrl.signal);
    }
    if (ctrl.signal.aborted) return;
    await loadBytes(bytes, title, credit);
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message || 'Laden fehlgeschlagen', 3200);
  } finally {
    if (loadCtrl === ctrl) hideLoader();
  }
}

async function loadBytes(bytes, title, credit) {
  if (isGif(bytes)) {
    showLoader(-1, 'Dekodiere Frames …');
    await nextFrame();
    const g = decodeGif(bytes, { maxFrames: 300, maxBytes: 150e6 });
    setSource(gifSource(g, title, credit));
    app.playing = true;
    syncPlay();
    if (g.frames.length >= 300) toast('Lange GIF – auf 300 Frames gekürzt');
  } else {
    let bmp;
    try {
      bmp = await createImageBitmap(new Blob([bytes]));
    } catch {
      throw new Error('Datei ist kein lesbares Bild oder GIF');
    }
    setSource(imageSource(bmp, title));
  }
}

async function loadFile(file) {
  if (!file) return;
  if (isScanFile(file.name)) { loadScanFiles([file]); return; }
  const name = file.name.replace(/\.[^.]+$/, '') || 'Datei';
  if (file.type.startsWith('video/')) {
    if (app.mode !== 'gif') setMode('gif', { silent: true });
    stopCamera();
    showLoader(-1, 'Öffne Video …');
    video.srcObject = null;
    if (video.dataset.url) URL.revokeObjectURL(video.dataset.url);
    const url = URL.createObjectURL(file);
    video.dataset.url = url;
    video.src = url;
    video.loop = true;
    video.muted = true;
    try {
      await video.play();
      await waitForVideo();
      setSource({ kind: 'video', title: name, w: video.videoWidth, h: video.videoHeight, video, mirror: false, auto: { mode: 'none' }, masks: new Map() });
      watchVideoFrames();
      app.playing = true;
      syncPlay();
    } catch {
      toast('Video konnte nicht geöffnet werden');
    } finally {
      hideLoader();
    }
    return;
  }
  showLoader(-1, 'Lese Datei …');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (app.mode !== 'gif') setMode('gif', { silent: true });
    await loadBytes(bytes, name);
  } catch (e) {
    toast(e.message || 'Datei nicht lesbar');
  } finally {
    hideLoader();
  }
}

function waitForVideo() {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const check = () => {
      if (video.videoWidth > 0 && video.readyState >= 2) resolve();
      else if (performance.now() - t0 > 8000) reject(new Error('timeout'));
      else requestAnimationFrame(check);
    };
    check();
  });
}

function watchVideoFrames() {
  if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return;
  const src = app.src;
  const cb = () => {
    if (app.src !== src) return;
    src.newFrame = true;
    video.requestVideoFrameCallback(cb);
  };
  src.rvfc = true;
  video.requestVideoFrameCallback(cb);
}

// ---------------------------------------------------------------- camera
let stream = null;
async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Kamera braucht HTTPS und Kamerazugriff', 3500);
    setMode('gif', { silent: true });
    return;
  }
  showLoader(-1, 'Kamera startet …');
  try {
    stopCamera();
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: app.facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: false,
    });
    if (app.mode !== 'cam') { stopCamera(); return; }
    if (video.dataset.url) { URL.revokeObjectURL(video.dataset.url); delete video.dataset.url; }
    video.removeAttribute('src');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await waitForVideo();
    setSource({
      kind: 'camera', title: app.facing === 'user' ? 'Live · Front' : 'Live · Rück',
      w: video.videoWidth, h: video.videoHeight, video, mirror: app.facing === 'user',
      auto: { mode: 'none' }, masks: new Map(),
    });
    watchVideoFrames();
    app.playing = true;
    syncPlay();
  } catch (e) {
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    toast(denied ? 'Kamerazugriff wurde verweigert' : 'Kamera konnte nicht starten', 3200);
    setMode('gif', { silent: true });
  } finally {
    hideLoader();
  }
}

function stopCamera() {
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  if (video.srcObject) video.srcObject = null;
}

function capturePlate() {
  if (app.src?.kind !== 'camera' && app.src?.kind !== 'video') {
    ensurePlate();
    toast('Hintergrund wird aus allen Frames berechnet');
    return;
  }
  sheet.close();
  const cd = $('countdown');
  let n = 3;
  cd.hidden = false;
  cd.textContent = n;
  const timer = setInterval(() => {
    n--;
    if (n > 0) { cd.textContent = n; return; }
    clearInterval(timer);
    cd.hidden = true;
    renderer.capturePlate();
    app.src.plateCaptured = true;
    app.s.cutout.on = true;
    app.s.cutout.mode = 'motion';
    onStateChange();
    toast('Hintergrund gespeichert – jetzt ins Bild gehen');
  }, 900);
}

// ---------------------------------------------------------------- mode
const modeSeg = $('modeSeg');
function syncScanButton() {
  if (app.mode !== 'scan') return;
  const right = $('btnRight');
  const inside = app.s.scan.nav === 'look';
  right.replaceChildren(icon(inside ? 'orbit' : 'walk'), el('span', null, inside ? 'Außen' : 'Im Raum'));
  right.setAttribute('aria-label', inside ? 'Raum von außen ansehen' : 'Im Raum umsehen');
}

function setScanNav(nav) {
  app.s.scan.nav = nav;
  scanCam.alpha0 = null;
  if (app.s.scan.gyro) requestGyro();
  syncScanButton();
  onStateChange({ fromPreset: true });
}

const lookKeys = (look = app.look) => (look === 'scan'
  ? { state: 'gl.state.scan.v1', preset: 'gl.preset.scan' }
  : { state: 'gl.state.v1', preset: 'gl.preset' });

/** Rooms get their own effect look (default: dense mono ASCII), GIF and camera share the other. */
function switchLook(look) {
  if (app.look === look) return;
  app.looks[app.look] = { s: app.s, preset: app.preset };
  let next = app.looks[look];
  if (!next) {
    const k = lookKeys(look);
    const def = look === 'scan' ? PRESETS.find((p) => p.id === 'mono') : PRESETS[0];
    next = { s: loadState(k.state, deepMerge(DEFAULTS, def.patch)), preset: store.get(k.preset) ?? def.id };
  }
  next.s.scan = app.s.scan; // room navigation settings are shared
  app.s = next.s;
  app.preset = next.preset;
  app.look = look;
  markPreset();
  markDock();
  card.classList.toggle('transparent', app.s.matte.on && app.s.matte.fill === 'transparent');
}

function setMode(mode, { silent = false } = {}) {
  const prevMode = app.mode;
  app.mode = mode;
  switchLook(mode === 'scan' ? 'scan' : 'main');
  app.live = mode === 'cam';
  const btns = modeSeg.querySelectorAll('button');
  btns.forEach((b, i) => {
    const on = b.dataset.mode === mode;
    b.setAttribute('aria-selected', String(on));
    if (on) modeSeg.querySelector('.seg-thumb').style.transform = `translateX(${i * 100}%)`;
  });
  const left = $('btnLeft'), right = $('btnRight');
  if (mode === 'cam') {
    left.replaceChildren(icon('flip'), el('span', null, 'Wenden'));
    left.setAttribute('aria-label', 'Kamera wechseln');
    right.replaceChildren(icon('plate'), el('span', null, 'Hintergr.'));
    right.setAttribute('aria-label', 'Hintergrund aufnehmen');
    if (!silent) startCamera();
  } else if (mode === 'scan') {
    left.replaceChildren(icon('import'), el('span', null, 'Import'));
    left.setAttribute('aria-label', 'LiDAR-Scan importieren');
    syncScanButton();
    stopCamera();
    if (app.s.scan.gyro) requestGyro();
    if (app.scanSrc) setSource(app.scanSrc);
    else if (!silent) loadDemoRoom();
    dock.scrollTo?.({ left: 0, behavior: 'smooth' });
    if (!silent && !store.get('gl.scanSeen')) {
      store.set('gl.scanSeen', '1');
      setTimeout(() => toast('Demo-Raum · eigenen LiDAR-Scan über „Import“ laden', 3600), 700);
    }
  } else {
    left.replaceChildren(icon('search'), el('span', null, 'Suchen'));
    left.setAttribute('aria-label', 'GIF suchen');
    right.replaceChildren(icon('photo'), el('span', null, 'Fotos'));
    right.setAttribute('aria-label', 'Aus Fotos laden');
    stopCamera();
    if (app.src?.kind === 'camera' || app.src?.kind === 'scan' || !app.src) setSource(app.gifSrc || demoSource());
  }
  if (prevMode !== mode && current && PANELS.find((p) => p.id === current.id)?.mode) sheet.close();
  markDock();
  refreshPanel();
}
modeSeg.querySelector('.seg-thumb').style.width = `calc((100% - 6px) / ${modeSeg.querySelectorAll('button').length})`;
modeSeg.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.mode === app.mode) return;
  setMode(b.dataset.mode);
});

// ---------------------------------------------------------------- layout
function layout() {
  const src = app.src;
  if (!src) return;
  const r = stage.getBoundingClientRect();
  const maxW = Math.max(60, r.width - 32);
  const maxH = Math.max(60, r.height - 16);
  const aspect = src.kind === 'scan' ? maxW / maxH : src.w / src.h;
  let w = maxW, h = w / aspect;
  if (h > maxH) { h = maxH; w = h * aspect; }
  w = Math.floor(w); h = Math.floor(h);
  if (src.kind === 'scan') { src.w = w; src.h = h; }
  if (app.recorder && (Math.round(w * dpr()) !== canvas.width || Math.round(h * dpr()) !== canvas.height)) {
    // video encoders cannot change resolution mid-stream: finish the clip first
    app.recorder.stop();
    toast('Aufnahme beendet – Bildformat hat sich geändert', 2600);
  }
  card.style.width = `${w}px`;
  card.style.height = `${h}px`;
  renderer.resize(w, h, dpr());
  updateCompact();
}
new ResizeObserver(() => layout()).observe(stage);
window.addEventListener('orientationchange', () => setTimeout(layout, 300));

function updateCompact() {
  if (!sheet.isOpen || sheet.size !== 'half') {
    cardWrap.style.transform = '';
    return;
  }
  const sh = sheet.height();
  const sheetTop = window.innerHeight - sh - 8;
  const topLimit = document.querySelector('.top').getBoundingClientRect().bottom + 4;
  const avail = Math.max(80, sheetTop - topLimit - 14);
  const ch = card.offsetHeight;
  const sc = Math.min(1, avail / ch);
  const sr = stage.getBoundingClientRect();
  const cy0 = sr.top + sr.height / 2;
  const cyT = topLimit + avail / 2 + 4;
  cardWrap.style.transform = `translateY(${cyT - cy0}px) scale(${sc})`;
}
sheet.on(() => requestAnimationFrame(updateCompact));

// ---------------------------------------------------------------- tilt & gestures
const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
let drag = null;
let gyroBase = null;
let gyroAsked = false;

function requestGyro() {
  if (gyroAsked) return;
  gyroAsked = true;
  const D = window.DeviceOrientationEvent;
  const listen = () => window.addEventListener('deviceorientation', onOrient);
  if (D && typeof D.requestPermission === 'function') {
    // iOS only grants this inside a tap; without one it rejects, so allow asking again later
    D.requestPermission().then((r) => { if (r === 'granted') listen(); else gyroAsked = false; }).catch(() => { gyroAsked = false; });
  } else if (D) listen();
}
function onOrient(e) {
  if (e.beta == null) return;
  if (!gyroBase) gyroBase = { b: e.beta, g: e.gamma };
  const db = clamp(e.beta - gyroBase.b, -40, 40), dg = clamp(e.gamma - gyroBase.g, -40, 40);
  gyroBase.b += (e.beta - gyroBase.b) * 0.004; // slowly re-centre
  gyroBase.g += (e.gamma - gyroBase.g) * 0.004;
  renderer.gyro = { yaw: dg * 0.018, pitch: db * 0.014 };
  tilt.gx = dg * 0.18; tilt.gy = -db * 0.14;
  const screenAngle = screen.orientation?.angle ?? window.orientation ?? 0;
  app.orient = { alpha: e.alpha || 0, beta: e.beta, gamma: e.gamma || 0, screen: screenAngle, rel: renderer.gyro };
}

canvas.addEventListener('pointerdown', (e) => {
  if (app.picking) {
    const r = canvas.getBoundingClientRect();
    const c = renderer.readSourcePixel((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, !!app.src.mirror);
    endPicking();
    if (c) {
      app.s.cutout.color = rgbToHex(c);
      app.s.cutout.mode = 'color';
      app.s.cutout.on = true;
      onStateChange();
      toast(`Keyfarbe ${app.s.cutout.color.toUpperCase()}`);
      openPanel('cutout');
    }
    return;
  }
  canvas.setPointerCapture(e.pointerId);
  if (app.mode === 'scan') { scanDown(e); return; }
  drag = { x: e.clientX, y: e.clientY, yaw: renderer.drag?.yaw || 0, pitch: renderer.drag?.pitch || 0, moved: false };
});
canvas.addEventListener('pointermove', (e) => {
  if (app.mode === 'scan') { scanMove(e); return; }
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
  if (app.s.depth.on) {
    renderer.drag = { yaw: drag.yaw + dx * 0.006, pitch: drag.pitch + dy * 0.006 };
  } else {
    tilt.tx = clamp(dx * 0.05, -9, 9);
    tilt.ty = clamp(-dy * 0.05, -9, 9);
  }
});
const endDrag = (e) => {
  if (e && scanPtrs.has(e.pointerId)) {
    scanPtrs.delete(e.pointerId);
    if (app.s.scan.gyro && !app.orient) requestGyro();
  }
  if (!drag) return;
  drag = null;
  tilt.tx = 0; tilt.ty = 0;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// scan navigation: one finger orbits / looks, two fingers zoom / walk, double tap resets
const scanPtrs = new Map();
let scanPinch = 0, lastTap = 0;
const ptrSpread = () => {
  const [a, b] = [...scanPtrs.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
};
function scanDown(e) {
  scanPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
  if (scanPtrs.size === 2) { scanPinch = ptrSpread(); lastTap = 0; }
  if (scanPtrs.size === 1) {
    const now = performance.now();
    if (now - lastTap < 300) { resetScanView(); lastTap = 0; } else lastTap = now;
  }
}
function scanMove(e) {
  const p = scanPtrs.get(e.pointerId);
  if (!p || !scene?.scan) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (scanPtrs.size === 1) {
    if (Math.abs(p.x - p.x0) + Math.abs(p.y - p.y0) > 10) lastTap = 0;
    scanCam.drag(dx, dy, app.s.scan.nav);
  } else if (scanPtrs.size === 2) {
    const d = ptrSpread();
    if (scanPinch > 0) scanCam.pinch(d / scanPinch, app.s.scan.nav, scene.scan);
    scanPinch = d;
  }
}
function resetScanView() {
  scanCam.reset();
  toast('Ansicht zurückgesetzt', 1200);
}
canvas.addEventListener('wheel', (e) => {
  if (app.mode !== 'scan' || !scene?.scan) return;
  e.preventDefault();
  scanCam.pinch(Math.exp(-e.deltaY * 0.0015), app.s.scan.nav, scene.scan);
}, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());

function startPicking() {
  app.picking = true;
  sheet.close();
  card.classList.add('picking');
  $('pickHint').hidden = false;
}
function endPicking() {
  app.picking = false;
  card.classList.remove('picking');
  $('pickHint').hidden = true;
}

// ---------------------------------------------------------------- presets & dock
const presetsEl = $('presets');
function buildPresets() {
  presetsEl.replaceChildren();
  for (const p of PRESETS) {
    const b = el('button', 'chip glass', p.label);
    b.type = 'button';
    b.dataset.id = p.id;
    b.addEventListener('click', () => applyPreset(p));
    presetsEl.append(b);
  }
  markPreset();
}
function markPreset() {
  presetsEl.querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b.dataset.id === app.preset));
}
function applyPreset(p) {
  const keepCutout = app.s.cutout;
  const gyro = app.s.depth.gyro;
  const next = deepMerge(DEFAULTS, p.patch);
  next.cutout = { ...keepCutout, ...(p.patch.cutout || {}) };
  next.depth.gyro = gyro;
  next.scan = { ...app.s.scan };
  app.s = next;
  app.preset = p.id;
  store.set(lookKeys().preset, p.id);
  if (next.depth.on && gyro) requestGyro();
  onStateChange({ fromPreset: true });
}

const dock = $('dock');
const dockTiles = new Map();
function buildDock() {
  for (const p of [...PANELS].sort((a, b) => (b.mode ? 1 : 0) - (a.mode ? 1 : 0))) {
    const b = el('button', 'layer glass');
    b.type = 'button';
    b.append(icon(p.icon), el('span', null, p.title));
    if (p.noToggle) b.classList.add('static');
    let pressTimer = 0, long = false;
    b.addEventListener('pointerdown', () => {
      long = false;
      if (p.noToggle) return;
      pressTimer = setTimeout(() => {
        long = true;
        const st = app.s[p.id];
        st.on = !st.on;
        if (p.id === 'depth' && st.on && st.gyro) requestGyro();
        onStateChange();
        b.classList.add('bump');
        setTimeout(() => b.classList.remove('bump'), 260);
        navigator.vibrate?.(8);
        toast(`${p.title} ${st.on ? 'an' : 'aus'}`, 1200);
      }, 480);
    });
    const cancel = () => clearTimeout(pressTimer);
    b.addEventListener('pointerup', cancel);
    b.addEventListener('pointerleave', cancel);
    b.addEventListener('pointercancel', cancel);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('click', () => { if (!long) openPanel(p.id); });
    dock.append(b);
    dockTiles.set(p.id, b);
  }
  markDock();
}
function markDock() {
  for (const p of PANELS) {
    const t = dockTiles.get(p.id);
    if (!p.noToggle) t.classList.toggle('on', !!app.s[p.id].on);
    t.hidden = !!p.mode && p.mode !== app.mode;
  }
}

// ---------------------------------------------------------------- panels
let current = null; // {id, update, sw}
function cutoutNote() {
  const s = app.s;
  const src = app.src;
  const m = s.cutout.mode;
  if (m === 'person') {
    if (segmenter.state === 'loading' || segmenter.state === 'idle') return 'Lade Personen-Erkennung (läuft lokal auf dem Gerät) …';
    if (segmenter.state === 'error') return 'Personen-Erkennung konnte nicht geladen werden. Prüfe die Verbindung.';
    return 'Erkennt Menschen direkt auf dem Gerät. Ideal für die Kamera.';
  }
  if (m === 'motion') {
    if (src.kind === 'camera') return src.plateCaptured
      ? 'Hintergrund gespeichert. Alles, was sich davon unterscheidet, bleibt sichtbar.'
      : 'Nimm zuerst den leeren Hintergrund auf (3-Sekunden-Countdown), dann ins Bild gehen.';
    if (src.kind === 'gif') return 'Der statische Hintergrund wird aus allen Frames berechnet – alles, was sich bewegt, bleibt.';
    return 'Bewegung braucht ein GIF oder einen aufgenommenen Hintergrund.';
  }
  if (m === 'color') return 'Entfernt eine Farbe – z. B. Greenscreen oder einfarbige Wand.';
  const a = src.auto || {};
  if (a.mode === 'color') return `Auto: einfarbiger Hintergrund erkannt <span class="sw" style="background:${rgbToHex(a.color.map((v) => v * 255))}"></span>`;
  if (a.mode === 'motion') return 'Auto: <b>Bewegung</b> – statischer Hintergrund aus allen Frames.';
  if (a.mode === 'none' && a.why === 'transparent') return 'Auto: Datei ist bereits transparent.';
  if (src.kind === 'camera') return 'Auto: Randfarbe. Für Menschen besser <b>Person</b>, oder <b>Bewegung</b> mit aufgenommenem Hintergrund.';
  return 'Auto: kein klarer Hintergrund erkannt – probiere <b>Farbe</b> oder <b>Person</b>.';
}

function scanNote() {
  const sc = app.scanSrc?.scan;
  const look = app.s.scan.nav === 'look';
  const how = look
    ? (app.orient && app.s.scan.gyro
      ? 'Dreh dich mit dem iPhone, um dich im Raum umzusehen. Zwei Finger: vor und zurück gehen.'
      : 'Wischen zum Umsehen, zwei Finger zum Gehen. Doppeltippen setzt zurück.')
    : 'Wischen dreht den Raum, zwei Finger zoomen. Doppeltippen setzt zurück.';
  if (!sc) return how;
  const n = sc.tris ? `${fmtN(sc.tris)} Dreiecke` : `${fmtN(sc.count)} Punkte`;
  const size = sc.ext ? ` · ${sc.ext.map((v) => v.toFixed(1).replace('.', ',')).join(' × ')} m` : '';
  return `<b>${escapeHtml(sc.title)}</b> · ${n}${size}<br>${how}`;
}

function openPanel(id) {
  const p = PANELS.find((x) => x.id === id);
  if (!p) return;
  const ctx = {
    state: () => app.s,
    get app() { return app; },
    defaults: DEFAULTS,
    note: (nid) => (nid === 'cutoutNote' ? cutoutNote() : nid === 'scanNote' ? scanNote() : ''),
    action: (a) => {
      if (a === 'pick') startPicking();
      if (a === 'plate') capturePlate();
      if (a === 'scanImport') $('scanFile').click();
      if (a === 'scanDemo') { sheet.close(); loadDemoRoom(); }
      if (a === 'scanReset') resetScanView();
    },
    set: (path, v, live = false, extra = {}) => {
      setPath(app.s, path, v);
      if (extra.charset) app.s.ascii.charset = extra.charset.chars;
      if (extra.customCharset) app.s.ascii.set = 'custom';
      // switching a layer's parameter implicitly enables it
      const layer = path.split('.')[0];
      if (layer === p.id && !p.noToggle && !app.s[layer].on && path !== `${layer}.on`) {
        app.s[layer].on = true;
        current?.sw?.set(true);
      }
      if (path === 'depth.gyro' && v) requestGyro();
      if (path === 'scan.nav') { setScanNav(v); return; }
      if (path === 'scan.gyro') { scanCam.alpha0 = null; if (v) requestGyro(); }
      if (path === 'scan.up') scene?.setUp(v);
      onStateChange({ live, fromPreset: layer === 'scan' });
    },
  };
  const panel = buildPanel(p, ctx);
  let sw = null;
  if (!p.noToggle) {
    sw = switchEl(app.s[p.id].on, (v) => {
      app.s[p.id].on = v;
      if (p.id === 'depth' && v && app.s.depth.gyro) requestGyro();
      onStateChange();
    });
  }
  current = { id, update: panel.update, sw };
  sheet.open({
    id: `panel:${id}`, title: p.title, sub: p.sub, extra: sw?.el, body: panel.el, size: 'half',
    onClose: () => { current = null; },
  });
}

function refreshPanel() {
  if (!current) return;
  current.update();
  const p = PANELS.find((x) => x.id === current.id);
  if (current.sw && p) current.sw.set(app.s[p.id].on);
}

function onStateChange({ fromPreset = false, live = false } = {}) {
  if (!fromPreset && app.preset) {
    app.preset = '';
    store.set(lookKeys().preset, '');
  }
  markPreset();
  markDock();
  if (!live) refreshPanel();
  else if (current) current.update();
  card.classList.toggle('transparent', app.s.matte.on && app.s.matte.fill === 'transparent');
  saveState(app.s, lookKeys().state);
}

// ---------------------------------------------------------------- search sheet
function openSearch() {
  const body = el('div');
  const keys = loadKeys();
  const top = el('div', 'search-bar');
  const provSeg = segmented(
    Object.values(providers).map((p) => [p.id, p.label]), app.provider,
    (v) => { app.provider = v; store.set('gl.provider', v); renderKeyBox(); run(true); }, 'inset',
  );
  const provWrap = el('div', 'seg-wrap');
  provWrap.append(provSeg.el);
  const sf = el('div', 'search-field');
  const input = el('input', 'field');
  input.type = 'search';
  input.placeholder = 'GIFs suchen';
  input.enterKeyHint = 'search';
  input.autocapitalize = 'off';
  input.setAttribute('autocorrect', 'off');
  input.value = app.query;
  sf.append(icon('search'), input);
  const tags = el('div', 'search-tags');
  for (const t of ['Muybridge', 'dance', 'cat', 'horse', 'bird', 'fire', 'water', 'skeleton', 'pendulum', 'phenakistiscope']) {
    const b = el('button', 'tag', t);
    b.type = 'button';
    b.addEventListener('click', () => { input.value = t; run(true); });
    tags.append(b);
  }
  top.append(provWrap, sf, tags);
  const keyBox = el('div');
  const results = el('div', 'results');
  const state = el('div', 'search-state');
  const sentinel = el('div', 'sentinel');

  const linkGroup = el('div', 'group');
  const linkRow = el('div', 'row');
  const linkInput = el('input', 'field');
  linkInput.type = 'url';
  linkInput.placeholder = 'https://…/bild.gif';
  linkInput.inputMode = 'url';
  linkInput.autocapitalize = 'off';
  linkRow.append(el('div', 'row-label', 'GIF-Link einfügen'), linkInput);
  linkGroup.append(linkRow);
  const linkBtn = el('button', 'btn');
  linkBtn.type = 'button';
  linkBtn.append(icon('link'), el('span', null, 'Link laden'));
  linkBtn.addEventListener('click', () => {
    const u = linkInput.value.trim();
    if (!/^https?:\/\//i.test(u)) { toast('Bitte einen gültigen Link einfügen'); return; }
    sheet.close();
    loadUrl(u, u.split('/').pop().split('?')[0] || 'Link');
  });
  const fileBtn = el('button', 'btn');
  fileBtn.type = 'button';
  fileBtn.append(icon('photo'), el('span', null, 'Aus Fotos oder Dateien'));
  fileBtn.addEventListener('click', () => $('file').click());

  body.append(top, keyBox, results, state, sentinel, el('div', 'section-label', 'Eigene Quelle'), fileBtn, linkGroup, linkBtn);

  function renderKeyBox() {
    keyBox.replaceChildren();
    const p = providers[app.provider];
    if (!p.needsKey || loadKeys()[p.id]) return;
    const box = el('div', 'key-box');
    const info = el('p');
    info.innerHTML = p.id === 'giphy'
      ? 'GIPHY braucht einen eigenen kostenlosen API-Key (<a href="https://developers.giphy.com/dashboard/" target="_blank" rel="noopener">developers.giphy.com</a>). Er wird nur auf diesem Gerät gespeichert.'
      : 'Tenor braucht einen Google-API-Key mit aktivierter Tenor-API (<a href="https://developers.google.com/tenor/guides/quickstart" target="_blank" rel="noopener">Anleitung</a>). Er wird nur auf diesem Gerät gespeichert.';
    const kin = el('input', 'field');
    kin.placeholder = `${p.label} API-Key`;
    kin.autocapitalize = 'off';
    kin.setAttribute('autocorrect', 'off');
    kin.spellcheck = false;
    const save = el('button', 'btn primary', 'Speichern');
    save.type = 'button';
    save.style.marginTop = '10px';
    save.style.marginBottom = '0';
    save.addEventListener('click', () => {
      const k = loadKeys();
      k[p.id] = kin.value.trim();
      saveKeys(k);
      renderKeyBox();
      run(true);
    });
    box.append(info, kin, save);
    keyBox.append(box);
  }

  let ctrl = null, cursor = null, loading = false, seq = 0;
  async function run(reset) {
    const p = providers[app.provider];
    if (p.needsKey && !loadKeys()[p.id]) {
      results.replaceChildren();
      state.textContent = '';
      return;
    }
    if (reset) {
      ctrl?.abort();
      cursor = null;
      results.replaceChildren();
    } else if (loading || !cursor) return;
    const q = input.value.trim();
    app.query = q;
    store.set('gl.query', q);
    ctrl = new AbortController();
    const my = ++seq;
    loading = true;
    state.textContent = 'Suche …';
    try {
      const r = await searchGifs(app.provider, q || (app.provider === 'commons' ? 'Muybridge' : ''), reset ? null : cursor, ctrl.signal);
      if (my !== seq) return;
      cursor = r.cursor;
      for (const it of r.items) {
        const b = el('button', 'result');
        b.type = 'button';
        const img = el('img');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = it.title;
        img.referrerPolicy = 'no-referrer';
        if (it.width && it.height) { img.width = 250; img.height = Math.round(250 * it.height / it.width); }
        img.addEventListener('error', () => b.remove(), { once: true });
        img.src = it.thumb;
        b.append(img, el('small', null, it.title));
        b.addEventListener('click', () => { sheet.close(); loadUrl(it.full, it.title, it.credit, it.thumb); });
        results.append(b);
      }
      state.textContent = results.children.length ? (cursor ? '' : 'Ende der Ergebnisse') : 'Nichts gefunden. Probiere einen englischen Begriff.';
    } catch (e) {
      if (e.name === 'AbortError') return;
      state.textContent = e.message || 'Suche fehlgeschlagen';
    } finally {
      if (my === seq) loading = false;
    }
  }

  let deb = 0;
  input.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => run(true), 450); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(deb); input.blur(); run(true); } });

  const io = new IntersectionObserver((ents) => {
    if (ents.some((x) => x.isIntersecting)) run(false);
  }, { root: $('sheetBody'), rootMargin: '600px' });
  io.observe(sentinel);

  sheet.open({
    id: 'search', title: 'GIFs', sub: 'Wikimedia Commons ist ohne Key nutzbar', body, size: 'full',
    onClose: () => { io.disconnect(); ctrl?.abort(); },
  });
  renderKeyBox();
  run(true);
}

// ---------------------------------------------------------------- settings sheet
function openSettings() {
  const body = el('div');
  body.append(el('div', 'section-label', 'Wiedergabe'));
  const g1 = el('div', 'group');
  const sp = el('div', 'row');
  const head = el('div', 'row-head');
  const val = el('span', 'row-value');
  head.append(el('span', 'row-label', 'Geschwindigkeit'), val);
  const r = el('input');
  r.type = 'range'; r.min = 0.25; r.max = 3; r.step = 0.05; r.value = app.speed;
  const paint = () => { val.textContent = `${Number(r.value).toFixed(2)}×`; r.style.setProperty('--p', `${((r.value - 0.25) / 2.75) * 100}%`); };
  r.addEventListener('input', () => { app.speed = Number(r.value); store.set('gl.speed', r.value); paint(); });
  paint();
  sp.append(head, r);
  g1.append(sp);
  const fpsRow = el('div', 'row inline');
  const fsw = switchEl(app.showFps, (v) => { app.showFps = v; store.set('gl.fps', v ? '1' : '0'); $('fps').hidden = !v; });
  fpsRow.append(el('span', 'row-label', 'Bildrate anzeigen'), fsw.el);
  g1.append(fpsRow);
  body.append(g1);

  body.append(el('div', 'section-label', 'Render-Qualität'));
  const q = segmented([['eco', 'Akku'], ['balanced', 'Ausgewogen'], ['max', 'Maximal']], app.quality, (v) => {
    app.quality = v; store.set('gl.quality', v); layout();
  }, 'inset');
  const qw = el('div', 'seg-wrap');
  qw.append(q.el);
  body.append(qw);

  body.append(el('div', 'section-label', 'API-Keys (optional)'));
  const g2 = el('div', 'group');
  const keys = loadKeys();
  for (const p of [providers.giphy, providers.tenor]) {
    const row = el('div', 'row');
    const inp = el('input', 'field');
    inp.placeholder = `${p.label}-Key`;
    inp.value = keys[p.id] || '';
    inp.autocapitalize = 'off';
    inp.setAttribute('autocorrect', 'off');
    inp.spellcheck = false;
    inp.addEventListener('change', () => { const k = loadKeys(); k[p.id] = inp.value.trim(); saveKeys(k); toast(`${p.label}-Key gespeichert`); });
    row.append(el('div', 'row-label', p.label), inp);
    g2.append(row);
  }
  body.append(g2);

  const reset = el('button', 'btn danger', 'Alle Effekte zurücksetzen');
  reset.type = 'button';
  reset.addEventListener('click', () => { applyPreset(PRESETS[0]); app.s.cutout = clone(DEFAULTS.cutout); onStateChange({ fromPreset: true }); toast('Zurückgesetzt'); });
  body.append(reset);

  const about = el('p', 'about');
  about.innerHTML = 'Alles wird lokal auf deinem Gerät berechnet – Kamerabilder verlassen das iPhone nicht. '
    + 'Die optionale Personen-Erkennung lädt einmalig ein kleines Modell (MediaPipe) aus dem Netz. '
    + 'GIF-Suche über <a href="https://commons.wikimedia.org" target="_blank" rel="noopener">Wikimedia Commons</a>, optional GIPHY oder Tenor. '
    + 'Tipp: Über „Teilen → Zum Home-Bildschirm“ wird Glyph zur App.';
  body.append(about);
  sheet.open({ id: 'settings', title: 'Einstellungen', body, size: 'full' });
}

// ---------------------------------------------------------------- ASCII text
const asciiLevel = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a || 1e-4), 0, 1); return t * t * (3 - 2 * t); };

/** CPU mirror of the cell shader: returns info(x,y) -> {a, l}. */
function cellReader(d, lv = [0, 1]) {
  const s = app.s;
  const M = s.matte;
  const src = M.on ? M.source : 'alpha';
  const inv = M.on && M.invert;
  const th = M.on ? M.threshold : 0.35, so = M.on ? M.soft : 0.12;
  const levels = s.mosaic.on ? s.mosaic.levels : 0;
  const W = d.w, H = d.h;
  const span = Math.max(lv[1] - lv[0], 0.05);
  return (x, y) => {
    x = clamp(x, 0, W - 1); y = clamp(y, 0, H - 1);
    const i = (y * W + x) * 4;
    const k = d.k, r = d.r;
    let m = src === 'alpha' ? k[i + 3] / 255 : src === 'luma' ? asciiLevel(r[i], r[i + 1], r[i + 2]) * r[i + 3] / 255 : r[i + 3] / 255;
    if (inv) m = 1 - m;
    const a = smooth(th - so, th + so, m);
    const useK = src === 'alpha' && !inv && k[i + 3] > 1;
    let c = useK ? [k[i], k[i + 1], k[i + 2]] : [r[i], r[i + 1], r[i + 2]];
    c = c.map((v) => clamp((v / 255 - lv[0]) / span, 0, 1) * 255);
    if (levels > 1.5) c = c.map((v) => Math.round((v / 255) * (levels - 1)) / (levels - 1) * 255);
    return { a, l: asciiLevel(c[0], c[1], c[2]) };
  };
}

/** Auto levels: 2nd/98th luminance percentile of the visible cells. */
function computeLevels(d) {
  const info = cellReader(d);
  const hist = new Uint32Array(64);
  let n = 0;
  for (let y = 0; y < d.h; y++) {
    for (let x = 0; x < d.w; x++) {
      const c = info(x, y);
      if (c.a < 0.5) continue;
      hist[Math.min(63, Math.floor(c.l * 64))]++;
      n++;
    }
  }
  if (n < 12) return [0, 1];
  const pick = (q) => {
    let acc = 0;
    for (let i = 0; i < 64; i++) { acc += hist[i]; if (acc >= q * n) return i / 63; }
    return 1;
  };
  let lo = Math.min(0.55, pick(0.02));
  let hi = Math.max(0.45, pick(0.98));
  if (hi - lo < 0.3) { const m = (hi + lo) / 2; lo = Math.max(0, m - 0.15); hi = Math.min(1, m + 0.15); }
  return [lo, hi];
}

/** Ambient environment glow from the (already read back) cell colours. */
const ambSrc = document.createElement('canvas');
const ambSrcCtx = ambSrc.getContext('2d');
function ambientFromCells(d) {
  if (ambSrc.width !== d.w || ambSrc.height !== d.h) { ambSrc.width = d.w; ambSrc.height = d.h; }
  const M = app.s.matte;
  const bg = M.on && M.fill === 'color' ? hexToRgb(M.bg).map((v) => v * 255) : [0, 0, 0];
  const img = ambSrcCtx.createImageData(d.w, d.h);
  const o = img.data;
  const info = cellReader(d);
  for (let y = 0; y < d.h; y++) {
    for (let x = 0; x < d.w; x++) {
      const i = (y * d.w + x) * 4;
      const a = info(x, y).a;
      const useK = d.k[i + 3] > 1;
      for (let c = 0; c < 3; c++) o[i + c] = bg[c] + ((useK ? d.k[i + c] : d.r[i + c]) - bg[c]) * a;
      o[i + 3] = 255;
    }
  }
  ambSrcCtx.putImageData(img, 0, 0);
  actx.drawImage(ambSrc, 0, 0, ambient.width, ambient.height);
}

function cellsToText(d) {
  const s = app.s;
  const chars = Array.from(s.ascii.charset || ' ');
  if (!chars.length) chars.push(' ');
  const n = chars.length;
  const W = d.w, H = d.h;
  const info = cellReader(d, s.color.auto ? app.levels : [0, 1]);
  const lines = [];
  for (let y = 0; y < H; y++) {
    let line = '';
    for (let x = 0; x < W; x++) {
      const c = info(x, y);
      if (c.a < 0.5) { line += ' '; continue; }
      let ch;
      const t = clamp(s.ascii.invert ? 1 - c.l : c.l, 0, 1);
      ch = chars[Math.round(t * (n - 1))];
      if (s.ascii.edges) {
        const L = (xx, yy) => { const q = info(xx, yy); return q.l * q.a; };
        const gx = L(x + 1, y) - L(x - 1, y), gy = L(x, y + 1) - L(x, y - 1);
        if (Math.hypot(gx, gy) > s.ascii.edgeTh) {
          const ang = Math.atan2(gy, gx);
          let q = Math.floor((ang + Math.PI / 8) / (Math.PI / 4)) % 4;
          if (q < 0) q += 4;
          ch = ['|', '/', '-', '\\'][q];
        }
      }
      line += ch;
    }
    lines.push(line.replace(/\s+$/, ''));
  }
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.join('\n');
}

function openText() {
  const tileOn = app.s.mosaic.on || app.s.grid.on;
  if (!app.s.ascii.on && !tileOn) {
    app.s.ascii.on = true;
    onStateChange();
  }
  renderFrame(performance.now());
  const d = renderer.readCells();
  if (!d) { toast('Kein Raster aktiv'); return; }
  const text = cellsToText(d);
  const body = el('div');
  const ta = el('textarea', 'ascii-out');
  ta.value = text;
  ta.spellcheck = false;
  ta.setAttribute('autocorrect', 'off');
  ta.autocapitalize = 'off';
  ta.wrap = 'off';
  const fitFs = () => {
    const w = $('sheetBody').clientWidth - 24;
    return clamp(Math.floor((w / Math.max(10, d.w)) / 0.6 * 10) / 10, 3, 14);
  };
  const g = el('div', 'group');
  const row = el('div', 'row');
  const head = el('div', 'row-head');
  const val = el('span', 'row-value');
  head.append(el('span', 'row-label', 'Schriftgröße'), val);
  const r = el('input');
  r.type = 'range'; r.min = 3; r.max = 14; r.step = 0.5;
  const paint = () => {
    val.textContent = `${r.value} px`;
    r.style.setProperty('--p', `${((r.value - 3) / 11) * 100}%`);
    ta.style.setProperty('--fs', `${r.value}px`);
  };
  r.addEventListener('input', paint);
  row.append(head, r);
  g.append(row);
  const actions = el('div', 'btn-row');
  const copy = el('button', 'btn primary');
  copy.type = 'button';
  copy.append(icon('copy'), el('span', null, 'Kopieren'));
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(ta.value); toast('Kopiert'); } catch {
      ta.select(); document.execCommand?.('copy'); toast('Kopiert');
    }
  });
  const share = el('button', 'btn');
  share.type = 'button';
  share.append(icon('share'), el('span', null, 'Teilen'));
  share.addEventListener('click', () => shareBlob(new Blob([ta.value], { type: 'text/plain' }), `glyph-${stamp()}.txt`, ta.value));
  const again = el('button', 'btn');
  again.type = 'button';
  again.append(icon('refresh'), el('span', null, 'Neu'));
  again.addEventListener('click', () => {
    renderFrame(performance.now());
    const dd = renderer.readCells();
    if (dd) ta.value = cellsToText(dd);
  });
  actions.append(copy, share, again);
  body.append(actions, g, ta);
  sheet.open({ id: 'text', title: 'ASCII-Text', sub: `${d.w} × ${d.h} Zeichen · bearbeitbar`, body, size: 'full' });
  requestAnimationFrame(() => { r.value = fitFs(); paint(); });
}

// ---------------------------------------------------------------- export
async function shareBlob(blob, name, text) {
  const file = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
    if (text && navigator.share) { await navigator.share({ text }); return; }
  } catch (e) {
    if (e.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

function showResult(blob, kind) {
  const url = URL.createObjectURL(blob);
  const body = el('div');
  let media;
  if (kind === 'video') {
    media = el('video', 'media-preview');
    media.src = url; media.loop = true; media.muted = true; media.playsInline = true; media.autoplay = true;
    media.setAttribute('playsinline', '');
  } else {
    media = el('img', 'media-preview');
    media.src = url;
    if (app.s.matte.on && app.s.matte.fill === 'transparent') media.classList.add('checker');
  }
  const ext = kind === 'video' ? (blob.type.includes('mp4') ? 'mp4' : 'webm') : 'png';
  const name = `glyph-${stamp()}.${ext}`;
  const share = el('button', 'btn primary');
  share.type = 'button';
  share.append(icon('share'), el('span', null, 'Sichern oder teilen'));
  share.addEventListener('click', () => shareBlob(blob, name));
  const dl = el('button', 'btn');
  dl.type = 'button';
  dl.append(icon('save'), el('span', null, 'Herunterladen'));
  dl.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  });
  body.append(media, share, dl);
  const sizeKb = Math.round(blob.size / 1024);
  sheet.open({
    id: 'result', title: kind === 'video' ? 'Aufnahme' : 'Bild',
    sub: `${ext.toUpperCase()} · ${sizeKb > 1024 ? (sizeKb / 1024).toFixed(1) + ' MB' : sizeKb + ' KB'}`,
    body, size: 'full',
    onClose: () => setTimeout(() => URL.revokeObjectURL(url), 1000),
  });
}

function snapshot() {
  // Copy the WebGL canvas into a 2D canvas in the same task it was drawn in
  // (works without preserveDrawingBuffer, also on Safari).
  renderFrame(performance.now());
  const c = document.createElement('canvas');
  c.width = canvas.width; c.height = canvas.height;
  c.getContext('2d').drawImage(canvas, 0, 0);
  c.toBlob((b) => { if (b) showResult(b, 'image'); else toast('Bild konnte nicht erstellt werden'); }, 'image/png');
}

let recTimer = 0, recStart = 0, recAuto = 0;
function toggleRecord() {
  if (app.recorder) { app.recorder.stop(); return; }
  if (!canvas.captureStream || !window.MediaRecorder) { toast('Aufnahme wird von diesem Browser nicht unterstützt'); return; }
  const types = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = types.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
  const streamOut = canvas.captureStream(30);
  let rec;
  try {
    rec = new MediaRecorder(streamOut, mime ? { mimeType: mime, videoBitsPerSecond: 10e6 } : undefined);
  } catch {
    toast('Aufnahme konnte nicht starten');
    return;
  }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    clearInterval(recTimer);
    clearTimeout(recAuto);
    app.recorder = null;
    $('btnRecord').classList.remove('rec');
    $('recPill').classList.remove('on');
    streamOut.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: rec.mimeType || mime || 'video/mp4' });
    if (blob.size > 0) showResult(blob, 'video');
  };
  const src = app.src;
  if (src.kind === 'gif') {
    src.idx = 0; src.acc = 0; src.dirty = true;
    app.playing = true; syncPlay();
    const loop = src.loopMs / app.speed;
    const dur = clamp(Math.ceil(2500 / loop) * loop, 1000, 20000);
    recAuto = setTimeout(() => app.recorder && app.recorder.stop(), dur + 120);
  } else {
    recAuto = setTimeout(() => app.recorder && app.recorder.stop(), 60000);
  }
  rec.start(200);
  app.recorder = rec;
  recStart = performance.now();
  $('btnRecord').classList.add('rec');
  $('recPill').classList.add('on');
  const tick = () => {
    const s = Math.floor((performance.now() - recStart) / 1000);
    $('recTime').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  tick();
  recTimer = setInterval(tick, 250);
}

// ---------------------------------------------------------------- buttons
function syncPlay() {
  const b = $('btnPlay');
  b.replaceChildren(icon(app.playing ? 'pause' : 'play'));
  b.setAttribute('aria-label', app.playing ? 'Pause' : 'Abspielen');
  if (app.src?.kind === 'video') { if (app.playing) video.play().catch(() => {}); else video.pause(); }
}
$('btnPlay').addEventListener('click', () => { app.playing = !app.playing; syncPlay(); });
$('btnLeft').addEventListener('click', () => {
  if (app.mode === 'scan') {
    $('scanFile').click();
  } else if (app.mode === 'cam') {
    app.facing = app.facing === 'user' ? 'environment' : 'user';
    startCamera();
  } else openSearch();
});
$('btnRight').addEventListener('click', () => {
  if (app.mode === 'scan') setScanNav(app.s.scan.nav === 'look' ? 'orbit' : 'look');
  else if (app.mode === 'cam') capturePlate();
  else $('file').click();
});
$('file').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  sheet.close();
  loadFile(f);
});
$('btnText').addEventListener('click', openText);
$('btnSnap').addEventListener('click', snapshot);
$('btnRecord').addEventListener('click', toggleRecord);
$('btnSettings').addEventListener('click', openSettings);
$('srcPill').addEventListener('click', () => {
  if (app.mode === 'gif') openSearch();
  else if (app.mode === 'scan') openPanel('scan');
});
$('scanFile').addEventListener('change', (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  sheet.close();
  loadScanFiles(files);
});

// drag & drop on desktop
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files || [])];
  if (files.some((f) => isScanFile(f.name))) loadScanFiles(files);
  else if (files[0]) loadFile(files[0]);
});

// ---------------------------------------------------------------- render loop
let last = performance.now();
let frameNo = 0;
let fpsEma = 60;
let maskBusy = 0;

function updateSource(dt, now) {
  const src = app.src;
  if (!src) return false;
  if (src.kind === 'scan') {
    if (!scene?.scan) return false;
    const cw = renderer.cssW || 300, ch = renderer.cssH || 300;
    const lim = { eco: 480, balanced: 640, max: 820 }[app.quality] || 640;
    const k = Math.min(lim / Math.max(cw, ch), dpr());
    const w = Math.max(16, Math.round(cw * k)), h = Math.max(16, Math.round(ch * k));
    const set = app.playing ? app.s.scan : { ...app.s.scan, auto: false };
    const tex = scene.render(set, scanCam, w, h, dt * app.speed, app.s.scan.gyro ? app.orient : null);
    renderer.activeSrc = tex;
    renderer.setSourceSize(w, h);
    src.frameChanged = true;
    return true;
  }
  if (src.kind === 'demo') {
    if (app.playing) src.t += dt * app.speed;
    renderer.renderDemo(src.t);
    return true;
  }
  if (src.kind === 'gif') {
    const n = src.frames.length;
    if (app.playing && n > 1) {
      src.acc += dt * 1000 * app.speed;
      let guard = 0;
      while (src.acc >= src.delays[src.idx] && guard++ < n) {
        src.acc -= src.delays[src.idx];
        src.idx = (src.idx + 1) % n;
        src.dirty = true;
      }
      if (guard >= n) src.acc = 0;
      const done = src.delays.slice(0, src.idx).reduce((a, b) => a + b, 0) + src.acc;
      $('progress').style.width = `${(done / src.loopMs) * 100}%`;
    }
    if (src.dirty) {
      renderer.upload(src.frames[src.idx], src.w, src.h);
      src.dirty = false;
      src.frameChanged = true;
    }
    return true;
  }
  if (src.kind === 'image') {
    if (src.dirty) { renderer.upload(src.bitmap, src.w, src.h); src.dirty = false; src.frameChanged = true; }
    return true;
  }
  if (src.kind === 'camera' || src.kind === 'video') {
    const v = src.video;
    if (v.readyState < 2 || !v.videoWidth) return !!renderer.activeSrc;
    if (v.videoWidth !== src.w || v.videoHeight !== src.h) {
      src.w = v.videoWidth; src.h = v.videoHeight;
      layout();
      src.newFrame = true;
    }
    const fresh = src.rvfc ? src.newFrame : true;
    if ((app.playing || !renderer.activeSrc) && (fresh || src.kind === 'video')) {
      renderer.upload(v, src.w, src.h);
      src.newFrame = false;
      src.frameChanged = true;
    }
    return true;
  }
  return false;
}

function updateMask(now) {
  const src = app.src;
  if (app.s.cutout.mode !== 'person' || !app.s.cutout.on || segmenter.state !== 'ready') return;
  if (src.kind === 'gif' || src.kind === 'image') {
    if (!src.frameChanged && renderer.maskReady) return;
    const key = src.kind === 'gif' ? src.idx : 0;
    let m = src.masks.get(key);
    if (!m) {
      m = segmenter.run(src.kind === 'gif' ? src.frames[src.idx] : src.bitmap);
      if (m) src.masks.set(key, m);
    }
    if (m) renderer.setMask(m.bytes, m.w, m.h);
  } else if (src.kind === 'camera' || src.kind === 'video') {
    if (now - maskBusy < 45 || !src.frameChanged) return;
    maskBusy = now;
    const m = segmenter.run(src.video);
    if (m) renderer.setMask(m.bytes, m.w, m.h);
  } else if (src.kind === 'demo') {
    // nothing meaningful to segment
  }
}

function renderFrame(now) {
  const t = now / 1000;
  const key = resolveKey(now);
  renderer.setCharset(app.s.ascii.charset, app.s.ascii.weight);
  renderer.render(app.s, {
    time: t,
    dt: renderer._lastDt || 0.016,
    mirror: !!app.src?.mirror,
    keyMode: key.mode,
    keyColor: key.color,
    levels: app.s.color.auto ? app.levels : [0, 1],
  });
}

function tick(now) {
  requestAnimationFrame(tick);
  if (document.hidden) { last = now; return; }
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frameNo++;
  if (!updateSource(dt, now)) return;
  updateMask(now);
  if (app.src) app.src.frameChanged = false;

  // drag spring-back in 3D
  if (!drag && renderer.drag) {
    renderer.drag.yaw *= 0.94;
    renderer.drag.pitch *= 0.94;
    if (Math.abs(renderer.drag.yaw) + Math.abs(renderer.drag.pitch) < 0.001) renderer.drag = null;
  }
  renderer._lastDt = dt;
  const kL = 1 - Math.exp(-dt * 4);
  app.levels[0] += (app.levelsTarget[0] - app.levels[0]) * kL;
  app.levels[1] += (app.levelsTarget[1] - app.levels[1]) * kL;
  renderFrame(now);
  const cellMode = app.s.ascii.on || app.s.mosaic.on || app.s.grid.on;
  if (cellMode) {
    const d = renderer.pollCellRead();
    if (d) {
      if (app.s.color.auto) app.levelsTarget = computeLevels(d);
      ambientFromCells(d);
    }
    if (frameNo % 6 === 0) renderer.startCellRead();
  } else if (frameNo % 10 === 0) {
    try { actx.drawImage(canvas, 0, 0, ambient.width, ambient.height); } catch { /* ignore */ }
  }

  // card tilt
  const still = app.s.depth.on || app.mode === 'scan';
  const gx = still ? 0 : (tilt.gx || 0), gy = still ? 0 : (tilt.gy || 0);
  tilt.x += ((tilt.tx + gx) - tilt.x) * 0.12;
  tilt.y += ((tilt.ty + gy) - tilt.y) * 0.12;
  card.style.transform = `rotateY(${tilt.x.toFixed(2)}deg) rotateX(${tilt.y.toFixed(2)}deg)`;
  card.style.setProperty('--sx', `${50 + tilt.x * 4}%`);
  card.style.setProperty('--sy', `${-tilt.y * 4}%`);

  if (app.showFps) {
    fpsEma += ((1 / Math.max(dt, 1e-3)) - fpsEma) * 0.05;
    if (frameNo % 15 === 0) {
      const g = renderer.grid || [0, 0];
      $('fps').textContent = `${Math.round(fpsEma)} fps · ${g[0]}×${g[1]}`;
    }
  }
}

canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
canvas.addEventListener('webglcontextrestored', () => {
  renderer.init();
  scene?.init();
  if (app.src) {
    if (app.src.dirty !== undefined) app.src.dirty = true;
    if (app.src.plate) renderer.setPlateImage(app.src.plate);
    if (app.src.kind === 'camera') app.src.plateCaptured = false;
  }
  layout();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && app.mode === 'cam' && !stream) startCamera();
});

// ---------------------------------------------------------------- boot
buildPresets();
buildDock();
$('fps').hidden = !app.showFps;
card.classList.toggle('transparent', app.s.matte.on && app.s.matte.fill === 'transparent');
setSource(demoSource());
syncPlay();
requestAnimationFrame(tick);
if (!store.get('gl.seen')) {
  store.set('gl.seen', '1');
  setTimeout(() => toast('Suche ein GIF oder starte die Kamera', 3200), 900);
}

// deep link: ?gif=<url>
const qp = new URLSearchParams(location.search);
if (qp.get('gif')) loadUrl(qp.get('gif'), 'Link');
if (qp.get('mode') === 'cam') setMode('cam');
if (qp.get('mode') === 'scan') setMode('scan');

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// expose for debugging
window.glyph = { app, renderer, loadUrl, setMode, openPanel, applyPreset, PRESETS, scanCam, loadScanFiles, get scene() { return scene; } };
