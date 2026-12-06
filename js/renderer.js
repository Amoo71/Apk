// WebGL2 effect pipeline.
//
//  source ─▶ [key]  cutout + extract + tone      (premultiplied, mip-mapped)
//         ─▶ [cells] mosaic: per-cell average     (MRT: keyed colour+coverage, raw colour)
//         ─▶ [draw]  instanced cells: tiles / grid shapes / glyphs, matte, colour, depth
//
// All passes run on the GPU so the same chain works live on camera frames.

const VS_FULL = `#version 300 es
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const GLSL_COMMON = `
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 ycc(vec3 c){ float y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(y, (c.b - y) * 0.565, (c.r - y) * 0.713); }
uniform float uExposure; uniform float uContrast; uniform float uSat; uniform float uGamma;
vec3 adjust(vec3 c){
  c *= exp2(uExposure);
  c = (c - 0.5) * uContrast + 0.5;
  float l = luma(c);
  c = mix(vec3(l), c, uSat);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / uGamma));
}
`;

const FS_KEY = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform sampler2D uPlate; uniform sampler2D uMask;
uniform vec2 uSize; uniform bool uMirror;
uniform int uMode; uniform vec3 uKey; uniform float uTol; uniform float uSoft; uniform float uSpill;
uniform bool uExtract; uniform float uBlack; uniform float uWhite; uniform float uSoftB; uniform float uSoftW; uniform bool uExInv;
${GLSL_COMMON}
out vec4 o;
vec3 blur5(sampler2D t, vec2 uv, vec2 px){
  return (texture(t, uv).rgb * 2.0 + texture(t, uv + vec2(px.x, 0.0)).rgb + texture(t, uv - vec2(px.x, 0.0)).rgb
        + texture(t, uv + vec2(0.0, px.y)).rgb + texture(t, uv - vec2(0.0, px.y)).rgb) / 6.0;
}
void main(){
  vec2 uv = gl_FragCoord.xy / uSize;
  if (uMirror) uv.x = 1.0 - uv.x;
  vec4 s = texture(uSrc, uv);
  vec3 c = s.rgb;
  float a = s.a;
  if (uMode == 1) {
    vec3 d = ycc(c) - ycc(uKey);
    float dist = length(vec3(d.x * 0.75, d.y * 2.2, d.z * 2.2));
    a *= smoothstep(uTol, uTol + uSoft + 1e-4, dist);
    float sp = (1.0 - smoothstep(uTol, uTol + (uSoft + 0.08) * 3.0, dist)) * uSpill;
    c = mix(c, vec3(luma(c)), sp);
  } else if (uMode == 2) {
    vec2 px = 1.5 / uSize;
    vec3 d = ycc(blur5(uSrc, uv, px)) - ycc(blur5(uPlate, uv, px));
    float dist = length(vec3(d.x, d.y * 1.8, d.z * 1.8));
    a *= smoothstep(uTol * 0.5, uTol * 0.5 + uSoft + 1e-4, dist);
  } else if (uMode == 3) {
    float m = texture(uMask, uv).r;
    a *= smoothstep(uTol - uSoft * 0.5, uTol + uSoft * 0.5 + 1e-4, m);
  }
  if (uExtract) {
    float l = luma(c);
    float e = smoothstep(uBlack - uSoftB - 1e-4, uBlack, l) * (1.0 - smoothstep(uWhite, uWhite + uSoftW + 1e-4, l));
    if (uExInv) e = 1.0 - e;
    a *= e;
  }
  c = adjust(c);
  o = vec4(c * a, a);
}`;

const FS_CELLS = `#version 300 es
precision highp float;
uniform sampler2D uKey; uniform sampler2D uSrc;
uniform vec2 uGrid; uniform float uLodKey; uniform float uLodSrc; uniform bool uMirror;
${GLSL_COMMON}
layout(location = 0) out vec4 oKeyed;
layout(location = 1) out vec4 oRaw;
void main(){
  vec2 cell = floor(gl_FragCoord.xy);
  vec4 sk = vec4(0.0);
  vec4 sr = vec4(0.0);
  for (int j = 0; j < 3; j++) {
    for (int i = 0; i < 3; i++) {
      vec2 uv = (cell + (vec2(float(i), float(j)) + 0.5) / 3.0) / uGrid;
      sk += textureLod(uKey, uv, uLodKey);
      vec2 su = uv; if (uMirror) su.x = 1.0 - su.x;
      vec4 r = textureLod(uSrc, su, uLodSrc);
      sr += vec4(r.rgb * r.a, r.a);
    }
  }
  sk /= 9.0; sr /= 9.0;
  vec3 keyed = sk.a > 1e-4 ? sk.rgb / sk.a : vec3(0.0);
  vec3 raw = sr.a > 1e-4 ? sr.rgb / sr.a : vec3(0.0);
  oKeyed = vec4(keyed, sk.a);
  oRaw = vec4(adjust(raw), sr.a);
}`;

const VS_CELL = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec2 aCorner;
uniform sampler2D uCellK; uniform sampler2D uCellR;
uniform ivec2 uGrid; uniform vec2 uWorld; uniform mat4 uMVP; uniform float uTime;
uniform int uMatteSrc; uniform bool uMatteInv; uniform float uMatteTh; uniform float uMatteSoft;
uniform float uLevels; uniform int uColorMode; uniform vec3 uInk; uniform vec3 uInkB; uniform vec2 uAuto; uniform float uBoost; uniform bool uTileBoost;
uniform float uDepth; uniform float uWave;
uniform float uSizeMin; uniform float uSizeMax; uniform bool uSizeByLum;
uniform float uRot; uniform float uRotLum; uniform float uSpin;
uniform float uGlyphN; uniform bool uGlyphInv; uniform bool uEdges; uniform float uEdgeTh;
out vec2 vUV; out vec3 vCol; out vec3 vGCol; out float vA;
flat out float vGlyph; flat out float vScale; flat out float vAng;
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float matteOf(vec4 k, vec4 r){
  float m = uMatteSrc == 0 ? k.a : (uMatteSrc == 1 ? luma(r.rgb) * r.a : r.a);
  if (uMatteInv) m = 1.0 - m;
  return smoothstep(uMatteTh - uMatteSoft, uMatteTh + uMatteSoft + 1e-4, m);
}
vec3 colorOf(vec4 k, vec4 r){
  return (uMatteSrc == 0 && !uMatteInv && k.a > 0.004) ? k.rgb : r.rgb;
}
float levelOf(ivec2 p){
  p = clamp(p, ivec2(0), uGrid - 1);
  vec4 k = texelFetch(uCellK, p, 0);
  vec4 r = texelFetch(uCellR, p, 0);
  float l = clamp((luma(colorOf(k, r)) - uAuto.x) / max(uAuto.y - uAuto.x, 0.05), 0.0, 1.0);
  return l * matteOf(k, r);
}
void main(){
  int id = gl_InstanceID;
  ivec2 cp = ivec2(id % uGrid.x, id / uGrid.x);
  vec4 k = texelFetch(uCellK, cp, 0);
  vec4 r = texelFetch(uCellR, cp, 0);
  float a = matteOf(k, r);
  if (a < 0.004) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
  vec3 col = clamp((colorOf(k, r) - uAuto.x) / max(uAuto.y - uAuto.x, 0.05), 0.0, 1.0);
  if (uLevels > 1.5) col = floor(col * (uLevels - 1.0) + 0.5) / (uLevels - 1.0);
  float l = luma(col);

  vec3 outc = col;
  vec3 glow = col;
  if (uColorMode == 1) { outc = uInk; glow = uInk; }
  else if (uColorMode == 2) { outc = mix(uInk, uInkB, smoothstep(0.0, 1.0, l)); glow = outc; }
  else glow = mix(col, clamp(col / max(max(col.r, max(col.g, col.b)), 0.12), 0.0, 1.0), uBoost);

  float t = clamp(uGlyphInv ? 1.0 - l : l, 0.0, 1.0);
  float g = floor(t * (uGlyphN - 1.0) + 0.5);
  if (uEdges) {
    float gx = levelOf(cp + ivec2(1, 0)) - levelOf(cp - ivec2(1, 0));
    float gy = levelOf(cp + ivec2(0, 1)) - levelOf(cp - ivec2(0, 1));
    if (length(vec2(gx, gy)) > uEdgeTh) {
      float ang = atan(gy, gx);
      float q = mod(floor((ang + 0.3926991) / 0.7853982), 4.0);
      g = uGlyphN + q;
    }
  }

  vScale = uSizeByLum ? mix(uSizeMin, uSizeMax, l) : uSizeMax;
  vAng = uRot + uRotLum * l * 3.14159265 + uSpin * uTime;

  vec2 cs = uWorld / vec2(uGrid);
  vec2 pos = (vec2(cp) + aCorner) * cs;
  vec3 wp = vec3(pos.x - uWorld.x * 0.5, uWorld.y * 0.5 - pos.y, 0.0);
  vec2 cc = (vec2(cp) + 0.5) / vec2(uGrid) - 0.5;
  wp.z = uDepth * (l - 0.5) * (0.35 + 0.65 * a)
       + uWave * sin(uTime * 2.2 - length(cc * vec2(uWorld.x / uWorld.y, 1.0)) * 14.0);
  gl_Position = uMVP * vec4(wp, 1.0);
  vUV = aCorner;
  vCol = uTileBoost ? glow : outc;
  vGCol = glow;
  vA = a;
  vGlyph = g;
}`;

const FS_CELL = `#version 300 es
precision highp float;
in vec2 vUV; in vec3 vCol; in vec3 vGCol; in float vA;
flat in float vGlyph; flat in float vScale; flat in float vAng;
uniform int uShape; uniform float uRadius; uniform float uGap; uniform float uOutline; uniform float uAspect;
uniform bool uGlyphOn; uniform sampler2D uAtlas; uniform vec2 uAtlasGrid; uniform float uTileDim; uniform bool uKnock;
uniform float uAlphaCut;
out vec4 o;
float sdBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float sdTri(vec2 p){
  const float k = 1.7320508;
  p.x = abs(p.x) - 1.0; p.y = p.y + 1.0 / k;
  if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
  p.x -= clamp(p.x, -2.0, 0.0);
  return -length(p) * sign(p.y);
}
float sdHex(vec2 p, float r){
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p); p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}
float sdSeg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
float shape(vec2 p){
  if (uShape == 1) return sdBox(p, vec2(1.0), uRadius);
  if (uShape == 2) return length(p) - 1.0;
  if (uShape == 3) return (abs(p.x) + abs(p.y) - 1.0) * 0.70710678;
  if (uShape == 4) return sdTri(vec2(p.x, -p.y) * 1.15);
  if (uShape == 5) return min(sdBox(p, vec2(1.0, 0.3), 0.06), sdBox(p, vec2(0.3, 1.0), 0.06));
  if (uShape == 6) return abs(length(p) - 0.74) - 0.24;
  if (uShape == 7) return sdHex(p, 0.9);
  if (uShape == 8) return sdSeg(p, vec2(-0.9, 0.9), vec2(0.9, -0.9)) - 0.22;
  return 1.0;
}
void main(){
  vec2 hs = vec2(1.0, uAspect) / min(1.0, uAspect);
  vec2 p = (vUV * 2.0 - 1.0) * hs;
  float tile = 0.0;
  if (uShape > 0) {
    float s = max(vScale * (1.0 - uGap), 1e-3);
    float c = cos(vAng), sn = sin(vAng);
    vec2 q = mat2(c, sn, -sn, c) * p / s;
    float d = shape(q) * s;
    float aa = max(fwidth(d) * 0.85, 1e-4);
    if (uOutline > 0.0) {
      float w = uOutline * s * 0.5;
      d = abs(d + w) - w;
    }
    tile = 1.0 - smoothstep(-aa, aa, d);
  }
  float glyph = 0.0;
  if (uGlyphOn) {
    vec2 gi = vec2(mod(vGlyph, uAtlasGrid.x), floor(vGlyph / uAtlasGrid.x));
    vec2 uv = (gi + clamp(vUV, 0.002, 0.998)) / uAtlasGrid;
    glyph = texture(uAtlas, uv).r;
  }
  vec3 pm; float a;
  if (uShape > 0 && uGlyphOn) {
    if (uKnock) { a = tile * (1.0 - glyph); pm = vCol * a; }
    else {
      vec3 tc = vCol * uTileDim + vec3(0.055) * (1.0 - uTileDim);
      a = glyph + tile * (1.0 - glyph);
      pm = vGCol * glyph + tc * tile * (1.0 - glyph);
    }
  } else if (uShape > 0) { a = tile; pm = vCol * tile; }
  else { a = glyph; pm = vGCol * glyph; }
  a *= vA; pm *= vA;
  if (a < uAlphaCut) discard;
  o = vec4(pm, a);
}`;

const VS_PLANE = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
uniform mat4 uMVP; uniform vec2 uWorld; uniform float uZ;
out vec2 vUV;
void main(){
  vUV = aCorner;
  gl_Position = uMVP * vec4((aCorner.x - 0.5) * uWorld.x, (0.5 - aCorner.y) * uWorld.y, uZ, 1.0);
}`;

const FS_PLANE = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTex; uniform int uMode; uniform bool uMirror; uniform float uDim; uniform float uLod;
out vec4 o;
void main(){
  if (uMode == 2) { o = texture(uTex, vUV) * uDim; return; }
  vec2 uv = vUV; if (uMirror) uv.x = 1.0 - uv.x;
  vec4 c = textureLod(uTex, uv, uMode == 1 ? uLod : 0.0);
  o = vec4(c.rgb * c.a * uDim, c.a);
}`;

const FS_COPY = `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform vec2 uSize;
out vec4 o;
void main(){ o = texture(uTex, gl_FragCoord.xy / uSize); }`;

const FS_DEMO = `#version 300 es
precision highp float;
uniform vec2 uSize; uniform float uTime;
out vec4 o;
mat2 r2(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float map(vec3 p){
  p.xz *= r2(uTime * 0.55);
  p.xy *= r2(uTime * 0.31 + 0.4);
  vec2 q = vec2(length(p.xz) - 0.92, p.y);
  float an = atan(p.z, p.x);
  q *= r2(an * 1.5 + uTime * 0.9);
  float box = max(abs(q.x), abs(q.y)) - 0.25;
  float d = mix(box, length(q) - 0.31, 0.3);
  float s = length(p - vec3(0.0, 0.0, 0.0)) - 0.34 - 0.04 * sin(uTime * 2.0);
  return min(d, s) * 0.62;
}
vec3 nrm(vec3 p){
  vec2 e = vec2(0.0015, 0.0);
  return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
}
void main(){
  vec2 uv = (gl_FragCoord.xy * 2.0 - uSize) / uSize.y;
  uv.y = -uv.y;
  vec3 ro = vec3(0.0, 0.0, 3.3);
  vec3 rd = normalize(vec3(uv, -1.85));
  float t = 0.0; bool hit = false;
  for (int i = 0; i < 90; i++) {
    float d = map(ro + rd * t);
    if (d < 0.0008) { hit = true; break; }
    t += d;
    if (t > 7.0) break;
  }
  vec3 col = vec3(0.0);
  if (hit) {
    vec3 p = ro + rd * t; vec3 n = nrm(p);
    vec3 l1 = normalize(vec3(0.6, 0.75, 0.45));
    vec3 l2 = normalize(vec3(-0.8, -0.25, 0.35));
    float dif = max(dot(n, l1), 0.0), dif2 = max(dot(n, l2), 0.0);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    float spec = pow(max(dot(reflect(-l1, n), -rd), 0.0), 40.0);
    col = vec3(0.92) * (dif * vec3(1.0, 0.74, 0.5) * 1.15 + dif2 * vec3(0.3, 0.5, 1.0) * 0.7)
        + rim * vec3(0.85, 0.92, 1.0) * 0.7 + spec * 0.7 + 0.035;
    col = pow(col, vec3(0.4545));
  }
  o = vec4(col, 1.0);
}`;

// ---------- tiny mat4 helpers (column-major) ----------
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
function translate(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); }
function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); }
function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); }
function scale(s) { return new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]); }

export const SHAPES = { square: 1, circle: 2, diamond: 3, triangle: 4, plus: 5, ring: 6, hex: 7, line: 8 };
const EDGE_GLYPHS = ['|', '/', '-', '\\'];

function hexToRgb(hex) {
  const h = (hex || '#000000').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.anim = { depth: 0, yaw: 0, pitch: 0, zoom: 1, wave: 0 };
    this.drag = null; // {yaw, pitch} user rotation offset in 3D
    this.gyro = null;
    this.init();
  }

  init() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: true, premultipliedAlpha: true, antialias: false, depth: true,
      preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 wird nicht unterstützt');
    this.gl = gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    const prog = (vs, fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src);
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(p, i);
        u[info.name] = gl.getUniformLocation(p, info.name);
      }
      return { p, u };
    };
    this.pKey = prog(VS_FULL, FS_KEY);
    this.pCells = prog(VS_FULL, FS_CELLS);
    this.pCell = prog(VS_CELL, FS_CELL);
    this.pPlane = prog(VS_PLANE, FS_PLANE);
    this.pCopy = prog(VS_FULL, FS_COPY);
    this.pDemo = prog(VS_FULL, FS_DEMO);

    this.vaoEmpty = gl.createVertexArray();
    this.vaoQuad = gl.createVertexArray();
    gl.bindVertexArray(this.vaoQuad);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.srcTex = this.tex(true);
    this.plateTex = this.tex(false);
    this.maskTex = this.tex(false);
    this.atlasTex = this.tex(true);
    gl.bindTexture(gl.TEXTURE_2D, this.plateTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));

    this.srcW = 0; this.srcH = 0;
    this.key = null; this.cells = null; this.demo = null; this.plateFbo = null;
    this.atlas = null; this.atlasKey = '';
    this.plateReady = false;
    this.maskReady = false;
    this.pbo = null;
    this.readFb = null;
  }

  tex(mip) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  target(w, h, count = 1, mip = false) {
    const gl = this.gl;
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const texs = [];
    for (let i = 0; i < count; i++) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const f = count > 1 ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      texs.push(t);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, texs, w, h };
  }

  dropTarget(t) {
    if (!t) return;
    const gl = this.gl;
    gl.deleteFramebuffer(t.fb);
    t.texs.forEach((x) => gl.deleteTexture(x));
  }

  // ---------- sources ----------
  /** Upload an image source (ImageData, HTMLVideoElement, canvas, ImageBitmap). */
  upload(source, w, h) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.activeSrc = this.srcTex;
    this.setSourceSize(w, h);
  }

  renderDemo(time) {
    const gl = this.gl;
    const S = 512;
    if (!this.demo) {
      this.demo = this.target(S, S, 1, true);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.demo.fb);
    gl.viewport(0, 0, S, S);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.pDemo.p);
    gl.uniform2f(this.pDemo.u.uSize, S, S);
    gl.uniform1f(this.pDemo.u.uTime, time);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.demo.texs[0]);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.activeSrc = this.demo.texs[0];
    this.setSourceSize(S, S);
  }

  setSourceSize(w, h) {
    if (w === this.srcW && h === this.srcH && this.key) return;
    this.srcW = w; this.srcH = h;
    const s = Math.min(1, 720 / Math.max(w, h));
    const pw = Math.max(16, Math.round(w * s)), ph = Math.max(16, Math.round(h * s));
    if (!this.key || this.key.w !== pw || this.key.h !== ph) {
      this.dropTarget(this.key);
      this.key = this.target(pw, ph, 1, true);
    }
  }

  setPlateImage(imageData) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.plateTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imageData);
    this.plateReady = true;
  }

  /** Copy the current source frame into the background plate (for camera). */
  capturePlate() {
    const gl = this.gl;
    if (!this.activeSrc || !this.srcW) return;
    const w = this.key.w, h = this.key.h;
    if (!this.plateFbo || this.plateFbo.w !== w || this.plateFbo.h !== h) {
      this.dropTarget(this.plateFbo);
      this.plateFbo = this.target(w, h, 1, false);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.plateFbo.fb);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(this.pCopy.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.activeSrc);
    gl.uniform1i(this.pCopy.u.uTex, 0);
    gl.uniform2f(this.pCopy.u.uSize, w, h);
    gl.bindVertexArray(this.vaoEmpty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.plateOverride = this.plateFbo.texs[0];
    this.plateReady = true;
  }

  clearPlateOverride() { this.plateOverride = null; }

  setMask(bytes, w, h) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
    this.maskReady = true;
  }

  // ---------- glyph atlas ----------
  setCharset(chars, weight) {
    const list = Array.from(chars || '');
    if (!list.length) list.push(' ');
    const sig = list.join('') + '|' + weight;
    if (sig === this.atlasKey) return;
    this.atlasKey = sig;
    const all = list.concat(EDGE_GLYPHS);
    const N = all.length;
    const cols = Math.min(16, N), rows = Math.ceil(N / cols);
    const G = 64;
    const c = document.createElement('canvas');
    c.width = cols * G; c.height = rows * G;
    const x = c.getContext('2d');
    x.fillStyle = '#000';
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = `${weight} ${Math.round(G * 0.8)}px ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace`;
    all.forEach((ch, i) => {
      const cx = (i % cols) * G, cy = Math.floor(i / cols) * G;
      const code = ch.codePointAt(0);
      x.save();
      x.beginPath(); x.rect(cx, cy, G, G); x.clip();
      if (code >= 0x2580 && code <= 0x259f) {
        // Block elements: stretch to fill the whole cell.
        const m = x.measureText(ch);
        const w = Math.max(1, m.width);
        const asc = m.actualBoundingBoxAscent || G * 0.4, desc = m.actualBoundingBoxDescent || G * 0.4;
        const h = Math.max(1, asc + desc);
        x.translate(cx + G / 2, cy + G / 2);
        x.scale(G / w * 1.02, G / h * 1.02);
        x.translate(0, (asc - desc) / 2);
        x.fillText(ch, 0, 0);
      } else {
        x.fillText(ch, cx + G / 2, cy + G / 2 + G * 0.03);
      }
      x.restore();
    });
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.atlas = { cols, rows, n: list.length, chars: list };
  }

  // ---------- frame ----------
  resize(cssW, cssH, dpr) {
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
    }
    this.cssW = cssW; this.cssH = cssH;
  }

  gridFor(s) {
    const size = Math.max(3, s.mosaic.size);
    const ah = size * s.mosaic.aspect;
    let cols = Math.max(4, Math.round(this.cssW / size));
    let rows = Math.max(4, Math.round(this.cssH / ah));
    const max = 48000;
    if (cols * rows > max) {
      const k = Math.sqrt(max / (cols * rows));
      cols = Math.floor(cols * k); rows = Math.floor(rows * k);
    }
    return [cols, rows];
  }

  /**
   * @param {object} s  full app state (see state.js)
   * @param {object} f  frame info: {time, dt, mirror, keyMode, keyColor}
   */
  render(s, f) {
    const gl = this.gl;
    if (!this.activeSrc || !this.key || !this.atlas) return;
    const W = this.cssW, H = this.cssH;
    const tileOn = s.mosaic.on || s.grid.on;
    const glyphOn = s.ascii.on;
    const cellMode = tileOn || glyphOn;

    // --- smooth animated params ---
    const k = 1 - Math.exp(-(f.dt || 0.016) * 7);
    const A = this.anim;
    const d3 = s.depth.on;
    const t = f.time;
    let yaw = 0, pitch = 0;
    if (d3) {
      const orbit = s.depth.orbit;
      yaw = Math.sin(t * 0.45) * 0.55 * orbit;
      pitch = s.depth.tilt * 0.6 + Math.sin(t * 0.31) * 0.12 * orbit;
      if (this.gyro && s.depth.gyro) { yaw += this.gyro.yaw; pitch += this.gyro.pitch; }
      if (this.drag) { yaw += this.drag.yaw; pitch += this.drag.pitch; }
    }
    A.depth += ((d3 ? s.depth.amount : 0) - A.depth) * k;
    A.wave += ((d3 ? s.depth.wave : 0) - A.wave) * k;
    A.yaw += (yaw - A.yaw) * k;
    A.pitch += (pitch - A.pitch) * k;
    A.zoom += ((d3 ? s.depth.zoom : 1) - A.zoom) * k;
    const active3d = A.depth > 0.5 || Math.abs(A.yaw) > 0.002 || Math.abs(A.pitch) > 0.002 || A.wave > 0.05;

    const C = s.color;
    const setTone = (u) => {
      gl.uniform1f(u.uExposure, C.exposure);
      gl.uniform1f(u.uContrast, C.contrast);
      gl.uniform1f(u.uSat, C.saturation);
      gl.uniform1f(u.uGamma, C.gamma);
    };

    // --- pass 1: key ---
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vaoEmpty);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.key.fb);
    gl.viewport(0, 0, this.key.w, this.key.h);
    let u = this.pKey.u;
    gl.useProgram(this.pKey.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.activeSrc);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.plateOverride || this.plateTex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.uniform1i(u.uSrc, 0); gl.uniform1i(u.uPlate, 1); gl.uniform1i(u.uMask, 2);
    gl.uniform2f(u.uSize, this.key.w, this.key.h);
    gl.uniform1i(u.uMirror, f.mirror ? 1 : 0);
    let mode = 0;
    if (s.cutout.on) {
      if (f.keyMode === 'color') mode = 1;
      else if (f.keyMode === 'motion' && this.plateReady) mode = 2;
      else if (f.keyMode === 'person' && this.maskReady) mode = 3;
    }
    gl.uniform1i(u.uMode, mode);
    const kc = f.keyColor || [0, 0, 0];
    gl.uniform3f(u.uKey, kc[0], kc[1], kc[2]);
    gl.uniform1f(u.uTol, mode === 3 ? 0.25 + s.cutout.tol * 0.5 : s.cutout.tol * 0.5);
    gl.uniform1f(u.uSoft, s.cutout.soft * 0.4);
    gl.uniform1f(u.uSpill, s.cutout.spill);
    const E = s.extract;
    gl.uniform1i(u.uExtract, E.on ? 1 : 0);
    gl.uniform1f(u.uBlack, E.black); gl.uniform1f(u.uWhite, E.white);
    gl.uniform1f(u.uSoftB, E.soft); gl.uniform1f(u.uSoftW, E.soft);
    gl.uniform1i(u.uExInv, E.invert ? 1 : 0);
    setTone(u);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.key.texs[0]);
    gl.generateMipmap(gl.TEXTURE_2D);

    // --- pass 2: cells (mosaic) ---
    const [cols, rows] = this.gridFor(s);
    this.grid = [cols, rows];
    if (cellMode) {
      if (!this.cells || this.cells.w !== cols || this.cells.h !== rows) {
        this.dropTarget(this.cells);
        this.cells = this.target(cols, rows, 2, false);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.cells.fb);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.viewport(0, 0, cols, rows);
      u = this.pCells.u;
      gl.useProgram(this.pCells.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.key.texs[0]);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.activeSrc);
      gl.uniform1i(u.uKey, 0); gl.uniform1i(u.uSrc, 1);
      gl.uniform2f(u.uGrid, cols, rows);
      gl.uniform1f(u.uLodKey, Math.max(0, Math.log2(this.key.w / cols / 3)));
      gl.uniform1f(u.uLodSrc, Math.max(0, Math.log2(this.srcW / cols / 3)));
      gl.uniform1i(u.uMirror, f.mirror ? 1 : 0);
      setTone(u);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // --- pass 3: draw ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const M = s.matte;
    const fill = M.on ? M.fill : 'color';
    if (fill === 'transparent') gl.clearColor(0, 0, 0, 0);
    else {
      const bg = hexToRgb(M.on ? M.bg : '#000000');
      gl.clearColor(bg[0], bg[1], bg[2], 1);
    }
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const fov = 30 * Math.PI / 180;
    const dist = (H / 2) / Math.tan(fov / 2);
    const proj = perspective(fov, W / H, dist * 0.05, dist * 6);
    const view = mul(translate(0, 0, -dist), mul(rotX(A.pitch), mul(rotY(A.yaw), scale(A.zoom))));
    const mvp = mul(proj, view);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vaoQuad);

    // backdrop
    const backdrop = (texture, m, dim, z) => {
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.pPlane.p);
      const pu = this.pPlane.u;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(pu.uTex, 0);
      gl.uniformMatrix4fv(pu.uMVP, false, mvp);
      gl.uniform2f(pu.uWorld, W, H);
      gl.uniform1f(pu.uZ, z);
      gl.uniform1i(pu.uMode, m);
      gl.uniform1i(pu.uMirror, f.mirror ? 1 : 0);
      gl.uniform1f(pu.uDim, dim);
      gl.uniform1f(pu.uLod, Math.max(0, Math.log2(Math.max(this.srcW, this.srcH) / 24)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    if (M.on && (fill === 'original' || fill === 'blur')) {
      backdrop(this.activeSrc, fill === 'blur' ? 1 : 0, M.dim, -A.depth * 0.6);
    }

    if (!cellMode) {
      backdrop(this.key.texs[0], 2, 1, 0);
      return;
    }

    if (active3d) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
    } else {
      gl.disable(gl.DEPTH_TEST);
    }
    u = this.pCell.u;
    gl.useProgram(this.pCell.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.cells.texs[0]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.cells.texs[1]);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(u.uCellK, 0); gl.uniform1i(u.uCellR, 1); gl.uniform1i(u.uAtlas, 2);
    gl.uniform2i(u.uGrid, cols, rows);
    gl.uniform2f(u.uWorld, W, H);
    gl.uniformMatrix4fv(u.uMVP, false, mvp);
    gl.uniform1f(u.uTime, t);
    const msrc = { alpha: 0, luma: 1, none: 2 }[M.on ? M.source : 'alpha'] ?? 0;
    gl.uniform1i(u.uMatteSrc, msrc);
    gl.uniform1i(u.uMatteInv, M.on && M.invert ? 1 : 0);
    gl.uniform1f(u.uMatteTh, M.on ? M.threshold : 0.35);
    gl.uniform1f(u.uMatteSoft, M.on ? M.soft : 0.12);
    gl.uniform1f(u.uLevels, s.mosaic.on ? s.mosaic.levels : 0);
    gl.uniform1i(u.uColorMode, { source: 0, mono: 1, gradient: 2 }[C.mode] ?? 0);
    gl.uniform3fv(u.uInk, hexToRgb(C.ink));
    gl.uniform3fv(u.uInkB, hexToRgb(C.inkB));
    const G = s.grid;
    const lv = f.levels || [0, 1];
    gl.uniform2f(u.uAuto, lv[0], lv[1]);
    gl.uniform1f(u.uBoost, C.boost ?? 0);
    gl.uniform1i(u.uTileBoost, G.on ? 1 : 0);
    gl.uniform1f(u.uDepth, A.depth);
    gl.uniform1f(u.uWave, A.wave);
    gl.uniform1f(u.uSizeMin, G.on ? G.sizeMin : 1);
    gl.uniform1f(u.uSizeMax, G.on ? G.sizeMax : 1);
    gl.uniform1i(u.uSizeByLum, G.on && G.byLum ? 1 : 0);
    gl.uniform1f(u.uRot, G.on ? G.rotate * Math.PI / 180 : 0);
    gl.uniform1f(u.uRotLum, G.on ? G.rotLum : 0);
    gl.uniform1f(u.uSpin, G.on ? G.spin : 0);
    gl.uniform1f(u.uGlyphN, this.atlas.n);
    gl.uniform1i(u.uGlyphInv, s.ascii.invert ? 1 : 0);
    gl.uniform1i(u.uEdges, glyphOn && s.ascii.edges ? 1 : 0);
    gl.uniform1f(u.uEdgeTh, s.ascii.edgeTh);
    gl.uniform1i(u.uShape, G.on ? (SHAPES[G.shape] || 1) : (s.mosaic.on ? 1 : 0));
    gl.uniform1f(u.uRadius, G.on ? (G.shape === 'square' ? s.mosaic.radius : 0) : s.mosaic.radius);
    gl.uniform1f(u.uGap, tileOn ? s.mosaic.gap : 0);
    gl.uniform1f(u.uOutline, G.on ? G.outline : 0);
    gl.uniform1f(u.uAspect, s.mosaic.aspect);
    gl.uniform1i(u.uGlyphOn, glyphOn ? 1 : 0);
    gl.uniform2f(u.uAtlasGrid, this.atlas.cols, this.atlas.rows);
    gl.uniform1f(u.uTileDim, s.mosaic.tileDim);
    gl.uniform1i(u.uKnock, s.ascii.knockout ? 1 : 0);
    gl.uniform1f(u.uAlphaCut, active3d ? 0.3 : 0.002);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cols * rows);
    gl.disable(gl.DEPTH_TEST);
  }

  /** Average colour (0..255) of a 3×3 patch of the source at normalised (u,v). */
  readSourcePixel(u, v, mirror) {
    const gl = this.gl;
    if (!this.activeSrc || !this.srcW) return null;
    if (mirror) u = 1 - u;
    const x = Math.min(this.srcW - 3, Math.max(0, Math.floor(u * this.srcW) - 1));
    const y = Math.min(this.srcH - 3, Math.max(0, Math.floor(v * this.srcH) - 1));
    if (!this.readFb) this.readFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.readFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.activeSrc, 0);
    const px = new Uint8Array(36);
    gl.readPixels(x, y, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const c = [0, 0, 0];
    for (let i = 0; i < 9; i++) { c[0] += px[i * 4]; c[1] += px[i * 4 + 1]; c[2] += px[i * 4 + 2]; }
    return c.map((x) => Math.round(x / 9));
  }

  /** Start a non-blocking read of the cell grid (PBO + fence). */
  startCellRead() {
    const gl = this.gl;
    if (!this.cells || (this.pbo && this.pbo.pending)) return;
    const { w, h } = this.cells;
    const size = w * h * 4;
    if (!this.pbo || this.pbo.size !== size) {
      if (this.pbo) this.pbo.bufs.forEach((b) => gl.deleteBuffer(b));
      const bufs = [gl.createBuffer(), gl.createBuffer()];
      for (const b of bufs) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ);
      }
      this.pbo = { bufs, size, pending: null };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cells.fb);
    for (let i = 0; i < 2; i++) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo.bufs[i]);
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    }
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this.pbo.pending = { fence, w, h, size, t: performance.now() };
  }

  /** Returns the finished async read, or null while the GPU is still busy. */
  pollCellRead() {
    const gl = this.gl;
    const p = this.pbo && this.pbo.pending;
    if (!p) return null;
    const st = gl.clientWaitSync(p.fence, 0, 0);
    if (st === gl.TIMEOUT_EXPIRED && performance.now() - p.t < 1000) return null;
    gl.deleteSync(p.fence);
    this.pbo.pending = null;
    if (st === gl.WAIT_FAILED || st === gl.TIMEOUT_EXPIRED) return null;
    const out = [new Uint8Array(p.size), new Uint8Array(p.size)];
    for (let i = 0; i < 2; i++) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo.bufs[i]);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out[i]);
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return { w: p.w, h: p.h, k: out[0], r: out[1] };
  }

  /** Read the current cell grid back to the CPU (for ASCII text export). */
  readCells() {
    const gl = this.gl;
    if (!this.cells) return null;
    const { w, h } = this.cells;
    const k = new Uint8Array(w * h * 4), r = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cells.fb);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, k);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, r);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { w, h, k, r };
  }
}

export { hexToRgb };
