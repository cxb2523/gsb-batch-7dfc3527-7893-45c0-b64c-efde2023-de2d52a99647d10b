// Seedreal Shader Studio — Core Controller
// Manages recipe state, procedural GLSL scenes, audio synthesis / uploaded song analysis,
// 60 FPS preview rendering, and WebSocket GPU-accelerated MP4 export.

import { ShaderRenderer } from "./render/renderer.js";
import { HdrDisplay } from "./render/hdrDisplay.js";
import { encodeHdrPngBlob } from "./render/hdrPng.js";
import { generateSceneShaders, exportStandaloneHtml } from "./shader/generator.js";
import { normalize, generateRecipe, mutateRecipe, outputSize, stereoLayout, stereoSeparation, HDR_MODES, DEFAULTS } from "./core/recipe.js";
import { saveCurrent } from "./core/storage.js";
import { renderProceduralMusic, encodeWav } from "./audio/synth.js";
import { prepareTrack, analyzeTrack, makeSilentAnalysis } from "./audio/analyzer.js";
import { AudioPlayer } from "./audio/player.js";
import { t } from "./core/i18n.js";

const uiChannel = new MessageChannel();
const uiWaiters = [];
uiChannel.port1.onmessage = () => uiWaiters.shift()?.();
const yieldToUi = () =>
  new Promise((res) => {
    uiWaiters.push(res);
    uiChannel.port2.postMessage(0);
  });

function openFrameStream(id, frameBytes) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${location.host}/api/export/${id}/stream`);
    ws.binaryType = "arraybuffer";
    const windowFrames = Math.max(2, Math.floor((96 * 1024 * 1024) / frameBytes));
    let sent = 0, acked = 0, failure = null, opened = false, closedByUs = false;
    let wake = null, endWait = null;

    const fail = (err) => {
      if (!failure) failure = err;
      wake?.();
      endWait?.reject(failure);
    };
    const timer = setTimeout(() => {
      if (!opened) {
        ws.close();
        reject(new Error(t("studio.wsOpenErr")));
      }
    }, 5000);

    ws.onopen = () => {
      opened = true;
      clearTimeout(timer);
      resolve(stream);
    };
    ws.onerror = () => {
      if (!opened) {
        clearTimeout(timer);
        reject(new Error(t("studio.wsConnErr")));
      } else {
        fail(new Error(t("studio.wsLost")));
      }
    };
    ws.onclose = () => {
      if (opened && !closedByUs) fail(new Error(t("studio.wsClosed")));
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.error) return fail(new Error(m.error + (m.detail ? ": " + m.detail : "")));
      if (typeof m.frames === "number") acked = m.frames;
      if (m.done) endWait?.resolve(m.frames);
      else if (wake && sent - acked < windowFrames) wake();
    };

    const stream = {
      async send(view) {
        if (failure) throw failure;
        ws.send(view);
        sent++;
        while (!failure && sent - acked >= windowFrames) {
          let stall;
          await new Promise((res) => {
            wake = res;
            stall = setTimeout(() => fail(new Error(t("studio.wsTimeout"))), 90000);
          });
          clearTimeout(stall);
        }
        wake = null;
        if (failure) throw failure;
      },
      end() {
        return new Promise((res, rej) => {
          if (failure) return rej(failure);
          endWait = { resolve: res, reject: rej };
          ws.send("end");
        });
      },
      close() {
        closedByUs = true;
        try { ws.close(); } catch {}
      },
    };
  });
}

export class Studio extends EventTarget {
  constructor(canvas, hdrCanvas = null) {
    super();
    this.canvas = canvas;
    this.renderer = new ShaderRenderer(canvas);
    this.hdrDisplay = hdrCanvas ? new HdrDisplay(hdrCanvas, () => {
      this.dirty = true;
      this.emit("display", this.hdrDisplayStatus());
    }) : null;
    this.player = new AudioPlayer();
    this.player.onended = () => this.emit("transport");

    this.recipe = normalize(DEFAULTS);
    this.scenes = [];
    this.compileError = null;
    this.compileMs = 0;

    this.history = [];
    this.future = [];

    this.decoded = null; // Uploaded AudioBuffer
    this.mix = null;
    this.analysis = makeSilentAnalysis(138, 24);
    this.audioKey = "";
    this.audioBusy = false;
    this.audioToken = 0;

    this.server = null;
    this.previewShort = 540;
    this.exporting = false;
    this.dirty = true;
    this.lastT = -1;
    this.lastAudio = { bass: 0, mid: 0, high: 0, beat: 0, energy: 0, beatPhase: 0 };
    this.fps = 60;
    this._fpsFrames = 0;
    this._fpsStamp = performance.now();
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  hdrDisplayStatus() {
    return {
      displayHdr: !!this.hdrDisplay?.displayHdr,
      liveReady: !!(this.hdrDisplay?.ready && this.renderer.canCanvasHdr),
      colorSpace: this.hdrDisplay?.colorSpace || null,
    };
  }

  async initHdrDisplay() {
    if (!this.hdrDisplay) return false;
    const ok = await this.hdrDisplay.init();
    this.dirty = true;
    this.emit("display", this.hdrDisplayStatus());
    return ok;
  }

  isLiveHdrPreview() {
    const r = this.recipe;
    return (r.hdr === "hdr10" || r.hdr === "hlg") && r.hdrPreview === "hdr" && !!(this.hdrDisplay?.ready && this.renderer.canCanvasHdr);
  }

  rebuildShaders() {
    const generated = generateSceneShaders(this.recipe);
    const first = generated[0];
    const check = this.renderer.validate(first.glsl);
    if (!check.ok) {
      this.compileError = check.error;
      this.emit("shader", { ok: false, error: check.error, scenes: this.scenes });
      return false;
    }
    // Pre-compile any additional scenes (takes ~2-4ms each)
    for (let i = 1; i < generated.length; i++) {
      this.renderer.validate(generated[i].glsl);
    }
    this.scenes = generated;
    this.compileError = null;
    this.compileMs = check.compileMs;
    // Release compiled programs that no longer belong to this scene set.
    // Identical GLSL strings (palette/slider/uniform-only edits, or the same
    // scene reappearing) stay in the cache and are reused by getProgram();
    // only genuinely superseded programs are deleted.
    this.renderer.retainPrograms(generated.map((s) => s.glsl));
    this.emit("shader", { ok: true, compileMs: check.compileMs, scenes: this.scenes });
    return true;
  }

  get activeShader() {
    return this.scenes[0] || generateSceneShaders(this.recipe)[0];
  }

  setRecipe(r, { record = true, reason = "edit" } = {}) {
    const prev = this.recipe;
    if (record && prev) {
      this.history.push(structuredClone(prev));
      if (this.history.length > 60) this.history.shift();
      this.future = [];
    }
    this.recipe = normalize(r);
    this.afterChange(reason);
  }

  update(patch, opts = {}) {
    const next = structuredClone(this.recipe);
    for (const [k, v] of Object.entries(patch)) {
      if (v && typeof v === "object" && !Array.isArray(v) && typeof next[k] === "object" && next[k] !== null) {
        next[k] = { ...next[k], ...v };
      } else {
        next[k] = v;
      }
    }
    this.setRecipe(next, { record: opts.record ?? false, reason: opts.reason || "edit" });
  }

  afterChange(reason) {
    this.rebuildShaders();
    this.player.duration = this.recipe.duration;
    if (this.player.offset > this.recipe.duration) this.player.offset = 0;
    this.dirty = true;
    saveCurrent(this.recipe);
    this.emit("change", { reason });
    this.scheduleAudio();
  }

  generate(seed, { keepAudio = false } = {}) {
    const r = generateRecipe(seed, this.recipe, { keepAudio });
    this.setRecipe(r, { record: true, reason: "generate" });
  }

  newClip() {
    const seed = ((Math.random() * 2147483000) | 0) || 1;
    // If user uploaded their own audio file, keep it active!
    const keepAudio = this.recipe.audioSource === "file";
    this.generate(seed, { keepAudio });
  }

  newShaderOnly() {
    const seed = ((Math.random() * 2147483000) | 0) || 1;
    this.generate(seed, { keepAudio: true });
  }

  mutateShader() {
    this.setRecipe(mutateRecipe(this.recipe), { record: true, reason: "mutate" });
  }

  newMusicOnly() {
    const next = structuredClone(this.recipe);
    next.audioSource = "synth";
    next.musicSeed = ((Math.random() * 2147483000) | 0) || 1;
    this.setRecipe(next, { record: true, reason: "music" });
  }

  applyCustomGlsl(code) {
    const check = this.renderer.validate(code);
    if (!check.ok) {
      this.compileError = check.error;
      this.emit("shader", { ok: false, error: check.error, scenes: this.scenes });
      return check;
    }
    this.update({ customGlsl: code }, { record: true, reason: "code" });
    return check;
  }

  previous() {
    if (!this.history.length) return false;
    this.future.push(structuredClone(this.recipe));
    this.recipe = this.history.pop();
    this.afterChange("history");
    return true;
  }

  next() {
    if (!this.future.length) return false;
    this.history.push(structuredClone(this.recipe));
    this.recipe = this.future.pop();
    this.afterChange("history");
    return true;
  }

  // ------------------------------------------------------------------ Audio Engine
  computeAudioKey() {
    const r = this.recipe;
    if (r.audioSource === "synth") {
      return [
        "synth", r.tier, r.musicSeed, r.musicGenre, r.bpm, r.key, r.scale, r.energy,
        r.duration, r.loop, r.beatSensitivity,
        r.levels.drums, r.levels.bass, r.levels.synth, r.levels.pad, r.levels.master,
      ].join("|");
    }
    if (r.audioSource === "file") {
      return ["file", r.audioName, r.audioOffset, r.duration, r.levels.master, r.beatSensitivity, !!this.decoded].join("|");
    }
    return ["silent", r.bpm, r.duration].join("|");
  }

  scheduleAudio() {
    const key = this.computeAudioKey();
    if (key === this.audioKey) return;
    clearTimeout(this._audioTimer);
    this._audioTimer = setTimeout(() => this.refreshAudio(), 90);
  }

  async refreshAudio() {
    const key = this.computeAudioKey();
    if (key === this.audioKey) return;
    const token = ++this.audioToken;
    const r = this.recipe;

    try {
      if (r.audioSource === "synth") {
        this.audioBusy = true;
        this.emit("audio", { busy: true, text: t("studio.synth") });
        const out = await renderProceduralMusic(r);
        if (token !== this.audioToken) return;
        this.mix = out.mix;
        this.analysis = analyzeTrack(out.mix, {
          sensitivity: r.beatSensitivity,
          knownKicks: out.kicks,
          knownBpm: out.bpm,
        });
      } else if (r.audioSource === "file" && this.decoded) {
        this.audioBusy = true;
        this.emit("audio", { busy: true, text: t("studio.analyze") });
        const track = await prepareTrack(this.decoded, r.audioOffset, r.duration);
        if (token !== this.audioToken) return;
        const vol = Math.pow(Math.max(0, r.levels.master ?? 0.86), 1.6) * 1.15;
        for (const ch of [track.left, track.right]) {
          for (let i = 0; i < ch.length; i++) ch[i] = Math.max(-1, Math.min(1, ch[i] * vol));
        }
        this.mix = track;
        this.analysis = analyzeTrack(track, { sensitivity: r.beatSensitivity });
      } else {
        this.mix = null;
        this.analysis = makeSilentAnalysis(r.bpm, r.duration);
      }

      this.audioKey = key;
      this.player.setMix(this.mix, r.duration);
      this.audioBusy = false;
      this.dirty = true;
      this.emit("audio", { busy: false, mix: this.mix, analysis: this.analysis });
    } catch (e) {
      this.audioBusy = false;
      console.error(e);
      this.emit("error", { message: t("studio.audioErr", { msg: e.message }) });
    }
  }

  wavBlob() {
    return this.mix ? encodeWav(this.mix, 24) : null;
  }

  standaloneHtml() {
    return exportStandaloneHtml(this.recipe, this.activeShader);
  }

  // ------------------------------------------------------------------ Scene Planning & Seamless Loop Rendering
  loopWindow() {
    if (!this.recipe.loop) return 0;
    const dur = Math.max(1, this.recipe.duration);
    const segLen = dur / Math.max(1, this.scenes.length);
    return Math.min(2.0, segLen * 0.35, dur * 0.25);
  }

  sceneAt(t) {
    const list = this.scenes;
    const dur = Math.max(1, this.recipe.duration);
    const loopX = this.loopWindow();

    // Seamless temporal loop crossfade during [dur - loopX, dur]:
    // Outgoing scene continues at `t`, incoming scene 0 glides in from pre-roll `t - dur` -> `0`,
    // making frame at `t = dur` pixel-identical to frame at `t = 0`!
    if (loopX > 0.01 && t >= dur - loopX) {
      const a = list.length ? list[list.length - 1] : this.activeShader;
      const b = list.length ? list[0] : a;
      const w = Math.max(0, Math.min(1, (t - (dur - loopX)) / loopX));
      return { a, b, mix: w, index: Math.max(0, list.length - 1), looping: true };
    }

    if (!list.length) return { a: this.activeShader, b: null, mix: 0, index: 0, looping: false };
    if (list.length === 1) return { a: list[0], b: null, mix: 0, index: 0, looping: false };

    const segLen = dur / list.length;
    const rawIdx = Math.min(list.length - 1, Math.floor(t / segLen));
    const localT = t - rawIdx * segLen;
    const fadeDur = this.recipe.sceneTransition === "cut" ? 0.0 : Math.min(1.4, segLen * 0.22);

    if (fadeDur > 0 && rawIdx < list.length - 1 && localT > segLen - fadeDur) {
      const w = (localT - (segLen - fadeDur)) / fadeDur;
      return { a: list[rawIdx], b: list[rawIdx + 1], mix: Math.max(0, Math.min(1, w)), index: rawIdx, looping: false };
    }
    return { a: list[rawIdx], b: null, mix: 0, index: rawIdx, looping: false };
  }

  buildUniforms(t, audio) {
    const r = this.recipe;
    return {
      time: t,
      bass: audio.bass,
      mid: audio.mid,
      high: audio.high,
      beat: audio.beat,
      energy: audio.energy,
      beatPhase: audio.beatPhase,
      react: r.reactivity,
      speed: r.speed,
      zoom: r.zoom,
      detail: r.detail,
      hueShift: r.hueShift,
      exposure: r.exposure,
      beatSurge: r.beatSurge,
      bassMorph: r.bassMorph,
      colorPulse: r.colorPulse,
      beatFlash: r.beatFlash,
      particles: r.particlesFx ?? 0.75,
      shockwave: r.shockwaveFx ?? 0.65,
      palA: r.palA,
      palB: r.palB,
      palC: r.palC,
      palD: r.palD,
    };
  }

  renderAt(t, width, height, frameSeed = Math.floor(t * 60), { stereo = null, anaglyph = false, hdrMode = 0, toHdrTarget = false, canvasHdr = false } = {}) {
    const audio = this.analysis ? this.analysis.sampleAt(t) : { bass: 0.3, mid: 0.2, high: 0.2, beat: 0, energy: 0.4, beatPhase: t * 0.4 };
    this.lastAudio = audio;
    const sc = this.sceneAt(t);
    const uniforms = this.buildUniforms(t, audio);
    let uniformsB = null;
    if (sc.looping) {
      // Pre-roll time `t - dur` ends at exact `0.0` at `t = dur`; beatPhase ends at exact `0.0` too!
      const dur = Math.max(1, this.recipe.duration);
      const totalPhase = this.analysis?.beatPhase ? this.analysis.beatPhase[this.analysis.n - 1] || 0 : dur * 0.4;
      uniformsB = this.buildUniforms(t - dur, {
        ...audio,
        beatPhase: audio.beatPhase - totalPhase,
      });
    }
    const r = this.recipe;
    const eyeSep = stereo || anaglyph ? stereoSeparation(r) : 0;
    const effectivePeak = r.hdr === "hlg" && hdrMode === 4 ? 1000 : (r.hdrPeak ?? 1000);
    this.renderer.render({
      width,
      height,
      glslA: sc.a.glsl,
      glslB: sc.b ? sc.b.glsl : null,
      mix: sc.mix,
      uniforms,
      uniformsB,
      stereo,
      anaglyph,
      eyeSep,
      toHdrTarget,
      canvasHdr,
      post: {
        bloom: r.bloom,
        aberration: r.aberration,
        vignette: r.vignette,
        grain: r.grain,
        saturation: r.saturation,
        beatZoom: r.beatZoom ?? 0.25,
        kaleido: r.kaleidoFx ?? 0,
        frameSeed,
        hdrMode,
        hdrPeak: effectivePeak,
        hdrBoost: r.hdrBoost ?? 1.0,
      },
    });
  }

  previewSize() {
    return outputSize(this.recipe, this.previewShort);
  }

  tick() {
    if (this.exporting) return this.player.position();
    this.player.tick();
    const t = this.player.position();
    const playing = this.player.playing;
    if (playing || this.dirty || Math.abs(this.lastT - t) > 1e-4) {
      const r = this.recipe;
      const [w, h] = this.previewSize();
      const stereoOn = r.stereo && r.stereo !== "off";
      const stereo = stereoOn && r.stereoPreview === "layout" ? stereoLayout(r, this.previewShort) : null;
      const anaglyph = stereoOn && r.stereoPreview === "anaglyph";
      const liveHdr = this.isLiveHdrPreview();
      const hdrMode = liveHdr ? 4 : (r.hdr !== "sdr" && r.hdrPreview === "heatmap" ? 3 : 0);
      this.renderAt(t, w, h, Math.floor(t * 60), { stereo, anaglyph, hdrMode, canvasHdr: liveHdr });
      if (liveHdr) {
        const shown = this.hdrDisplay.present(this.canvas);
        this.hdrDisplay.setVisible(shown);
      } else {
        this.hdrDisplay?.setVisible(false);
      }
      this.dirty = false;
      this.lastT = t;

      // Update live FPS counter
      this._fpsFrames++;
      const now = performance.now();
      if (now - this._fpsStamp >= 500) {
        this.fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsStamp));
        this._fpsFrames = 0;
        this._fpsStamp = now;
      }
    }
    return t;
  }

  thumbnailFor(recipe, t = 3.2) {
    const r = normalize(recipe);
    const sh = generateSceneShaders(r)[0];
    const [w, h] = outputSize(r, 144);
    const u = {
      time: t,
      bass: 0.42,
      mid: 0.32,
      high: 0.28,
      beat: 0.25,
      energy: 0.65,
      beatPhase: t * 0.55,
      react: r.reactivity,
      speed: r.speed,
      zoom: r.zoom,
      detail: r.detail,
      hueShift: r.hueShift,
      exposure: r.exposure,
      beatSurge: r.beatSurge,
      bassMorph: r.bassMorph,
      colorPulse: r.colorPulse,
      beatFlash: r.beatFlash,
      particles: r.particlesFx ?? 0.75,
      shockwave: r.shockwaveFx ?? 0.65,
      eye: 0.0,
      aspect: w / Math.max(h, 1),
      palA: r.palA,
      palB: r.palB,
      palC: r.palC,
      palD: r.palD,
    };
    const url = this.renderer.renderThumbnail(sh.glsl, u, w, h);
    this.dirty = true;
    return url;
  }

  async snapshotPng() {
    const r = this.recipe;
    const [w, h] = outputSize(r, r.resolution);
    const stereo = stereoLayout(r, r.resolution);
    const isHdr = r.hdr === "hdr10" || r.hdr === "hlg";
    if (isHdr) {
      const hdrMode = r.hdr === "hlg" ? 2 : 1;
      this.renderAt(this.player.position(), w, h, Math.floor(this.player.position() * 60), {
        stereo,
        hdrMode,
        toHdrTarget: true,
      });
      const { data, width: outW, height: outH } = this.renderer.readHdrFloat();
      this.dirty = true;
      const blob = await encodeHdrPngBlob(data, outW, outH, { mode: r.hdr, peakNits: r.hdrPeak });
      return { url: URL.createObjectURL(blob), revoke: true, isHdr: true, hdrTag: HDR_MODES[r.hdr]?.tag || "HDR10" };
    }
    this.renderAt(this.player.position(), w, h, Math.floor(this.player.position() * 60), { stereo });
    const url = this.canvas.toDataURL("image/png");
    this.dirty = true;
    return { url, revoke: false, isHdr: false, hdrTag: "" };
  }

  // ------------------------------------------------------------------ Blazing-Fast MP4 Export (2D & Stereo 3D, SDR & HDR10/HLG)
  async exportMp4({ onProgress, signal }) {
    const r = this.recipe;
    if (this.audioBusy) {
      await new Promise((res) => this.addEventListener("audio", res, { once: true }));
    }
    const [W, H] = outputSize(r, r.resolution);
    const stereo = stereoLayout(r, r.resolution);
    const FW = stereo ? stereo.outW : W;
    const FH = stereo ? stereo.outH : H;
    const fps = r.fps;
    const total = Math.round(r.duration * fps);
    const isHdr = r.hdr === "hdr10" || r.hdr === "hlg";
    if (isHdr && !this.server?.features?.includes("hdr10")) {
      throw new Error(t("export.hdrServerOld"));
    }
    const hdrTag = isHdr ? `-${HDR_MODES[r.hdr].tag}` : "";
    const name = `seedreal-${r.family}-${r.seed}${stereo ? "-" + stereo.tag : ""}${hdrTag}`;
    const pixfmt = isHdr
      ? "p010le"
      : this.server?.features?.includes("yuv420p") && this.renderer.canPackYuv(FW, FH)
      ? "yuv420p"
      : "rgba";
    const bitrate = r.bitrate > 0 ? Math.round(r.bitrate * 1000) : 0;

    const start = await fetch("/api/export/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        width: FW,
        height: FH,
        fps,
        duration: r.duration,
        name,
        quality: r.quality,
        encoder: r.encoder,
        pixfmt,
        bitrate,
        stereoMode: stereo ? stereo.mode : null,
        hdr: r.hdr,
        hdrCodec: r.hdrCodec,
        hdrPeak: r.hdrPeak,
      }),
    }).then((x) => x.json());

    if (start.error) throw new Error(start.error);
    const id = start.id;
    this.exporting = true;
    this.player.pause();
    const cancel = () => fetch(`/api/export/${id}/cancel`, { method: "POST" }).catch(() => {});
    let stream = null;

    try {
      const wav = this.mix ? encodeWav(this.mix, 24) : new Blob([]);
      await fetch(`/api/export/${id}/audio`, { method: "POST", body: wav });

      const frameBytes = pixfmt === "p010le" ? FW * FH * 3 : pixfmt === "yuv420p" ? (FW * FH * 3) / 2 : FW * FH * 4;
      stream = this.server?.features?.includes("framestream")
        ? await openFrameStream(id, frameBytes).catch(() => null)
        : null;
      const buf = new Uint8Array(frameBytes);
      const t0 = performance.now();
      const hdrMode = r.hdr === "hdr10" ? 1 : r.hdr === "hlg" ? 2 : 0;

      for (let i = 0; i < total; i++) {
        if (signal?.aborted) throw new DOMException(t("studio.aborted"), "AbortError");
        const tSec = i / fps;
        this.renderAt(tSec, W, H, i, { stereo, hdrMode, toHdrTarget: isHdr });
        if (pixfmt === "p010le") this.renderer.readP010(buf, i);
        else if (pixfmt === "yuv420p") this.renderer.readYuv420(buf);
        else this.renderer.readPixels(buf);

        if (stream) {
          await stream.send(buf);
        } else {
          const res = await fetch(`/api/export/${id}/frames?count=1`, { method: "POST", body: buf });
          if (!res.ok) throw new Error((await res.json()).error || t("studio.frameUploadErr"));
        }

        if (i % 3 === 0 || i === total - 1) {
          const elapsed = (performance.now() - t0) / 1000;
          const eta = (elapsed / (i + 1)) * (total - i - 1);
          onProgress?.({ frame: i + 1, total, elapsed, eta, fpsRate: (i + 1) / Math.max(0.05, elapsed) });
          await yieldToUi();
        }
      }

      if (stream) {
        const got = await stream.end();
        if (got !== total) throw new Error(t("studio.frameMismatch", { got, total }));
        stream.close();
        stream = null;
      }

      onProgress?.({ frame: total, total, finishing: true });
      const fin = await fetch(`/api/export/${id}/finish`, { method: "POST" }).then((x) => x.json());
      if (fin.error) throw new Error(fin.error + (fin.detail ? ": " + fin.detail : ""));
      fin.id = id;
      return fin;
    } catch (e) {
      stream?.close();
      await cancel();
      throw e;
    } finally {
      this.exporting = false;
      this.dirty = true;
    }
  }
}
