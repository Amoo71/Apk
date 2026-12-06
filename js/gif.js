// Minimal, dependency-free GIF decoder.
// Returns fully composited RGBA frames (disposal methods handled) plus delays.

const MAX_CODES = 4096;

function lzwDecode(minCodeSize, data, pixelCount) {
  const out = new Uint8Array(pixelCount);
  const prefix = new Int16Array(MAX_CODES);
  const suffix = new Uint8Array(MAX_CODES);
  const stack = new Uint8Array(MAX_CODES + 1);
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;
  let avail = clear + 2;
  let oldCode = -1;
  let first = 0;
  for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; }

  let datum = 0, bits = 0, pi = 0, op = 0;
  const len = data.length;

  while (op < pixelCount) {
    while (bits < codeSize) {
      if (pi >= len) return out;
      datum |= data[pi++] << bits;
      bits += 8;
    }
    let code = datum & codeMask;
    datum >>>= codeSize;
    bits -= codeSize;

    if (code === clear) {
      codeSize = minCodeSize + 1;
      codeMask = (1 << codeSize) - 1;
      avail = clear + 2;
      oldCode = -1;
      continue;
    }
    if (code === eoi) break;

    if (oldCode === -1) {
      if (code >= clear) continue; // corrupt stream, skip
      out[op++] = suffix[code];
      oldCode = code;
      first = code;
      continue;
    }

    const inCode = code;
    let sp = 0;
    if (code >= avail) {
      stack[sp++] = first;
      code = oldCode;
    }
    while (code > eoi) {
      stack[sp++] = suffix[code];
      code = prefix[code];
    }
    first = suffix[code];
    stack[sp++] = first;

    if (avail < MAX_CODES) {
      prefix[avail] = oldCode;
      suffix[avail] = first;
      avail++;
      if ((avail & codeMask) === 0 && avail < MAX_CODES) {
        codeSize++;
        codeMask += avail;
      }
    }
    oldCode = inCode;
    while (sp > 0 && op < pixelCount) out[op++] = stack[--sp];
  }
  return out;
}

function readSubBlocks(bytes, p) {
  // Concatenate data sub-blocks starting at p. Returns [Uint8Array, newPos].
  let total = 0;
  let q = p;
  while (q < bytes.length) {
    const n = bytes[q];
    if (n === 0) break;
    total += n;
    q += n + 1;
  }
  const out = new Uint8Array(total);
  let o = 0;
  q = p;
  while (q < bytes.length) {
    const n = bytes[q++];
    if (n === 0) break;
    out.set(bytes.subarray(q, q + n), o);
    o += n;
    q += n;
  }
  return [out, q];
}

function skipSubBlocks(bytes, p) {
  while (p < bytes.length) {
    const n = bytes[p++];
    if (n === 0) break;
    p += n;
  }
  return p;
}

function readPalette(bytes, p, size) {
  const pal = new Uint8Array(size * 3);
  pal.set(bytes.subarray(p, p + size * 3));
  return pal;
}

export function isGif(bytes) {
  return bytes.length > 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
}

/**
 * Decode an animated GIF.
 * @param {ArrayBuffer|Uint8Array} buffer
 * @param {{maxFrames?:number, maxBytes?:number}} opts
 * @returns {{width:number,height:number,frames:ImageData[],delays:number[]}}
 */
export function decodeGif(buffer, opts = {}) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!isGif(bytes)) throw new Error('Keine GIF-Datei');
  const maxFrames = opts.maxFrames ?? 300;
  const maxBytes = opts.maxBytes ?? 180e6;

  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  const packed = bytes[10];
  let p = 13;
  let gct = null;
  if (packed & 0x80) {
    const size = 1 << ((packed & 7) + 1);
    gct = readPalette(bytes, p, size);
    p += size * 3;
  }

  const frameBytes = width * height * 4;
  const frameLimit = Math.max(1, Math.min(maxFrames, Math.floor(maxBytes / frameBytes)));

  const canvas = new Uint8ClampedArray(frameBytes); // compositing buffer
  let saved = null;
  const frames = [];
  const delays = [];

  let gce = { disposal: 0, transparent: -1, delay: 10 };
  let prev = null; // {disposal, x, y, w, h}

  while (p < bytes.length && frames.length < frameLimit) {
    const block = bytes[p++];
    if (block === 0x3B) break; // trailer
    if (block === 0x21) {
      const label = bytes[p++];
      if (label === 0xF9) {
        const size = bytes[p];
        const pk = bytes[p + 1];
        const delay = bytes[p + 2] | (bytes[p + 3] << 8);
        const tIndex = bytes[p + 4];
        gce = {
          disposal: (pk >> 2) & 7,
          transparent: (pk & 1) ? tIndex : -1,
          delay,
        };
        p += size + 1;
        p = skipSubBlocks(bytes, p);
      } else {
        p = skipSubBlocks(bytes, p);
      }
      continue;
    }
    if (block !== 0x2C) {
      // Unknown block: bail out gracefully.
      break;
    }

    const fx = bytes[p] | (bytes[p + 1] << 8);
    const fy = bytes[p + 2] | (bytes[p + 3] << 8);
    const fw = bytes[p + 4] | (bytes[p + 5] << 8);
    const fh = bytes[p + 6] | (bytes[p + 7] << 8);
    const fpk = bytes[p + 8];
    p += 9;
    let pal = gct;
    if (fpk & 0x80) {
      const size = 1 << ((fpk & 7) + 1);
      pal = readPalette(bytes, p, size);
      p += size * 3;
    }
    const interlaced = !!(fpk & 0x40);
    const minCode = bytes[p++];
    let data;
    [data, p] = readSubBlocks(bytes, p);

    // Apply disposal of the previous frame.
    if (prev) {
      if (prev.disposal === 2) {
        for (let y = prev.y; y < prev.y + prev.h && y < height; y++) {
          const row = y * width;
          for (let x = prev.x; x < prev.x + prev.w && x < width; x++) {
            const i = (row + x) * 4;
            canvas[i] = canvas[i + 1] = canvas[i + 2] = canvas[i + 3] = 0;
          }
        }
      } else if (prev.disposal === 3 && saved) {
        canvas.set(saved);
      }
    }
    if (gce.disposal === 3) saved = canvas.slice();

    if (pal && fw > 0 && fh > 0) {
      const indices = lzwDecode(minCode, data, fw * fh);
      const t = gce.transparent;
      const palLen = pal.length / 3;
      const drawRow = (srcRow, dstY) => {
        if (dstY < 0 || dstY >= height) return;
        const srcOff = srcRow * fw;
        const dstOff = dstY * width;
        for (let x = 0; x < fw; x++) {
          const dx = fx + x;
          if (dx >= width) break;
          const ci = indices[srcOff + x];
          if (ci === t || ci >= palLen) continue;
          const o = (dstOff + dx) * 4;
          const pi3 = ci * 3;
          canvas[o] = pal[pi3];
          canvas[o + 1] = pal[pi3 + 1];
          canvas[o + 2] = pal[pi3 + 2];
          canvas[o + 3] = 255;
        }
      };
      if (interlaced) {
        let r = 0;
        const passes = [[0, 8], [4, 8], [2, 4], [1, 2]];
        for (const [start, step] of passes) {
          for (let y = start; y < fh; y += step) drawRow(r++, fy + y);
        }
      } else {
        for (let y = 0; y < fh; y++) drawRow(y, fy + y);
      }
    }

    frames.push(new ImageData(canvas.slice(), width, height));
    // Browsers clamp tiny delays to 100ms; mimic that.
    const d = gce.delay <= 1 ? 100 : gce.delay * 10;
    delays.push(d);

    prev = { disposal: gce.disposal, x: fx, y: fy, w: fw, h: fh };
    gce = { disposal: 0, transparent: -1, delay: 10 };
  }

  if (!frames.length) throw new Error('GIF enthält keine Frames');
  return { width, height, frames, delays };
}
