// Procedural WebGL2 GLSL Shader Art Code Synthesizer
// Generates genuine, compact, lightweight 1KB-style Demoscene / Raymarching GLSL shaders from any seed.
// Every shader compiles in ~2-5 ms and renders at 60 FPS with full multi-band audio reactivity.

import { Rng } from "../core/rng.js";
import { FAMILIES, FAMILY_LIST, DETAIL_TIERS } from "../core/recipe.js";

const f = (n, d = 3) => {
  const s = Number(n).toFixed(d).replace(/0+$/, "");
  return s.endsWith(".") ? s + "0" : s;
};

const SHADER_HEADER = `#version 300 es
precision highp float;
out vec4 O;
uniform vec2 uRes;
uniform float uTime, uBass, uMid, uHigh, uBeat, uEnergy, uBeatPhase;
uniform float uReact, uSpeed, uZoom, uDetail, uHueShift, uExposure;
uniform float uBeatSurge, uBassMorph, uColorPulse, uBeatFlash;
uniform float uParticles, uShockwave;
uniform float uEye, uAspect, uHdr;
uniform vec3 uPalA, uPalB, uPalC, uPalD;
#define R(a) mat2(cos(a), -sin(a), sin(a), cos(a))
vec2 eyeUv(){
  vec2 p = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  float asp = uAspect > 0.01 ? uAspect : (uRes.x / max(uRes.y, 1.0));
  return asp >= 1.0 ? vec2(p.x * asp, p.y) : vec2(p.x, p.y / max(asp, 0.1));
}
vec3 toneOut(vec3 x){
  vec3 c = max(x, 0.0);
  if(uHdr < 0.5) return tanh(c);
  return tanh(c) + max(c - 1.05, 0.0) * 0.42;
}
vec3 pal(float t){
  return clamp(uPalA + uPalB * cos(6.28318 * (uPalC * t + uPalD + uHueShift + uColorPulse * uReact * uBeat * 0.14)), 0.0, 1.5);
}
`;

// Modular Demoscene Complexity Layer Engine (1K -> 4K -> 16K -> 64K)
function buildTierLib(tierLevel, rng) {
  if (tierLevel <= 0) {
    return `#define fxSurface(p,N,D,z,T,c) (c)
#define fxSpace(ro,D,zM,T,c) (c)
`;
  }
  const emberLayers = tierLevel === 1 ? 4 : tierLevel === 2 ? 7 : 10;
  const volTaps = tierLevel === 2 ? 6 : 10;
  const ringCount = tierLevel === 2 ? 2 : 4;
  const ringRad = f(rng.range(0.55, 1.05));
  const circuitFreq = f(rng.range(1.1, 2.2));
  const scanSpeed = f(rng.range(0.35, 0.72));
  const volScale = f(rng.range(0.45, 0.85));

  return `vec3 _h33(vec3 p){
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
vec3 _envSky(vec3 rd, float T){
  float h = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 c = pal(h * 0.55 + T * 0.05) * (0.25 + 0.55 * pow(h, 1.6));
  float band = exp(-abs(rd.y) * 5.0) * 0.65;
  float arc = pow(max(0.0, sin(atan(rd.z, rd.x) * 3.0 + T * 0.4) * 0.5 + 0.5), 4.0);
  return c + pal(0.45 + T * 0.06) * (band + arc * 0.35);
}
vec3 fxSurface(vec3 p, vec3 N, vec3 D, float z, float T, vec3 col){
  float fade = exp(-z * 0.085);
  // 4K+: micro-carved surface detail + orbiting accent rim light + 3D beat shockwave
  float micro = sin(p.x * 13.0) * sin(p.y * 13.0) * sin(p.z * 13.0);
  col *= 0.9 + 0.14 * micro;
  vec3 L2 = normalize(vec3(cos(T * 0.55), 0.45, sin(T * 0.55)));
  float spec2 = pow(max(dot(reflect(-L2, N), -D), 0.0), 22.0);
  float rim2 = pow(1.0 - abs(dot(N, D)), 3.2);
  col += pal(z * 0.07 + 0.52 + T * 0.05) * (spec2 * 0.42 + rim2 * 0.32) * fade;
  if(uShockwave > 0.01){
    float wave = exp(-abs(fract(z * 0.18 - T * ${scanSpeed}) - 0.5) * 26.0);
    col += pal(z * 0.09 + 0.35) * wave * uShockwave * (0.22 + 0.85 * uBeat * uReact) * fade;
  }
  ${tierLevel >= 2 ? `// 16K+: iridescent analytic Fresnel reflections & clearcoat sheen
  vec3 refC = _envSky(reflect(D, N), T);
  float fr = pow(1.0 - abs(dot(N, D)), 2.6);
  col = mix(col, col + refC * (0.48 + 0.35 * uEnergy), clamp(fr * 0.85, 0.0, 0.8) * fade);
  col += pal(abs(dot(N, D)) * 0.8 + T * 0.08) * fr * 0.25 * fade;` : ""}
  ${tierLevel >= 3 ? `// 64K: animated glowing energy circuitry veins & sweeping laser scan plane
  vec3 cp = abs(p * ${circuitFreq});
  float grid = min(abs(fract(cp.x + cp.y * 0.5) - 0.5), abs(fract(cp.y + cp.z * 0.5) - 0.5));
  float vein = exp(-grid * 48.0) * smoothstep(0.25, 0.9, sin(p.z * 2.2 - T * 2.6 + p.x));
  col += pal(z * 0.1 + 0.62) * vein * (0.55 + 1.35 * uBeat * uReact) * fade;
  float scanP = exp(-abs(fract(p.y * 0.35 + p.z * 0.14 - T * 0.42) - 0.5) * 34.0);
  col += pal(0.18 + T * 0.09) * scanP * uShockwave * (0.3 + 0.75 * uMid * uReact) * fade;` : ""}
  return col;
}
vec3 fxSpace(vec3 ro, vec3 D, float zMax, float T, vec3 col){
  float lim = clamp(zMax, 0.5, 22.0);
  // 4K+: true 3D depth-sorted glowing floating bokeh embers (full Stereo 3D parallax!)
  if(uParticles > 0.01){
    vec3 emb = vec3(0.0);
    float dz = max(D.z, 0.18);
    float baseZ = floor(ro.z * 0.7) / 0.7;
    for(int k = 1; k <= ${emberLayers}; k++){
      float planeZ = baseZ + float(k) * 1.42;
      float tHit = (planeZ - ro.z) / (abs(D.z) > 0.08 ? D.z : 0.08);
      if(tHit <= 0.15 || tHit >= lim) continue;
      vec3 sp = ro + D * tHit;
      sp.xy *= R(float(k) * 0.31 + T * 0.04);
      vec2 cell = floor(sp.xy * 1.35);
      vec3 rnd = _h33(vec3(cell, float(k) + floor(planeZ * 0.7)));
      vec2 off = (rnd.xy - 0.5) * 0.72 + 0.14 * vec2(sin(T * (0.7 + rnd.z) + rnd.x * 6.28), cos(T * (0.6 + rnd.x) + rnd.y * 6.28));
      vec2 fp = fract(sp.xy * 1.35) - 0.5 - off;
      float r = length(fp);
      float sz = ${tierLevel >= 3 ? "0.022 + 0.032 * rnd.z" : "0.016 + 0.02 * rnd.z"};
      float spark = exp(-r * r / (sz * sz)) * (0.5 + 0.5 * sin(T * 3.5 + rnd.z * 20.0));
      float bokeh = ${tierLevel >= 3 ? "smoothstep(sz * 3.4, sz * 1.2, r) * 0.24" : "0.0"};
      emb += pal(rnd.z + T * 0.08 + float(k) * 0.09) * (spark + bokeh) * exp(-tHit * 0.11);
    }
    col += emb * uParticles * (0.42 + 0.65 * uHigh * uReact + 0.45 * uBeat * uReact);
  }
  ${tierLevel >= 2 ? `// 16K+: volumetric atmospheric god-ray nebula + floating 3D halo portals
  vec3 vol = vec3(0.0);
  float stepV = min(lim, 13.0) / ${f(volTaps, 1)};
  for(int v = 1; v <= ${volTaps}; v++){
    float tv = (float(v) - 0.35) * stepV;
    vec3 vp = ro + D * tv;
    vec3 q = vp * ${volScale} + vec3(sin(T * 0.22), cos(T * 0.18), -T * 0.25);
    float dens = pow(max(0.0, dot(sin(q), cos(q.yzx)) * 0.5 + 0.5), 3.2);
    vol += pal(tv * 0.08 + T * 0.06 + 0.25) * dens * exp(-tv * 0.13);
  }
  col += vol * (${tierLevel >= 3 ? "0.058" : "0.038"} + 0.045 * uEnergy * uReact);
  // Floating 3D glowing orbital rings along flight path
  float rSp = 4.2;
  float rBase = floor(ro.z / rSp) * rSp;
  for(int m = 1; m <= ${ringCount}; m++){
    float rz = rBase + float(m) * rSp;
    float tr = (rz - ro.z) / (abs(D.z) > 0.08 ? D.z : 0.08);
    if(tr <= 0.35 || tr >= lim) continue;
    vec3 rp = ro + D * tr;
    vec2 rc = rp.xy - vec2(sin(rz * 0.25) * 0.35, cos(rz * 0.22) * 0.35);
    float rad = ${ringRad} * (0.85 + 0.22 * sin(rz + T * 0.9) + 0.18 * uBass * uReact);
    float ringD = abs(length(rc) - rad);
    float ang = atan(rc.y, rc.x);
    float seg = 0.55 + 0.45 * sin(ang * ${tierLevel >= 3 ? "6.0" : "4.0"} + T * (m % 2 == 0 ? 1.8 : -1.8));
    float rg = exp(-ringD * 34.0) * seg + exp(-ringD * 9.0) * 0.16;
    col += pal(float(m) * 0.22 + T * 0.08 + 0.5) * rg * (0.28 + 0.65 * uBeat * uReact) * exp(-tr * 0.095);
  }` : ""}
  ${tierLevel >= 3 ? `// 64K: subtle central anamorphic light-core halo on strong beats
  float core = exp(-length(D.xy) * 4.5) * (0.08 + 0.18 * uBeat * uBeatFlash * uReact);
  col += pal(0.15 + T * 0.07) * core;` : ""}
  return col;
}
`;
}

// ------------------------------------------------------------------ 1. Apollonian / Kleinian 3D Fractal (1KB Demo Style!)
function buildApollonian(rng) {
  const invBase = f(rng.range(1.22, 1.42));
  const twistRate = f(rng.range(0.14, 0.34) * (rng.bool() ? 1 : -1));
  const foldShift = f(rng.range(0.42, 0.58));
  const scaleMod = f(rng.range(0.18, 0.24));
  const iters = rng.int(7, 8);
  const specPow = f(rng.range(42.0, 72.0), 1);
  const fogRate = f(rng.range(0.13, 0.20));
  const camAmpX = f(rng.range(0.08, 0.45));
  const camAmpY = f(rng.range(0.45, 0.82));
  const flySpd = f(rng.range(0.24, 0.48));
  const surfVariant = rng.int(0, 3);
  const foldVariant = rng.int(0, 2);
  // Smooth low-frequency orbit-trap coloring so every orb gets silky gold/cobalt/iridescent bands
  const colorFreq = f(rng.range(0.14, 0.30));

  const surfExpr = [
    `abs(p.y) / s * ${scaleMod}`,
    `min(abs(p.y), abs(p.x) * 1.15) / s * ${scaleMod}`,
    `(length(p.xz) - 0.14) / s * ${scaleMod}`,
    `abs(p.y + 0.08 * sin(p.x * 2.5)) / s * ${scaleMod}`,
  ][surfVariant];

  const innerFold = [
    `p = 2.0 * fract(p * 0.5 + ${foldShift}) - 1.0;`,
    `p = 2.0 * fract(p * 0.5 + 0.5) - 1.0; p.xz *= R(${f(rng.range(0.05, 0.16))});`,
    `p = 2.0 * fract(p * 0.5 + vec3(0.5, ${foldShift}, 0.5)) - 1.0;`,
  ][foldVariant];

  const body = `float s;
float M(vec3 p){
  p.xy *= R(p.z * ${twistRate} + uMid * uReact * 0.12);
  float k, K = ${invBase} + uBass * uBassMorph * uReact * 0.14;
  s = 1.0;
  for(int j = 0; j < ${iters}; j++){
    ${innerFold}
    k = K / max(dot(p, p), 0.08);
    p *= k; s *= k;
  }
  return ${surfExpr};
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.42;
  vec2 uv = eyeUv();
  float roll = sin(T * 0.14) * 0.32 + uBeat * uReact * 0.04;
  vec3 D = normalize(vec3(uv.x - uEye * 0.28, uv.y, 1.05 * uZoom));
  vec2 eo = vec2(uEye * 0.62, 0.0);
  D.xy *= R(roll); eo *= R(roll);
  vec3 ro = vec3(sin(T * 0.21) * ${camAmpX} + eo.x, ${camAmpY} + cos(T * 0.17) * 0.18 + eo.y, T * ${flySpd});
  float z = 0.0, d = 1.0, i = 0.0;
  vec3 p = ro;
  for(; i < 98.0 && d > z * 0.0009 && z < 24.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d;
  }
  float q = log(max(s, 1.0));
  vec2 e = vec2(max(z * 0.001, 0.0006), 0.0);
  vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
  float nd = abs(dot(N, D));
  float ao = clamp(1.0 - i / 98.0, 0.04, 1.0);
  float spec = pow(nd, ${specPow}) * (1.35 + uBeat * uBeatFlash * uReact * 2.2);
  vec3 base = pal(q * ${colorFreq} + T * 0.06 + uHigh * uReact * 0.12);
  vec3 col = sqrt(max((base * 1.35 * nd * ao + spec * mix(vec3(1.0), base, 0.3)) * exp(-z * ${fogRate}), 0.0));
  col = fxSurface(p, N, D, z, T, col);
  col = fxSpace(ro, D, z, T, col);
  O = vec4(toneOut(col * 1.02 * uExposure), 1.0);
}`;
  return {
    name: "Apollonian Inversion",
    body,
    tags: ["3D Fraktal", "Raymarching", "Inversion"],
  };
}

// ------------------------------------------------------------------ 2. Mandelbox / KIFS Alien Cathedral
function buildMandelbox(rng) {
  const scale = f(rng.range(1.52, 1.82));
  const offX = f(rng.range(0.55, 0.92));
  const offY = f(rng.range(0.45, 0.85));
  const offZ = f(rng.range(0.50, 0.88));
  const rotA = f(rng.range(0.08, 0.42) * (rng.bool() ? 1 : -1));
  const rotB = f(rng.range(0.06, 0.34) * (rng.bool() ? 1 : -1));
  const repZ = f(rng.range(3.6, 5.2));
  const iters = rng.int(5, 6);
  const twist = f(rng.range(0.03, 0.11) * (rng.bool() ? 1 : -1));
  const beamW = f(rng.range(0.14, 0.28));
  const colMode = rng.int(0, 2);

  const body = `float trap;
float M(vec3 p){
  vec3 orig = p;
  p.xy *= R(p.z * ${twist});
  // Infinite repeating monumental nave: keep central hall naturally open
  p.z = mod(p.z + ${f(Number(repZ) * 0.5)}, ${repZ}) - ${f(Number(repZ) * 0.5)};
  p.xy = abs(p.xy) - vec2(1.45, 1.35);
  vec3 q = p;
  float sc = 1.0;
  float breath = uBass * uBassMorph * uReact * 0.035;
  trap = 1e5;
  for(int i = 0; i < ${iters}; i++){
    q = abs(q) - vec3(${offX}, ${offY}, ${offZ});
    if(q.x < q.y) q.xy = q.yx;
    if(q.x < q.z) q.xz = q.zx;
    if(q.y < q.z) q.yz = q.zy;
    q.xy *= R(${rotA} + uMid * uReact * 0.02);
    q.xz *= R(${rotB});
    q *= (${scale} + breath);
    sc *= (${scale} + breath);
    trap = min(trap, length(q.xy));
  }
  vec3 b = abs(q) - vec3(0.58, ${beamW}, 0.58);
  float d = (length(max(b, 0.0)) + min(max(b.x, max(b.y, b.z)), 0.0)) / sc;
  // Softly prevent camera grazing without creating a visible tube
  return max(d, 0.22 - length(orig.xy));
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.18;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.24, uv.y, 1.25 * uZoom));
  vec3 eo = vec3(uEye * 0.72, 0.0, 0.0);
  float yaw = sin(T * 0.11) * 0.18;
  float roll = sin(T * 0.08) * 0.22;
  D.xz *= R(yaw); eo.xz *= R(yaw);
  D.xy *= R(roll); eo.xy *= R(roll);
  vec3 ro = vec3(sin(T * 0.18) * 0.12, cos(T * 0.15) * 0.12, T * 0.42) + eo;
  float z = 0.0, d = 1.0, i = 0.0;
  vec3 p = ro;
  for(; i < 84.0 && d > max(0.0008, z * 0.0014) && z < 28.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d * 0.9;
  }
  vec2 e = vec2(max(0.0012, z * 0.0018), 0.0);
  vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
  vec3 L = normalize(vec3(0.5, 0.8, -0.5));
  float dif = max(dot(N, L), 0.0) * 0.78 + 0.22;
  float spec = pow(max(dot(reflect(-L, N), -D), 0.0), 28.0);
  float fres = pow(1.0 - abs(dot(N, D)), 3.0);
  float ao = clamp(1.0 - i / 84.0, 0.06, 1.0);
  float tint = ${colMode === 0 ? "log(trap + 1.0) * 0.35 + z * 0.04" : colMode === 1 ? "dot(abs(N), vec3(0.2,0.5,0.8)) * 0.35 + z * 0.05" : "trap * 0.18 + z * 0.045"};
  vec3 base = pal(tint + T * 0.03);
  vec3 col = base * dif * ao;
  col += pal(tint + 0.42) * (fres * 0.65 + spec * (0.75 + uBeat * uBeatFlash * uReact * 1.4));
  col = fxSurface(p, N, D, z, T, col);
  vec3 fog = pal(0.75 + T * 0.02) * 0.14;
  col = mix(fog, col, exp(-z * 0.095));
  col = fxSpace(ro, D, z, T, col);
  O = vec4(toneOut(col * 1.15 * uExposure), 1.0);
}`;
  return {
    name: "Mandelbox KIFS",
    body,
    tags: ["KIFS", "Architektur", "Raymarching"],
  };
}

// ------------------------------------------------------------------ 3. Gyroid & Minimal Surface Organic Caves
function buildGyroid(rng) {
  const freq1 = f(rng.range(1.6, 3.2));
  const freq2 = f(rng.range(3.6, 7.2));
  const mix2 = f(rng.range(0.18, 0.42));
  const tunnelR = f(rng.range(0.55, 1.25));
  const twist = f(rng.range(0.18, 0.55) * (rng.bool() ? 1 : -1));
  const holeMode = rng.bool(0.65);
  const subGlow = f(rng.range(0.55, 1.25));

  const body = `float gyr(vec3 p){ return dot(sin(p), cos(p.yzx)); }
float M(vec3 p){
  p.xy *= R(p.z * ${twist} + sin(uTime * 0.25) * 0.4);
  float morph = uBass * uBassMorph * uReact * 0.45;
  float g1 = gyr(p * ${freq1} + vec3(0.0, 0.0, morph));
  float g2 = gyr(p * ${freq2} - vec3(morph, 0.0, uMid * uReact * 0.35));
  float d = (abs(g1 + g2 * ${mix2}) - 0.14) / ${f(Number(freq1) * 1.45)};
  ${holeMode ? `float tun = ${tunnelR} - length(p.xy - vec2(sin(p.z * 0.45) * 0.5, cos(p.z * 0.38) * 0.5)); d = max(d, tun * 0.65);` : ""}
  return d * 0.72;
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.6;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.26, uv.y, 1.15 * uZoom));
  vec2 eo = vec2(uEye * 0.68, 0.0);
  D.xy *= R(T * 0.15); eo *= R(T * 0.15);
  vec3 ro = vec3(sin(T * 0.45) * 0.4 + eo.x, cos(T * 0.38) * 0.4 + eo.y, T * 1.35);
  float z = 0.0, d = 1.0, i = 0.0, glow = 0.0;
  vec3 p = ro;
  for(; i < 84.0 && d > 0.0015 && z < 24.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d;
    glow += 0.012 / (abs(d) + 0.045);
  }
  vec2 e = vec2(0.0025, 0.0);
  vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
  float fres = pow(1.0 - abs(dot(N, D)), 2.5);
  float sss = clamp(M(p + D * 0.22) * 3.5, 0.0, 1.0);
  float pat = gyr(p * ${freq2}) * 0.35 + z * 0.08;
  vec3 col = pal(pat + T * 0.12) * (0.3 + 0.7 * max(dot(N, -D), 0.0));
  col += pal(pat + 0.38) * (fres * 1.15 + sss * ${subGlow} * (0.7 + uBeat * uReact * 1.2));
  col += pal(pat + 0.7) * glow * (0.045 + uHigh * uReact * 0.05 + uBeat * uBeatFlash * uReact * 0.07);
  col = fxSurface(p, N, D, z, T, col);
  col *= exp(-z * 0.11);
  col = fxSpace(ro, D, z, T, col);
  O = vec4(toneOut(col * 1.25 * uExposure), 1.0);
}`;
  return {
    name: "Gyroid Organik",
    body,
    tags: ["Minimalfläche", "Organisch", "Tunnel"],
  };
}

// ------------------------------------------------------------------ 4. Volumetric Plasma / XorDev-Twigl 1KB Light Clouds
function buildPlasma(rng) {
  const variant = rng.int(0, 2);
  const turbSteps = rng.int(4, 6);
  const twist = f(rng.range(0.15, 0.55) * (rng.bool() ? 1 : -1));
  const freq = f(rng.range(1.4, 2.4));
  const ringR = f(rng.range(1.2, 2.6));
  const colorSpd = f(rng.range(0.18, 0.55));
  const stepGain = f(rng.range(0.14, 0.24));

  const sdfKernel = [
    // Vortex tunnel plasma
    `float d = abs(${ringR} - length(q.xy)) + 0.045;`,
    // Repeating cosmic torus-shell rings along infinite Z
    `vec3 rq = vec3(q.xy, mod(q.z + 2.5, 5.0) - 2.5); float d = abs(length(vec2(length(rq.xy) - ${f(Number(ringR) * 0.85)}, rq.z)) - 0.55) + 0.04;`,
    // Cosmic folded aurora plasma waves
    `float d = abs(abs(q.y) - 0.95 - 0.45 * sin(q.x * 1.3 + q.z * 0.8)) + 0.04;`,
  ][variant];

  const body = `void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.75;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.22, uv.y, 1.05 * uZoom));
  vec3 col = vec3(0.0);
  float z = 0.0, d = 0.0;
  float morph = uBass * uBassMorph * uReact * 0.7;
  for(float i = 0.0; i < 68.0; i++){
    vec3 p = z * D + vec3(uEye * 1.05, 0.0, T * 1.85);
    p.xy *= R(z * ${twist} + T * 0.16);
    vec3 q = p;
    float s = ${freq};
    for(int j = 0; j < ${turbSteps}; j++){
      q += sin(q.yzx * s + T * 0.65 + morph) / s;
      s *= 1.85;
    }
    ${sdfKernel}
    float stepD = 0.02 + d * ${stepGain};
    z += stepD;
    float w = (1.0 + uBeat * uBeatFlash * uReact * 1.65) / (d * 18.0 + 0.25);
    col += pal(z * 0.08 + i * 0.015 + T * ${colorSpd} + uHigh * uReact * 0.15) * w * 0.042 * exp(-z * 0.065);
  }
  col = fxSpace(vec3(uEye * 1.05, 0.0, T * 1.85), D, 18.0, T, col);
  O = vec4(toneOut(col * uExposure), 1.0);
}`;
  return {
    name: "Volumetrisches Plasma",
    body,
    tags: ["Volumen", "1KB-Stil", "Glow"],
  };
}

// ------------------------------------------------------------------ 5. Kaleidoscopic Mirror Tunnel
function buildKaleido(rng) {
  const folds = rng.int(5, 12);
  const twist = f(rng.range(0.12, 0.45) * (rng.bool() ? 1 : -1));
  const ribFreq = f(rng.range(1.2, 3.2));
  const tunRadius = f(rng.range(1.4, 2.4));
  const ringFreq = f(rng.range(1.5, 4.0));
  const style = rng.int(0, 2);

  const ribExpr = [
    `length(q - vec3(${tunRadius}, 0.0, 0.0)) - 0.58 - 0.18 * sin(p.z * ${ribFreq})`,
    `max(abs(q.x - ${tunRadius}) - 0.35, abs(mod(q.z, 1.2) - 0.6) - 0.28)`,
    `min(abs(q.x - ${tunRadius}) - 0.12, length(vec2(q.x - ${f(Number(tunRadius) * 0.72)}, mod(q.z, 1.6) - 0.8)) - 0.18)`,
  ][style];

  const body = `float M(vec3 p){
  p.xy *= R(p.z * ${twist} + uMid * uReact * 0.35);
  float a = atan(p.y, p.x);
  float r = length(p.xy);
  float seg = 6.28318 / ${f(folds, 1)};
  a = abs(mod(a, seg) - seg * 0.5);
  vec3 q = vec3(cos(a) * r, sin(a) * r, p.z);
  q.xy *= R(0.25 + uBass * uBassMorph * uReact * 0.45);
  return (${ribExpr}) * 0.65;
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.85;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.24, uv.y, 1.0 * uZoom));
  vec2 eo = vec2(uEye * 0.75, 0.0);
  D.xy *= R(sin(T * 0.3) * 0.5); eo *= R(sin(T * 0.3) * 0.5);
  vec3 ro = vec3(eo.x, eo.y, T * 2.4);
  float z = 0.0, d = 1.0, i = 0.0, glow = 0.0;
  vec3 p = ro;
  for(; i < 82.0 && d > 0.0015 && z < 36.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d;
    glow += 0.015 / (abs(d) + 0.05);
  }
  vec2 e = vec2(0.002, 0.0);
  vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
  float fres = pow(1.0 - abs(dot(N, D)), 2.2);
  float ring = smoothstep(0.65, 0.98, sin(p.z * ${ringFreq} - T * 4.5));
  vec3 base = pal(z * 0.055 + atan(p.y, p.x) * 0.16 + T * 0.1);
  vec3 col = base * (0.25 + 0.75 * abs(dot(N, D))) * exp(-i * 0.02);
  col += pal(z * 0.08 + 0.5) * ring * (0.7 + uBeat * uBeatFlash * uReact * 2.4);
  col += pal(z * 0.04 + 0.25) * (fres * 0.95 + glow * (0.04 + uHigh * uReact * 0.05));
  col = fxSurface(p, N, D, z, T, col);
  col *= exp(-z * 0.065);
  col = fxSpace(ro, D, z, T, col);
  O = vec4(toneOut(col * 1.2 * uExposure), 1.0);
}`;
  return {
    name: `Kaleido-${folds} Tunnel`,
    body,
    tags: ["Kaleidoskop", "Tunnel", "Symmetrie"],
  };
}

// ------------------------------------------------------------------ 6. Menger Sponge Cyber Megastructure
function buildMenger(rng) {
  const iters = rng.int(4, 5);
  const twist = f(rng.range(0.05, 0.18) * (rng.bool() ? 1 : -1));
  const rotStep = f(rng.range(0.0, 0.12));
  const holeSize = f(rng.range(0.95, 1.06));
  const stripFreq = f(rng.range(2.2, 5.2));

  const body = `float vein;
float M(vec3 p){
  p.xy *= R(p.z * ${twist});
  // Infinite repeating 2x2x2 Menger sponge lattice: (0, 0, z) is the natural open square corridor
  p = mod(p + 1.0, 2.0) - 1.0;
  float d = -1.0;
  float s = 1.0;
  vein = 1e5;
  float pulse = uBass * uBassMorph * uReact * 0.055;
  for(int i = 0; i < ${iters}; i++){
    vec3 a = mod(p * s, 2.0) - 1.0;
    s *= 3.0;
    vec3 r = abs(1.0 - 3.0 * abs(a));
    if(i > 0) r.xy *= R(${rotStep} + uMid * uReact * 0.02);
    float da = max(r.x, r.y), db = max(r.y, r.z), dc = max(r.z, r.x);
    float c = (min(da, min(db, dc)) - ${holeSize} - pulse) / s;
    d = max(d, c);
    if(i >= 1) vein = min(vein, abs(c));
  }
  return d;
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.25;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.22, uv.y, 1.15 * uZoom));
  vec2 eo = vec2(uEye * 0.45, 0.0);
  float roll = sin(T * 0.14) * 0.35;
  D.xy *= R(roll); eo *= R(roll);
  vec3 ro = vec3(eo.x, eo.y, T * 0.45);
  float z = 0.0, d = 1.0, i = 0.0;
  vec3 p = ro;
  for(; i < 86.0 && d > max(0.0006, z * 0.0012) && z < 22.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d * 0.92;
  }
  vec2 e = vec2(max(0.0009, z * 0.0015), 0.0);
  vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
  vec3 L = normalize(vec3(0.4, 0.7, -0.6));
  float dif = max(dot(N, L), 0.0) * 0.78 + 0.22;
  float ao = clamp(1.0 - i / 86.0, 0.05, 1.0);
  float rim = pow(1.0 - abs(dot(N, D)), 2.6);
  float strip = smoothstep(0.86, 0.98, sin(p.z * ${stripFreq} - T * 2.8)) * exp(-vein * 55.0);
  vec3 col = pal(z * 0.075 + dot(abs(N), vec3(0.22, 0.48, 0.16)) + T * 0.03) * dif * ao;
  col += pal(z * 0.1 + 0.52) * (strip * (0.95 + uBeat * uBeatFlash * uReact * 1.6) + rim * 0.6);
  col = fxSurface(p, N, D, z, T, col);
  col = mix(pal(0.76) * 0.12, col, exp(-z * 0.13));
  col = fxSpace(ro, D, z, T, col);
  O = vec4(toneOut(col * 1.2 * uExposure), 1.0);
}`;
  return {
    name: "Menger Architektur",
    body,
    tags: ["Menger-Schwamm", "Escher", "Architektur"],
  };
}

// ------------------------------------------------------------------ 7. Domain-Warped Liquid & Fractal Caustics
function buildWarp(rng) {
  const octaves = rng.int(5, 8);
  const scale = f(rng.range(1.6, 3.4));
  const rotAngle = f(rng.range(0.35, 1.35));
  const foldSym = rng.bool(0.5);
  const symN = rng.int(4, 10);
  const contourFreq = f(rng.range(2.2, 6.5));
  const style = rng.int(0, 2);

  const symCode = foldSym
    ? `float a = atan(uv.y, uv.x), r = length(uv);
  float seg = 6.28318 / ${f(symN, 1)};
  a = abs(mod(a, seg) - seg * 0.5);
  vec2 p = vec2(cos(a), sin(a)) * r * ${scale};`
    : `vec2 p = uv * ${scale};`;

  const body = `void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.75;
  vec2 uv = eyeUv();
  uv /= max(uZoom, 0.35);
  uv.x += uEye * 0.14;
  uv *= R(T * 0.08);
  ${symCode}
  float fSum = 0.0, amp = 1.0, freq = 1.0;
  vec2 q = p;
  float morph = uBass * uBassMorph * uReact * 0.65;
  for(int i = 0; i < ${octaves}; i++){
    q.x += uEye * 0.085 * float(i + 1);
    q *= R(${rotAngle} + float(i) * 0.23 + uMid * uReact * 0.12);
    q += vec2(sin(q.y * freq + T * 0.75 + morph), cos(q.x * freq - T * 0.62 - morph)) * (0.58 / freq);
    float ridge = ${style === 0 ? "abs(sin(q.x + q.y))" : style === 1 ? "1.0 - abs(sin(length(q) * 1.4 - T * 0.5))" : "0.5 + 0.5 * cos(q.x * 1.5 - q.y * 1.5)"};
    fSum += ridge * amp;
    freq *= 1.52;
    amp *= 0.62;
  }
  float caust = pow(clamp(sin(fSum * ${contourFreq} - T * 1.4) * 0.5 + 0.5, 0.0, 1.0), 4.0);
  float glow = pow(clamp(1.0 / (abs(fract(fSum * 1.35) - 0.5) * 14.0 + 0.4), 0.0, 2.5), 1.4);
  vec3 col = pal(fSum * 0.52 + length(uv) * 0.18 + T * 0.09);
  col *= 0.55 + 0.65 * sin(fSum * 3.0 + vec3(0.0, 1.2, 2.4));
  col += pal(fSum * 0.7 + 0.45) * (caust * (0.85 + uBeat * uBeatFlash * uReact * 1.6) + glow * (0.28 + uHigh * uReact * 0.45));
  col = fxSpace(vec3(uEye * 0.8, 0.0, T * 0.7), normalize(vec3(uv, 1.2)), 14.0, T, max(col, 0.0));
  O = vec4(toneOut(max(col, 0.0) * 1.15 * uExposure), 1.0);
}`;
  return {
    name: foldSym ? `Kaleido-Kaustik (${symN}x)` : "Flüssig-Warp Fraktal",
    body,
    tags: ["Domain-Warp", "Kaustiken", "60FPS"],
  };
}

// ------------------------------------------------------------------ 8. Mandelbulb 3D Sculptural Fractal
function buildMandelbulb(rng) {
  const power = f(rng.range(5.0, 9.0), 1);
  const camDist = f(rng.range(2.35, 3.1));
  const spinSpd = f(rng.range(0.18, 0.42));
  const iters = rng.int(6, 8);
  const bgGlow = f(rng.range(0.45, 1.0));

  const body = `float trap;
float M(vec3 pos){
  vec3 z = pos;
  float dr = 1.0, r = 0.0;
  float pw = ${power} + sin(uTime * 0.35) * 0.65 + uBass * uBassMorph * uReact * 1.35;
  trap = 1e5;
  for(int i = 0; i < ${iters}; i++){
    r = length(z);
    if(r > 2.2) break;
    float theta = acos(clamp(z.z / max(r, 1e-4), -1.0, 1.0)) * pw;
    float phi = atan(z.y, z.x) * pw;
    dr = pow(max(r, 1e-4), pw - 1.0) * pw * dr + 1.0;
    float zr = pow(max(r, 1e-4), pw);
    z = zr * vec3(sin(theta) * cos(phi), sin(phi) * sin(theta), cos(theta)) + pos;
    trap = min(trap, r);
  }
  return 0.5 * log(max(r, 1e-4)) * r / max(dr, 1e-4);
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.4;
  vec2 uv = eyeUv();
  vec3 ro = vec3(uEye * 1.15, 0.0, -${camDist} / max(uZoom, 0.5));
  vec3 D = normalize(vec3(uv.x - uEye * 0.42, uv.y, 1.45));
  mat2 ry = R(T * ${spinSpd});
  mat2 rx = R(sin(T * 0.24) * 0.75);
  ro.xz *= ry; D.xz *= ry;
  ro.yz *= rx; D.yz *= rx;
  float z = 0.0, d = 1.0, i = 0.0, halo = 0.0;
  vec3 p = ro;
  for(; i < 78.0 && d > 0.0014 && z < 7.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d;
    halo += 0.014 / (abs(d) + 0.07);
  }
  vec3 bg = pal(length(uv) * 0.45 + T * 0.08) * (0.14 + halo * 0.035 * ${bgGlow} * (1.0 + uBeat * uReact));
  vec3 col = bg;
  if(d <= 0.0025){
    vec2 e = vec2(0.0018, 0.0);
    vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
    vec3 L = normalize(vec3(0.7, 0.8, -0.5));
    float dif = max(dot(N, L), 0.0);
    float spec = pow(max(dot(reflect(-L, N), -D), 0.0), 32.0);
    float fres = pow(1.0 - abs(dot(N, D)), 3.0);
    float ao = clamp(1.0 - i / 78.0, 0.08, 1.0);
    col = pal(trap * 1.15 + T * 0.1) * (0.22 + 0.9 * dif) * ao;
    col += pal(trap * 1.15 + 0.5) * (fres * 1.1 + spec * (1.2 + uBeat * uBeatFlash * uReact * 2.0));
    col = fxSurface(p, N, D, z, T, col);
  }
  col = fxSpace(ro, D, d <= 0.0025 ? z : 14.0, T, col);
  O = vec4(toneOut(col * 1.2 * uExposure), 1.0);
}`;
  return {
    name: `Mandelbulb P${Math.round(Number(power))}`,
    body,
    tags: ["Mandelbulb", "Skulptur", "3D Fraktal"],
  };
}

// ------------------------------------------------------------------ 9. Cyber-Lattice / Neon Wireframe Circuits
function buildLattice(rng) {
  const rep = f(rng.range(1.6, 2.8));
  const thick = f(rng.range(0.025, 0.055));
  const twist = f(rng.range(0.08, 0.28) * (rng.bool() ? 1 : -1));
  const ringR = f(rng.range(0.42, 0.72));
  const scanFreq = f(rng.range(1.2, 3.0));

  const body = `float M(vec3 p){
  p.xy *= R(p.z * ${twist} + sin(uTime * 0.2) * 0.3);
  vec3 q = mod(p + ${f(Number(rep) * 0.5)}, ${rep}) - ${f(Number(rep) * 0.5)};
  float th = ${thick} * (1.0 + uBass * uBassMorph * uReact * 0.7);
  float bars = min(length(q.xy), min(length(q.yz), length(q.xz))) - th;
  vec3 r = q;
  r.xy *= R(uTime * 0.6 + floor(p.z / ${rep}));
  float ring = abs(length(vec2(length(r.xy) - ${ringR}, r.z)) - th * 1.2);
  float node = length(q) - th * 3.2;
  return min(min(bars, ring), node);
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.75;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.22, uv.y, 1.1 * uZoom));
  vec2 eo = vec2(uEye * 0.85, 0.0);
  D.xy *= R(T * 0.14); eo *= R(T * 0.14);
  vec3 ro = vec3(sin(T * 0.35) * 0.55 + eo.x, cos(T * 0.28) * 0.55 + eo.y, T * 2.1);
  float z = 0.0, d = 1.0;
  vec3 col = vec3(0.0);
  for(float i = 0.0; i < 68.0 && z < 32.0; i++){
    vec3 p = ro + D * z;
    d = M(p);
    float scan = 0.5 + 0.5 * sin(p.z * ${scanFreq} - T * 5.0);
    float g = (0.0085 + 0.014 * uBeat * uBeatFlash * uReact) / (abs(d) + 0.026);
    col += pal(z * 0.07 + scan * 0.25 + T * 0.12) * g * (0.4 + 0.85 * scan) * exp(-z * 0.13);
    z += max(abs(d) * 0.82, 0.038);
  }
  col = fxSpace(ro, D, 18.0, T, col);
  O = vec4(toneOut(col * 0.36 * uExposure), 1.0);
}`;
  return {
    name: "Cyber-Gitter",
    body,
    tags: ["Neon", "Wireframe", "Volumen"],
  };
}

// ------------------------------------------------------------------ 10. Gravitational Singularity / Accretion Vortex
function buildSingularity(rng) {
  const grav = f(rng.range(0.06, 0.12));
  const diskTilt = f(rng.range(0.2, 0.65));
  const arms = f(rng.int(2, 6), 1);
  const ringFreq = f(rng.range(3.5, 8.0));
  const spin = f(rng.range(0.8, 1.8));

  const body = `void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.75;
  vec2 uv = eyeUv();
  vec3 eo = vec3(uEye * 1.4, 0.0, 0.0);
  vec3 D = normalize(vec3(uv.x - uEye * 0.34, uv.y, 1.35));
  D.yz *= R(${diskTilt} + sin(T * 0.2) * 0.15); eo.yz *= R(${diskTilt} + sin(T * 0.2) * 0.15);
  D.xy *= R(sin(T * 0.16) * 0.35); eo.xy *= R(sin(T * 0.16) * 0.35);
  vec3 ro = vec3(0.0, 0.55 + sin(T * 0.28) * 0.4, -4.6 / max(uZoom, 0.5)) + eo;
  vec3 p = ro, col = vec3(0.0);
  float bhR = 0.78 + uBass * uBassMorph * uReact * 0.18;
  for(float i = 0.0; i < 84.0; i++){
    float r = length(p);
    if(r < bhR) break;
    D = normalize(D - p * (${grav} / (r * r + 0.12)));
    float stepS = clamp(r * 0.12, 0.04, 0.28);
    p += D * stepS;
    // Swirling fractal accretion disk
    float diskD = abs(p.y + 0.14 * sin(r * 2.2 - T * 2.0 + atan(p.z, p.x) * ${arms}));
    float radial = smoothstep(bhR * 1.02, bhR * 1.45, r) * exp(-(r - bhR) * 0.55);
    float swirl = 0.5 + 0.5 * sin(atan(p.z, p.x) * ${arms} + r * ${ringFreq} - T * ${spin} * 3.0);
    float plasma = exp(-diskD * (9.0 - uBass * uReact * 3.0)) * radial * (0.4 + 0.9 * swirl);
    // Photon ring around event horizon
    float photon = exp(-abs(r - bhR * 1.32) * 14.0) * 0.32 * (1.0 + uBeat * uBeatFlash * uReact * 2.0);
    col += pal(r * 0.32 + swirl * 0.25 + T * 0.1) * (plasma * 0.34 + photon * 0.22);
    // Background starfield/nebula shimmer
    if(i > 76.0){
      float star = pow(fract(sin(dot(floor(D * 140.0), vec3(12.989, 78.233, 37.719))) * 43758.5), 24.0);
      col += pal(D.y + 0.5) * star * (0.9 + uHigh * uReact * 1.2);
    }
  }
  col = fxSpace(ro, D, 14.0, T, col);
  O = vec4(toneOut(col * 1.35 * uExposure), 1.0);
}`;
  return {
    name: "Gravitations-Singularität",
    body,
    tags: ["Black Hole", "Ray-Bending", "Kosmisch"],
  };
}

// ------------------------------------------------------------------ 11. Neon-Megacity / Blade-Runner Skyline Canyon
function buildCybercity(rng) {
  const cellW = f(rng.range(2.2, 3.0));
  const roadW = f(rng.range(1.45, 2.1));
  const camY = f(rng.range(2.1, 3.4));
  const towerScale = f(rng.range(4.2, 7.2));
  const winFreq = f(rng.range(4.5, 8.5));
  const twist = f(rng.range(0.015, 0.05) * (rng.bool() ? 1 : -1));

  const body = `float h21(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float gId, gH;
float M(vec3 p){
  vec3 orig = p;
  p.xy *= R(p.z * ${twist});
  float fl = p.y;
  // Wide central skyscraper avenue stays completely open for smooth camera flight
  float inAvenue = ${roadW} - abs(p.x);
  vec2 id = floor(p.xz / ${cellW});
  vec2 q = mod(p.xz, ${cellW}) - ${f(Number(cellW) * 0.5)};
  float rnd = h21(id);
  float rnd2 = h21(id + 17.3);
  gId = rnd;
  float h = (1.6 + pow(rnd, 1.3) * ${towerScale}) * (1.0 + uBass * uBassMorph * uReact * 0.12 * step(0.65, rnd2));
  gH = h;
  vec2 halfW = vec2(${f(Number(cellW) * 0.34)}) * (0.65 + 0.35 * rnd2);
  vec3 b = abs(vec3(q.x, p.y - h * 0.5, q.y)) - vec3(halfW.x, h * 0.5, halfW.y);
  float bldg = length(max(b, 0.0)) + min(max(b.x, max(b.y, b.z)), 0.0);
  // Rooftop antenna / beacon spire
  float spire = max(length(q) - 0.06, p.y - h - 1.1 * step(0.55, rnd));
  bldg = min(bldg, spire);
  bldg = max(bldg, inAvenue);
  return min(fl, bldg) * 0.85;
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.35;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.24, uv.y - 0.06, 1.25 * uZoom));
  vec2 eo = vec2(uEye * 0.65, 0.0);
  float bank = sin(T * 0.22) * 0.14;
  D.xy *= R(bank); eo *= R(bank);
  vec3 ro = vec3(sin(T * 0.22) * 0.45 + eo.x, ${camY} + sin(T * 0.31) * 0.25 + eo.y, T * 1.45);
  float z = 0.0, d = 1.0, i = 0.0;
  vec3 p = ro;
  for(; i < 92.0 && d > max(0.001, z * 0.0014) && z < 44.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d;
  }
  vec3 sky = pal(clamp(D.y * 0.9 + 0.35, 0.0, 1.0) + T * 0.04) * (0.28 + 0.55 * exp(-abs(D.y) * 5.0));
  vec3 col = sky;
  if(z < 43.0){
    vec2 e = vec2(max(0.002, z * 0.0018), 0.0);
    vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
    float isFloor = step(0.85, N.y) * step(p.y, 0.08);
    // Glowing procedural window grid on skyscraper walls
    vec2 wUv = abs(N.x) > 0.5 ? p.zy : p.xy;
    vec2 wCell = floor(wUv * ${winFreq});
    vec2 wF = abs(fract(wUv * ${winFreq}) - 0.5);
    float wMask = step(wF.x, 0.34) * step(wF.y, 0.28) * step(0.18, p.y);
    float wOn = step(0.42, h21(wCell + gId * 31.0));
    float wPulse = 0.65 + 0.45 * sin(T * 3.0 + h21(wCell) * 20.0 + uHigh * uReact * 2.0);
    vec3 winCol = pal(gId * 0.8 + 0.25 + T * 0.05) * wMask * wOn * wPulse * (1.0 - isFloor) * (1.2 + uBeat * uBeatFlash * uReact * 1.4);
    // Neon cornice strips along building roofs & street grid lines
    float roofNeon = exp(-abs(p.y - gH) * 18.0) * (1.0 - isFloor) * (1.1 + uBeat * uReact * 1.8);
    float roadLines = isFloor * (exp(-abs(fract(p.x * 0.8) - 0.5) * 28.0) + exp(-abs(fract(p.z * 0.35 - T * 0.5) - 0.5) * 32.0));
    float ao = clamp(1.0 - i / 92.0, 0.08, 1.0);
    vec3 facade = pal(gId * 0.35 + 0.72) * (0.14 + 0.28 * max(dot(N, normalize(vec3(0.4, 0.8, -0.4))), 0.0)) * ao;
    col = facade + winCol + pal(gId + 0.55) * (roofNeon + roadLines * (0.85 + uBeat * uReact));
    col = fxSurface(p, N, D, z, T, col);
    col = mix(sky, col, exp(-z * 0.048));
  }
  // Flying light-stream sky traffic lanes along the avenue
  for(int k = 0; k < 3; k++){
    float ly = 1.2 + float(k) * 1.15;
    float tl = (ly - ro.y) / (abs(D.y) > 0.02 ? D.y : 0.02);
    if(tl > 0.5 && tl < z){
      vec3 tp = ro + D * tl;
      float lane = exp(-abs(abs(tp.x) - (0.55 + float(k) * 0.28)) * 22.0);
      float streak = pow(max(0.0, sin(tp.z * 1.4 - T * (5.5 + float(k) * 2.2) * (k == 1 ? -1.0 : 1.0))), 10.0);
      col += pal(float(k) * 0.32 + 0.1) * lane * streak * (1.1 + uBeat * uReact) * exp(-tl * 0.055);
    }
  }
  col = fxSpace(ro, D, z, T, col);
  O = vec4(toneOut(col * 1.15 * uExposure), 1.0);
}`;
  return {
    name: "Neon-Megacity",
    body,
    tags: ["Cyberpunk", "Skyline", "Architektur"],
  };
}

// ------------------------------------------------------------------ 12. Prismatic Crystal Cavern / Refractive Cathedral
function buildCrystal(rng) {
  const rep = f(rng.range(2.6, 3.8));
  const twist = f(rng.range(0.06, 0.22) * (rng.bool() ? 1 : -1));
  const cavH = f(rng.range(1.65, 2.35));
  const facets = f(rng.int(5, 8), 1);
  const tilt = f(rng.range(0.18, 0.48));

  const body = `float gCore;
float sdPrism(vec3 p, float r, float h){
  float a = atan(p.z, p.x);
  float seg = 6.28318 / ${facets};
  float ca = cos(mod(a + seg * 0.5, seg) - seg * 0.5);
  float side = length(p.xz) * ca - r;
  float tip = (length(p.xz) * 0.62 + (p.y - h) * 0.78);
  return max(max(side, tip), -p.y);
}
float M(vec3 p){
  vec3 orig = p;
  p.xy *= R(p.z * ${twist});
  vec3 q = p;
  // Mirrored ceiling and floor crystal formations
  q.y = ${cavH} - abs(q.y);
  vec2 id = floor(q.xz / ${rep});
  q.xz = mod(q.xz, ${rep}) - ${f(Number(rep) * 0.5)};
  float hSeed = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5);
  float pulse = uBass * uBassMorph * uReact * 0.22;
  // Main tall hexagonal spire + angled sister crystal
  vec3 c1 = q;
  c1.xy *= R((hSeed - 0.5) * ${tilt});
  float d1 = sdPrism(c1, 0.34 + 0.16 * hSeed, 0.95 + 0.75 * hSeed + pulse);
  vec3 c2 = q - vec3(0.42 * (hSeed - 0.5), 0.0, 0.38 * (0.5 - hSeed));
  c2.yz *= R(${tilt} * 1.25);
  float d2 = sdPrism(c2, 0.22 + 0.1 * hSeed, 0.72 + 0.45 * hSeed);
  float d = min(d1, d2);
  gCore = d;
  // Clear central cavern pathway
  float path = 0.65 - length(orig.xy - vec2(sin(orig.z * 0.35) * 0.35, cos(orig.z * 0.28) * 0.22));
  return max(d * 0.8, path * 0.65);
}
void main(){
  float T = uTime * uSpeed + uBeatPhase * uBeatSurge * uReact * 0.42;
  vec2 uv = eyeUv();
  vec3 D = normalize(vec3(uv.x - uEye * 0.24, uv.y, 1.18 * uZoom));
  vec2 eo = vec2(uEye * 0.72, 0.0);
  float roll = sin(T * 0.15) * 0.28;
  D.xy *= R(roll); eo *= R(roll);
  float cz = T * 0.95;
  vec3 ro = vec3(sin(cz * 0.35) * 0.35 + eo.x, cos(cz * 0.28) * 0.22 + eo.y, cz);
  float z = 0.0, d = 1.0, i = 0.0, inner = 0.0;
  vec3 p = ro;
  for(; i < 86.0 && d > max(0.0008, z * 0.0014) && z < 28.0; i++){
    p = ro + D * z;
    d = M(p);
    z += d;
    inner += 0.012 / (abs(gCore) + 0.06);
  }
  vec2 e = vec2(max(0.0014, z * 0.002), 0.0);
  vec3 N = normalize(vec3(M(p + e.xyy), M(p + e.yxy), M(p + e.yyx)) - d);
  vec3 L = normalize(vec3(0.5, 0.85, -0.45));
  float dif = max(dot(N, L), 0.0);
  float fres = pow(1.0 - abs(dot(N, D)), 2.4);
  float spec = pow(max(dot(reflect(-L, N), -D), 0.0), 42.0);
  // Prismatic RGB dispersion shimmer along crystal facets
  float disp = dot(N, D) * 0.85 + z * 0.06 + T * 0.07;
  vec3 prism = vec3(pal(disp - 0.07).r, pal(disp).g, pal(disp + 0.07).b);
  float ao = clamp(1.0 - i / 86.0, 0.08, 1.0);
  vec3 col = prism * (0.28 + 0.72 * dif) * ao;
  col += pal(disp + 0.45) * (fres * 1.15 + spec * (1.35 + uBeat * uBeatFlash * uReact * 2.2));
  col += pal(z * 0.07 + 0.32) * inner * (0.045 + uHigh * uReact * 0.05 + uBeat * uReact * 0.05);
  col = fxSurface(p, N, D, z, T, col);
  col = mix(pal(0.72) * 0.14, col, exp(-z * 0.09));
  col = fxSpace(ro, D, z, T, col);
  O = vec4(toneOut(col * 1.2 * uExposure), 1.0);
}`;
  return {
    name: "Kristall-Grotte",
    body,
    tags: ["Kristall", "Dispersion", "Kathedrale"],
  };
}

const BUILDERS = {
  apollonian: buildApollonian,
  mandelbox: buildMandelbox,
  gyroid: buildGyroid,
  plasma: buildPlasma,
  kaleido: buildKaleido,
  menger: buildMenger,
  warp: buildWarp,
  mandelbulb: buildMandelbulb,
  lattice: buildLattice,
  singularity: buildSingularity,
  cybercity: buildCybercity,
  crystal: buildCrystal,
};

export function minifyGlsl(src) {
  return src
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\n+/g, "\n")
    .split("\n")
    .map((line) => (line.startsWith("#") ? line : line.trim().replace(/\s*([=+\-*/(),;{}<>?:])\s*/g, "$1")))
    .filter(Boolean)
    .join("\n")
    .replace(/(?<!^#[^\n]*)\n(?!#)/g, "");
}

export function generateShader(seed, family = "apollonian", sceneIndex = 0, tier = "16k") {
  const fam = BUILDERS[family] ? family : "apollonian";
  const tierInfo = DETAIL_TIERS[tier] || DETAIL_TIERS["16k"];
  const rng = new Rng(seed, "shader", fam, sceneIndex);
  const tierLib = buildTierLib(tierInfo.level, rng);
  const built = BUILDERS[fam](rng);
  const fullBody = tierLib + built.body;
  const glsl = SHADER_HEADER + fullBody;
  const minified = minifyGlsl(fullBody);
  return {
    family: fam,
    familyLabel: FAMILIES[fam].label,
    tier: tierInfo.id,
    tierLabel: tierInfo.label,
    name: built.name,
    tags: built.tags,
    glsl,
    body: fullBody,
    minified,
    bytes: new TextEncoder().encode(minified).length,
    seed,
  };
}

// Generate 1..4 scene shaders for multi-scene beat-synced clips
export function generateSceneShaders(recipe) {
  if (recipe.customGlsl) {
    const min = minifyGlsl(recipe.customGlsl);
    return [
      {
        family: recipe.family,
        familyLabel: "Custom GLSL",
        tier: recipe.tier || "16k",
        tierLabel: (DETAIL_TIERS[recipe.tier] || DETAIL_TIERS["16k"]).label,
        name: "Eigener Shader",
        tags: ["Custom", "Live-Edit"],
        glsl: recipe.customGlsl,
        body: recipe.customGlsl,
        minified: min,
        bytes: new TextEncoder().encode(min).length,
        seed: recipe.seed,
      },
    ];
  }
  const count = Math.max(1, Math.min(4, recipe.sceneCount || 1));
  const tier = recipe.tier || "16k";
  const rng = new Rng(recipe.seed, "scenes");
  const list = [];
  for (let i = 0; i < count; i++) {
    let fam = recipe.family;
    if (i > 0) {
      if (recipe.familyFilter && recipe.familyFilter !== "any") {
        fam = recipe.familyFilter;
      } else {
        const others = FAMILY_LIST.filter((x) => !list.some((s) => s.family === x));
        fam = rng.pick(others.length ? others : FAMILY_LIST);
      }
    }
    list.push(generateShader(recipe.seed + i * 7919, fam, i, tier));
  }
  return list;
}

// Export a self-contained HTML file matching the chosen tier (1K..64K)!
export function exportStandaloneHtml(recipe, shader) {
  const palA = recipe.palA.map((v) => f(v, 2)).join(",");
  const palB = recipe.palB.map((v) => f(v, 2)).join(",");
  const palC = recipe.palC.map((v) => f(v, 2)).join(",");
  const palD = recipe.palD.map((v) => f(v, 2)).join(",");
  const rawBody = shader.body.includes("uniform vec3 uPalA")
    ? shader.body.replace(/^[\s\S]*?vec3 pal\([^)]*\)\{[\s\S]*?\}\s*/m, "")
    : shader.body;
  const minBody = minifyGlsl(rawBody);
  const standaloneFrag = `#version 300 es
precision highp float;out vec4 O;uniform vec3 r;
#define uRes r.xy
#define uTime r.z
#define uBass (0.35+0.35*sin(r.z*2.4))
#define uMid (0.3+0.3*sin(r.z*3.7+1.))
#define uHigh (0.25+0.25*cos(r.z*5.1))
#define uBeat pow(max(0.,sin(r.z*3.14159)),6.)
#define uEnergy 0.65
#define uBeatPhase (r.z*0.35)
#define uReact ${f(recipe.reactivity, 2)}
#define uSpeed ${f(recipe.speed, 2)}
#define uZoom ${f(recipe.zoom, 2)}
#define uDetail ${f(recipe.detail, 2)}
#define uHueShift ${f(recipe.hueShift, 2)}
#define uExposure ${f(recipe.exposure, 2)}
#define uBeatSurge ${f(recipe.beatSurge, 2)}
#define uBassMorph ${f(recipe.bassMorph, 2)}
#define uColorPulse ${f(recipe.colorPulse, 2)}
#define uBeatFlash ${f(recipe.beatFlash, 2)}
#define uParticles ${f(recipe.particlesFx ?? 0.75, 2)}
#define uShockwave ${f(recipe.shockwaveFx ?? 0.65, 2)}
#define uEye 0.0
#define uHdr 0.0
#define uAspect (r.x/max(r.y,1.))
#define uPalA vec3(${palA})
#define uPalB vec3(${palB})
#define uPalC vec3(${palC})
#define uPalD vec3(${palD})
#define R(a) mat2(cos(a),-sin(a),sin(a),cos(a))
#define toneOut(x) tanh(max(x,0.))
vec2 eyeUv(){return (gl_FragCoord.xy*2.-r.xy)/min(r.x,r.y);}
vec3 pal(float t){return clamp(uPalA+uPalB*cos(6.28318*(uPalC*t+uPalD+uHueShift+uColorPulse*uReact*uBeat*.14)),0.,1.5);}
${minBody}`;

  const safeFrag = standaloneFrag.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
  return `<!doctype html><title>Seedreal ${(recipe.tier || "16k").toUpperCase()} #${recipe.seed} - ${shader.name}</title><canvas id=c style="position:fixed;inset:0;width:100%;height:100%;background:#000"></canvas><script>
with(c.getContext('webgl2')){P=createProgram();S=(T,s)=>(attachShader(P,x=createShader(T)),shaderSource(x,s),compileShader(x));
S(35633,'#version 300 es\\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}');
S(35632,\`${safeFrag}\`);
linkProgram(P);useProgram(P);U=getUniformLocation(P,'r');
(F=t=>{W=c.width=innerWidth;H=c.height=innerHeight;viewport(0,0,W,H);uniform3f(U,W,H,t/1e3);drawArrays(4,0,3);requestAnimationFrame(F)})(0)}
</script>`;
}
