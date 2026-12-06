// Renders an imported 3D scan (points or mesh) into an offscreen texture,
// which then feeds the regular effect chain (cells → shapes / ASCII).

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aCol;
layout(location = 2) in vec3 aNrm;
layout(location = 3) in vec2 aUV;
uniform mat4 uModel; uniform mat4 uView; uniform mat4 uProj;
uniform float uPointWorld; uniform float uPx; uniform float uMaxPt;
out vec4 vCol; out vec3 vNw; out vec3 vNv; out vec2 vUV; out vec3 vWorld; out float vDist;
void main(){
  vec4 wp = uModel * vec4(aPos, 1.0);
  vec4 vp = uView * wp;
  gl_Position = uProj * vp;
  vDist = -vp.z;
  gl_PointSize = clamp(uPointWorld * uPx / max(vDist, 1e-4), 1.0, uMaxPt);
  vNw = normalize(mat3(uModel) * aNrm);
  vNv = mat3(uView) * vNw;
  vWorld = wp.xyz;
  vCol = aCol;
  vUV = aUV;
}`;

const FS = `#version 300 es
precision highp float;
in vec4 vCol; in vec3 vNw; in vec3 vNv; in vec2 vUV; in vec3 vWorld; in float vDist;
uniform int uShade; uniform float uNear; uniform float uFar;
uniform bool uHasCol; uniform bool uHasNrm; uniform bool uHasTex; uniform sampler2D uTex; uniform vec3 uBase;
uniform bool uPoints; uniform bool uCull; uniform vec3 uEye; uniform float uCutTop; uniform vec3 uExt; uniform float uMargin;
out vec4 o;
void main(){
  if (uPoints) { vec2 c = gl_PointCoord * 2.0 - 1.0; if (dot(c, c) > 1.0) discard; }
  if (vWorld.y > uCutTop) discard;
  if (uCull) {
    if (uHasNrm) {
      // dollhouse: surfaces whose (inward) normal faces away from the eye are the near walls
      if (dot(vNw, uEye - vWorld) < 0.0) discard;
    } else {
      // no normals: cut away the bounding-box walls on the camera's side
      vec2 h = uExt.xz * 0.5;
      if ((uEye.x > h.x && vWorld.x > h.x - uMargin) || (uEye.x < -h.x && vWorld.x < -h.x + uMargin)) discard;
      if ((uEye.z > h.y && vWorld.z > h.y - uMargin) || (uEye.z < -h.y && vWorld.z < -h.y + uMargin)) discard;
      if (uEye.y > uExt.y && vWorld.y > uExt.y - uMargin) discard;
    }
  }
  vec3 base = uHasTex ? texture(uTex, vUV).rgb * uBase : (uHasCol ? vCol.rgb : uBase * 0.85);
  float d = 1.0 - smoothstep(uNear, uFar, vDist);
  float lit = uHasNrm ? 0.35 + 0.65 * abs(normalize(vNv).z) : 1.0;
  vec3 col;
  if (uShade == 0) col = vec3(mix(0.16, 1.0, d) * mix(1.0, lit, 0.6));
  else if (uShade == 1) col = base * mix(1.0, d, 0.45);
  else col = base * lit * mix(1.0, d, 0.35);
  o = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- matrices
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function lookAt(e, t, up = [0, 1, 0]) {
  let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1,
  ]);
}
// quaternions [x, y, z, w]
function qMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
function qEulerYXZ(x, y, z) {
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
}
function qAxis(ax, a) { const s = Math.sin(a / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a / 2)]; }
/** View matrix for a camera at `e` with world rotation quaternion q (camera looks down -Z). */
function viewFromQuat(q, e) {
  const [x, y, z, w] = q;
  const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - w * z), r02 = 2 * (x * z + w * y);
  const r10 = 2 * (x * y + w * z), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - w * x);
  const r20 = 2 * (x * z - w * y), r21 = 2 * (y * z + w * x), r22 = 1 - 2 * (x * x + y * y);
  // view = R^T * T(-e)
  return new Float32Array([
    r00, r01, r02, 0, r10, r11, r12, 0, r20, r21, r22, 0,
    -(r00 * e[0] + r10 * e[1] + r20 * e[2]), -(r01 * e[0] + r11 * e[1] + r21 * e[2]), -(r02 * e[0] + r12 * e[1] + r22 * e[2]), 1,
  ]);
}

// ---------------------------------------------------------------- camera
export class ScanCamera {
  constructor() { this.reset(); }

  reset() {
    this.yaw = 0.6; this.pitch = 0.5; this.zoom = 1;
    this.lookYaw = 0; this.lookPitch = 0; this.walk = [0, 0];
    this.spin = 0;
    this.alpha0 = null;
    this.idle = 0;
    this.lookInit = false;
  }

  drag(dx, dy, nav) {
    this.idle = 0;
    if (nav === 'look') {
      this.lookYaw += dx * 0.005;
      this.lookPitch = Math.max(-1.3, Math.min(1.3, this.lookPitch + dy * 0.004));
    } else {
      this.yaw -= dx * 0.008;
      this.pitch = Math.max(-0.25, Math.min(1.5, this.pitch + dy * 0.006));
    }
  }

  pinch(f, nav, scan) {
    this.idle = 0;
    if (nav === 'look') {
      // move forward/back along the view direction
      const step = (f - 1) * 2.2 * Math.max(1, scan.diag * 0.12);
      const a = this.headingYaw ?? this.lookYaw;
      this.walk[0] += -Math.sin(a) * step;
      this.walk[1] += -Math.cos(a) * step;
      const lim = [scan.ext[0] * 0.48, scan.ext[2] * 0.48];
      this.walk[0] = Math.max(-lim[0], Math.min(lim[0], this.walk[0]));
      this.walk[1] = Math.max(-lim[1], Math.min(lim[1], this.walk[1]));
    } else {
      this.zoom = Math.max(0.35, Math.min(5, this.zoom * f));
    }
  }

  /**
   * @returns {{view, proj, eye, near, far, px}}
   */
  matrices(scan, set, aspect, fboH, dt, orient) {
    this.idle += dt;
    const nav = set.nav;
    const { ext, diag } = scan;
    let view, eye, proj, fov;
    if (nav === 'look') {
      fov = 65 * Math.PI / 180;
      if (!this.lookInit) {
        // stand near one corner and look across the room
        this.lookInit = true;
        this.walk = [ext[0] * 0.22, ext[2] * 0.22];
        this.lookYaw = Math.atan2(ext[0], ext[2]);
        this.lookPitch = 0.14;
      }
      const h = ext[1] > 1.6 && ext[1] < 5 ? Math.min(1.55, ext[1] * 0.6) : ext[1] * 0.55;
      eye = [this.walk[0], h, this.walk[1]];
      if (orient && set.gyro) {
        if (this.alpha0 == null) this.alpha0 = orient.alpha;
        const d2r = Math.PI / 180;
        let q = qEulerYXZ(orient.beta * d2r, (orient.alpha - this.alpha0) * d2r, -orient.gamma * d2r);
        q = qMul(q, [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
        q = qMul(q, qAxis([0, 0, 1], -(orient.screen || 0) * d2r));
        q = qMul(qAxis([0, 1, 0], this.lookYaw), q);
        // heading for walking
        const fx = -2 * (q[0] * q[2] + q[3] * q[1]), fz = -(1 - 2 * (q[0] * q[0] + q[1] * q[1]));
        this.headingYaw = Math.atan2(-fx, -fz);
        view = viewFromQuat(q, eye);
      } else {
        this.headingYaw = this.lookYaw;
        const cp = Math.cos(this.lookPitch);
        const dir = [-Math.sin(this.lookYaw) * cp, -Math.sin(this.lookPitch), -Math.cos(this.lookYaw) * cp];
        view = lookAt(eye, [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]]);
      }
    } else {
      fov = 50 * Math.PI / 180;
      if (set.auto && this.idle > 1.2) this.spin += dt * 0.18;
      const yaw = this.yaw + this.spin;
      let pitch = this.pitch;
      if (orient && set.gyro && orient.rel) pitch += orient.rel.pitch * 0.6;
      const y2 = yaw + (orient && set.gyro && orient.rel ? orient.rel.yaw * 0.8 : 0);
      // fit the whole scan, also in portrait
      const half = Math.min(Math.tan(fov / 2), Math.tan(fov / 2) * aspect);
      const dist = (diag * 0.5 / half) * 0.92 / this.zoom;
      const target = [0, ext[1] * 0.38, 0];
      eye = [
        target[0] + Math.sin(y2) * Math.cos(pitch) * dist,
        target[1] + Math.sin(pitch) * dist,
        target[2] + Math.cos(y2) * Math.cos(pitch) * dist,
      ];
      view = lookAt(eye, target);
    }
    const near = diag * 0.004, far = diag * 6;
    proj = perspective(fov, aspect, near, far);
    const dc = Math.hypot(eye[0], eye[1] - ext[1] / 2, eye[2]);
    const fogNear = nav === 'look' ? 0.3 : Math.max(0, dc - diag * 0.5);
    const fogFar = nav === 'look' ? 1 + diag * (0.15 + set.fog * 0.75) : dc + diag * (0.05 + set.fog * 0.7);
    return { view, proj, eye, fogNear, fogFar, px: proj[5] * fboH / 2 };
  }
}

// ---------------------------------------------------------------- renderer
export class SceneRenderer {
  constructor(renderer) {
    this.r = renderer;
    this.scan = null;
    this.up = 'auto';
    this.init();
  }

  init() {
    const gl = this.r.gl;
    this.gl = gl;
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.p = p;
    this.u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      this.u[info.name] = gl.getUniformLocation(p, info.name);
    }
    this.maxPt = Math.min(64, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64);
    this.fbo = null;
    this.gpu = [];
    if (this.scan) this.setScan(this.scan);
  }

  setScan(scan) {
    const gl = this.gl;
    for (const g of this.gpu) {
      gl.deleteVertexArray(g.vao);
      g.bufs.forEach((b) => gl.deleteBuffer(b));
      if (g.tex) gl.deleteTexture(g.tex);
    }
    this.gpu = [];
    this.scan = scan;
    if (!scan) return;
    prepare(scan, this.up);
    for (const part of scan.parts) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const bufs = [];
      const attr = (loc, data, size, type, norm) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, type, norm, 0, 0);
        bufs.push(b);
      };
      attr(0, part.pos, 3, gl.FLOAT, false);
      if (part.col) attr(1, part.col, 4, gl.UNSIGNED_BYTE, true);
      if (part.nrm) attr(2, part.nrm, 3, gl.FLOAT, false);
      if (part.uv) attr(3, part.uv, 2, gl.FLOAT, false);
      let count = part.pos.length / 3;
      if (part.mode === 'mesh' && part.idx) {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.idx, gl.STATIC_DRAW);
        bufs.push(b);
        count = part.idx.length;
      }
      gl.bindVertexArray(null);
      let tex = null;
      if (part.tex) {
        tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, part.tex);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      }
      this.gpu.push({
        vao, bufs, tex, count, mesh: part.mode === 'mesh' && !!part.idx,
        hasCol: !!part.col, hasNrm: !!part.nrm, hasUV: !!part.uv, base: part.base || [1, 1, 1],
      });
    }
  }

  /** Override the up axis ('auto' | 'y' | 'z'). */
  setUp(up) {
    this.up = up;
    if (this.scan) prepare(this.scan, up);
  }

  ensureTarget(w, h) {
    const gl = this.gl;
    if (this.fbo && this.fbo.w === w && this.fbo.h === h) return;
    if (this.fbo) {
      gl.deleteFramebuffer(this.fbo.fb);
      gl.deleteTexture(this.fbo.tex);
      gl.deleteRenderbuffer(this.fbo.depth);
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fbo = { fb, tex, depth, w, h };
  }

  /** Render the scan; returns the colour texture (also set as the effect source). */
  render(set, cam, w, h, dt, orient) {
    const gl = this.gl;
    const scan = this.scan;
    if (!scan) return null;
    this.ensureTarget(w, h);
    const m = cam.matrices(scan, set, w / h, h, dt, orient);
    m.proj[5] = -m.proj[5]; // texture rows run top → bottom like uploaded images
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.fb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.BLEND);
    gl.useProgram(this.p);
    const u = this.u;
    gl.uniformMatrix4fv(u.uModel, false, scan.model);
    gl.uniformMatrix4fv(u.uView, false, m.view);
    gl.uniformMatrix4fv(u.uProj, false, m.proj);
    gl.uniform1f(u.uPointWorld, scan.spacing * 2.6 * set.point);
    gl.uniform1f(u.uPx, m.px);
    gl.uniform1f(u.uMaxPt, this.maxPt);
    gl.uniform1i(u.uShade, { depth: 0, color: 1, light: 2 }[set.shade] ?? 0);
    gl.uniform1f(u.uNear, m.fogNear);
    gl.uniform1f(u.uFar, m.fogFar);
    gl.uniform1i(u.uCull, set.nav !== 'look' && set.dollhouse ? 1 : 0);
    gl.uniform3fv(u.uEye, m.eye);
    gl.uniform3fv(u.uExt, scan.ext);
    gl.uniform1f(u.uMargin, Math.min(0.3, Math.max(0.04, Math.min(scan.ext[0], scan.ext[2]) * 0.06)));
    gl.uniform1f(u.uCutTop, set.cut >= 0.999 ? 1e9 : scan.ext[1] * set.cut);
    gl.uniform1i(u.uTex, 0);
    for (const g of this.gpu) {
      gl.bindVertexArray(g.vao);
      if (!g.hasCol) gl.vertexAttrib4f(1, 1, 1, 1, 1);
      if (!g.hasNrm) gl.vertexAttrib3f(2, 0, 1, 0);
      if (!g.hasUV) gl.vertexAttrib2f(3, 0, 0);
      gl.uniform1i(u.uHasCol, g.hasCol ? 1 : 0);
      gl.uniform1i(u.uHasNrm, g.hasNrm ? 1 : 0);
      gl.uniform1i(u.uHasTex, g.tex ? 1 : 0);
      gl.uniform3fv(u.uBase, g.base);
      gl.uniform1i(u.uPoints, g.mesh ? 0 : 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, g.tex);
      if (g.mesh) gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
      else gl.drawArrays(gl.POINTS, 0, g.count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    return this.fbo.tex;
  }
}

/** Compute model matrix (up-axis + centring), extents and point spacing. */
function prepare(scan, override) {
  const [mn, mx] = [scan.min, scan.max];
  const up = override === 'y' || override === 'z' ? override : scan.up;
  let ex, eyRange, ez, cx, cz, floor;
  // model matrix: optional Z-up → Y-up rotation, then centre on floor
  let R;
  if (up === 'z') {
    // (x, y, z) → (x, z, -y)
    R = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
    ex = mx[0] - mn[0]; eyRange = mx[2] - mn[2]; ez = mx[1] - mn[1];
    cx = (mn[0] + mx[0]) / 2; floor = mn[2]; cz = -(mn[1] + mx[1]) / 2;
  } else {
    R = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    ex = mx[0] - mn[0]; eyRange = mx[1] - mn[1]; ez = mx[2] - mn[2];
    cx = (mn[0] + mx[0]) / 2; floor = mn[1]; cz = (mn[2] + mx[2]) / 2;
  }
  const M = R.slice();
  M[12] = -cx; M[13] = -floor; M[14] = -cz;
  scan.model = new Float32Array(M);
  scan.ext = [ex, eyRange, ez];
  scan.diag = Math.hypot(ex, eyRange, ez) || 1;
  const area = 2 * (ex * eyRange + eyRange * ez + ex * ez) || 1;
  scan.spacing = Math.sqrt(area / Math.max(1, scan.count));
}
