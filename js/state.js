// Effect parameters, presets and the panel schema the UI is built from.

export const CHARSETS = [
  { id: 'classic', label: 'Klassik', chars: ' .:-=+*#%@' },
  { id: 'dense', label: 'Dicht', chars: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$" },
  { id: 'blocks', label: 'Blöcke', chars: ' ░▒▓█' },
  { id: 'braille', label: 'Braille', chars: ' ⠁⠃⠇⡇⣇⣧⣷⣿' },
  { id: 'dots', label: 'Punkte', chars: ' ·•●' },
  { id: 'binary', label: 'Binär', chars: ' 01' },
  { id: 'lines', label: 'Linien', chars: ' -=≡' },
];

export const DEFAULTS = {
  cutout: { on: true, mode: 'auto', tol: 0.3, soft: 0.25, spill: 0.5, color: '#00b140' },
  extract: { on: true, black: 0.04, white: 1, soft: 0.05, invert: false },
  mosaic: { on: true, size: 11, aspect: 1, gap: 0.1, radius: 0.35, levels: 0, tileDim: 0.26 },
  grid: { on: true, shape: 'square', byLum: true, sizeMin: 0.3, sizeMax: 1, rotate: 0, rotLum: 0, spin: 0, outline: 0 },
  matte: { on: true, source: 'alpha', invert: false, threshold: 0.35, soft: 0.12, fill: 'color', bg: '#000000', dim: 0.3 },
  ascii: { on: true, set: 'classic', charset: ' .:-=+*#%@', weight: 600, invert: false, edges: false, edgeTh: 0.2, knockout: false },
  color: { mode: 'source', auto: true, boost: 0.6, ink: '#f5f5f7', inkB: '#ff9f0a', exposure: 0, contrast: 1.1, saturation: 1.15, gamma: 1 },
  depth: { on: false, amount: 160, wave: 0, orbit: 0.7, tilt: 0.35, zoom: 0.82, gyro: true },
  scan: { nav: 'orbit', shade: 'depth', point: 1, fog: 0.55, cut: 1, dollhouse: true, auto: true, gyro: true, up: 'auto' },
};

export const clone = (o) => JSON.parse(JSON.stringify(o));

export function deepMerge(base, patch) {
  const out = clone(base);
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') {
      out[k] = { ...out[k], ...v };
    } else {
      out[k] = v;
    }
  }
  return out;
}

const off = { on: false };

export const PRESETS = [
  { id: 'stack', label: 'Alles', patch: {} },
  {
    id: 'ascii', label: 'ASCII',
    patch: { mosaic: { ...off, size: 9 }, grid: off, extract: off },
  },
  {
    id: 'mono', label: 'Mono',
    patch: {
      mosaic: { on: false, size: 8 }, grid: off, extract: off,
      ascii: { set: 'dense', charset: CHARSETS[1].chars, weight: 500, edges: true },
      color: { mode: 'mono', ink: '#f5f5f7', contrast: 1.25 },
    },
  },
  {
    id: 'halftone', label: 'Raster',
    patch: {
      mosaic: { on: false, size: 10, gap: 0.02 }, ascii: off, extract: off,
      grid: { on: true, shape: 'circle', byLum: true, sizeMin: 0.04, sizeMax: 1.05 },
      matte: { bg: '#efece6' },
      color: { mode: 'mono', ink: '#141414', contrast: 1.2 },
    },
  },
  {
    id: 'tiles', label: 'Mosaik',
    patch: {
      mosaic: { on: true, size: 18, gap: 0.12, radius: 0.32, levels: 6 },
      grid: off, ascii: off, extract: off,
      color: { saturation: 1.3 },
    },
  },
  {
    id: 'braille', label: 'Braille',
    patch: {
      mosaic: { on: false, size: 7 }, grid: off, extract: off,
      ascii: { set: 'braille', charset: CHARSETS[3].chars, weight: 600 },
      color: { mode: 'gradient', ink: '#3a3a3c', inkB: '#ffd60a', contrast: 1.3 },
    },
  },
  {
    id: 'blocks', label: 'Blöcke',
    patch: {
      mosaic: { on: false, size: 8, aspect: 1.25 }, grid: off,
      ascii: { set: 'blocks', charset: CHARSETS[2].chars },
      color: { mode: 'source', saturation: 1.4 },
    },
  },
  {
    id: 'depth', label: 'Tiefe',
    patch: {
      mosaic: { size: 12 },
      grid: { shape: 'circle', sizeMin: 0.45 },
      depth: { on: true, amount: 220, wave: 14 },
    },
  },
  {
    id: 'diamonds', label: 'Rauten',
    patch: {
      mosaic: { on: false, size: 13, gap: 0 }, ascii: off,
      grid: { on: true, shape: 'diamond', byLum: true, sizeMin: 0.1, sizeMax: 1.1, rotLum: 0.5 },
      color: { mode: 'gradient', ink: '#0a84ff', inkB: '#ffffff' },
    },
  },
  {
    id: 'negative', label: 'Negativ',
    patch: {
      mosaic: { on: false, size: 9 }, grid: off, extract: off,
      matte: { invert: true, fill: 'blur', dim: 0.0 },
      color: { mode: 'mono', ink: '#f5f5f7' },
    },
  },
  {
    id: 'sticker', label: 'Sticker',
    patch: {
      mosaic: off, grid: off, ascii: off, extract: off,
      matte: { fill: 'transparent' },
    },
  },
];

// ---------- panel schema ----------
const RASTER = [
  { type: 'section', label: 'Raster' },
  { type: 'slider', path: 'mosaic.size', label: 'Zellgröße', min: 4, max: 48, step: 1, fmt: (v) => `${v} pt` },
  { type: 'slider', path: 'mosaic.aspect', label: 'Seitenverhältnis', min: 0.5, max: 2, step: 0.05, fmt: (v) => `1 : ${v.toFixed(2)}` },
];

const pct = (v) => `${Math.round(v * 100)} %`;
const num = (d = 2) => (v) => Number(v).toFixed(d);

export const PANELS = [
  {
    id: 'cutout', title: 'Freistellen', icon: 'cutout', sub: 'Hintergrund entfernen',
    controls: [
      { type: 'seg', path: 'cutout.mode', options: [['auto', 'Auto'], ['color', 'Farbe'], ['motion', 'Bewegung'], ['person', 'Person']] },
      { type: 'note', id: 'cutoutNote' },
      { type: 'button', action: 'plate', label: 'Hintergrund aufnehmen', icon: 'plate', show: (s, a) => s.cutout.mode === 'motion' && a.live },
      { type: 'color', path: 'cutout.color', label: 'Keyfarbe', show: (s) => s.cutout.mode === 'color' },
      { type: 'button', action: 'pick', label: 'Farbe im Bild antippen', icon: 'eyedropper', show: (s) => s.cutout.mode === 'color' },
      { type: 'slider', path: 'cutout.tol', label: 'Toleranz', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'cutout.soft', label: 'Weiche Kante', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'cutout.spill', label: 'Farbsaum entfernen', min: 0, max: 1, step: 0.01, fmt: pct, show: (s) => s.cutout.mode === 'color' || s.cutout.mode === 'auto' },
    ],
  },
  {
    id: 'extract', title: 'Extract', icon: 'extract', sub: 'Luma-Key: nur einen Helligkeitsbereich behalten',
    controls: [
      { type: 'slider', path: 'extract.black', label: 'Schwarzpunkt', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'extract.white', label: 'Weißpunkt', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'extract.soft', label: 'Weichheit', min: 0, max: 0.5, step: 0.01, fmt: pct },
      { type: 'toggle', path: 'extract.invert', label: 'Bereich umkehren' },
    ],
  },
  {
    id: 'mosaic', title: 'Mosaik', icon: 'mosaic', sub: 'Bild in Kacheln zerlegen',
    controls: [
      ...RASTER,
      { type: 'section', label: 'Kacheln' },
      { type: 'slider', path: 'mosaic.gap', label: 'Abstand', min: 0, max: 0.7, step: 0.01, fmt: pct },
      { type: 'slider', path: 'mosaic.radius', label: 'Rundung', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'mosaic.levels', label: 'Farbstufen', min: 0, max: 16, step: 1, fmt: (v) => (v < 2 ? 'aus' : String(v)) },
      { type: 'slider', path: 'mosaic.tileDim', label: 'Kachel unter ASCII', min: 0, max: 1, step: 0.01, fmt: pct },
    ],
  },
  {
    id: 'grid', title: 'Raster', icon: 'grid', sub: 'Jede Zelle als Form',
    controls: [
      { type: 'shapes', path: 'grid.shape' },
      ...RASTER,
      { type: 'section', label: 'Form' },
      { type: 'toggle', path: 'grid.byLum', label: 'Größe nach Helligkeit' },
      { type: 'slider', path: 'grid.sizeMin', label: 'Kleinste Größe', min: 0, max: 1.2, step: 0.01, fmt: pct, show: (s) => s.grid.byLum },
      { type: 'slider', path: 'grid.sizeMax', label: 'Größte Größe', min: 0.1, max: 1.4, step: 0.01, fmt: pct },
      { type: 'slider', path: 'grid.outline', label: 'Kontur', min: 0, max: 1, step: 0.01, fmt: (v) => (v === 0 ? 'gefüllt' : pct(v)) },
      { type: 'slider', path: 'grid.rotate', label: 'Drehung', min: 0, max: 180, step: 1, fmt: (v) => `${v}°` },
      { type: 'slider', path: 'grid.rotLum', label: 'Drehung nach Helligkeit', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'grid.spin', label: 'Rotation', min: -2, max: 2, step: 0.05, fmt: num(2) },
    ],
  },
  {
    id: 'matte', title: 'Matte', icon: 'matte', sub: 'Set Matte: Maske & Hintergrund',
    controls: [
      { type: 'seg', path: 'matte.source', label: 'Maske aus', options: [['alpha', 'Freistellung'], ['luma', 'Helligkeit'], ['none', 'Keine']] },
      { type: 'toggle', path: 'matte.invert', label: 'Maske umkehren' },
      { type: 'slider', path: 'matte.threshold', label: 'Schwelle', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'matte.soft', label: 'Kante', min: 0, max: 0.5, step: 0.01, fmt: pct },
      { type: 'section', label: 'Hintergrund' },
      { type: 'seg', path: 'matte.fill', options: [['color', 'Farbe'], ['original', 'Original'], ['blur', 'Weich'], ['transparent', 'Leer']] },
      { type: 'color', path: 'matte.bg', label: 'Farbe', show: (s) => s.matte.fill === 'color', swatches: ['#000000', '#0b0b0f', '#1c1c1e', '#efece6', '#ffffff', '#0a2a66'] },
      { type: 'slider', path: 'matte.dim', label: 'Helligkeit', min: 0, max: 1, step: 0.01, fmt: pct, show: (s) => s.matte.fill === 'original' || s.matte.fill === 'blur' },
    ],
  },
  {
    id: 'ascii', title: 'ASCII', icon: 'ascii', sub: 'Zeichen statt Pixel',
    controls: [
      { type: 'charsets', path: 'ascii.set' },
      { type: 'text', path: 'ascii.charset', label: 'Zeichen · dunkel → hell' },
      ...RASTER,
      { type: 'section', label: 'Zeichen' },
      { type: 'slider', path: 'ascii.weight', label: 'Strichstärke', min: 200, max: 900, step: 100, fmt: (v) => String(v) },
      { type: 'toggle', path: 'ascii.invert', label: 'Helligkeit umkehren' },
      { type: 'toggle', path: 'ascii.edges', label: 'Kanten-Zeichen  | / - \\' },
      { type: 'slider', path: 'ascii.edgeTh', label: 'Kanten-Schwelle', min: 0.02, max: 0.6, step: 0.01, fmt: pct, show: (s) => s.ascii.edges },
      { type: 'toggle', path: 'ascii.knockout', label: 'Aus Kacheln stanzen', show: (s) => s.mosaic.on || s.grid.on },
    ],
  },
  {
    id: 'color', title: 'Farbe', icon: 'color', sub: 'Tonwerte & Einfärbung', noToggle: true,
    controls: [
      { type: 'seg', path: 'color.mode', options: [['source', 'Original'], ['mono', 'Mono'], ['gradient', 'Verlauf']] },
      { type: 'color', path: 'color.ink', label: 'Farbe', show: (s) => s.color.mode === 'mono', swatches: ['#f5f5f7', '#30d158', '#ffd60a', '#ff9f0a', '#0a84ff', '#141414'] },
      { type: 'color', path: 'color.ink', label: 'Schatten', show: (s) => s.color.mode === 'gradient', swatches: ['#000000', '#1c1c1e', '#3a3a3c', '#0a2a66', '#3d0c11'] },
      { type: 'color', path: 'color.inkB', label: 'Licht', show: (s) => s.color.mode === 'gradient', swatches: ['#ffffff', '#ffd60a', '#ff9f0a', '#64d2ff', '#30d158'] },
      { type: 'section', label: 'Tonwerte' },
      { type: 'toggle', path: 'color.auto', label: 'Auto-Tonwert' },
      { type: 'slider', path: 'color.boost', label: 'Leuchtkraft', min: 0, max: 1, step: 0.01, fmt: pct, show: (s) => s.color.mode === 'source' },
      { type: 'slider', path: 'color.exposure', label: 'Belichtung', min: -2, max: 2, step: 0.05, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}` },
      { type: 'slider', path: 'color.contrast', label: 'Kontrast', min: 0.4, max: 2.5, step: 0.05, fmt: num(2) },
      { type: 'slider', path: 'color.saturation', label: 'Sättigung', min: 0, max: 2, step: 0.05, fmt: num(2) },
      { type: 'slider', path: 'color.gamma', label: 'Gamma', min: 0.4, max: 2.5, step: 0.05, fmt: num(2) },
    ],
  },
  {
    id: 'depth', title: '3D', icon: 'cube', sub: 'Zellen nach Helligkeit in die Tiefe',
    controls: [
      { type: 'slider', path: 'depth.amount', label: 'Tiefe', min: 0, max: 500, step: 5, fmt: (v) => String(v) },
      { type: 'slider', path: 'depth.wave', label: 'Welle', min: 0, max: 60, step: 1, fmt: (v) => String(v) },
      { type: 'slider', path: 'depth.orbit', label: 'Orbit', min: 0, max: 1.5, step: 0.05, fmt: num(2) },
      { type: 'slider', path: 'depth.tilt', label: 'Neigung', min: -1, max: 1, step: 0.05, fmt: num(2) },
      { type: 'slider', path: 'depth.zoom', label: 'Zoom', min: 0.4, max: 1.6, step: 0.02, fmt: num(2) },
      { type: 'toggle', path: 'depth.gyro', label: 'Mit Bewegung steuern' },
      { type: 'note', text: 'Ziehen auf dem Bild dreht die Szene.' },
    ],
  },
  {
    id: 'scan', title: 'Raum', icon: 'scan', sub: 'LiDAR-Scan als 3D-ASCII', noToggle: true, mode: 'scan',
    controls: [
      { type: 'seg', path: 'scan.nav', options: [['orbit', 'Von außen'], ['look', 'Im Raum']] },
      { type: 'note', id: 'scanNote' },
      { type: 'section', label: 'Darstellung' },
      { type: 'seg', path: 'scan.shade', options: [['depth', 'Tiefe'], ['color', 'Farbe'], ['light', 'Licht']] },
      { type: 'slider', path: 'scan.point', label: 'Punktgröße', min: 0.3, max: 3, step: 0.05, fmt: num(2) },
      { type: 'slider', path: 'scan.fog', label: 'Tiefenbereich', min: 0, max: 1, step: 0.01, fmt: pct },
      { type: 'slider', path: 'scan.cut', label: 'Höhe kappen', min: 0.2, max: 1, step: 0.01, fmt: (v) => (v >= 0.999 ? 'aus' : pct(v)) },
      { type: 'toggle', path: 'scan.dollhouse', label: 'Puppenhaus · Wände zur Kamera aus', show: (s) => s.scan.nav === 'orbit' },
      { type: 'toggle', path: 'scan.auto', label: 'Langsam drehen', show: (s) => s.scan.nav === 'orbit' },
      { type: 'toggle', path: 'scan.gyro', label: 'Mit iPhone-Bewegung steuern' },
      { type: 'seg', path: 'scan.up', label: 'Oben ist', options: [['auto', 'Auto'], ['y', 'Y'], ['z', 'Z']] },
      { type: 'button', action: 'scanImport', label: 'Scan importieren', icon: 'import' },
      { type: 'button', action: 'scanDemo', label: 'Demo-Raum laden', icon: 'cube' },
      { type: 'button', action: 'scanReset', label: 'Ansicht zurücksetzen', icon: 'refresh' },
      { type: 'note', text: 'Safari erlaubt Webseiten keinen Zugriff auf den LiDAR-Sensor. Scanne deinen Raum daher mit einer LiDAR-App (z. B. <b>3D Scanner App</b>, <b>Scaniverse</b> oder <b>Polycam</b>), exportiere als <b>PLY</b>, <b>OBJ</b>, <b>GLB</b>, <b>LAS</b>, <b>XYZ</b> oder <b>STL</b> und importiere die Datei hier. Alles bleibt auf dem Gerät.' },
    ],
  },
];

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
}
export function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]];
  o[keys[keys.length - 1]] = value;
}

/** localStorage that never throws (private mode, sandboxed frames). */
export const store = {
  get(k) { try { return window.localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { window.localStorage.setItem(k, v); } catch { /* ignore */ } },
};

const STORE = 'gl.state.v1';
/** Effect state; the room mode keeps its own look under a second key. */
export function loadState(key = STORE, fallback = null) {
  try {
    const saved = JSON.parse(store.get(key));
    if (saved) return deepMerge(DEFAULTS, saved);
  } catch { /* ignore */ }
  return fallback ? clone(fallback) : clone(DEFAULTS);
}
const saveTimers = {};
export function saveState(s, key = STORE) {
  clearTimeout(saveTimers[key]);
  saveTimers[key] = setTimeout(() => {
    store.set(key, JSON.stringify(s));
  }, 250);
}
