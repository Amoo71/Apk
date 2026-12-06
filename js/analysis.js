// CPU-side helpers: background colour estimation and temporal median plates.

/**
 * Find the dominant colour along the image border.
 * @param {ImageData} img
 * @returns {{color:number[], share:number, transparent:number}}
 */
export function dominantBorderColor(img) {
  const { data, width: w, height: h } = img;
  const counts = new Map();
  let total = 0, transparent = 0;
  const inset = Math.max(1, Math.round(Math.min(w, h) * 0.02));
  const step = Math.max(1, Math.round((w + h) / 400));
  const visit = (x, y) => {
    const i = (y * w + x) * 4;
    total++;
    if (data[i + 3] < 128) { transparent++; return; }
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    let e = counts.get(key);
    if (!e) { e = [0, 0, 0, 0]; counts.set(key, e); }
    e[0]++; e[1] += data[i]; e[2] += data[i + 1]; e[3] += data[i + 2];
  };
  for (let d = 0; d < inset; d++) {
    for (let x = 0; x < w; x += step) { visit(x, d); visit(x, h - 1 - d); }
    for (let y = 0; y < h; y += step) { visit(d, y); visit(w - 1 - d, y); }
  }
  // Merge each bucket with its direct neighbours so gradients/noise still count.
  let best = null, bestCount = 0;
  for (const [key, e] of counts) {
    const r = key >> 8, g = (key >> 4) & 15, b = key & 15;
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
      const rr = r + dr, gg = g + dg, bb = b + db;
      if (rr < 0 || gg < 0 || bb < 0 || rr > 15 || gg > 15 || bb > 15) continue;
      const o = counts.get((rr << 8) | (gg << 4) | bb);
      if (o) n += o[0];
    }
    if (n > bestCount) { bestCount = n; best = e; }
  }
  const opaque = Math.max(1, total - transparent);
  const color = best ? [best[1] / best[0] / 255, best[2] / best[0] / 255, best[3] / best[0] / 255] : [0, 0, 0];
  return { color, share: bestCount / opaque, transparent: transparent / Math.max(1, total) };
}

/**
 * Per-pixel temporal median (by luminance) over a set of frames.
 * Gives a clean background plate for GIFs with a static camera.
 * @param {ImageData[]} frames
 * @returns {ImageData}
 */
export function medianPlate(frames) {
  const { width: W, height: H } = frames[0];
  const n = Math.min(frames.length, 25);
  const picks = [];
  for (let i = 0; i < n; i++) picks.push(frames[Math.floor(i * frames.length / n)].data);
  const step = Math.max(1, Math.ceil(Math.max(W, H) / 360));
  const w = Math.ceil(W / step), h = Math.ceil(H / step);
  const out = new ImageData(w, h);
  const o = out.data;
  const lum = new Float32Array(n);
  const idx = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = ((y * step) * W + x * step) * 4;
      for (let k = 0; k < n; k++) {
        const d = picks[k];
        lum[k] = d[si] * 0.299 + d[si + 1] * 0.587 + d[si + 2] * 0.114 + (d[si + 3] < 128 ? -1000 : 0);
        idx[k] = k;
      }
      // insertion sort indices by luminance
      for (let a = 1; a < n; a++) {
        const li = idx[a], lv = lum[li];
        let b = a - 1;
        while (b >= 0 && lum[idx[b]] > lv) { idx[b + 1] = idx[b]; b--; }
        idx[b + 1] = li;
      }
      const d = picks[idx[n >> 1]];
      const oi = (y * w + x) * 4;
      o[oi] = d[si]; o[oi + 1] = d[si + 1]; o[oi + 2] = d[si + 2]; o[oi + 3] = 255;
    }
  }
  return out;
}

/** Draw any drawable into a small canvas and return its ImageData. */
export function snapshotSmall(source, sw, sh, max = 96) {
  const s = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(2, Math.round(sw * s)), h = Math.max(2, Math.round(sh * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (source instanceof ImageData) {
    const tmp = document.createElement('canvas');
    tmp.width = sw; tmp.height = sh;
    tmp.getContext('2d').putImageData(source, 0, 0);
    x.drawImage(tmp, 0, 0, w, h);
  } else {
    x.drawImage(source, 0, 0, w, h);
  }
  return x.getImageData(0, 0, w, h);
}
