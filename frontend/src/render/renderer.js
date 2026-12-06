// Ultra-fast WebGL2 Shader Renderer
// Single-pass procedural GLSL execution, smooth multi-scene crossfade, lightweight bloom/aberration/vignette,
// true HDR10 (PQ) / HLG Rec.2020 10-bit pipeline, and GPU YUV420p / P010LE frame packing for FFmpeg MP4 exports.

import { t } from "../core/i18n.js";

const VERT_SRC = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const BLUR_SRC = `#version 300 es
precision highp float;
uniform sampler2D uSrc, uSrcB;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform float uThresh, uMix;
out vec4 O;
vec3 sampleSrc(vec2 uv) {
  vec3 c = texture(uSrc, uv).rgb;
  if (uMix > 0.001) c = mix(c, texture(uSrcB, uv).rgb, smoothstep(0.0, 1.0, uMix));
  return uThresh > 0.0 ? max(c - vec3(uThresh), vec3(0.0)) : c;
}
void main() {
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec2 step = uTexel * uDir * 2.2;
  vec3 acc = vec3(0.0);
  float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  acc += sampleSrc(uv) * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 o = step * float(i);
    acc += (sampleSrc(uv + o) + sampleSrc(uv - o)) * w[i];
  }
  O = vec4(acc, 1.0);
}`;

const COMPOSITE_SRC = `#version 300 es
precision highp float;
uniform sampler2D uSceneA, uSceneB, uBloom;
uniform vec2 uRes, uOffset;
uniform float uMix, uBloomAmt, uAberration, uVignette, uGrain, uSaturation, uBeat, uReact, uBeatFlash, uSeed;
uniform float uBeatZoom, uKaleido;
uniform int uHdrMode; // 0 = SDR, 1 = HDR10 (PQ), 2 = HLG, 3 = Nits Heatmap, 4 = Live HDR (linear P3)
uniform float uHdrPeak, uHdrBoost;
out vec4 O;

const mat3 REC709_TO_REC2020 = mat3(
  0.6274039, 0.0690973, 0.0163914,
  0.3292830, 0.9195404, 0.0880133,
  0.0433131, 0.0113623, 0.8955953
);

const mat3 REC2020_TO_P3 = mat3(
  1.3435783, -0.0652975, 0.0028218,
  -0.2821797, 1.0757879, -0.0195985,
  -0.0613986, -0.0104905, 1.0167767
);

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 srgbToLinExt(vec3 x) {
  vec3 c = max(x, 0.0);
  vec3 lo = c / 12.92;
  vec3 hi = pow((max(c, 0.04045) + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

// SMPTE ST 2084 (PQ) OETF: input L in [0..1] where 1.0 = 10,000 nits
vec3 pqOetf(vec3 L) {
  const float m1 = 0.1593017578125;
  const float m2 = 78.84375;
  const float c1 = 0.8359375;
  const float c2 = 18.8515625;
  const float c3 = 18.6875;
  vec3 lc = clamp(L, 0.0, 1.0);
  vec3 y = mix(vec3(0.0), pow(max(lc, vec3(1e-10)), vec3(m1)), step(vec3(1e-10), lc));
  vec3 num = max(c1 + c2 * y, vec3(0.0));
  vec3 den = 1.0 + c3 * y;
  return pow(max(num / den, vec3(1e-10)), vec3(m2)) * step(vec3(1e-10), lc);
}

// ITU-R BT.2100 HLG OETF: input E in [0..1] (BT.2408 diffuse white at E = 0.264 -> 0.75 HLG)
vec3 hlgOetf(vec3 E) {
  const float a = 0.17883277;
  const float b = 0.28466892;
  const float c = 0.55991073;
  vec3 ec = clamp(E, 0.0, 1.0);
  vec3 lo = sqrt(ec * 3.0);
  vec3 hi = a * log(max(12.0 * ec - b, vec3(1e-6))) + c;
  return mix(lo, hi, step(vec3(1.0 / 12.0), ec));
}

vec3 nitsHeatmap(vec3 nits, float peak) {
  float mx = max(nits.r, max(nits.g, nits.b));
  float lum = dot(nits / 203.0, vec3(0.2627, 0.6780, 0.0593));
  vec3 sdrGray = vec3(lum > 1e-6 ? pow(clamp(lum, 0.0, 1.0), 1.0 / 2.2) * 0.52 : 0.0);
  if (mx <= 203.0) return sdrGray;
  if (mx <= 450.0) {
    float k = (mx - 203.0) / 247.0;
    return mix(vec3(0.0, 0.78, 0.92), vec3(0.22, 0.95, 0.45), k);
  }
  if (mx <= 800.0) {
    float k = (mx - 450.0) / 350.0;
    return mix(vec3(0.96, 0.88, 0.16), vec3(1.0, 0.46, 0.08), k);
  }
  float k = clamp((mx - 800.0) / max(peak - 800.0, 200.0), 0.0, 1.0);
  return mix(vec3(1.0, 0.12, 0.72), vec3(1.0, 1.0, 1.0), k);
}

vec3 sampleScene(vec2 uv) {
  vec3 a = texture(uSceneA, uv).rgb;
  if (uMix <= 0.001) return a;
  vec3 b = texture(uSceneB, uv).rgb;
  return mix(a, b, smoothstep(0.0, 1.0, uMix));
}

vec2 applyKaleido(vec2 uv, float n) {
  float asp = uRes.x / max(uRes.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(asp, 1.0);
  float a = atan(p.y, p.x);
  float r = length(p);
  float seg = 6.2831853 / n;
  a = abs(mod(a, seg) - seg * 0.5);
  return clamp(vec2(cos(a), sin(a)) * r / vec2(asp, 1.0) + 0.5, 0.001, 0.999);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uOffset) / uRes;
  // Beat-synced optical punch zoom
  float bz = uBeatZoom * uBeat * uReact * 0.065;
  if (bz > 0.0005) {
    uv = (uv - 0.5) * (1.0 - bz) + 0.5;
  }
  if (uKaleido >= 2.0) {
    uv = applyKaleido(uv, uKaleido);
  }
  vec2 cuv = uv - 0.5;
  float r2 = dot(cuv, cuv);
  float ca = uAberration * (0.009 + 0.014 * uBeat * uReact);
  vec3 col;
  if (ca > 0.0005) {
    vec2 off = cuv * (ca * (0.5 + r2 * 2.2));
    col.r = sampleScene(clamp(uv + off, 0.001, 0.999)).r;
    col.g = sampleScene(uv).g;
    col.b = sampleScene(clamp(uv - off, 0.001, 0.999)).b;
  } else {
    col = sampleScene(uv);
  }
  vec3 bloom = texture(uBloom, uv).rgb;
  if (uHdrMode > 0) {
    bloom = bloom / (1.0 + bloom * 0.55);
    col += bloom * (uBloomAmt * 0.78 * (1.0 + uBeat * uBeatFlash * uReact * 0.85));
  } else {
    col += bloom * (uBloomAmt * (1.0 + uBeat * uBeatFlash * uReact * 0.85));
  }
  // Subtle beat flash lift
  col += col * (uBeat * uBeatFlash * uReact * 0.16);

  if (uHdrMode == 0) {
    // Standard 8-bit SDR path (Rec.709)
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(lum), col, uSaturation);
    // Soft highlight compression
    col = col / (1.0 + max(col - 0.95, 0.0) * 0.55);
    // Vignette
    col *= 1.0 - uVignette * smoothstep(0.18, 0.95, r2 * 2.3);
    // Subtle organic grain + 8-bit dither
    float n = hash12(gl_FragCoord.xy + fract(uSeed * 0.618033) * 997.0) - 0.5;
    col += n * (uGrain * 0.075 + 1.0 / 255.0);
    O = vec4(clamp(col, 0.0, 1.0), 1.0);
    return;
  }

  // True HDR pipeline: preserve shadows/midtones, unlock linear highlight headroom > 203 nits in Rec.2020
  col *= 1.0 - uVignette * smoothstep(0.18, 0.95, r2 * 2.3);
  float n = hash12(gl_FragCoord.xy + fract(uSeed * 0.618033) * 997.0) - 0.5;
  col = max(col + n * (uGrain * 0.055), 0.0);

  vec3 lin = srgbToLinExt(col);
  float hiMask = smoothstep(0.65, 1.5, max(lin.r, max(lin.g, lin.b)));
  lin *= mix(1.0, uHdrBoost, hiMask);

  // Convert linear Rec.709 -> linear Rec.2020 and apply wide-gamut saturation
  vec3 lin2020 = REC709_TO_REC2020 * lin;
  float lum20 = dot(lin2020, vec3(0.2627, 0.6780, 0.0593));
  lin2020 = max(mix(vec3(lum20), lin2020, uSaturation), 0.0);

  // Scale to ITU-R BT.2408 nits (1.0 = 203 nits diffuse white) with hue-preserving shoulder rolloff
  float peak = (uHdrMode == 2) ? (203.0 / 0.264) : max(uHdrPeak, 400.0);
  vec3 nits = lin2020 * 203.0;
  float mx = max(nits.r, max(nits.g, nits.b));
  float knee = peak * 0.65;
  if (mx > knee) {
    float mapped = knee + (peak - knee) * tanh((mx - knee) / max(peak - knee, 1.0));
    nits *= mapped / mx;
  }
  nits = clamp(nits, 0.0, peak);

  if (uHdrMode == 1) {
    O = vec4(clamp(pqOetf(nits / 10000.0), 0.0, 1.0), 1.0);
  } else if (uHdrMode == 2) {
    O = vec4(clamp(hlgOetf(nits / (203.0 / 0.264)), 0.0, 1.0), 1.0);
  } else if (uHdrMode == 4) {
    // Live HDR extended linear Display-P3 output (1.0 = 203 nits SDR reference white, > 1.0 = HDR headroom)
    O = vec4(REC2020_TO_P3 * (nits / 203.0), 1.0);
  } else {
    O = vec4(nitsHeatmap(nits, max(uHdrPeak, 600.0)), 1.0);
  }
}`;

const ANAGLYPH_SRC = `#version 300 es
precision highp float;
uniform sampler2D uLeft, uRight;
uniform vec2 uRes;
out vec4 O;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 l = texture(uLeft, uv).rgb;
  vec3 r = texture(uRight, uv).rgb;
  // Dubois-balanced Red-Cyan anaglyph for clean stereo preview (preserves > 1.0 HDR values)
  float red = max(l.r * 0.7 + l.g * 0.25 + l.b * 0.05, 0.0);
  O = vec4(red, max(r.g, 0.0), max(r.b, 0.0), 1.0);
}`;

const YUV_SRC = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uFrame;
uniform ivec2 uSize;
out vec4 O;

vec3 px(int x, int y) {
  return texelFetch(uFrame, ivec2(x, uSize.y - 1 - y), 0).rgb;
}
float lumaY(vec3 c) {
  return 16.0 + 219.0 * dot(c, vec3(0.2126, 0.7152, 0.0722));
}
vec3 quad(int x, int y) {
  return 0.25 * (px(2 * x, 2 * y) + px(2 * x + 1, 2 * y) + px(2 * x, 2 * y + 1) + px(2 * x + 1, 2 * y + 1));
}
void main() {
  int w = uSize.x, h = uSize.y;
  int b = int(gl_FragCoord.y) * w + int(gl_FragCoord.x) * 4;
  vec4 v;
  if (b < w * h) {
    int row = b / w, col = b - row * w;
    v = vec4(lumaY(px(col, row)), lumaY(px(col + 1, row)), lumaY(px(col + 2, row)), lumaY(px(col + 3, row)));
  } else {
    int cw = w / 2, plane = (w / 2) * (h / 2);
    int i = b - w * h;
    bool isV = i >= plane;
    if (isV) i -= plane;
    int row = i / cw, col = i - row * cw;
    vec3 k = isV ? vec3(0.5, -0.4542, -0.0458) : vec3(-0.1146, -0.3854, 0.5);
    for (int j = 0; j < 4; j++) v[j] = 128.0 + 224.0 * dot(quad(col + j, row), k);
  }
  O = clamp(floor(v + 0.5), 0.0, 255.0) / 255.0;
}`;

// GPU 10-bit BT.2020 P010LE packer (semi-planar: Y 16-bit LE MSB-aligned + interleaved UV 16-bit LE)
// Output RGBA8 target size = (w/2) x (h*3/2) -> exact w*h*3 bytes per frame, zero CPU conversion for NVENC.
const P010_SRC = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uFrame;
uniform ivec2 uSize;
uniform float uSeed;
out vec4 O;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 px(int x, int y) {
  return clamp(texelFetch(uFrame, ivec2(x, uSize.y - 1 - y), 0).rgb, 0.0, 1.0);
}
int qY(vec3 c, float d) {
  float y = 64.0 + 876.0 * dot(c, vec3(0.2627, 0.6780, 0.0593)) + d;
  return clamp(int(floor(y + 0.5)), 64, 940);
}
int qCb(vec3 c, float d) {
  float cb = 512.0 + 896.0 * dot(c, vec3(-0.139630, -0.360370, 0.5)) + d;
  return clamp(int(floor(cb + 0.5)), 64, 960);
}
int qCr(vec3 c, float d) {
  float cr = 512.0 + 896.0 * dot(c, vec3(0.5, -0.459786, -0.040214)) + d;
  return clamp(int(floor(cr + 0.5)), 64, 960);
}
vec2 pack10(int v) {
  return vec2(float((v & 3) << 6), float(v >> 2)) / 255.0;
}
void main() {
  int w = uSize.x, h = uSize.y;
  int gx = int(gl_FragCoord.x);
  int gy = int(gl_FragCoord.y);
  float d1 = hash12(gl_FragCoord.xy + fract(uSeed * 0.618033) * 997.0) - 0.5;
  float d2 = hash12(gl_FragCoord.xy + vec2(17.3, 41.7) + fract(uSeed * 0.381966) * 733.0) - 0.5;
  if (gy < h) {
    int x = gx * 2;
    int y0 = qY(px(x, gy), d1);
    int y1 = qY(px(x + 1, gy), d2);
    O = vec4(pack10(y0), pack10(y1));
  } else {
    int cx = gx * 2;
    int cy = (gy - h) * 2;
    vec3 q = 0.25 * (px(cx, cy) + px(cx + 1, cy) + px(cx, cy + 1) + px(cx + 1, cy + 1));
    int cb = qCb(q, d1);
    int cr = qCr(q, d2);
    O = vec4(pack10(cb), pack10(cr));
  }
}`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) || "Shader compile error";
    gl.deleteShader(s);
    throw new Error(log);
  }
  return s;
}

class GlProgram {
  constructor(gl, vertShader, fragSrc, stats = null) {
    const t0 = performance.now();
    this.gl = gl;
    this.stats = stats;
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const p = gl.createProgram();
    if (stats) stats.programsCreated++;
    gl.attachShader(p, vertShader);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(fs);
    if (stats) stats.shadersDeleted++;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(p) || "Shader link error";
      gl.deleteProgram(p);
      if (stats) stats.programsDeleted++;
      throw new Error(log);
    }
    this.p = p;
    this.locs = new Map();
    this.compileMs = performance.now() - t0;
  }
  _compileShader(type, src) {
    const gl = this.gl;
    const s = gl.createShader(type);
    if (this.stats) this.stats.shadersCreated++;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s) || "Shader compile error";
      gl.deleteShader(s);
      if (this.stats) this.stats.shadersDeleted++;
      throw new Error(log);
    }
    return s;
  }
  loc(name) {
    if (!this.locs.has(name)) this.locs.set(name, this.gl.getUniformLocation(this.p, name));
    return this.locs.get(name);
  }
  f1(name, v) { const l = this.loc(name); if (l) this.gl.uniform1f(l, v); }
  i1(name, v) { const l = this.loc(name); if (l) this.gl.uniform1i(l, v); }
  f2(name, a, b) { const l = this.loc(name); if (l) this.gl.uniform2f(l, a, b); }
  f3(name, v) { const l = this.loc(name); if (l) this.gl.uniform3f(l, v[0], v[1], v[2]); }
  destroy() {
    this.gl.deleteProgram(this.p);
    if (this.stats) this.stats.programsDeleted++;
  }
}

// One offscreen color target (texture + framebuffer) with linear filtering.
// Owned by ShaderRenderer; all creation/deletion goes through the renderer's
// counting helpers so resource growth is observable and bounded.
function targetFromGl(gl, w, h, useFloat, createTexture, createFramebuffer) {
  const tex = createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  if (useFloat) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fb, w, h, isFloat: !!useFloat && ok, complete: ok };
}

export class ShaderRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      depth: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) {
      throw new Error(t("err.webgl2"));
    }
    this.gl = gl;
    this.useFloat = !!gl.getExtension("EXT_color_buffer_float");
    this.canCanvasHdr = this.useFloat && typeof gl.drawingBufferStorage === "function" && "drawingBufferColorSpace" in gl;
    this.canvasHdr = false;
    this._canvasStorageHdr = false; // whether the canvas currently has HDR (RGBA16F) storage
    this.canvasW = 0;
    this.canvasH = 0;

    // Lifecycle accounting for every GL object this renderer owns. The
    // "*Created - *Deleted" deltas are the live resource counts used by the
    // thumbnail-refresh leak checks.
    this.stats = {
      texturesCreated: 0, texturesDeleted: 0,
      framebuffersCreated: 0, framebuffersDeleted: 0,
      programsCreated: 0, programsDeleted: 0,
      shadersCreated: 0, shadersDeleted: 0,
      thumbnailRenders: 0,
    };

    gl.bindVertexArray(gl.createVertexArray());
    this.vert = this._compileVertexShader(VERT_SRC);
    this.blurProg = new GlProgram(gl, this.vert, BLUR_SRC, this.stats);
    this.compProg = new GlProgram(gl, this.vert, COMPOSITE_SRC, this.stats);
    this.anaProg = new GlProgram(gl, this.vert, ANAGLYPH_SRC, this.stats);
    this.yuvProg = new GlProgram(gl, this.vert, YUV_SRC, this.stats);
    this.p010Prog = new GlProgram(gl, this.vert, P010_SRC, this.stats);

    this.cache = new Map(); // glsl -> GlProgram (LRU, capped)
    // glsl keys pinned while a render pass is using their program; the LRU
    // evictor never deletes a pinned program.
    this.pinned = new Map();
    this.lastPass = null;
    this.w = 0;
    this.h = 0;
    this.targetA = null;
    this.targetB = null;
    this.eyeLeft = null;
    this.eyeRight = null;
    this.bloomA = null;
    this.bloomB = null;
    this.frameTex = null;
    this.packTarget = null;
    this.hdrTarget = null;
    this.p010Target = null;

    // Dedicated reusable thumbnail scratch (independent size, always RGBA8).
    this.thumbTarget = null;
    this.thumbCanvas = null;
    this.thumbCtx = null;
    this.thumbImage = null;
    this.thumbRaw = null;

    const info = gl.getExtension("WEBGL_debug_renderer_info");
    this.device = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.lastCompileMs = 0;
  }

  // ---- Counted GL object creation / deletion (single lifecycle chokepoint) ----
  _createTexture() { const t = this.gl.createTexture(); this.stats.texturesCreated++; return t; }
  _deleteTexture(t) { if (!t) return; this.gl.deleteTexture(t); this.stats.texturesDeleted++; }
  _createFramebuffer() { const f = this.gl.createFramebuffer(); this.stats.framebuffersCreated++; return f; }
  _deleteFramebuffer(f) { if (!f) return; this.gl.deleteFramebuffer(f); this.stats.framebuffersDeleted++; }
  _deleteProgram(p) { if (!p) return; this.gl.deleteProgram(p); this.stats.programsDeleted++; }
  _deleteShader(s) { if (!s) return; this.gl.deleteShader(s); this.stats.shadersDeleted++; }

  _compileVertexShader(src) {
    const gl = this.gl;
    const s = gl.createShader(gl.VERTEX_SHADER);
    this.stats.shadersCreated++;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s) || "Vertex shader compile error";
      gl.deleteShader(s);
      this.stats.shadersDeleted++;
      throw new Error(log);
    }
    return s;
  }

  createTarget(w, h, useFloat) {
    const gl = this.gl;
    const tw = Math.max(1, Math.floor(w));
    const th = Math.max(1, Math.floor(h));
    const t = targetFromGl(gl, tw, th, !!useFloat, () => this._createTexture(), () => this._createFramebuffer());
    if (!t.complete && useFloat) {
      // Float render targets unsupported: release the incomplete pair and fall
      // back to an 8-bit target.
      this._deleteTexture(t.tex);
      this._deleteFramebuffer(t.fb);
      return this.createTarget(tw, th, false);
    }
    return t;
  }

  deleteTarget(t) {
    if (!t) return;
    if (t.tex) this._deleteTexture(t.tex);
    if (t.fb) this._deleteFramebuffer(t.fb);
  }

  // Snapshot of every state the thumbnail path must not disturb.
  getState() {
    const t = (x) => (x ? { w: x.w, h: x.h, isFloat: !!x.isFloat } : null);
    return {
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      canvasW: this.canvasW,
      canvasH: this.canvasH,
      canvasHdr: !!this.canvasHdr,
      canvasStorageHdr: !!this._canvasStorageHdr,
      internalW: this.w,
      internalH: this.h,
      targetA: t(this.targetA),
      targetB: t(this.targetB),
      bloomA: t(this.bloomA),
      bloomB: t(this.bloomB),
      eyeLeft: t(this.eyeLeft),
      eyeRight: t(this.eyeRight),
      hdrTarget: t(this.hdrTarget),
      thumbTarget: t(this.thumbTarget),
      cacheSize: this.cache.size,
      pinnedKeys: this.pinned.size,
      lastPass: this.lastPass ? { ...this.lastPass } : null,
      liveTextures: this.stats.texturesCreated - this.stats.texturesDeleted,
      liveFramebuffers: this.stats.framebuffersCreated - this.stats.framebuffersDeleted,
      livePrograms: this.stats.programsCreated - this.stats.programsDeleted,
      liveShaders: this.stats.shadersCreated - this.stats.shadersDeleted,
      thumbnailRenders: this.stats.thumbnailRenders,
    };
  }

  getProgram(glsl) {
    let prog = this.cache.get(glsl);
    if (prog) {
      // Refresh LRU order
      this.cache.delete(glsl);
      this.cache.set(glsl, prog);
      return prog;
    }
    prog = new GlProgram(this.gl, this.vert, glsl, this.stats);
    this.lastCompileMs = prog.compileMs;
    this.cache.set(glsl, prog);
    this.evictPrograms();
    return prog;
  }

  // LRU cap. Entries pinned by an in-flight render pass (the A/B scenes of the
  // current frame) are never evicted, so a newly compiled B program can never
  // cause the still-needed A program to be deleted.
  evictPrograms(limit = 48) {
    while (this.cache.size > limit) {
      let oldestKey = null;
      for (const key of this.cache.keys()) {
        if (!this.pinned.has(key)) { oldestKey = key; break; }
      }
      if (oldestKey === null) break; // every cached program is in use right now
      const old = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      old?.destroy();
    }
  }

  pinGlsl(glsl) {
    if (!glsl) return;
    this.pinned.set(glsl, (this.pinned.get(glsl) || 0) + 1);
  }

  unpinGlsl(glsl) {
    if (!glsl) return;
    const n = (this.pinned.get(glsl) || 1) - 1;
    if (n <= 0) this.pinned.delete(glsl);
    else this.pinned.set(glsl, n);
  }

  // Switching scenes: keep exactly the GLSL strings the new scene set uses.
  // Identical GLSL (e.g. uniform-only edits, palette/slider changes) stays in
  // the cache and the compiled program is reused; superseded programs are
  // released immediately. Pinned programs are always spared.
  retainPrograms(keepGlsls) {
    const keep = new Set(keepGlsls || []);
    for (const key of [...this.cache.keys()]) {
      if (keep.has(key) || this.pinned.has(key)) continue;
      const old = this.cache.get(key);
      this.cache.delete(key);
      old?.destroy();
    }
  }

  clearProgramCache() {
    for (const [key, prog] of [...this.cache.entries()]) {
      if (this.pinned.has(key)) continue;
      this.cache.delete(key);
      prog?.destroy();
    }
  }

  validate(glsl) {
    try {
      const p = this.getProgram(glsl);
      return { ok: true, compileMs: p.compileMs };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  resize(w, h, canvasW = w, canvasH = h, { canvasHdr = false } = {}) {
    const gl = this.gl;
    const wantHdr = !!(canvasHdr && this.canCanvasHdr);
    const sizeChanged = this.canvas.width !== canvasW || this.canvas.height !== canvasH || this.canvasW !== canvasW || this.canvasH !== canvasH;
    if (sizeChanged || this.canvasHdr !== wantHdr) {
      const dimsChanged = this.canvas.width !== canvasW || this.canvas.height !== canvasH;
      if (dimsChanged) {
        // Resizing the backing store resets the default drawing buffer to RGBA8.
        this.canvas.width = canvasW;
        this.canvas.height = canvasH;
      }
      this.canvasW = canvasW;
      this.canvasH = canvasH;
      const hdrToggled = this.canvasHdr !== wantHdr;
      this.canvasHdr = wantHdr;
      if (this.canCanvasHdr) {
        try {
          if (wantHdr) {
            // Live HDR: the canvas must keep an RGBA16F + linear-P3 storage.
            // Re-apply after every resize (the width/height assignment above
            // resets the buffer) and on SDR->HDR switch.
            gl.drawingBufferStorage(gl.RGBA16F, canvasW, canvasH);
            gl.drawingBufferColorSpace = "display-p3-linear";
            this._canvasStorageHdr = true;
          } else if (this._canvasStorageHdr || hdrToggled) {
            // HDR->SDR restore: explicitly put the canvas back to 8-bit sRGB so
            // no 16F/HDR state leaks into the normal preview or thumbnail path.
            gl.drawingBufferStorage(gl.RGBA8, canvasW, canvasH);
            gl.drawingBufferColorSpace = "srgb";
            this._canvasStorageHdr = false;
          } else {
            // Plain SDR resize: the canvas.width/height reallocation already
            // provides standard RGBA8; only (re)assert the color space. Avoid
            // a redundant drawingBufferStorage(RGBA8) call (some ANGLE/WARP
            // drivers flag it INVALID_OPERATION even though rendering works).
            gl.drawingBufferColorSpace = "srgb";
            this._canvasStorageHdr = false;
          }
        } catch {
          this.canvasHdr = false;
          this._canvasStorageHdr = false;
        }
      }
    }
    if (this.w === w && this.h === h && this.targetA) return;
    this.w = w;
    this.h = h;
    // Allocate the new target set first; only release the old one once the new
    // set exists. This keeps targetA/targetB/bloom valid for the whole resize
    // and prevents leaked/orphaned GL objects on size churn.
    const nextA = this.createTarget(w, h, this.useFloat);
    const nextB = this.createTarget(w, h, this.useFloat);
    const bw = Math.max(2, Math.floor(w / 4));
    const bh = Math.max(2, Math.floor(h / 4));
    const nextBloomA = this.createTarget(bw, bh, this.useFloat);
    const nextBloomB = this.createTarget(bw, bh, this.useFloat);
    this.deleteTarget(this.targetA);
    this.deleteTarget(this.targetB);
    this.deleteTarget(this.bloomA);
    this.deleteTarget(this.bloomB);
    this.targetA = nextA;
    this.targetB = nextB;
    this.bloomA = nextBloomA;
    this.bloomB = nextBloomB;
    // Stereo eye targets are size/float keyed and lazily rebuilt by render().
    this.deleteTarget(this.eyeLeft);
    this.deleteTarget(this.eyeRight);
    this.eyeLeft = null;
    this.eyeRight = null;
  }

  drawScene(glsl, target, u) {
    const gl = this.gl;
    const prog = this.getProgram(glsl);
    const tw = target ? target.w : this.w;
    const th = target ? target.h : this.h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, tw, th);
    gl.useProgram(prog.p);
    prog.f2("uRes", tw, th);
    prog.f1("uTime", u.time);
    prog.f1("uBass", u.bass);
    prog.f1("uMid", u.mid);
    prog.f1("uHigh", u.high);
    prog.f1("uBeat", u.beat);
    prog.f1("uEnergy", u.energy);
    prog.f1("uBeatPhase", u.beatPhase);
    prog.f1("uReact", u.react);
    prog.f1("uSpeed", u.speed);
    prog.f1("uZoom", u.zoom);
    prog.f1("uDetail", u.detail);
    prog.f1("uHueShift", u.hueShift);
    prog.f1("uExposure", u.exposure);
    prog.f1("uBeatSurge", u.beatSurge);
    prog.f1("uBassMorph", u.bassMorph);
    prog.f1("uColorPulse", u.colorPulse);
    prog.f1("uBeatFlash", u.beatFlash);
    prog.f1("uParticles", u.particles ?? 0.75);
    prog.f1("uShockwave", u.shockwave ?? 0.65);
    prog.f1("uEye", u.eye ?? 0.0);
    prog.f1("uAspect", u.aspect ?? tw / Math.max(th, 1));
    prog.f1("uHdr", u.hdr ?? 0.0);
    prog.f3("uPalA", u.palA);
    prog.f3("uPalB", u.palB);
    prog.f3("uPalC", u.palC);
    prog.f3("uPalD", u.palD);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  renderPass({ glslA, glslB = null, mix: mixInput = 0, uniforms, uniformsB = null, post, outFb = null, rect = null }) {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    // Normalize the transition parameter: mix is always in [0,1]. At <= epsilon
    // the B scene/target is completely excluded from drawing and compositing;
    // at >= 1 B fully replaces A (B is still drawn so targetB is valid).
    const mix = Math.min(1, Math.max(0, Number.isFinite(mixInput) ? mixInput : 0));
    const hasB = !!(glslB && mix > 0.001);

    // Keep both scene programs alive in the LRU cache for the whole pass, so
    // compiling B (which may evict) can never delete the program A is using.
    this.pinGlsl(glslA);
    if (hasB) this.pinGlsl(glslB);
    try {
      this._renderPassBody({ glslA, glslB, mix, hasB, uniforms, uniformsB, post, outFb, rect });
    } finally {
      this.unpinGlsl(glslA);
      if (hasB) this.unpinGlsl(glslB);
    }
    this.lastPass = { mix, hasB, drewA: !!glslA, drewB: hasB };
  }

  _renderPassBody({ glslA, glslB, mix, hasB, uniforms, uniformsB, post, outFb, rect }) {
    const gl = this.gl;

    // 1. Render scene A (and B iff a crossfade is actually in progress)
    this.drawScene(glslA, this.targetA, uniforms);
    if (hasB) {
      this.drawScene(glslB, this.targetB, uniformsB || uniforms);
    }

    // 2. Fast quarter-res separable bloom (blends A & B directly on pass 1 for pop-free loop fades)
    const bloomAmt = post.bloom ?? 0.35;
    if (bloomAmt > 0.01) {
      gl.useProgram(this.blurProg.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.targetA.tex);
      this.blurProg.i1("uSrc", 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, hasB ? this.targetB.tex : this.targetA.tex);
      this.blurProg.i1("uSrcB", 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fb);
      gl.viewport(0, 0, this.bloomA.w, this.bloomA.h);
      this.blurProg.f2("uTexel", 1 / this.bloomA.w, 1 / this.bloomA.h);
      this.blurProg.f2("uDir", 1, 0);
      this.blurProg.f1("uThresh", 0.38);
      this.blurProg.f1("uMix", hasB ? mix : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomB.fb);
      gl.viewport(0, 0, this.bloomB.w, this.bloomB.h);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
      this.blurProg.f2("uDir", 0, 1);
      this.blurProg.f1("uThresh", 0.0);
      this.blurProg.f1("uMix", 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 3. Final composite to target framebuffer or canvas sub-rect
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFb);
    const [rx, ry, rw, rh] = rect || [0, 0, this.w, this.h];
    gl.viewport(rx, ry, rw, rh);
    gl.useProgram(this.compProg.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.targetA.tex);
    this.compProg.i1("uSceneA", 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, hasB ? this.targetB.tex : this.targetA.tex);
    this.compProg.i1("uSceneB", 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomB.tex);
    this.compProg.i1("uBloom", 2);

    this.compProg.f2("uRes", rw, rh);
    this.compProg.f2("uOffset", rx, ry);
    this.compProg.f1("uMix", hasB ? mix : 0.0);
    this.compProg.f1("uBloomAmt", bloomAmt);
    this.compProg.f1("uAberration", post.aberration ?? 0.15);
    this.compProg.f1("uVignette", post.vignette ?? 0.28);
    this.compProg.f1("uGrain", post.grain ?? 0.06);
    this.compProg.f1("uSaturation", post.saturation ?? 1.1);
    this.compProg.f1("uBeat", uniforms.beat);
    this.compProg.f1("uReact", uniforms.react);
    this.compProg.f1("uBeatFlash", uniforms.beatFlash);
    this.compProg.f1("uSeed", post.frameSeed ?? 0);
    this.compProg.f1("uBeatZoom", post.beatZoom ?? 0.0);
    this.compProg.f1("uKaleido", post.kaleido ?? 0.0);
    this.compProg.i1("uHdrMode", post.hdrMode ?? 0);
    this.compProg.f1("uHdrPeak", post.hdrPeak ?? 1000.0);
    this.compProg.f1("uHdrBoost", post.hdrBoost ?? 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }

  ensureHdrTarget(w, h) {
    if (this.hdrTarget && this.hdrTarget.w === w && this.hdrTarget.h === h) return this.hdrTarget;
    this.deleteTarget(this.hdrTarget);
    this.hdrTarget = this.createTarget(w, h, this.useFloat);
    return this.hdrTarget;
  }

  render({ width, height, glslA, glslB = null, mix = 0, uniforms, uniformsB = null, post, stereo = null, anaglyph = false, eyeSep = 0, toHdrTarget = false, canvasHdr = false }) {
    const gl = this.gl;
    const hdrActive = (post?.hdrMode ?? 0) > 0 ? 1.0 : 0.0;
    const useCanvasHdr = !!(canvasHdr && !toHdrTarget);
    const withEye = (u, eye, asp) => (u ? { ...u, eye, aspect: asp, hdr: hdrActive } : null);
    if (anaglyph && eyeSep > 0 && !toHdrTarget) {
      this.resize(width, height, width, height, { canvasHdr: useCanvasHdr });
      const needFloatEyes = useCanvasHdr && this.useFloat;
      if (!this.eyeLeft || this.eyeLeft.w !== width || this.eyeLeft.h !== height || this.eyeLeft.isFloat !== needFloatEyes) {
        this.deleteTarget(this.eyeLeft);
        this.deleteTarget(this.eyeRight);
        this.eyeLeft = this.createTarget(width, height, needFloatEyes);
        this.eyeRight = this.createTarget(width, height, needFloatEyes);
      }
      const asp = width / Math.max(height, 1);
      this.renderPass({ glslA, glslB, mix, uniforms: withEye(uniforms, -eyeSep * 0.5, asp), uniformsB: withEye(uniformsB, -eyeSep * 0.5, asp), post, outFb: this.eyeLeft.fb });
      this.renderPass({ glslA, glslB, mix, uniforms: withEye(uniforms, eyeSep * 0.5, asp), uniformsB: withEye(uniformsB, eyeSep * 0.5, asp), post, outFb: this.eyeRight.fb });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.useProgram(this.anaProg.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.eyeLeft.tex);
      this.anaProg.i1("uLeft", 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.eyeRight.tex);
      this.anaProg.i1("uRight", 1);
      this.anaProg.f2("uRes", width, height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
      return;
    }

    if (stereo) {
      this.resize(stereo.eyeW, stereo.eyeH, stereo.outW, stereo.outH, { canvasHdr: useCanvasHdr });
      const outFb = toHdrTarget ? this.ensureHdrTarget(stereo.outW, stereo.outH).fb : null;
      const asp = stereo.displayW / Math.max(stereo.displayH, 1);
      this.renderPass({
        glslA, glslB, mix,
        uniforms: withEye(uniforms, -eyeSep * 0.5, asp),
        uniformsB: withEye(uniformsB, -eyeSep * 0.5, asp),
        post,
        outFb,
        rect: stereo.left,
      });
      this.renderPass({
        glslA, glslB, mix,
        uniforms: withEye(uniforms, eyeSep * 0.5, asp),
        uniformsB: withEye(uniformsB, eyeSep * 0.5, asp),
        post,
        outFb,
        rect: stereo.right,
      });
      return;
    }

    this.resize(width, height, width, height, { canvasHdr: useCanvasHdr });
    const outFb = toHdrTarget ? this.ensureHdrTarget(width, height).fb : null;
    const asp = width / Math.max(height, 1);
    this.renderPass({
      glslA, glslB, mix,
      uniforms: withEye(uniforms, 0.0, asp),
      uniformsB: withEye(uniformsB, 0.0, asp),
      post,
      outFb,
      rect: [0, 0, width, height],
    });
  }

  // Thumbnail generator with a fully isolated scratch pipeline.
  //
  // The thumbnail is rendered into a dedicated, reusable offscreen RGBA8 target
  // at the requested thumbnail size and read back through a private 2D canvas.
  // It never resizes the visible canvas, never reallocates its HDR drawing
  // buffer / color space, and never touches this.w/this.h or targetA/targetB/
  // bloomA/bloomB. Consequently a thumbnail refresh cannot leave the main
  // preview at thumbnail dimensions, with HDR state flipped, or with the main
  // scene targets replaced. The scratch target is a singleton keyed by size, so
  // continuous gallery refreshes create at most one texture + framebuffer pair
  // (recreated only when the requested size actually changes).
  renderThumbnail(glsl, uniforms, w = 224, h = 126) {
    const gl = this.gl;
    const tw = Math.max(16, Math.min(1024, Math.round(Number(w) || 224)));
    const th = Math.max(16, Math.min(1024, Math.round(Number(h) || 126)));

    if (!this.thumbTarget || this.thumbTarget.w !== tw || this.thumbTarget.h !== th) {
      this.deleteTarget(this.thumbTarget);
      this.thumbTarget = this.createTarget(tw, th, false);
      this.thumbCanvas = document.createElement("canvas");
      this.thumbCanvas.width = tw;
      this.thumbCanvas.height = th;
      this.thumbCtx = this.thumbCanvas.getContext("2d", { willReadFrequently: true });
      this.thumbImage = this.thumbCtx.createImageData(tw, th);
      this.thumbRaw = new Uint8Array(tw * th * 4);
    }

    // Snapshot the GL binding/viewport the main pipeline left behind so the
    // thumbnail pass restores them exactly (the next render() would rebind
    // everything anyway, but keeping the context clean protects interleaved
    // readback/export callers).
    const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevVp = gl.getParameter(gl.VIEWPORT);

    try {
      this.drawScene(glsl, this.thumbTarget, uniforms);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.thumbTarget.fb);
      gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, this.thumbRaw);

      // WebGL readPixels origin is bottom-left; ImageData/2D canvas is top-left.
      const src = this.thumbRaw;
      const dst = this.thumbImage.data;
      const rowBytes = tw * 4;
      for (let y = 0; y < th; y++) {
        const srcOff = (th - 1 - y) * rowBytes;
        dst.set(src.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
      }
      this.thumbCtx.putImageData(this.thumbImage, 0, 0);
      const dataUrl = this.thumbCanvas.toDataURL("image/jpeg", 0.84);
      this.stats.thumbnailRenders++;
      return dataUrl;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb || null);
      gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3]);
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  canPackYuv(w = this.canvas.width, h = this.canvas.height) {
    return w % 8 === 0 && h % 2 === 0;
  }

  canPackP010(w = this.canvas.width, h = this.canvas.height) {
    return w % 2 === 0 && h % 2 === 0;
  }

  readP010(target, seed = 0) {
    const gl = this.gl;
    const src = this.hdrTarget;
    if (!src) throw new Error("HDR target not rendered");
    const w = src.w;
    const h = src.h;
    const pw = w / 2;
    const ph = (h * 3) / 2;
    if (!this.p010Target || this.p010Target.w !== pw || this.p010Target.h !== ph) {
      this.deleteTarget(this.p010Target);
      const tex = this._createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, pw, ph);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const fb = this._createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.p010Target = { tex, fb, w: pw, h: ph };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.p010Target.fb);
    gl.viewport(0, 0, pw, ph);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.useProgram(this.p010Prog.p);
    this.p010Prog.i1("uFrame", 0);
    gl.uniform2i(this.p010Prog.loc("uSize"), w, h);
    this.p010Prog.f1("uSeed", seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const buf = target || new Uint8Array(w * h * 3);
    gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    return buf;
  }

  readHdrFloat() {
    const gl = this.gl;
    const src = this.hdrTarget;
    if (!src) throw new Error("HDR target not rendered");
    const w = src.w;
    const h = src.h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, src.fb);
    let data;
    if (src.isFloat) {
      data = new Float32Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, data);
    } else {
      const u8 = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, u8);
      data = new Float32Array(u8.length);
      for (let i = 0; i < u8.length; i++) data[i] = u8[i] / 255;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { data, width: w, height: h };
  }

  readYuv420(target) {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!this.frameTex || this.frameTex.w !== w || this.frameTex.h !== h) {
      for (const t of [this.frameTex, this.packTarget]) {
        if (!t) continue;
        this._deleteTexture(t.tex);
        if (t.fb) this._deleteFramebuffer(t.fb);
      }
      const make = (tw, th, fb) => {
        const tex = this._createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, fb ? gl.RGBA8 : gl.RGB8, tw, th);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        const t = { tex, w: tw, h: th };
        if (fb) {
          t.fb = this._createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        }
        return t;
      };
      this.frameTex = make(w, h, false);
      this.packTarget = make(w / 4, (h * 3) / 2, true);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frameTex.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.packTarget.fb);
    gl.viewport(0, 0, this.packTarget.w, this.packTarget.h);
    gl.disable(gl.BLEND);
    gl.useProgram(this.yuvProg.p);
    this.yuvProg.i1("uFrame", 0);
    gl.uniform2i(this.yuvProg.loc("uSize"), w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const buf = target || new Uint8Array((w * h * 3) / 2);
    gl.readPixels(0, 0, this.packTarget.w, this.packTarget.h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    return buf;
  }

  readPixels(target) {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const buf = target || new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return buf;
  }

  // Release every GL object owned by this renderer (used by tests / teardown).
  dispose() {
    this.clearProgramCache();
    for (const p of [this.blurProg, this.compProg, this.anaProg, this.yuvProg, this.p010Prog]) {
      p?.destroy();
    }
    if (this.vert) this._deleteShader(this.vert);
    this.deleteTarget(this.targetA);
    this.deleteTarget(this.targetB);
    this.deleteTarget(this.bloomA);
    this.deleteTarget(this.bloomB);
    this.deleteTarget(this.eyeLeft);
    this.deleteTarget(this.eyeRight);
    this.deleteTarget(this.hdrTarget);
    this.deleteTarget(this.p010Target);
    this.deleteTarget(this.thumbTarget);
    if (this.frameTex) this._deleteTexture(this.frameTex.tex);
    if (this.packTarget) {
      this._deleteTexture(this.packTarget.tex);
      this._deleteFramebuffer(this.packTarget.fb);
    }
    this.targetA = this.targetB = this.bloomA = this.bloomB = null;
    this.eyeLeft = this.eyeRight = this.hdrTarget = this.p010Target = null;
    this.thumbTarget = null;
    this.frameTex = this.packTarget = null;
    this.pinned.clear();
    this.cache.clear();
  }
}
