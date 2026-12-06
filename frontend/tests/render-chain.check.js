// Deterministic browser/WebGL2 acceptance suite for the Seedreal render chain.
// Covers the four mandated acceptance scenarios at the renderer level:
//   A. thumbnail refresh -> main canvas/state/targets fully restored + correct scene identity
//   B. A -> B scene switch -> new scene fully overwrites the old frame
//   C. transition mid frame draws A and B; after the transition B is excluded
//   D. dozens of consecutive thumbnail refreshes -> GL texture/FBO counts do not grow
// Plus program-cache reuse / pinning / retention safety.
//
// Run via any static server rooted at frontend/ and open
// /tests/render-chain.check.html. Results land in window.__RENDER_CHAIN_CHECK__.

import { ShaderRenderer } from "../src/render/renderer.js";
import { generateSceneShaders, generateShader } from "../src/shader/generator.js";
import { normalize, generateRecipe, DEFAULTS, FAMILY_LIST } from "../src/core/recipe.js";

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) });
  // eslint-disable-next-line no-console
  console[ok ? "log" : "error"](`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function uniformsFor(r, t = 3.2) {
  return {
    time: t, bass: 0.42, mid: 0.32, high: 0.28, beat: 0.25, energy: 0.65, beatPhase: t * 0.55,
    react: r.reactivity, speed: r.speed, zoom: r.zoom, detail: r.detail, hueShift: r.hueShift,
    exposure: r.exposure, beatSurge: r.beatSurge, bassMorph: r.bassMorph, colorPulse: r.colorPulse,
    beatFlash: r.beatFlash, particles: r.particlesFx ?? 0.75, shockwave: r.shockwaveFx ?? 0.65,
    eye: 0.0, aspect: 16 / 9, hdr: 0.0,
    palA: r.palA, palB: r.palB, palC: r.palC, palD: r.palD,
  };
}

const flatPost = (over = {}) => ({
  bloom: 0, aberration: 0, vignette: 0, grain: 0, saturation: 1,
  beatZoom: 0, kaleido: 0, frameSeed: 156, hdrMode: 0, hdrPeak: 1000, hdrBoost: 1, ...over,
});
const fullPost = (over = {}) => ({
  bloom: 0.3, aberration: 0.12, vignette: 0.2, grain: 0.05, saturation: 1.1,
  beatZoom: 0.2, kaleido: 0, frameSeed: 156, hdrMode: 0, hdrPeak: 1000, hdrBoost: 1, ...over,
});

function bytesEqual(a, b) {
  if (a.length !== b.length) return { equal: false, diff: -1 };
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  return { equal: diff === 0, diff };
}

// Wrap the raw GL context BEFORE ShaderRenderer is constructed so every GL
// object creation/deletion is counted at the driver boundary.
function installGlCounters(gl) {
  const live = { texture: 0, framebuffer: 0, program: 0, shader: 0, drawArrays: 0 };
  const wrapCreate = (name, key) => {
    const orig = gl[name].bind(gl);
    gl[name] = (...args) => { const v = orig(...args); live[key]++; return v; };
  };
  const wrapDelete = (name, key) => {
    const orig = gl[name].bind(gl);
    gl[name] = (...args) => { live[key] = Math.max(0, live[key] - 1); return orig(...args); };
  };
  wrapCreate("createTexture", "texture");
  wrapCreate("createFramebuffer", "framebuffer");
  wrapCreate("createProgram", "program");
  wrapCreate("createShader", "shader");
  wrapDelete("deleteTexture", "texture");
  wrapDelete("deleteFramebuffer", "framebuffer");
  wrapDelete("deleteProgram", "program");
  wrapDelete("deleteShader", "shader");
  const origDraw = gl.drawArrays.bind(gl);
  gl.drawArrays = (...args) => { live.drawArrays++; return origDraw(...args); };
  return live;
}

function readCanvasBytes(renderer) {
  const w = renderer.canvas.width, h = renderer.canvas.height;
  const buf = new Uint8Array(w * h * 4);
  return renderer.readPixels(buf) ? buf : buf;
}

// readPixels from an FBO, returned top-down (ImageData orientation).
function readTargetTopDown(renderer, target) {
  const gl = renderer.gl;
  const raw = new Uint8Array(target.w * target.h * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
  gl.readPixels(0, 0, target.w, target.h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const out = new Uint8ClampedArray(target.w * target.h * 4);
  const rb = target.w * 4;
  for (let y = 0; y < target.h; y++) {
    out.set(raw.subarray((target.h - 1 - y) * rb, (target.h - y) * rb), y * rb);
  }
  return out;
}

function gridSignature(data, w, h, cols = 8, rows = 5) {
  const sig = [];
  for (let ry = 0; ry < rows; ry++) {
    for (let rx = 0; rx < cols; rx++) {
      let r = 0, g = 0, b = 0, n = 0;
      const x0 = Math.floor((rx * w) / cols), x1 = Math.floor(((rx + 1) * w) / cols);
      const y0 = Math.floor((ry * h) / rows), y1 = Math.floor(((ry + 1) * h) / rows);
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * w + x) * 4;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
      }
      sig.push([r / n / 255, g / n / 255, b / n / 255]);
    }
  }
  return sig;
}

function sigDistance(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    s += Math.abs(a[i][0] - b[i][0]) + Math.abs(a[i][1] - b[i][1]) + Math.abs(a[i][2] - b[i][2]);
  }
  return s / (a.length * 3);
}

function dataUrlToSignature(url, w, h) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(img, 0, 0, w, h);
      resolve(gridSignature(x.getImageData(0, 0, w, h).data, w, h));
    };
    img.onerror = () => reject(new Error("image decode failed"));
    img.src = url;
  });
}

function bytesToPngDataUrl(bytes, w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const x = c.getContext("2d");
  const img = x.createImageData(w, h);
  // `bytes` is bottom-up GL readback; flip to top-down.
  const rb = w * 4;
  for (let y = 0; y < h; y++) img.data.set(bytes.subarray((h - 1 - y) * rb, (h - y) * rb), y * rb);
  x.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

async function main() {
  const report = document.getElementById("report");
  const setReport = (extra = "") => {
    const passed = results.filter((r) => r.ok).length;
    report.textContent =
      `SEEDREAL RENDER CHAIN CHECK\n${passed}/${results.length} checks passed\n\n` +
      results.map((r) => `${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? "\n       " + r.detail : ""}`).join("\n") +
      (extra ? `\n\n${extra}` : "");
  };

  const canvas = document.getElementById("c");
  const gl0 = canvas.getContext("webgl2", {
    antialias: false, alpha: false, depth: false, preserveDrawingBuffer: true, powerPreference: "high-performance",
  });
  if (!gl0) throw new Error("WebGL2 unavailable in this browser");
  const live = installGlCounters(gl0);
  // Drain the sticky GL error flag. Some software ANGLE/WARP drivers flag the
  // optional Canvas-HDR drawingBufferStorage() call with 1282 even though every
  // draw/readback is correct; boundary drains keep the storm assertions precise.
  const drainGl = () => { let n = 0, e; while ((e = gl0.getError()) !== 0 && n < 32) n++; return n; };
  const renderer = new ShaderRenderer(canvas);
  window.__renderer = renderer;
  const device = renderer.device || "unknown";
  const artifacts = {};

  const rA = normalize({ ...DEFAULTS, family: "apollonian", seed: 42077, tier: "1k" });
  const shA = generateSceneShaders(rA)[0];
  const uA = uniformsFor(rA, 2.6);
  const W = 480, H = 270;

  // ---------------------------------------------------------------- A1
  renderer.render({ width: W, height: H, glslA: shA.glsl, mix: 0, uniforms: uA, post: fullPost() });
  const mainBefore = readCanvasBytes(renderer);
  artifacts.mainBefore = bytesToPngDataUrl(mainBefore, W, H);
  const id0 = {
    ta: renderer.targetA, tb: renderer.targetB, ba: renderer.bloomA, bb: renderer.bloomB,
    cw: canvas.width, ch: canvas.height, w: renderer.w, h: renderer.h, hdr: renderer.canvasHdr,
  };

  // Nine gallery-style thumbnails with deterministic distinct candidates.
  const gallerySeeds = [101, 202, 303, 404, 505, 606, 707, 808, 909];
  const thumbs = [];
  for (let i = 0; i < 9; i++) {
    const cand = generateRecipe(gallerySeeds[i], rA, { keepAudio: true });
    const sh = generateSceneShaders(cand)[0];
    const u = uniformsFor(cand, 3.0 + (i % 4) * 1.1);
    u.aspect = 288 / 160; // match the thumbnail target aspect (as studio.thumbnailFor does)
    const url = renderer.renderThumbnail(sh.glsl, u, 288, 160);
    thumbs.push({ cand, sh, url, u });
  }
  const stAfterThumbs = renderer.getState();
  check("A1_thumbnail_does_not_mutate_main_state",
    canvas.width === W && canvas.height === H &&
    renderer.w === W && renderer.h === H && renderer.canvasW === W && renderer.canvasH === H &&
    renderer.canvasHdr === false &&
    renderer.targetA === id0.ta && renderer.targetB === id0.tb &&
    renderer.bloomA === id0.ba && renderer.bloomB === id0.bb,
    `canvas=${canvas.width}x${canvas.height} internal=${renderer.w}x${renderer.h} hdr=${renderer.canvasHdr}`);
  check("A1_thumb_scratch_singleton_reused",
    !!renderer.thumbTarget && renderer.thumbTarget.w === 288 && renderer.thumbTarget.h === 160 &&
    renderer.stats.thumbnailRenders === 9,
    `thumb=${JSON.stringify(stAfterThumbs.thumbTarget)} renders=${renderer.stats.thumbnailRenders}`);

  // Main frame must be reproducible after the thumbnail storm.
  renderer.render({ width: W, height: H, glslA: shA.glsl, mix: 0, uniforms: uA, post: fullPost() });
  const mainAfter = readCanvasBytes(renderer);
  const cmpMain = bytesEqual(mainBefore, mainAfter);
  check("A1_main_frame_pixel_identical_after_thumbnails", cmpMain.equal, `byte diff=${cmpMain.diff}`);
  artifacts.mainAfter = bytesToPngDataUrl(mainAfter, W, H);

  // ---------------------------------------------------------------- A2
  // Every thumbnail must contain exactly its own requested scene: compare the
  // decoded JPEG signature against an independent raw drawScene() reference of
  // the same GLSL, and against all other references (nearest match must be self).
  const refs = [];
  for (const t of thumbs) {
    // Same size + same GLSL + same uniforms as the thumbnail -> the raw scene
    // output must match the thumbnail apart from JPEG compression/readback.
    const ref = renderer.createTarget(288, 160, false);
    renderer.drawScene(t.sh.glsl, ref, t.u);
    const refBytes = readTargetTopDown(renderer, ref);
    refs.push({ sig: gridSignature(refBytes, 288, 160), glsl: t.sh.glsl, family: t.cand.family });
    renderer.deleteTarget(ref);
  }
  let identityHits = 0;
  const thumbSigs = [];
  for (let i = 0; i < thumbs.length; i++) {
    const sig = await dataUrlToSignature(thumbs[i].url, 288, 160);
    thumbSigs.push(sig);
    const dists = refs.map((rf, j) => sigDistance(sig, rf.sig));
    const self = dists[i];
    const nearest = dists.reduce((bi, d, j) => (d < dists[bi] ? j : bi), 0);
    const ok = self < 0.07 && nearest === i;
    if (ok) identityHits++;
    check(`A2_thumb_identity_${i}_${thumbs[i].cand.family}`, ok,
      `selfDist=${self.toFixed(4)} nearest=${nearest}(${refs[nearest].family}) dists=${dists.map((d) => d.toFixed(3)).join(",")}`);
  }
  check("A2_all_thumbnails_match_their_own_scene", identityHits === 9, `${identityHits}/9`);
  let minPair = 1;
  for (let i = 0; i < thumbSigs.length; i++) {
    for (let j = i + 1; j < thumbSigs.length; j++) minPair = Math.min(minPair, sigDistance(thumbSigs[i], thumbSigs[j]));
  }
  check("A2_thumbnails_pairwise_distinct", minPair > 0.012, `min distance=${minPair.toFixed(4)}`);
  artifacts.thumb0 = thumbs[0].url;

  // Resource baseline after the warm-up batch + reference targets cleaned.
  const resBase = { tex: live.texture, fb: live.framebuffer, prog: live.program };
  check("D0_gl_counters_accounted",
    renderer.stats.texturesCreated - renderer.stats.texturesDeleted === live.texture &&
    renderer.stats.framebuffersCreated - renderer.stats.framebuffersDeleted === live.framebuffer &&
    renderer.stats.programsCreated - renderer.stats.programsDeleted === live.program,
    `wrapper tex/fb/prog=${live.texture}/${live.framebuffer}/${live.program} stats live=${stAfterThumbs.liveTextures}/${stAfterThumbs.liveFramebuffers}/${stAfterThumbs.livePrograms}`);

  // ---------------------------------------------------------------- B1
  const shB = generateShader(777001, "plasma", 0, "1k");
  const uB = uniformsFor(normalize({ ...DEFAULTS, family: "plasma", seed: 777001, tier: "1k" }), 3.2);
  renderer.render({ width: W, height: H, glslA: shA.glsl, mix: 0, uniforms: uA, post: flatPost() });
  const pAOnly = readCanvasBytes(renderer);
  renderer.render({ width: W, height: H, glslA: shB.glsl, mix: 0, uniforms: uB, post: flatPost() });
  const pBSwitch = readCanvasBytes(renderer);
  const cmpAB = bytesEqual(pAOnly, pBSwitch);
  let meanChDiff = 0;
  {
    let s = 0, n = 0;
    for (let i = 0; i < pAOnly.length; i += 16) { s += Math.abs(pAOnly[i] - pBSwitch[i]); n++; }
    meanChDiff = s / n;
  }
  check("B1_switch_pass_has_no_B", renderer.lastPass && renderer.lastPass.hasB === false, JSON.stringify(renderer.lastPass));
  check("B1_new_scene_fully_covers_old", !cmpAB.equal && meanChDiff > 8, `equal=${cmpAB.equal} meanChDiff=${meanChDiff.toFixed(2)}`);
  renderer.render({ width: W, height: H, glslA: shB.glsl, mix: 0, uniforms: uB, post: flatPost() });
  const pBSwitch2 = readCanvasBytes(renderer);
  check("B1_new_scene_frame_stable", bytesEqual(pBSwitch, pBSwitch2).equal, "re-render identical");
  artifacts.bOnly = bytesToPngDataUrl(pBSwitch, W, H);

  // ---------------------------------------------------------------- C1/C2
  const da0 = live.drawArrays;
  renderer.render({ width: W, height: H, glslA: shA.glsl, glslB: shB.glsl, mix: 0.5, uniforms: uA, uniformsB: uB, post: flatPost() });
  const pMid = readCanvasBytes(renderer);
  const drawsMid = live.drawArrays - da0;
  check("C1_mid_transition_draws_A_and_B",
    renderer.lastPass.hasB === true && Math.abs(renderer.lastPass.mix - 0.5) < 1e-9 && drawsMid === 3,
    `lastPass=${JSON.stringify(renderer.lastPass)} drawArrays=${drawsMid} (expect 3: A scene + B scene + composite)`);
  artifacts.midMix = bytesToPngDataUrl(pMid, W, H);

  const da1 = live.drawArrays;
  renderer.render({ width: W, height: H, glslA: shA.glsl, glslB: shB.glsl, mix: 0, uniforms: uA, uniformsB: uB, post: flatPost() });
  const pMix0 = readCanvasBytes(renderer);
  const draws0 = live.drawArrays - da1;
  check("C1_mix0_excludes_B", renderer.lastPass.hasB === false && draws0 === 2, `drawArrays=${draws0} (expect 2)`);

  renderer.render({ width: W, height: H, glslA: shA.glsl, glslB: shB.glsl, mix: 1, uniforms: uA, uniformsB: uB, post: flatPost() });
  const pMix1 = readCanvasBytes(renderer);
  check("C1_mix1_uses_B", renderer.lastPass.hasB === true && Math.abs(renderer.lastPass.mix - 1) < 1e-9, JSON.stringify(renderer.lastPass));

  // After the transition ends the caller passes glslB=null/mix=0: the result
  // must be byte-identical to the mix=0-with-B-provided frame (B target never
  // sampled in the composite).
  renderer.render({ width: W, height: H, glslA: shA.glsl, glslB: null, mix: 0, uniforms: uA, post: flatPost() });
  const pEnd = readCanvasBytes(renderer);
  const cmpEnd = bytesEqual(pMix0, pEnd);
  check("C2_after_transition_B_excluded", renderer.lastPass.hasB === false && cmpEnd.equal, `diff=${cmpEnd.diff}`);

  // Mid frame must be a monotone blend of the two endpoints (flat post chain:
  // saturation=1, no CA/vignette/grain; the soft highlight knee is monotone).
  let betweenOk = 0, betweenTotal = 0;
  for (let i = 0; i < pMid.length; i += 4 * 37) {
    for (let c = 0; c < 3; c++) {
      const idx = i + c;
      const a = pMix0[idx], b = pMix1[idx], m = pMid[idx];
      const lo = Math.min(a, b) - 3, hi = Math.max(a, b) + 3;
      betweenTotal++;
      if (m >= lo && m <= hi) betweenOk++;
    }
  }
  const betweenRatio = betweenOk / betweenTotal;
  check("C1_mid_frame_is_A_B_blend", betweenRatio > 0.98, `${betweenOk}/${betweenTotal} channels within endpoint bounds`);
  check("C1_mid_differs_from_both_endpoints", !bytesEqual(pMid, pMix0).equal && !bytesEqual(pMid, pMix1).equal, "mid is a distinct frame");

  // ---------------------------------------------------------------- D1
  // Continuous refreshes: 6 rounds x 9 thumbnails across 12 families and
  // cycling sizes, plus a 30-call burst at a brand-new size.
  drainGl(); // clear any sticky error from earlier phase resizes
  const families = FAMILY_LIST;
  let maxTex = live.texture, maxFb = live.framebuffer, maxProg = live.program;
  const roundSizes = [[288, 160], [160, 288], [192, 108], [320, 180], [288, 160], [240, 135]];
  for (let round = 0; round < 6; round++) {
    const [tw, th] = roundSizes[round];
    for (let i = 0; i < 9; i++) {
      const fam = families[(round * 9 + i) % families.length];
      const seed = 50000 + round * 1000 + i * 37;
      const tier = (round + i) % 3 === 0 ? "4k" : "1k";
      const sh = generateShader(seed, fam, 0, tier);
      const rr = normalize({ ...DEFAULTS, family: fam, seed, tier });
      renderer.renderThumbnail(sh.glsl, uniformsFor(rr, 2.0 + i * 0.3), tw, th);
    }
    maxTex = Math.max(maxTex, live.texture);
    maxFb = Math.max(maxFb, live.framebuffer);
    maxProg = Math.max(maxProg, live.program);
    check(`D1_round_${round}_counts_stable`,
      live.texture <= resBase.tex + 1 && live.framebuffer <= resBase.fb + 1,
      `tex=${live.texture}(base ${resBase.tex}) fb=${live.framebuffer}(base ${resBase.fb}) prog=${live.program} cache=${renderer.cache.size}`);
  }
  for (let i = 0; i < 30; i++) {
    const sh = generateShader(88000 + i, families[i % families.length], 0, "1k");
    renderer.renderThumbnail(sh.glsl, uniformsFor(normalize({ ...DEFAULTS, family: families[i % families.length], seed: 88000 + i })), 400, 224);
  }
  const stD = renderer.getState();
  check("D1_live_textures_no_growth", live.texture === resBase.tex, `wrapper live texture=${live.texture} base=${resBase.tex} max=${maxTex}`);
  check("D1_live_framebuffers_no_growth", live.framebuffer === resBase.fb, `wrapper live fbo=${live.framebuffer} base=${resBase.fb} max=${maxFb}`);
  check("D1_program_cache_capped_at_48", renderer.cache.size <= 48, `cache=${renderer.cache.size} maxLiveProg=${maxProg}`);
  check("D1_accounting_matches_wrapper",
    stD.liveTextures === live.texture && stD.liveFramebuffers === live.framebuffer && stD.livePrograms === live.program,
    `stats live=${stD.liveTextures}/${stD.liveFramebuffers}/${stD.livePrograms} wrapper=${live.texture}/${live.framebuffer}/${live.program}`);
  check("D1_thumbnail_call_count", renderer.stats.thumbnailRenders === 9 + 54 + 30, `renders=${renderer.stats.thumbnailRenders}`);
  const glErrD = gl0.getError();
  check("D1_no_gl_error_after_storm", glErrD === 0, `glError=${glErrD}`);

  // ---------------------------------------------------------------- E1/E2/E3
  const gReuse = generateShader(61001, "gyroid", 0, "1k").glsl;
  const prog1 = renderer.getProgram(gReuse);
  const prog2 = renderer.getProgram(gReuse);
  const progCountBefore = live.program;
  const prog3 = renderer.getProgram(gReuse);
  check("E1_same_glsl_reuses_program", prog1 === prog2 && prog2 === prog3 && live.program === progCountBefore,
    `program identity=${prog1 === prog2}/${prog2 === prog3} liveProg=${live.program}`);

  // Fill the cache to the cap with distinct compilable shaders.
  for (let i = 0; i < 50; i++) {
    const sh = generateShader(92000 + i, families[i % families.length], 0, "1k");
    renderer.getProgram(sh.glsl);
  }
  check("E2_cache_at_cap", renderer.cache.size === 48, `cache=${renderer.cache.size}`);
  // Pin gReuse (as a render pass would) and force more evictions.
  renderer.pinGlsl(gReuse);
  const pinnedProg = renderer.getProgram(gReuse);
  for (let i = 0; i < 25; i++) {
    const sh = generateShader(93000 + i, families[(i + 3) % families.length], 0, "1k");
    renderer.getProgram(sh.glsl);
  }
  const pinnedAlive = renderer.cache.has(gReuse) && renderer.getProgram(gReuse) === pinnedProg &&
    gl0.getProgramParameter(pinnedProg.p, gl0.LINK_STATUS);
  check("E2_pinned_program_not_evicted", !!pinnedAlive, `cache.has=${renderer.cache.has(gReuse)} size=${renderer.cache.size}`);
  renderer.unpinGlsl(gReuse);

  // retainPrograms: switch scene set -> only the kept GLSL survives.
  renderer.retainPrograms([gReuse]);
  check("E3_retain_releases_superseded", renderer.cache.size === 1 && renderer.cache.has(gReuse), `cache=${renderer.cache.size}`);
  renderer.render({ width: W, height: H, glslA: gReuse, mix: 0, uniforms: uniformsFor(normalize({ ...DEFAULTS, family: "gyroid" })), post: flatPost() });
  check("E3_retained_program_still_renders", gl0.getError() === 0, `glError=${gl0.getError()}`);

  // ---------------------------------------------------------------- F: all 12 families at 16K compile + render
  let famOk = 0;
  const famDetails = [];
  // Settle the main target size once so every family render uses the same
  // (already allocated) targets; drain any driver quirk from the resize itself.
  renderer.resize(160, 90, 160, 90, { canvasHdr: false });
  drainGl();
  for (let i = 0; i < FAMILY_LIST.length; i++) {
    const fam = FAMILY_LIST[i];
    try {
      const sh = generateShader(7000 + i * 131, fam, 0, "16k");
      const rr = normalize({ ...DEFAULTS, family: fam, seed: 7000 + i * 131, tier: "16k" });
      renderer.render({ width: 160, height: 90, glslA: sh.glsl, mix: 0, uniforms: uniformsFor(rr, 3.4), post: fullPost({ bloom: 0.2 }) });
      const px = readCanvasBytes(renderer);
      let mean = 0, varr = 0, uniq = new Set();
      for (let i2 = 0; i2 < px.length; i2 += 4) { mean += px[i2]; uniq.add((px[i2] >> 3) * 256 + (px[i2 + 1] >> 3)); }
      mean /= px.length / 4;
      for (let i2 = 0; i2 < px.length; i2 += 4) { const d = px[i2] - mean; varr += d * d; }
      const std = Math.sqrt(varr / (px.length / 4));
      const err = gl0.getError();
      const ok = err === 0 && uniq.size > 40 && std > 6;
      if (ok) famOk++;
      famDetails.push(`${fam}: err=${err} uniq=${uniq.size} std=${std.toFixed(1)}`);
      if (fam === "apollonian") artifacts.familySmoke = bytesToPngDataUrl(px, 160, 90);
    } catch (e) {
      famDetails.push(`${fam}: THROW ${e.message}`);
    }
  }
  check("F_all_12_families_16k_render", famOk === FAMILY_LIST.length, `${famOk}/${FAMILY_LIST.length}\n${famDetails.join("\n")}`);

  // ---------------------------------------------------------------- G: HDR state and thumbnail isolation
  // Put the MAIN canvas into HDR storage, then render a thumbnail: the HDR
  // switch, canvas size and main target identities must all be untouched.
  renderer.resize(320, 180, 320, 180, { canvasHdr: true });
  drainGl(); // the optional HDR storage call may set a driver-specific flag
  const hdrBefore = {
    hdr: renderer.canvasHdr, storageHdr: !!renderer._canvasStorageHdr,
    cw: canvas.width, ch: canvas.height, ta: renderer.targetA, tb: renderer.targetB,
    ba: renderer.bloomA, bb: renderer.bloomB,
  };
  renderer.renderThumbnail(shA.glsl, uA, 200, 112);
  const hdrAfterThumb = {
    hdr: renderer.canvasHdr, storageHdr: !!renderer._canvasStorageHdr,
    cw: canvas.width, ch: canvas.height, ta: renderer.targetA, tb: renderer.targetB,
    ba: renderer.bloomA, bb: renderer.bloomB,
  };
  check("G1_thumbnail_preserves_hdr_main_state",
    hdrBefore.hdr === true && hdrAfterThumb.hdr === true && hdrAfterThumb.storageHdr === hdrBefore.storageHdr &&
    hdrAfterThumb.cw === 320 && hdrAfterThumb.ch === 180 &&
    hdrAfterThumb.ta === hdrBefore.ta && hdrAfterThumb.tb === hdrBefore.tb &&
    hdrAfterThumb.ba === hdrBefore.ba && hdrAfterThumb.bb === hdrBefore.bb,
    `before=${JSON.stringify({ hdr: hdrBefore.hdr, sh: hdrBefore.storageHdr, cw: hdrBefore.cw })} after=${JSON.stringify({ hdr: hdrAfterThumb.hdr, sh: hdrAfterThumb.storageHdr, cw: hdrAfterThumb.cw })}`);
  // Restore SDR: the HDR flag/storage marker must come back off and the canvas
  // dimensions remain the main preview size.
  renderer.resize(320, 180, 320, 180, { canvasHdr: false });
  drainGl();
  check("G2_hdr_switch_restores_sdr_state",
    renderer.canvasHdr === false && renderer._canvasStorageHdr === false &&
    canvas.width === 320 && canvas.height === 180,
    `canvasHdr=${renderer.canvasHdr} storageHdr=${renderer._canvasStorageHdr} canvas=${canvas.width}x${canvas.height}`);

  const passed = results.filter((r) => r.ok).length;
  const reportObj = {
    done: true,
    ok: passed === results.length,
    passed,
    total: results.length,
    device,
    checks: results,
    finalState: renderer.getState(),
    artifacts,
  };
  window.__RENDER_CHAIN_CHECK__ = reportObj;
  setReport(`device=${device}\n${famDetails.join("\n")}`);
  document.title = reportObj.ok ? "CHECK PASS" : "CHECK FAIL";
  return reportObj;
}

main().catch((e) => {
  const reportObj = {
    done: true, ok: false, passed: results.filter((r) => r.ok).length, total: results.length,
    checks: results, fatal: e && e.stack ? e.stack : String(e),
  };
  window.__RENDER_CHAIN_CHECK__ = reportObj;
  const report = document.getElementById("report");
  if (report) report.textContent = "FATAL: " + (e && e.stack ? e.stack : String(e));
  document.title = "CHECK FATAL";
  // Re-throw so CDP console also captures it.
  console.error(e);
});
