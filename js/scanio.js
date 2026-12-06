// 3D scan import: PLY (ascii/binary), OBJ, GLB/glTF, XYZ/PTS/TXT/CSV, LAS.
// Everything is converted to a list of "parts":
//   { mode: 'points'|'mesh', pos: Float32Array, col: Uint8Array|null (rgba),
//     nrm: Float32Array|null, uv: Float32Array|null, idx: Uint32Array|null, tex: ImageBitmap|null, base: [r,g,b] }

export const SCAN_EXT = ['ply', 'obj', 'glb', 'gltf', 'xyz', 'pts', 'txt', 'csv', 'las', 'usdz', 'laz', 'e57', 'fbx', 'stl', 'zip'];

export function isScanFile(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return SCAN_EXT.includes(ext);
}

const MAX_POINTS = 1_500_000;

// ---------------------------------------------------------------- helpers
function computeNormals(pos, idx) {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { n[k] += nx; n[k + 1] += ny; n[k + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

function decimate(part, max = MAX_POINTS) {
  const count = part.pos.length / 3;
  if (part.mode !== 'points' || count <= max) return part;
  const step = count / max;
  const pos = new Float32Array(max * 3);
  const col = part.col ? new Uint8Array(max * 4) : null;
  const nrm = part.nrm ? new Float32Array(max * 3) : null;
  for (let i = 0; i < max; i++) {
    const j = Math.floor(i * step);
    pos.set(part.pos.subarray(j * 3, j * 3 + 3), i * 3);
    if (col) col.set(part.col.subarray(j * 4, j * 4 + 4), i * 4);
    if (nrm) nrm.set(part.nrm.subarray(j * 3, j * 3 + 3), i * 3);
  }
  return { ...part, pos, col, nrm };
}

const textDecoder = new TextDecoder();

// ---------------------------------------------------------------- PLY
const PLY_TYPES = {
  char: ['getInt8', 1], int8: ['getInt8', 1], uchar: ['getUint8', 1], uint8: ['getUint8', 1],
  short: ['getInt16', 2], int16: ['getInt16', 2], ushort: ['getUint16', 2], uint16: ['getUint16', 2],
  int: ['getInt32', 4], int32: ['getInt32', 4], uint: ['getUint32', 4], uint32: ['getUint32', 4],
  float: ['getFloat32', 4], float32: ['getFloat32', 4], double: ['getFloat64', 8], float64: ['getFloat64', 8],
};

function parsePLY(bytes) {
  // header
  const headEnd = (() => {
    const s = textDecoder.decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)));
    const i = s.indexOf('end_header');
    if (i < 0) throw new Error('PLY-Header nicht gefunden');
    const nl = s.indexOf('\n', i);
    return { text: s.slice(0, i), offset: new TextEncoder().encode(s.slice(0, nl + 1)).length };
  })();
  const lines = headEnd.text.split(/\r?\n/);
  let format = 'ascii';
  const elements = [];
  for (const raw of lines) {
    const t = raw.trim().split(/\s+/);
    if (t[0] === 'format') format = t[1];
    else if (t[0] === 'element') elements.push({ name: t[1], count: Number(t[2]), props: [] });
    else if (t[0] === 'property' && elements.length) {
      const el = elements[elements.length - 1];
      if (t[1] === 'list') el.props.push({ list: true, countType: t[2], type: t[3], name: t[4] });
      else el.props.push({ type: t[1], name: t[2] });
    }
  }
  const vEl = elements.find((e) => e.name === 'vertex');
  if (!vEl) throw new Error('PLY ohne Punkte');
  const nV = vEl.count;
  const pos = new Float32Array(nV * 3);
  const names = vEl.props.map((p) => p.name);
  const pick = (...cands) => cands.map((c) => names.indexOf(c)).find((i) => i >= 0) ?? -1;
  const ix = pick('x'), iy = pick('y'), iz = pick('z');
  const ir = pick('red', 'diffuse_red', 'r'), ig = pick('green', 'diffuse_green', 'g'), ib = pick('blue', 'diffuse_blue', 'b');
  const inx = pick('nx', 'normal_x'), iny = pick('ny', 'normal_y'), inz = pick('nz', 'normal_z');
  const ius = pick('s', 'u', 'texture_u'), ivt = pick('t', 'v', 'texture_v');
  const hasCol = ir >= 0 && ig >= 0 && ib >= 0;
  const hasNrm = inx >= 0 && iny >= 0 && inz >= 0;
  const col = hasCol ? new Uint8Array(nV * 4) : null;
  const nrm = hasNrm ? new Float32Array(nV * 3) : null;
  const colIsFloat = hasCol && /float|double/.test(vEl.props[ir].type);
  const fEl = elements.find((e) => e.name === 'face');
  const tris = [];
  const vals = new Float64Array(vEl.props.length);

  const storeVertex = (i) => {
    pos[i * 3] = vals[ix]; pos[i * 3 + 1] = vals[iy]; pos[i * 3 + 2] = vals[iz];
    if (col) {
      const k = colIsFloat ? 255 : 1;
      col[i * 4] = vals[ir] * k; col[i * 4 + 1] = vals[ig] * k; col[i * 4 + 2] = vals[ib] * k; col[i * 4 + 3] = 255;
    }
    if (nrm) { nrm[i * 3] = vals[inx]; nrm[i * 3 + 1] = vals[iny]; nrm[i * 3 + 2] = vals[inz]; }
  };

  if (format === 'ascii') {
    const body = textDecoder.decode(bytes.subarray(headEnd.offset));
    let p = 0;
    const nextLine = () => {
      const e = body.indexOf('\n', p);
      const line = body.slice(p, e < 0 ? body.length : e);
      p = e < 0 ? body.length : e + 1;
      return line;
    };
    for (const el of elements) {
      for (let i = 0; i < el.count; i++) {
        const t = nextLine().trim().split(/\s+/);
        if (el === vEl) {
          for (let k = 0; k < el.props.length; k++) vals[k] = Number(t[k]);
          storeVertex(i);
        } else if (el === fEl) {
          const n = Number(t[0]);
          for (let k = 2; k < n; k++) tris.push(Number(t[1]), Number(t[k]), Number(t[k + 1]));
        }
      }
    }
  } else {
    const le = format === 'binary_little_endian';
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let o = headEnd.offset;
    for (const el of elements) {
      const props = el.props.map((pr) => ({ ...pr, rd: PLY_TYPES[pr.type], rc: pr.list ? PLY_TYPES[pr.countType] : null }));
      if (props.some((pr) => !pr.rd)) throw new Error('Unbekannter PLY-Typ');
      for (let i = 0; i < el.count; i++) {
        if (el === vEl) {
          for (let k = 0; k < props.length; k++) {
            const pr = props[k];
            if (pr.list) {
              const n = dv[pr.rc[0]](o, le); o += pr.rc[1] + n * pr.rd[1];
            } else { vals[k] = dv[pr.rd[0]](o, le); o += pr.rd[1]; }
          }
          storeVertex(i);
        } else {
          for (const pr of props) {
            if (pr.list) {
              const n = dv[pr.rc[0]](o, le); o += pr.rc[1];
              if (el === fEl && /vertex_ind/.test(pr.name)) {
                const first = dv[pr.rd[0]](o, le);
                for (let k = 2; k < n; k++) {
                  tris.push(first, dv[pr.rd[0]](o + (k - 1) * pr.rd[1], le), dv[pr.rd[0]](o + k * pr.rd[1], le));
                }
              }
              o += n * pr.rd[1];
            } else o += pr.rd[1];
          }
        }
      }
    }
  }
  if (tris.length) {
    const idx = Uint32Array.from(tris);
    return [{ mode: 'mesh', pos, col, nrm: nrm || computeNormals(pos, idx), uv: null, idx, tex: null }];
  }
  return [decimate({ mode: 'points', pos, col, nrm, uv: null, idx: null, tex: null })];
}

// ---------------------------------------------------------------- OBJ
function parseOBJ(bytes) {
  const text = textDecoder.decode(bytes);
  const V = [], VC = [], VT = [], VN = [];
  const pos = [], col = [], uv = [], nrm = [], idx = [];
  const map = new Map();
  let anyCol = false, anyUV = false, anyN = false;
  let p = 0;
  const vertex = (tok) => {
    let key = map.get(tok);
    if (key !== undefined) return key;
    const [a, b, c] = tok.split('/');
    let vi = parseInt(a, 10); vi = vi < 0 ? V.length / 3 + vi : vi - 1;
    pos.push(V[vi * 3], V[vi * 3 + 1], V[vi * 3 + 2]);
    if (VC.length) { col.push(VC[vi * 3] * 255, VC[vi * 3 + 1] * 255, VC[vi * 3 + 2] * 255, 255); anyCol = true; }
    if (b) { let ti = parseInt(b, 10); ti = ti < 0 ? VT.length / 2 + ti : ti - 1; uv.push(VT[ti * 2], 1 - VT[ti * 2 + 1]); anyUV = true; }
    else uv.push(0, 0);
    if (c) { let ni = parseInt(c, 10); ni = ni < 0 ? VN.length / 3 + ni : ni - 1; nrm.push(VN[ni * 3], VN[ni * 3 + 1], VN[ni * 3 + 2]); anyN = true; }
    else nrm.push(0, 0, 0);
    key = pos.length / 3 - 1;
    map.set(tok, key);
    return key;
  };
  while (p < text.length) {
    let e = text.indexOf('\n', p);
    if (e < 0) e = text.length;
    const line = text.slice(p, e).trim();
    p = e + 1;
    if (!line || line[0] === '#') continue;
    const t = line.split(/\s+/);
    if (t[0] === 'v') {
      V.push(+t[1], +t[2], +t[3]);
      if (t.length >= 7) VC.push(+t[4], +t[5], +t[6]);
    } else if (t[0] === 'vt') VT.push(+t[1], +t[2]);
    else if (t[0] === 'vn') VN.push(+t[1], +t[2], +t[3]);
    else if (t[0] === 'f') {
      const vs = t.slice(1).map(vertex);
      for (let k = 1; k < vs.length - 1; k++) idx.push(vs[0], vs[k], vs[k + 1]);
    }
  }
  if (!V.length) throw new Error('OBJ ohne Geometrie');
  if (!idx.length) {
    // point cloud stored as OBJ
    const c = VC.length ? Uint8Array.from(VC.map((v) => v * 255)) : null;
    let col4 = null;
    if (c) { col4 = new Uint8Array((V.length / 3) * 4); for (let i = 0; i < V.length / 3; i++) { col4.set([c[i * 3], c[i * 3 + 1], c[i * 3 + 2], 255], i * 4); } }
    return [decimate({ mode: 'points', pos: Float32Array.from(V), col: col4, nrm: null, uv: null, idx: null, tex: null })];
  }
  const P = Float32Array.from(pos);
  const I = Uint32Array.from(idx);
  return [{
    mode: 'mesh', pos: P, idx: I,
    col: anyCol && VC.length ? Uint8Array.from(col) : null,
    uv: anyUV ? Float32Array.from(uv) : null,
    nrm: anyN ? Float32Array.from(nrm) : computeNormals(P, I),
    tex: null,
  }];
}

// ---------------------------------------------------------------- glTF / GLB
const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function mat4Mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
function nodeMatrix(n) {
  if (n.matrix) return n.matrix;
  const [tx, ty, tz] = n.translation || [0, 0, 0];
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale || [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, (2 * (x * y + w * z)) * sx, (2 * (x * z - w * y)) * sx, 0,
    (2 * (x * y - w * z)) * sy, (1 - 2 * (x * x + z * z)) * sy, (2 * (y * z + w * x)) * sy, 0,
    (2 * (x * z + w * y)) * sz, (2 * (y * z - w * x)) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

async function parseGLTF(json, bin, extFiles) {
  const used = json.extensionsUsed || [];
  if (used.includes('KHR_draco_mesh_compression') || used.includes('EXT_meshopt_compression')) {
    throw new Error('Komprimierte GLB (Draco/Meshopt) wird nicht unterstützt – bitte als PLY oder OBJ exportieren');
  }
  const buffers = (json.buffers || []).map((b, i) => {
    if (i === 0 && bin && !b.uri) return bin;
    if (b.uri && b.uri.startsWith('data:')) {
      const s = atob(b.uri.split(',')[1]);
      const u = new Uint8Array(s.length);
      for (let k = 0; k < s.length; k++) u[k] = s.charCodeAt(k);
      return u;
    }
    if (b.uri && extFiles && extFiles[b.uri]) return extFiles[b.uri];
    throw new Error('glTF mit externen Dateien – bitte als GLB exportieren');
  });
  const viewBytes = (vi) => {
    const v = json.bufferViews[vi];
    const buf = buffers[v.buffer];
    return { buf, off: buf.byteOffset + (v.byteOffset || 0), len: v.byteLength, stride: v.byteStride || 0 };
  };
  const readAcc = (ai) => {
    const a = json.accessors[ai];
    const T = COMP[a.componentType];
    const nc = NCOMP[a.type];
    const out = new Float32Array(a.count * nc);
    if (a.bufferView == null) return { data: out, nc, ctype: a.componentType };
    const { buf, off, stride } = viewBytes(a.bufferView);
    const es = T.BYTES_PER_ELEMENT;
    const st = stride || es * nc;
    const dv = new DataView(buf.buffer);
    const base = off + (a.byteOffset || 0);
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    const norm = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] || 1 : 1;
    for (let i = 0; i < a.count; i++) {
      for (let c = 0; c < nc; c++) out[i * nc + c] = dv[get](base + i * st + c * es, true) / norm;
    }
    return { data: out, nc, ctype: a.componentType };
  };
  const texCache = new Map();
  const loadTex = async (ti) => {
    if (texCache.has(ti)) return texCache.get(ti);
    const p = (async () => {
      const tex = json.textures[ti];
      const img = json.images[tex.source];
      if (img == null) return null;
      let blob;
      if (img.bufferView != null) {
        const { buf, off, len } = viewBytes(img.bufferView);
        blob = new Blob([buf.buffer.slice(off, off + len)], { type: img.mimeType || 'image/png' });
      } else if (img.uri && img.uri.startsWith('data:')) {
        blob = await (await fetch(img.uri)).blob();
      } else if (img.uri && extFiles && extFiles[img.uri]) {
        blob = new Blob([extFiles[img.uri]]);
      } else return null;
      try { return await createImageBitmap(blob); } catch { return null; }
    })();
    texCache.set(ti, p);
    return p;
  };

  const parts = [];
  const visit = async (ni, parent) => {
    const n = json.nodes[ni];
    const m = mat4Mul(parent, nodeMatrix(n));
    if (n.mesh != null) {
      for (const prim of json.meshes[n.mesh].primitives) {
        const mode = prim.mode ?? 4;
        if (mode !== 4 && mode !== 0) continue;
        const A = prim.attributes;
        if (A.POSITION == null) continue;
        const P = readAcc(A.POSITION).data;
        const count = P.length / 3;
        // apply node transform
        for (let i = 0; i < count; i++) {
          const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
          P[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
          P[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          P[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
        let N = null;
        if (A.NORMAL != null) {
          N = readAcc(A.NORMAL).data;
          for (let i = 0; i < count; i++) {
            const x = N[i * 3], y = N[i * 3 + 1], z = N[i * 3 + 2];
            const nx = m[0] * x + m[4] * y + m[8] * z, ny = m[1] * x + m[5] * y + m[9] * z, nz = m[2] * x + m[6] * y + m[10] * z;
            const l = Math.hypot(nx, ny, nz) || 1;
            N[i * 3] = nx / l; N[i * 3 + 1] = ny / l; N[i * 3 + 2] = nz / l;
          }
        }
        let C = null;
        if (A.COLOR_0 != null) {
          const c = readAcc(A.COLOR_0);
          C = new Uint8Array(count * 4);
          for (let i = 0; i < count; i++) {
            for (let k = 0; k < 3; k++) C[i * 4 + k] = Math.min(255, c.data[i * c.nc + k] * 255);
            C[i * 4 + 3] = 255;
          }
        }
        const UV = A.TEXCOORD_0 != null ? readAcc(A.TEXCOORD_0).data : null;
        let I = null;
        if (mode === 4) {
          if (prim.indices != null) I = Uint32Array.from(readAcc(prim.indices).data);
          else { I = new Uint32Array(count); for (let i = 0; i < count; i++) I[i] = i; }
        }
        const mat = prim.material != null ? json.materials[prim.material] : null;
        const pbr = mat?.pbrMetallicRoughness || {};
        const base = (pbr.baseColorFactor || [1, 1, 1, 1]).slice(0, 3);
        let tex = null;
        if (pbr.baseColorTexture && UV) tex = await loadTex(pbr.baseColorTexture.index);
        parts.push(mode === 4
          ? { mode: 'mesh', pos: P, col: C, nrm: N || computeNormals(P, I), uv: UV, idx: I, tex, base }
          : decimate({ mode: 'points', pos: P, col: C, nrm: N, uv: null, idx: null, tex: null, base }));
      }
    }
    for (const c of n.children || []) await visit(c, m);
  };
  const scene = json.scenes ? json.scenes[json.scene || 0] : { nodes: json.nodes.map((_, i) => i) };
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const ni of scene.nodes) await visit(ni, I4);
  if (!parts.length) throw new Error('glTF ohne Geometrie');
  return parts;
}

async function parseGLB(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Keine GLB-Datei');
  let o = 12, json = null, bin = null;
  while (o < bytes.length) {
    const len = dv.getUint32(o, true);
    const type = dv.getUint32(o + 4, true);
    const chunk = bytes.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(textDecoder.decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    o += 8 + len;
  }
  if (!json) throw new Error('GLB ohne Inhalt');
  return parseGLTF(json, bin);
}

// ---------------------------------------------------------------- XYZ / PTS / TXT / CSV
function parseXYZ(bytes) {
  const text = textDecoder.decode(bytes);
  const pos = [], col = [];
  let hasCol = false, maxC = 0;
  let p = 0;
  while (p < text.length) {
    let e = text.indexOf('\n', p);
    if (e < 0) e = text.length;
    const t = text.slice(p, e).trim().split(/[\s,;]+/);
    p = e + 1;
    if (t.length < 3) continue;
    const x = +t[0], y = +t[1], z = +t[2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    pos.push(x, y, z);
    let r = 200, g = 200, b = 200;
    if (t.length >= 7) { r = +t[4]; g = +t[5]; b = +t[6]; hasCol = true; }
    else if (t.length >= 6) { r = +t[3]; g = +t[4]; b = +t[5]; hasCol = true; }
    else if (t.length === 4) { r = g = b = +t[3]; hasCol = true; }
    maxC = Math.max(maxC, r, g, b);
    col.push(r, g, b);
  }
  if (!pos.length) throw new Error('Keine Punkte gefunden');
  const n = pos.length / 3;
  const k = maxC <= 1.0001 ? 255 : maxC > 255 ? 255 / maxC : 1;
  const C = hasCol ? new Uint8Array(n * 4) : null;
  if (C) for (let i = 0; i < n; i++) { C[i * 4] = col[i * 3] * k; C[i * 4 + 1] = col[i * 3 + 1] * k; C[i * 4 + 2] = col[i * 3 + 2] * k; C[i * 4 + 3] = 255; }
  return [decimate({ mode: 'points', pos: Float32Array.from(pos), col: C, nrm: null, uv: null, idx: null, tex: null })];
}

// ---------------------------------------------------------------- LAS
function parseLAS(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (textDecoder.decode(bytes.subarray(0, 4)) !== 'LASF') throw new Error('Keine LAS-Datei');
  const minor = bytes[25];
  const offset = dv.getUint32(96, true);
  const fmt = bytes[104] & 0x3f;
  if (bytes[104] & 0x80) throw new Error('LAZ (komprimiert) wird nicht unterstützt');
  const recLen = dv.getUint16(105, true);
  let count = dv.getUint32(107, true);
  if (!count && minor >= 4) count = Number(dv.getBigUint64(247, true));
  const sx = dv.getFloat64(131, true), sy = dv.getFloat64(139, true), sz = dv.getFloat64(147, true);
  const ox = dv.getFloat64(155, true), oy = dv.getFloat64(163, true), oz = dv.getFloat64(171, true);
  const rgbOff = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 }[fmt];
  const step = Math.max(1, Math.ceil(count / MAX_POINTS));
  const n = Math.floor(count / step);
  const pos = new Float32Array(n * 3);
  const col = rgbOff ? new Uint8Array(n * 4) : null;
  let shift = 0;
  if (col) {
    let mx = 0;
    for (let i = 0; i < Math.min(count, 2000); i++) mx = Math.max(mx, dv.getUint16(offset + i * recLen + rgbOff, true));
    shift = mx > 255 ? 8 : 0;
  }
  // centre with double precision before converting to float32
  const cx = ox, cy = oy, cz = oz;
  for (let i = 0; i < n; i++) {
    const o = offset + i * step * recLen;
    pos[i * 3] = dv.getInt32(o, true) * sx + ox - cx;
    pos[i * 3 + 1] = dv.getInt32(o + 4, true) * sy + oy - cy;
    pos[i * 3 + 2] = dv.getInt32(o + 8, true) * sz + oz - cz;
    if (col) {
      col[i * 4] = dv.getUint16(o + rgbOff, true) >> shift;
      col[i * 4 + 1] = dv.getUint16(o + rgbOff + 2, true) >> shift;
      col[i * 4 + 2] = dv.getUint16(o + rgbOff + 4, true) >> shift;
      col[i * 4 + 3] = 255;
    }
  }
  return [{ mode: 'points', pos, col, nrm: null, uv: null, idx: null, tex: null, zUp: true }];
}

// ---------------------------------------------------------------- STL
function parseSTL(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nb = bytes.length >= 84 ? dv.getUint32(80, true) : 0;
  const binary = bytes.length >= 84 && 84 + nb * 50 === bytes.length;
  let pos;
  if (binary) {
    pos = new Float32Array(nb * 9);
    for (let i = 0; i < nb; i++) {
      const o = 84 + i * 50 + 12;
      for (let k = 0; k < 9; k++) pos[i * 9 + k] = dv.getFloat32(o + k * 4, true);
    }
  } else {
    const txt = textDecoder.decode(bytes);
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    const out = [];
    let m;
    while ((m = re.exec(txt))) out.push(+m[1], +m[2], +m[3]);
    pos = new Float32Array(out.length - (out.length % 9));
    pos.set(out.slice(0, pos.length));
  }
  if (!pos.length) throw new Error('STL enthält keine Dreiecke');
  const idx = new Uint32Array(pos.length / 3);
  for (let i = 0; i < idx.length; i++) idx[i] = i;
  return [{ mode: 'mesh', pos, col: null, nrm: computeNormals(pos, idx), uv: null, idx, tex: null, base: [0.86, 0.86, 0.84] }];
}

// ---------------------------------------------------------------- entry
/**
 * @param {File[]} files  the scan plus optional companions (e.g. .gltf + .bin + textures)
 */
export async function loadScan(files) {
  const main = files.find((f) => isScanFile(f.name)) || files[0];
  const ext = main.name.split('.').pop().toLowerCase();
  const bytes = new Uint8Array(await main.arrayBuffer());
  let parts, hint = null;
  switch (ext) {
    case 'ply': parts = parsePLY(bytes); break;
    case 'obj': parts = parseOBJ(bytes); break;
    case 'glb': parts = await parseGLB(bytes); hint = 'y'; break;
    case 'gltf': {
      const ext2 = {};
      for (const f of files) if (f !== main) ext2[f.name] = new Uint8Array(await f.arrayBuffer());
      parts = await parseGLTF(JSON.parse(textDecoder.decode(bytes)), null, ext2);
      hint = 'y';
      break;
    }
    case 'xyz': case 'pts': case 'txt': case 'csv': parts = parseXYZ(bytes); break;
    case 'las': parts = parseLAS(bytes); hint = 'z'; break;
    case 'stl': parts = parseSTL(bytes); break;
    case 'usdz': throw new Error('USDZ kann der Browser nicht lesen – bitte in der Scan-App als PLY, OBJ oder GLB exportieren');
    case 'laz': throw new Error('LAZ ist komprimiert – bitte als LAS oder PLY exportieren');
    case 'zip': throw new Error('Bitte die ZIP-Datei zuerst in der Dateien-App entpacken');
    default: throw new Error(`.${ext} wird nicht unterstützt – PLY, OBJ, GLB, XYZ oder LAS verwenden`);
  }
  // attach OBJ textures chosen together with the model
  if (ext === 'obj') {
    const img = files.find((f) => /\.(jpe?g|png|webp)$/i.test(f.name));
    if (img && parts[0].uv) {
      try { parts[0].tex = await createImageBitmap(img); } catch { /* ignore */ }
    }
  }
  return finalize(parts, main.name.replace(/\.[^.]+$/, ''), hint);
}

function finalize(parts, title, upHint) {
  let n = 0, tris = 0;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const P = p.pos;
    for (let i = 0; i < P.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = P[i + k];
        if (v < mn[k]) mn[k] = v;
        if (v > mx[k]) mx[k] = v;
      }
    }
    n += P.length / 3;
    if (p.idx) tris += p.idx.length / 3;
  }
  if (!n || !Number.isFinite(mn[0])) throw new Error('Scan ist leer');
  const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
  let up = upHint;
  if (!up) up = parts.some((p) => p.zUp) || ext[2] < ext[1] * 0.75 ? 'z' : 'y';
  return {
    title, parts, count: n, tris, min: mn, max: mx, up,
    hasColor: parts.some((p) => p.col || p.tex),
    hasNormals: parts.every((p) => p.nrm),
  };
}

// ---------------------------------------------------------------- demo room
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A procedural living room that looks like a phone LiDAR scan (Y up, metres). */
export function demoRoom() {
  const R = rng(11);
  const P = [], C = [], N = [];
  const DENS = 2600;
  const push = (x, y, z, c, n) => {
    const j = 0.004 * (R() - 0.5);
    P.push(x + n[0] * j, y + n[1] * j, z + n[2] * j);
    const v = 0.92 + R() * 0.16;
    C.push(Math.min(255, c[0] * 255 * v), Math.min(255, c[1] * 255 * v), Math.min(255, c[2] * 255 * v), 255);
    N.push(n[0], n[1], n[2]);
  };
  const quad = (o, u, v, n, color, hole, dens = DENS) => {
    const area = Math.hypot(...u) * Math.hypot(...v);
    const cnt = Math.round(area * dens);
    for (let i = 0; i < cnt; i++) {
      const s = R(), t = R();
      if (hole && hole(s, t)) continue;
      const x = o[0] + u[0] * s + v[0] * t, y = o[1] + u[1] * s + v[1] * t, z = o[2] + u[2] * s + v[2] * t;
      push(x, y, z, typeof color === 'function' ? color(s, t, x, y, z) : color, n);
    }
  };
  const box = (a, b, color, dens) => {
    const [x0, y0, z0] = a, [x1, y1, z1] = b;
    quad([x0, y1, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], [0, 1, 0], color, null, dens);
    quad([x0, y0, z1], [x1 - x0, 0, 0], [0, y1 - y0, 0], [0, 0, 1], color, null, dens);
    quad([x0, y0, z0], [x1 - x0, 0, 0], [0, y1 - y0, 0], [0, 0, -1], color, null, dens);
    quad([x0, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], [-1, 0, 0], color, null, dens);
    quad([x1, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], [1, 0, 0], color, null, dens);
  };
  const cyl = (cx, cz, r, y0, y1, color, dens = DENS) => {
    const cnt = Math.round(2 * Math.PI * r * (y1 - y0) * dens);
    for (let i = 0; i < cnt; i++) {
      const a = R() * Math.PI * 2, y = y0 + R() * (y1 - y0);
      push(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r, color, [Math.cos(a), 0, Math.sin(a)]);
    }
  };
  const blob = (cx, cy, cz, r, color, cnt) => {
    for (let i = 0; i < cnt; i++) {
      const u = R() * 2 - 1, a = R() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      const n = [s * Math.cos(a), u, s * Math.sin(a)];
      const rr = r * (0.75 + 0.35 * Math.sin(a * 5 + u * 7) * Math.cos(u * 4 + a * 2));
      push(cx + n[0] * rr, cy + n[1] * rr * 1.15, cz + n[2] * rr, color, n);
    }
  };
  const W = 2.3, D = 1.9, H = 2.6;
  // floor: oak planks
  quad([-W, 0, -D], [2 * W, 0, 0], [0, 0, 2 * D], [0, 1, 0], (s, t, x, y, z) => {
    const plank = Math.floor((x + W) / 0.19);
    const k = 0.85 + ((plank * 37) % 7) / 30;
    return [0.62 * k, 0.45 * k, 0.3 * k];
  });
  // ceiling (sparse, like a real scan)
  quad([-W, H, -D], [2 * W, 0, 0], [0, 0, 2 * D], [0, -1, 0], [0.93, 0.93, 0.92], () => R() < 0.45, 1600);
  // back wall with window
  quad([-W, 0, -D], [2 * W, 0, 0], [0, H, 0], [0, 0, 1], [0.88, 0.86, 0.82], (s, t) => s > 0.52 && s < 0.86 && t > 0.33 && t < 0.82);
  quad([-W + 2 * W * 0.52, H * 0.33, -D - 0.06], [2 * W * 0.34, 0, 0], [0, H * 0.49, 0], [0, 0, 1], [0.62, 0.78, 0.95], () => R() < 0.75, 1500);
  // left wall with door
  quad([-W, 0, -D], [0, 0, 2 * D], [0, H, 0], [1, 0, 0], [0.86, 0.85, 0.82], (s, t) => s > 0.62 && s < 0.86 && t < 0.79);
  // right wall: sage accent
  quad([W, 0, -D], [0, 0, 2 * D], [0, H, 0], [-1, 0, 0], [0.47, 0.56, 0.5]);
  // front wall
  quad([-W, 0, D], [2 * W, 0, 0], [0, H, 0], [0, 0, -1], [0.88, 0.86, 0.82]);
  // picture frames on back wall
  quad([-1.9, 1.25, -D + 0.02], [0.7, 0, 0], [0, 0.5, 0], [0, 0, 1], [0.9, 0.42, 0.25]);
  quad([-1.05, 1.35, -D + 0.02], [0.4, 0, 0], [0, 0.4, 0], [0, 0, 1], [0.2, 0.3, 0.55]);
  // rug
  quad([-1.4, 0.012, -0.6], [2.4, 0, 0], [0, 0, 1.7], [0, 1, 0], (s, t) => (Math.floor(s * 12) % 3 === 0 ? [0.82, 0.74, 0.6] : [0.66, 0.3, 0.22]));
  // sofa
  const sofa = [0.33, 0.38, 0.48];
  box([-1.7, 0, -1.85], [0.4, 0.44, -0.95], sofa);
  box([-1.7, 0.44, -1.85], [0.4, 0.88, -1.6], sofa);
  box([-1.85, 0, -1.85], [-1.7, 0.66, -0.95], sofa);
  box([0.4, 0, -1.85], [0.55, 0.66, -0.95], sofa);
  box([-1.6, 0.44, -1.55], [-0.68, 0.56, -1.0], [0.42, 0.47, 0.57]);
  box([-0.62, 0.44, -1.55], [0.3, 0.56, -1.0], [0.42, 0.47, 0.57]);
  // coffee table
  const wood = [0.36, 0.24, 0.16];
  box([-1.0, 0.38, -0.25], [0.1, 0.43, 0.35], wood);
  for (const [x, z] of [[-0.95, -0.2], [0.05, -0.2], [-0.95, 0.3], [0.05, 0.3]]) box([x - 0.025, 0, z - 0.025], [x + 0.025, 0.38, z + 0.025], wood, 3500);
  blob(-0.45, 0.5, 0.05, 0.07, [0.85, 0.85, 0.8], 500);
  // bookshelf on right wall
  box([1.9, 0, -1.6], [2.28, 2.05, -0.35], [0.55, 0.4, 0.27]);
  for (let sh = 0; sh < 5; sh++) {
    const y = 0.08 + sh * 0.4;
    let z = -1.55;
    while (z < -0.42) {
      const w = 0.03 + R() * 0.05, h = 0.22 + R() * 0.12;
      const c = [[0.75, 0.22, 0.2], [0.18, 0.32, 0.6], [0.9, 0.78, 0.35], [0.2, 0.5, 0.35], [0.88, 0.88, 0.85], [0.1, 0.1, 0.12]][Math.floor(R() * 6)];
      quad([1.895, y, z], [0, 0, w], [0, h, 0], [-1, 0, 0], c, null, 6000);
      z += w + 0.005;
    }
  }
  // sideboard + TV on front wall
  box([-1.3, 0, 1.45], [0.7, 0.58, 1.88], [0.9, 0.89, 0.86]);
  quad([-1.05, 0.95, 1.88], [1.25, 0, 0], [0, 0.7, 0], [0, 0, -1], [0.06, 0.06, 0.07], null, 4000);
  // plant
  cyl(1.65, 1.35, 0.2, 0, 0.38, [0.72, 0.4, 0.26]);
  blob(1.65, 0.95, 1.35, 0.45, [0.24, 0.52, 0.27], 9000);
  blob(1.5, 1.35, 1.25, 0.25, [0.3, 0.6, 0.3], 3000);
  // floor lamp
  cyl(-1.95, 1.4, 0.025, 0, 1.55, [0.15, 0.15, 0.15], 6000);
  cyl(-1.95, 1.4, 0.22, 1.5, 1.82, [0.98, 0.9, 0.72], 3500);
  box([-2.1, 0, 1.25], [-1.8, 0.03, 1.55], [0.15, 0.15, 0.15], 3000);

  const part = {
    mode: 'points',
    pos: Float32Array.from(P),
    col: Uint8Array.from(C),
    nrm: Float32Array.from(N),
    uv: null, idx: null, tex: null,
  };
  return finalize([part], 'Demo-Raum', 'y');
}
