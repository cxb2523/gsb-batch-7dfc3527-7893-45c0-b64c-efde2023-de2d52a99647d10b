// Seedreal Shader Studio — UI Wiring & Interactive Controls

import { Studio } from "./studio.js";
import { Timeline } from "./ui/timeline.js";
import {
  FAMILY_LIST, DETAIL_TIERS, TIER_LIST, PALETTES, PALETTE_LIST, MUSIC_GENRES, GENRE_LIST,
  SCALES, NOTE_NAMES, ASPECTS, STEREO_MODES, HDR_MODES, HDR_PEAKS, DEFAULTS,
  normalize, generateRecipe, applyPalette, outputSize, stereoLayout, loopBars,
} from "./core/recipe.js";
import {
  getLang, setLang, t,
  trFamilyLabel, trFamilyShort, trFamilyDesc, trTierTitle, trTierDesc,
  trPalette, trGenre, trScale, trAspect, trStereo, trShaderName, trRecipeTitle,
} from "./core/i18n.js";
import { loadCurrent, loadFavorites, saveFavorites, storeAudio, loadAudio } from "./core/storage.js";
import { decodeAudio } from "./audio/analyzer.js";

const $ = (id) => document.getElementById(id);

let studio;
try {
  studio = new Studio($("view"), $("hdrView"));
} catch (e) {
  document.body.innerHTML = `<div style="padding:40px;font:15px system-ui;color:#f0ece4;background:#0b0a09;height:100vh">${e.message}</div>`;
  throw e;
}
window.studio = studio;

// ------------------------------------------------------------------ Helpers
function toast(msg, error = false, ms = 3600) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.toggle("error", error);
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (el.hidden = true), ms);
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

function download(url, name) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function paletteGradient(pal) {
  const stops = [];
  for (let i = 0; i <= 6; i++) {
    const x = i / 6;
    const rgb = [0, 1, 2].map((c) => {
      const v = pal.a[c] + pal.b[c] * Math.cos(6.28318 * (pal.c[c] * x + pal.d[c]));
      return Math.round(Math.max(0, Math.min(1, v)) * 255);
    });
    stops.push(`rgb(${rgb.join(",")})`);
  }
  return `linear-gradient(90deg, ${stops.join(",")})`;
}

// ------------------------------------------------------------------ Live DE / EN Switcher
function applyI18n({ refreshDynamic = true } = {}) {
  const lang = getLang();
  document.documentElement.lang = lang;

  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll("[data-i18n-title]")) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of document.querySelectorAll("[data-i18n-aria]")) {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  }
  for (const b of $("langSeg").querySelectorAll("button")) {
    b.setAttribute("aria-pressed", b.dataset.lang === lang ? "true" : "false");
  }

  fillFamilyFilter();

  if (refreshDynamic) {
    // Update existing gallery thumbnail labels & tooltips without re-rendering WebGL frames
    for (const btn of $("gallery").querySelectorAll(".thumb")) {
      const fam = btn.dataset.family;
      const seed = btn.dataset.seed;
      if (fam) {
        btn.title = `${trFamilyLabel(fam)} (#${seed})`;
        const sp = btn.querySelector("span");
        if (sp) sp.textContent = trFamilyShort(fam);
      }
    }
    syncPanel();
    renderTab();
    renderFavs();
    studio.dirty = true;
  }
}

for (const b of $("langSeg").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    if (b.dataset.lang === getLang()) return;
    setLang(b.dataset.lang);
    applyI18n();
  });
}

// ------------------------------------------------------------------ Inspector Tabs
let currentTab = "shader";
let showMinified = false;

function makeRange(label, min, max, step, getVal, onInput, fmt = (v) => String(v)) {
  const wrap = document.createElement("div");
  wrap.className = "ctl";
  const v0 = getVal();
  wrap.innerHTML = `<div class="ctl-row"><label>${label}</label><span class="val">${fmt(v0)}</span></div><input class="range" type="range" min="${min}" max="${max}" step="${step}" value="${v0}">`;
  const rng = wrap.querySelector(".range");
  const valEl = wrap.querySelector(".val");
  const paint = () => rng.style.setProperty("--p", `${((rng.value - min) / (max - min || 1)) * 100}%`);
  paint();
  rng.addEventListener("input", () => {
    paint();
    const v = Number(rng.value);
    valEl.textContent = fmt(v);
    onInput(v, false);
  });
  rng.addEventListener("change", () => onInput(Number(rng.value), true));
  return wrap;
}

function makeSelect(label, options, value, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "ctl";
  wrap.innerHTML = `<label>${label}</label><div class="select"><select></select></div>`;
  const sel = wrap.querySelector("select");
  sel.innerHTML = options.map(([k, l]) => `<option value="${k}">${l}</option>`).join("");
  sel.value = String(value);
  sel.addEventListener("change", () => onChange(sel.value));
  return wrap;
}

function makeSeg(label, options, value, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "ctl";
  wrap.innerHTML = `<span class="ctl-label">${label}</span><div class="seg"></div>`;
  const seg = wrap.querySelector(".seg");
  for (const [k, l] of options) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = l;
    b.setAttribute("aria-pressed", String(value) === String(k) ? "true" : "false");
    b.addEventListener("click", () => onChange(k));
    seg.appendChild(b);
  }
  return wrap;
}

function makeToggle(label, value, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "ctl";
  wrap.innerHTML = `<div class="toggle"><label>${label}</label><button type="button" class="switch" role="switch" aria-checked="${value ? "true" : "false"}"></button></div>`;
  const sw = wrap.querySelector(".switch");
  sw.addEventListener("click", () => onChange(!value));
  return wrap;
}

function makeGroup(title) {
  const g = document.createElement("section");
  g.className = "group";
  g.innerHTML = `<h3 class="label">${title}</h3>`;
  return g;
}

function renderTab(tab = currentTab) {
  currentTab = tab;
  for (const b of $("tabs").querySelectorAll("button")) {
    b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false");
  }
  const body = $("tabBody");
  body.innerHTML = "";
  const r = studio.recipe;
  const ti = DETAIL_TIERS[r.tier] || DETAIL_TIERS["16k"];

  if (tab === "shader") {
    const g1 = makeGroup(t("shader.g1"));
    g1.appendChild(
      makeSeg(
        t("shader.tier"),
        TIER_LIST.map((tierId) => [tierId, DETAIL_TIERS[tierId].label]),
        r.tier,
        (v) => { studio.update({ tier: v, customGlsl: null }, { record: true, reason: "family" }); renderTab(); }
      )
    );
    const tierDesc = document.createElement("p");
    tierDesc.className = "hint";
    tierDesc.textContent = trTierDesc(r.tier);
    g1.appendChild(tierDesc);

    g1.appendChild(
      makeSelect(
        t("shader.family"),
        FAMILY_LIST.map((id) => [id, trFamilyLabel(id)]),
        r.family,
        (v) => studio.update({ family: v, customGlsl: null }, { record: true, reason: "family" })
      )
    );
    const desc = document.createElement("p");
    desc.className = "hint";
    desc.textContent = trFamilyDesc(r.family);
    g1.appendChild(desc);

    g1.appendChild(
      makeSeg(
        t("shader.scenes"),
        [[1, "1"], [2, "2"], [3, "3"], [4, "4"]],
        r.sceneCount,
        (v) => { studio.update({ sceneCount: Number(v), customGlsl: null }, { record: true }); renderTab(); }
      )
    );
    if (r.sceneCount > 1) {
      g1.appendChild(
        makeSeg(
          t("shader.transition"),
          [["crossfade", t("shader.trans.crossfade")], ["cut", t("shader.trans.cut")]],
          r.sceneTransition,
          (v) => { studio.update({ sceneTransition: v }, { record: true }); renderTab(); }
        )
      );
    }
    g1.appendChild(makeRange(t("shader.speed"), 0.2, 2.2, 0.05, () => r.speed, (v, rec) => studio.update({ speed: v }, { record: rec }), (v) => `${v.toFixed(2)}×`));
    g1.appendChild(makeRange(t("shader.zoom"), 0.55, 1.85, 0.02, () => r.zoom, (v, rec) => studio.update({ zoom: v }, { record: rec }), (v) => `${v.toFixed(2)}×`));
    body.appendChild(g1);

    const g2 = makeGroup(t("shader.g2"));
    const palGrid = document.createElement("div");
    palGrid.className = "pal-grid";
    for (const id of PALETTE_LIST) {
      const p = PALETTES[id];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pal-btn";
      btn.setAttribute("aria-pressed", r.palette === id ? "true" : "false");
      btn.innerHTML = `<div class="pal-bar" style="background:${paletteGradient(p)}"></div><span class="pal-name">${trPalette(id)}</span>`;
      btn.addEventListener("click", () => {
        const next = applyPalette(structuredClone(studio.recipe), id);
        next.hueShift = 0;
        studio.setRecipe(next, { record: true });
        renderTab();
      });
      palGrid.appendChild(btn);
    }
    g2.appendChild(palGrid);
    g2.appendChild(makeRange(t("shader.hue"), 0, 1, 0.01, () => r.hueShift, (v, rec) => studio.update({ hueShift: v }, { record: rec }), (v) => `${Math.round(v * 360)}°`));
    g2.appendChild(makeRange(t("shader.saturation"), 0.4, 1.8, 0.02, () => r.saturation, (v, rec) => studio.update({ saturation: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g2.appendChild(makeRange(t("shader.exposure"), 0.5, 1.8, 0.02, () => r.exposure, (v, rec) => studio.update({ exposure: v }, { record: rec }), (v) => `${v.toFixed(2)}`));
    body.appendChild(g2);

    const g3 = makeGroup(t("shader.g3"));
    g3.appendChild(makeRange(t("shader.bloom"), 0, 0.9, 0.02, () => r.bloom, (v, rec) => studio.update({ bloom: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g3.appendChild(makeRange(t("shader.aberration"), 0, 0.8, 0.02, () => r.aberration, (v, rec) => studio.update({ aberration: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g3.appendChild(makeRange(t("shader.vignette"), 0, 0.75, 0.02, () => r.vignette, (v, rec) => studio.update({ vignette: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g3.appendChild(makeRange(t("shader.grain"), 0, 0.3, 0.01, () => r.grain, (v, rec) => studio.update({ grain: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    body.appendChild(g3);
  } else if (tab === "react") {
    const g1 = makeGroup(t("react.g1"));
    const intro = document.createElement("p");
    intro.className = "hint";
    intro.textContent = t("react.intro");
    g1.appendChild(intro);
    g1.appendChild(makeRange(t("react.overall"), 0, 1.5, 0.05, () => r.reactivity, (v, rec) => studio.update({ reactivity: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g1.appendChild(makeRange(t("react.beatSurge"), 0, 1.4, 0.05, () => r.beatSurge, (v, rec) => studio.update({ beatSurge: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g1.appendChild(makeRange(t("react.bassMorph"), 0, 1.4, 0.05, () => r.bassMorph, (v, rec) => studio.update({ bassMorph: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g1.appendChild(makeRange(t("react.colorPulse"), 0, 1.4, 0.05, () => r.colorPulse, (v, rec) => studio.update({ colorPulse: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    g1.appendChild(makeRange(t("react.beatFlash"), 0, 1.2, 0.05, () => r.beatFlash, (v, rec) => studio.update({ beatFlash: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    body.appendChild(g1);

    const gFx = makeGroup(t("react.gFx"));
    const is1k = r.tier === "1k";
    gFx.appendChild(makeRange(t("react.particles"), 0, 1.5, 0.05, () => r.particlesFx, (v, rec) => studio.update({ particlesFx: v }, { record: rec }), (v) => (is1k ? t("react.offIn1k") : `${Math.round(v * 100)}%`)));
    gFx.appendChild(makeRange(t("react.shockwave"), 0, 1.5, 0.05, () => r.shockwaveFx, (v, rec) => studio.update({ shockwaveFx: v }, { record: rec }), (v) => (is1k ? t("react.offIn1k") : `${Math.round(v * 100)}%`)));
    gFx.appendChild(makeRange(t("react.beatZoom"), 0, 1.0, 0.04, () => r.beatZoom, (v, rec) => studio.update({ beatZoom: v }, { record: rec }), (v) => `${Math.round(v * 100)}%`));
    gFx.appendChild(
      makeSeg(
        t("react.kaleido"),
        [[0, t("react.off")], [4, "4×"], [6, "6×"], [8, "8×"], [12, "12×"]],
        r.kaleidoFx,
        (v) => { studio.update({ kaleidoFx: Number(v) }, { record: true }); renderTab(); }
      )
    );
    body.appendChild(gFx);

    const g2 = makeGroup(t("react.g2"));
    g2.appendChild(makeRange(t("react.sensitivity"), 0.5, 1.8, 0.05, () => r.beatSensitivity, (v, rec) => { if (rec) studio.update({ beatSensitivity: v }, { record: true }); }, (v) => `${v.toFixed(2)}×`));
    const an = studio.analysis;
    const stats = document.createElement("dl");
    stats.className = "kv";
    stats.innerHTML = `<dt>${t("react.detectedBpm")}</dt><dd>${an?.bpm || r.bpm} BPM</dd><dt>${t("react.detectedBeats")}</dt><dd>${t("react.hits", { n: an?.beats?.length || 0 })}</dd><dt>${t("react.analysisRate")}</dt><dd>${t("react.analysisVal")}</dd>`;
    g2.appendChild(stats);
    body.appendChild(g2);
  } else if (tab === "music") {
    const gSrc = makeGroup(t("music.gSrc"));
    gSrc.appendChild(
      makeSeg(
        t("music.mode"),
        [["synth", t("music.mode.synth")], ["file", t("music.mode.file")], ["silent", t("music.mode.silent")]],
        r.audioSource,
        (v) => { studio.update({ audioSource: v }, { record: true }); renderTab(); }
      )
    );
    body.appendChild(gSrc);

    if (r.audioSource === "file") {
      const gFile = makeGroup(t("music.gFile"));
      const dz = document.createElement("div");
      dz.className = `dropzone ${studio.decoded ? "has" : ""}`;
      const info = studio.decoded
        ? `<strong>${r.audioName || t("music.loaded")}</strong><div class="badge-row"><span class="badge">${studio.decoded.duration.toFixed(1)} s</span><span class="badge">${t("music.bpmDetected", { bpm: studio.analysis?.bpm || "?" })}</span><span class="badge">${studio.analysis?.beats?.length || 0} ${t("common.beats")}</span></div>`
        : `<span>${t("music.dropPrompt")}</span>`;
      dz.innerHTML = `${info}<div class="inline-actions"><button class="btn primary tiny" type="button" id="btnPickAudio"><svg><use href="#i-upload"/></svg><span>${t("music.pick")}</span></button>${studio.decoded ? `<button class="btn secondary tiny" type="button" id="btnFullSongLen">${t("music.fullLen", { time: fmtTime(Math.min(300, studio.decoded.duration)) })}</button>` : ""}</div><input type="file" id="fileAudioTab" accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a" hidden>`;
      dz.querySelector("#btnPickAudio").addEventListener("click", () => dz.querySelector("#fileAudioTab").click());
      dz.querySelector("#fileAudioTab").addEventListener("change", (e) => e.target.files[0] && importAudio(e.target.files[0]));
      dz.querySelector("#btnFullSongLen")?.addEventListener("click", () => {
        const d = Math.min(300, Math.max(4, Math.floor(studio.decoded.duration)));
        studio.update({ audioOffset: 0, duration: d }, { record: true });
        renderTab();
        toast(t("music.lenSet", { time: fmtTime(d) }));
      });
      gFile.appendChild(dz);

      if (studio.decoded) {
        const maxOff = Math.max(0, Math.floor(studio.decoded.duration - 4));
        gFile.appendChild(makeRange(t("music.offset"), 0, maxOff, 0.5, () => r.audioOffset, (v, rec) => { if (rec) studio.update({ audioOffset: v }, { record: true }); }, (v) => fmtTime(v)));
      }
      gFile.appendChild(makeRange(t("music.duration"), 4, 300, 1, () => r.duration, (v, rec) => { if (rec) studio.update({ duration: v }, { record: true }); }, (v) => `${Math.round(v)} s`));
      gFile.appendChild(makeRange(t("music.volume"), 0, 1, 0.02, () => r.levels.master, (v, rec) => { if (rec) studio.update({ levels: { master: v } }, { record: true }); }, (v) => `${Math.round(v * 100)}%`));
      body.appendChild(gFile);
    } else if (r.audioSource === "synth") {
      const gGen = makeGroup(t("music.gGen"));
      gGen.appendChild(
        makeSelect(
          t("music.genre"),
          GENRE_LIST.map((k) => [k, trGenre(k)]),
          r.musicGenre,
          (v) => {
            const g = MUSIC_GENRES[v];
            studio.update({ musicGenre: v, bpm: g.defaultBpm, energy: g.energy }, { record: true });
            renderTab();
          }
        )
      );
      gGen.appendChild(makeRange(t("music.bpm"), 65, 185, 1, () => r.bpm, (v, rec) => { if (rec) studio.update({ bpm: v }, { record: true }); }, (v) => `${v} BPM`));
      gGen.appendChild(makeSelect(t("music.key"), NOTE_NAMES.map((n, i) => [i, n]), r.key, (v) => studio.update({ key: Number(v) }, { record: true })));
      gGen.appendChild(makeSelect(t("music.scale"), Object.keys(SCALES).map((k) => [k, trScale(k)]), r.scale, (v) => studio.update({ scale: v }, { record: true })));
      gGen.appendChild(makeRange(t("music.energy"), 0.2, 1.0, 0.05, () => r.energy, (v, rec) => { if (rec) studio.update({ energy: v }, { record: true }); }, (v) => `${Math.round(v * 100)}%`));
      gGen.appendChild(makeRange(t("music.duration"), 6, 120, 1, () => r.duration, (v, rec) => { if (rec) { studio.update({ duration: v }, { record: true }); renderTab(); } }, (v) => (r.loop ? t("music.bars", { sec: v.toFixed(1), bars: loopBars({ ...r, duration: v }) }) : `${Math.round(v)} s`)));
      gGen.appendChild(makeToggle(t("music.loop"), r.loop, (v) => { studio.update({ loop: v }, { record: true }); renderTab(); }));

      const acts = document.createElement("div");
      acts.className = "inline-actions";
      acts.innerHTML = `<button class="btn secondary" type="button" id="btnMusicRoll"><svg><use href="#i-note"/></svg><span>${t("music.roll")}</span></button>`;
      acts.querySelector("#btnMusicRoll").addEventListener("click", () => studio.newMusicOnly());
      gGen.appendChild(acts);
      body.appendChild(gGen);

      const gMix = makeGroup(t("music.mixer"));
      const mixer = document.createElement("div");
      mixer.className = "mixer";
      const chans = [["drums", "Drums"], ["bass", "Bass"], ["synth", "Synth"], ["pad", "Pad"], ["master", "Master"]];
      for (const [k, l] of chans) {
        const f = document.createElement("div");
        f.className = "fader";
        const v0 = r.levels[k] ?? 0.85;
        f.innerHTML = `<span class="fv">${Math.round(v0 * 100)}</span><input type="range" min="0" max="1" step="0.02" value="${v0}"><span class="fl">${l}</span>`;
        const inp = f.querySelector("input");
        const fv = f.querySelector(".fv");
        inp.addEventListener("input", () => (fv.textContent = Math.round(inp.value * 100)));
        inp.addEventListener("change", () => studio.update({ levels: { [k]: Number(inp.value) } }, { record: true }));
        mixer.appendChild(f);
      }
      gMix.appendChild(mixer);
      body.appendChild(gMix);
    } else {
      const gSil = makeGroup(t("music.gSilent"));
      gSil.appendChild(makeRange(t("music.virtualBpm"), 65, 180, 1, () => r.bpm, (v, rec) => { if (rec) studio.update({ bpm: v }, { record: true }); }, (v) => `${v} BPM`));
      gSil.appendChild(makeRange(t("music.duration"), 4, 180, 1, () => r.duration, (v, rec) => { if (rec) studio.update({ duration: v }, { record: true }); }, (v) => `${Math.round(v)} s`));
      body.appendChild(gSil);
    }
  } else if (tab === "code") {
    const sh = studio.activeShader;
    const gCode = makeGroup(t("code.g1", { bytes: sh.bytes }));
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = t("code.hint");
    gCode.appendChild(hint);

    const bar = document.createElement("div");
    bar.className = "inline-actions";
    bar.innerHTML = `
      <button class="btn primary tiny" type="button" id="btnApplyGlsl">${t("code.apply")}</button>
      <button class="btn secondary tiny" type="button" id="btnToggleMin">${showMinified ? t("code.readable") : t("code.minified", { tier: ti.label })}</button>
      <button class="btn secondary tiny" type="button" id="btnCopyGlsl"><svg><use href="#i-copy"/></svg><span>${t("code.copy")}</span></button>
      <button class="btn secondary tiny" type="button" id="btnResetGlsl" ${r.customGlsl ? "" : "disabled"}>${t("code.reset")}</button>
    `;
    gCode.appendChild(bar);

    const ta = document.createElement("textarea");
    ta.className = "code-area";
    ta.spellcheck = false;
    ta.value = showMinified ? sh.minified : sh.glsl;
    ta.readOnly = showMinified;
    gCode.appendChild(ta);

    const status = document.createElement("div");
    status.className = `code-status ${studio.compileError ? "err" : "ok"}`;
    status.textContent = studio.compileError
      ? t("code.errPrefix", { err: studio.compileError })
      : t("code.compiled", { ms: studio.compileMs.toFixed(1), name: trShaderName(sh) });
    gCode.appendChild(status);

    const applyCode = () => {
      if (showMinified) return;
      const res = studio.applyCustomGlsl(ta.value);
      if (res.ok) {
        status.className = "code-status ok";
        status.textContent = t("code.compiledLive", { ms: res.compileMs.toFixed(1) });
        toast(t("code.toastApplied"));
      } else {
        status.className = "code-status err";
        status.textContent = t("code.errPrefix", { err: res.error });
      }
    };
    bar.querySelector("#btnApplyGlsl").addEventListener("click", applyCode);
    bar.querySelector("#btnToggleMin").addEventListener("click", () => {
      showMinified = !showMinified;
      renderTab("code");
    });
    bar.querySelector("#btnCopyGlsl").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(ta.value);
        toast(t("code.toastCopied"));
      } catch {
        toast(t("code.toastCopyErr"), true);
      }
    });
    bar.querySelector("#btnResetGlsl").addEventListener("click", () => {
      studio.update({ customGlsl: null }, { record: true });
      renderTab("code");
      toast(t("code.toastReset"));
    });
    ta.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        applyCode();
      }
    });

    const gHtml = makeGroup(t("code.gHtml", { tier: ti.label }));
    const htmlBtn = document.createElement("button");
    htmlBtn.className = "btn secondary wide";
    htmlBtn.type = "button";
    htmlBtn.innerHTML = `<svg><use href="#i-download"/></svg><span>${t("code.saveHtml", { tier: ti.label })}</span>`;
    htmlBtn.addEventListener("click", downloadStandaloneHtml);
    gHtml.appendChild(htmlBtn);
    body.appendChild(gCode);
    body.appendChild(gHtml);
  } else if (tab === "export") {
    const g1 = makeGroup(t("export.g1"));
    g1.appendChild(
      makeSelect(
        t("export.aspect"),
        Object.keys(ASPECTS).map((k) => [k, trAspect(k)]),
        r.aspect,
        (v) => { studio.update({ aspect: v }, { record: true }); renderTab(); }
      )
    );
    g1.appendChild(
      makeSeg(
        t("export.resolution"),
        [[720, "720p"], [1080, "1080p"], [1440, "1440p"], [2160, "4K"]],
        r.resolution,
        (v) => { studio.update({ resolution: Number(v) }, { record: true }); renderTab(); }
      )
    );
    g1.appendChild(
      makeSeg(
        t("export.fps"),
        [[24, "24"], [30, "30"], [60, "60 FPS"]],
        r.fps,
        (v) => { studio.update({ fps: Number(v) }, { record: true }); renderTab(); }
      )
    );
    g1.appendChild(
      makeSeg(
        t("export.quality"),
        [["low", t("export.q.low")], ["medium", t("export.q.medium")], ["high", t("export.q.high")]],
        r.quality,
        (v) => { studio.update({ quality: v }, { record: true }); renderTab(); }
      )
    );
    const isHdr = r.hdr === "hdr10" || r.hdr === "hlg";
    const cpuLabel = isHdr ? (r.hdrCodec === "av1" ? "AV1 CPU" : "x265 CPU") : "x264 CPU";
    g1.appendChild(
      makeSeg(
        t("export.encoder"),
        [["auto", t("export.enc.auto")], ["nvenc", t("export.enc.nvenc")], ["x264", cpuLabel]],
        r.encoder,
        (v) => { studio.update({ encoder: v }, { record: true }); renderTab(); }
      )
    );
    const st = stereoLayout(r, r.resolution);
    const [w, h] = st ? [st.outW, st.outH] : outputSize(r, r.resolution);
    const tags = [
      st ? st.tag : "",
      isHdr ? `${HDR_MODES[r.hdr].tag} · ${r.hdrCodec.toUpperCase()}` : "",
    ].filter(Boolean);
    const info = document.createElement("p");
    info.className = "hint mono";
    info.textContent = t("export.output", {
      w,
      h,
      tag: tags.length ? ` (${tags.join(" · ")})` : "",
      fps: r.fps,
      frames: Math.round(r.duration * r.fps),
    });
    g1.appendChild(info);
    body.appendChild(g1);

    const gHdr = makeGroup(t("export.gHdr"));
    const disp = studio.hdrDisplayStatus();
    gHdr.appendChild(
      makeSeg(
        t("export.hdrMode"),
        [["sdr", t("export.hdr.sdr")], ["hdr10", t("export.hdr.hdr10")], ["hlg", t("export.hdr.hlg")]],
        r.hdr,
        (v) => {
          const patch = { hdr: v };
          if (r.hdr === "sdr" && v !== "sdr" && disp.displayHdr && disp.liveReady && r.hdrPreview === "sdr") {
            patch.hdrPreview = "hdr";
          }
          studio.update(patch, { record: true });
          renderTab();
        }
      )
    );
    if (isHdr) {
      gHdr.appendChild(
        makeSeg(
          t("export.hdrCodec"),
          [["hevc", "HEVC / H.265"], ["av1", "AV1 10-Bit"]],
          r.hdrCodec,
          (v) => { studio.update({ hdrCodec: v }, { record: true }); renderTab(); }
        )
      );
      if (r.hdr === "hdr10") {
        gHdr.appendChild(
          makeSeg(
            t("export.hdrPeak"),
            HDR_PEAKS.map((n) => [n, `${n}`]),
            r.hdrPeak,
            (v) => { studio.update({ hdrPeak: Number(v) }, { record: true }); renderTab(); }
          )
        );
      }
      gHdr.appendChild(
        makeRange(
          t("export.hdrBoost"),
          0.5, 1.6, 0.05,
          () => r.hdrBoost,
          (v, rec) => studio.update({ hdrBoost: v }, { record: rec }),
          (v) => `${Math.round(v * 100)}%`
        )
      );
      gHdr.appendChild(
        makeSeg(
          t("export.hdrPreview"),
          [["sdr", t("export.hdrPrev.sdr")], ["hdr", t("export.hdrPrev.hdr")], ["heatmap", t("export.hdrPrev.heatmap")]],
          r.hdrPreview,
          (v) => { studio.update({ hdrPreview: v }, { record: true }); renderTab(); }
        )
      );
      if (r.hdrPreview === "heatmap") {
        const leg = document.createElement("p");
        leg.className = "hint";
        leg.textContent = t("export.hdrHeatmapLegend");
        gHdr.appendChild(leg);
      } else if (r.hdrPreview === "hdr" && !disp.liveReady) {
        const warnLive = document.createElement("p");
        warnLive.className = "hint";
        warnLive.style.color = "var(--brass)";
        warnLive.textContent = t("export.hdrLiveUnsupported");
        gHdr.appendChild(warnLive);
      } else {
        const dispHint = document.createElement("p");
        dispHint.className = "hint";
        if (disp.displayHdr && disp.liveReady) {
          dispHint.style.color = "var(--ok)";
          dispHint.textContent = t("export.hdrDisplayYes");
        } else {
          dispHint.textContent = t("export.hdrDisplayNo");
        }
        gHdr.appendChild(dispHint);
      }
      const hdrNote = document.createElement("p");
      hdrNote.className = "hint";
      hdrNote.textContent = r.hdr === "hdr10" ? t("export.hdrNoteHdr10", { peak: r.hdrPeak }) : t("export.hdrNoteHlg");
      gHdr.appendChild(hdrNote);
      if (!studio.renderer.useFloat) {
        const warn = document.createElement("p");
        warn.className = "hint";
        warn.style.color = "var(--err)";
        warn.textContent = t("export.hdrNoFloat");
        gHdr.appendChild(warn);
      }
      const encs = studio.server?.encoders;
      const serverHasHdr = !!studio.server?.features?.includes("hdr10");
      const hasCodec = r.hdrCodec === "av1" ? (encs?.av1Nvenc || encs?.svtav1) : (encs?.hevcNvenc || encs?.x265);
      if (studio.server?.ffmpeg && !serverHasHdr) {
        const warn = document.createElement("p");
        warn.className = "hint";
        warn.style.color = "var(--brass)";
        warn.textContent = t("export.hdrServerOld");
        gHdr.appendChild(warn);
      } else if (studio.server?.ffmpeg && encs && !hasCodec) {
        const warn = document.createElement("p");
        warn.className = "hint";
        warn.style.color = "var(--err)";
        warn.textContent = t("export.hdrNoEncoder");
        gHdr.appendChild(warn);
      }
    } else {
      const hdrNote = document.createElement("p");
      hdrNote.className = "hint";
      hdrNote.textContent = t("export.hdrNoteOff");
      gHdr.appendChild(hdrNote);
    }
    body.appendChild(gHdr);

    const gStereo = makeGroup(t("export.gStereo"));
    gStereo.appendChild(
      makeSelect(
        t("export.stereo"),
        Object.keys(STEREO_MODES).map((k) => [k, trStereo(k)]),
        r.stereo,
        (v) => { studio.update({ stereo: v }, { record: true }); renderTab(); }
      )
    );
    if (st) {
      gStereo.appendChild(
        makeRange(
          t("export.stereoDepth"),
          0, 1, 0.02,
          () => r.stereoDepth,
          (v, rec) => studio.update({ stereoDepth: v }, { record: rec }),
          (v) => `${Math.round(v * 100)}%`
        )
      );
      gStereo.appendChild(
        makeSeg(
          t("export.stereoPreview"),
          [["2d", t("export.prev.2d")], ["layout", t("export.prev.layout")], ["anaglyph", t("export.prev.anaglyph")]],
          r.stereoPreview,
          (v) => { studio.update({ stereoPreview: v }, { record: true }); renderTab(); }
        )
      );
      const stNote = document.createElement("p");
      stNote.className = "hint";
      const order = st.mode === "sbs" ? t("export.order.sbs") : t("export.order.tb");
      const fb = st.fellBack ? t("export.stereoFallback") : "";
      stNote.textContent = t("export.stereoNoteOn", { w: st.outW, h: st.outH, tag: st.tag, order, fb });
      gStereo.appendChild(stNote);
    } else {
      const stNote = document.createElement("p");
      stNote.className = "hint";
      stNote.textContent = t("export.stereoNoteOff");
      gStereo.appendChild(stNote);
    }
    body.appendChild(gStereo);

    const g2 = makeGroup(t("export.g2"));
    const acts = document.createElement("div");
    acts.className = "inline-actions";
    acts.innerHTML = `
      <button class="btn primary" type="button" data-a="mp4"><svg><use href="#i-film"/></svg><span>${t("top.export")}</span></button>
      <button class="btn secondary" type="button" data-a="wav"><svg><use href="#i-wave"/></svg><span>WAV</span></button>
      <button class="btn secondary" type="button" data-a="png"><svg><use href="#i-image"/></svg><span>PNG</span></button>
      <button class="btn secondary" type="button" data-a="html"><svg><use href="#i-code"/></svg><span>${ti.label} HTML</span></button>
    `;
    acts.querySelector('[data-a="mp4"]').addEventListener("click", openExport);
    acts.querySelector('[data-a="wav"]').addEventListener("click", downloadWav);
    acts.querySelector('[data-a="png"]').addEventListener("click", savePng);
    acts.querySelector('[data-a="html"]').addEventListener("click", downloadStandaloneHtml);
    g2.appendChild(acts);

    const s = studio.server;
    const hdrEncs = [
      s?.encoders?.hevcNvenc && "HEVC-GPU",
      !s?.encoders?.hevcNvenc && s?.encoders?.x265 && "x265",
      s?.encoders?.av1Nvenc && "AV1-GPU",
      !s?.encoders?.av1Nvenc && s?.encoders?.svtav1 && "AV1-CPU",
    ].filter(Boolean);
    const ffText = !s?.ffmpeg
      ? t("export.ffmpegMissing")
      : `${s.encoders?.nvenc ? t("export.ffmpegReadyBoth") : t("export.ffmpegReadyCpu")}${hdrEncs.length ? ` · HDR: ${hdrEncs.join("/")}` : ""}`;
    const dispText = disp.displayHdr
      ? (disp.liveReady ? t("export.displayHdrReady") : t("export.displayHdrOnly"))
      : t("export.displaySdr");
    const kv = document.createElement("dl");
    kv.className = "kv";
    kv.innerHTML = `
      <dt>${t("export.localServer")}</dt><dd>${s ? t("export.active") : t("export.unreachable")}</dd>
      <dt>FFmpeg</dt><dd>${ffText}</dd>
      <dt>${t("export.displayLabel")}</dt><dd>${dispText}</dd>
      <dt>GPU</dt><dd title="${studio.renderer.device}">${String(studio.renderer.device).replace(/ANGLE \(|\)$/g, "").slice(0, 32)}</dd>
    `;
    g2.appendChild(kv);
    body.appendChild(g2);
  }
}

// ------------------------------------------------------------------ Left Generator Panel
function fillFamilyFilter() {
  const sel = $("familyFilter");
  const cur = studio?.recipe?.familyFilter || sel.value || "any";
  sel.innerHTML = `<option value="any">${t("gen.allFamilies", { count: FAMILY_LIST.length })}</option>` +
    FAMILY_LIST.map((id) => `<option value="${id}">${trFamilyLabel(id)}</option>`).join("");
  sel.value = cur;
}

function syncPanel() {
  const r = studio.recipe;
  const sh = studio.activeShader;
  const shName = trShaderName(sh);
  const ti = DETAIL_TIERS[r.tier] || DETAIL_TIERS["16k"];
  $("seedInput").value = r.seed;
  $("familyFilter").value = r.familyFilter;
  $("btnPrev").disabled = !studio.history.length;
  $("btnNext").disabled = !studio.future.length;
  $("tierTag").textContent = trTierTitle(r.tier);
  $("tierHint").textContent = trTierDesc(r.tier);
  $("btnHtmlLabel").textContent = `${ti.label} HTML`;
  for (const b of $("tierSeg").querySelectorAll("button")) {
    b.setAttribute("aria-pressed", b.dataset.tier === r.tier ? "true" : "false");
  }
  for (const c of $("keeps").querySelectorAll(".chip")) {
    c.setAttribute("aria-pressed", r.locks[c.dataset.lock] ? "true" : "false");
  }
  const musicLabel =
    r.audioSource === "file"
      ? `${r.audioName || t("common.ownSong")} (${studio.analysis?.bpm || "?"} BPM)`
      : r.audioSource === "synth"
      ? `${trGenre(r.musicGenre)} · ${r.bpm} BPM`
      : t("common.silent");
  $("clipTitle").innerHTML = `<b>${ti.label} · ${shName}</b> · ${sh.bytes} B GLSL · ${musicLabel} · Seed #${r.seed}`;
  $("hudShader").textContent = `${ti.label} · ${r.sceneCount > 1 ? `${shName} (+${r.sceneCount - 1})` : shName}`;
  $("hudBytes").textContent = `${sh.bytes} B GLSL`;
  const hudHdr = $("hudHdr");
  if (hudHdr) {
    const isHdr = r.hdr === "hdr10" || r.hdr === "hlg";
    hudHdr.hidden = !isHdr;
    if (isHdr) {
      const live = studio.isLiveHdrPreview();
      const base = r.hdr === "hdr10" ? `HDR10 · ${r.hdrPeak} nits` : "HLG 10-bit";
      const tag = live ? "LIVE HDR" : r.hdrPreview === "heatmap" ? "HEATMAP" : "SDR";
      hudHdr.textContent = `${base} · ${tag}`;
      hudHdr.classList.toggle("live", live);
      hudHdr.title = t("hud.hdrToggleTitle");
    }
  }
  $("timeTotal").textContent = fmtTime(r.duration);
}

$("btnNewClip").addEventListener("click", () => studio.newClip());
$("btnNewShader").addEventListener("click", () => studio.newShaderOnly());
$("btnMutate").addEventListener("click", () => studio.mutateShader());
$("btnNewMusic").addEventListener("click", () => studio.newMusicOnly());
$("btnPrev").addEventListener("click", () => studio.previous());
$("btnNext").addEventListener("click", () => studio.next());
$("btnApplySeed").addEventListener("click", () => studio.generate(Number($("seedInput").value)));
$("btnRandomSeed").addEventListener("click", () => studio.newClip());
$("seedInput").addEventListener("keydown", (e) => e.key === "Enter" && studio.generate(Number($("seedInput").value)));
$("familyFilter").addEventListener("change", (e) => {
  studio.update({ familyFilter: e.target.value });
  refreshGallery();
});

for (const b of $("tierSeg").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    studio.update({ tier: b.dataset.tier, customGlsl: null }, { record: true, reason: "family" });
    refreshGallery();
  });
}

for (const c of $("keeps").querySelectorAll(".chip")) {
  c.addEventListener("click", () => {
    studio.update({ locks: { [c.dataset.lock]: !studio.recipe.locks[c.dataset.lock] } });
  });
}

$("btnUploadQuick").addEventListener("click", () => $("fileAudioQuick").click());
$("fileAudioQuick").addEventListener("change", (e) => {
  if (e.target.files[0]) importAudio(e.target.files[0]);
  e.target.value = "";
});

// Instant 9-Thumbnail Random Shader Gallery (renders in < 100 ms total!)
let galleryToken = 0;
async function refreshGallery() {
  const token = ++galleryToken;
  const box = $("gallery");
  box.innerHTML = "";
  const base = studio.recipe;
  const keepAudio = base.audioSource === "file";
  for (let i = 0; i < 9; i++) {
    if (token !== galleryToken) return;
    if (studio.exporting) return;
    const seed = ((Math.random() * 2147483000) | 0) || 1;
    const cand = generateRecipe(seed, base, { keepAudio });
    let url;
    try {
      url = studio.thumbnailFor(cand, 3.0 + (i % 4) * 1.1);
    } catch (err) {
      // A single thumbnail must never abort the batch or corrupt the shared
      // render chain (thumbnail rendering is fully isolated now, but a shader
      // compile failure still has to be contained).
      console.error("Gallery thumbnail failed", cand.family, seed, err);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "thumb";
    btn.dataset.family = cand.family;
    btn.dataset.seed = String(seed);
    btn.title = `${trFamilyLabel(cand.family)} (#${seed})`;
    btn.innerHTML = `<img alt="" src="${url}"><span>${trFamilyShort(cand.family)}</span>`;
    btn.addEventListener("click", () => {
      // Preserve uploaded audio when picking from gallery
      const chosen = structuredClone(cand);
      if (studio.recipe.audioSource === "file") {
        chosen.audioSource = "file";
        chosen.audioName = studio.recipe.audioName;
        chosen.audioOffset = studio.recipe.audioOffset;
        chosen.duration = studio.recipe.duration;
      }
      studio.setRecipe(chosen, { record: true, reason: "gallery" });
    });
    box.appendChild(btn);
    if (i % 3 === 2) await new Promise((res) => setTimeout(res, 10));
  }
}
$("btnRefreshGallery").addEventListener("click", refreshGallery);

// Favorites
function renderFavs() {
  const favs = loadFavorites();
  const box = $("favs");
  box.innerHTML = favs.length ? "" : `<p class="hint">${t("gen.favEmpty")}</p>`;
  favs.forEach((f, idx) => {
    const el = document.createElement("div");
    el.className = "fav";
    el.title = f.recipe ? trRecipeTitle(f.recipe) : f.title;
    el.innerHTML = `<img alt="" src="${f.thumb}"><button class="del" title="${t("gen.favRemove")}"><svg><use href="#i-x"/></svg></button>`;
    el.addEventListener("click", (e) => {
      if (e.target.closest(".del")) {
        const list = loadFavorites();
        list.splice(idx, 1);
        saveFavorites(list);
        renderFavs();
        return;
      }
      studio.setRecipe(f.recipe, { record: true, reason: "favorite" });
    });
    box.appendChild(el);
  });
}

$("btnFav").addEventListener("click", () => {
  const r = structuredClone(studio.recipe);
  let thumb;
  try {
    thumb = studio.thumbnailFor(r, studio.player.position() || 3.0);
  } catch (e) {
    console.error("Favorite thumbnail failed", e);
    toast(t("toast.thumbErr", { msg: e.message }), true);
    return;
  }
  const list = loadFavorites();
  list.unshift({ title: trRecipeTitle(r), recipe: r, thumb, saved: Date.now() });
  saveFavorites(list);
  renderFavs();
  toast(t("toast.favSaved"));
});

// ------------------------------------------------------------------ Transport & Downloads
function togglePlay() {
  if (studio.player.playing) studio.player.pause();
  else studio.player.play();
  syncTransport();
}

function syncTransport() {
  $("btnPlay").innerHTML = `<svg><use href="#i-${studio.player.playing ? "pause" : "play"}"/></svg>`;
  $("btnRepeat").setAttribute("aria-pressed", studio.player.repeat ? "true" : "false");
}

function goStart() {
  studio.player.seek(0);
  studio.dirty = true;
}

$("btnPlay").addEventListener("click", togglePlay);
$("btnStart").addEventListener("click", goStart);
$("btnRepeat").addEventListener("click", () => {
  studio.player.setRepeat(!studio.player.repeat);
  syncTransport();
});
studio.addEventListener("transport", syncTransport);

const timeline = new Timeline($("timeline"), $("timelineCanvas"), studio, (pos) => {
  studio.player.seek(pos);
  studio.dirty = true;
});

async function savePng() {
  const r = studio.recipe;
  const st = stereoLayout(r, r.resolution);
  const snap = await studio.snapshotPng();
  const suffix = `${st ? "-" + st.tag : ""}${snap.isHdr ? "-" + snap.hdrTag : ""}`;
  download(snap.url, `seedreal-${r.family}-${r.seed}${suffix}.png`);
  if (snap.revoke) setTimeout(() => URL.revokeObjectURL(snap.url), 5000);
  if (snap.isHdr) toast(t("toast.pngHdr", { tag: st ? `${snap.hdrTag} · ${st.tag}` : snap.hdrTag }));
  else toast(st ? t("toast.png3d", { tag: st.tag }) : t("toast.png"));
}

function downloadWav() {
  const b = studio.wavBlob();
  if (!b) return toast(t("toast.noWav"), true);
  const url = URL.createObjectURL(b);
  download(url, `seedreal-${studio.recipe.musicGenre}-${studio.recipe.musicSeed}.wav`);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function downloadStandaloneHtml() {
  const html = studio.standaloneHtml();
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  download(url, `seedreal-${studio.recipe.family}-${studio.recipe.seed}.html`);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast(t("toast.htmlExported", { kb: (blob.size / 1024).toFixed(2) }));
}

$("btnPng").addEventListener("click", savePng);
$("btnWav").addEventListener("click", downloadWav);
$("btnHtml").addEventListener("click", downloadStandaloneHtml);
$("btnFull").addEventListener("click", () => $("frame").requestFullscreen?.());
$("hudHdr")?.addEventListener("click", () => {
  const r = studio.recipe;
  if (r.hdr === "sdr") return;
  const nextPrev = r.hdrPreview === "hdr" ? "sdr" : "hdr";
  studio.update({ hdrPreview: nextPrev }, { record: true });
  if (currentTab === "export") renderTab();
});

// Keyboard shortcuts
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, select, textarea")) return;
  if (e.code === "Space") {
    e.preventDefault();
    togglePlay();
  } else if (e.key === "Home") {
    e.preventDefault();
    goStart();
  } else if (e.key.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey) {
    studio.player.setRepeat(!studio.player.repeat);
    syncTransport();
  } else if (e.key.toLowerCase() === "f" && !e.ctrlKey) {
    $("btnFull").click();
  } else if (e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey) {
    studio.newShaderOnly();
  }
});

// ------------------------------------------------------------------ Project Save / Open & Audio Drag-and-Drop
$("btnSave").addEventListener("click", () => {
  const r = studio.recipe;
  const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  download(url, `seedreal-${r.family}-${r.seed}.json`);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

$("btnOpen").addEventListener("click", () => $("fileOpen").click());
$("fileOpen").addEventListener("change", async () => {
  const f = $("fileOpen").files[0];
  if (f) await openProject(f);
  $("fileOpen").value = "";
});

async function openProject(file) {
  try {
    const data = JSON.parse(await file.text());
    studio.setRecipe(normalize(data), { record: true, reason: "open" });
    toast(t("toast.projLoaded"));
  } catch (e) {
    toast(t("toast.projErr", { msg: e.message }), true);
  }
}

async function importAudio(file) {
  if (file.size > 250 * 1024 * 1024) return toast(t("toast.audioTooBig"), true);
  try {
    $("busy").hidden = false;
    $("busyText").textContent = t("toast.audioDecoding");
    const buf = await file.arrayBuffer();
    studio.decoded = await decodeAudio(buf);
    storeAudio(file.name, buf);
    const clipDur = Math.min(60, Math.max(6, Math.round(studio.decoded.duration)));
    studio.update({ audioSource: "file", audioName: file.name, audioOffset: 0, duration: clipDur }, { record: true });
    renderTab("music");
    toast(t("toast.audioLoaded", { name: file.name }));
  } catch (e) {
    toast(t("toast.audioErr", { msg: e.message }), true);
  } finally {
    $("busy").hidden = true;
  }
}

let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth++;
  $("dropHint").hidden = false;
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("dropHint").hidden = true;
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("dropHint").hidden = true;
  const f = e.dataTransfer.files[0];
  if (!f) return;
  if (f.name.toLowerCase().endsWith(".json")) openProject(f);
  else importAudio(f);
});

// ------------------------------------------------------------------ MP4 Export Dialog
let exportAbort = null;
function openExport() {
  const r = studio.recipe;
  const st = stereoLayout(r, r.resolution);
  const [w, h] = st ? [st.outW, st.outH] : outputSize(r, r.resolution);
  const total = Math.round(r.duration * r.fps);
  const audioTitle =
    r.audioSource === "file"
      ? r.audioName || t("common.ownSong")
      : r.audioSource === "synth"
      ? trGenre(r.musicGenre)
      : t("common.silent");
  const isHdr = r.hdr === "hdr10" || r.hdr === "hlg";
  const hdrPart = isHdr
    ? ` · ${r.hdr === "hdr10" ? `HDR10 ${r.hdrPeak} nits` : "HLG"} (${r.hdrCodec.toUpperCase()} 10-bit)`
    : "";
  $("exportSummary").textContent = `${w} × ${h} px${st ? ` · Stereo ${st.tag}` : ""}${hdrPart} · ${r.fps} fps · ${total} Frames (${r.duration.toFixed(2)} s)${r.loop ? t("modal.loopTag") : ""} · ${audioTitle}`;
  $("exportBar").style.width = "0%";
  $("exportText").textContent = studio.server?.ffmpeg ? t("modal.ready") : t("modal.noServer");
  $("exportResult").hidden = true;
  $("btnExportDownload").hidden = true;
  $("btnExportStart").hidden = false;
  $("btnExportStart").disabled = !studio.server?.ffmpeg;
  $("btnExportCancel").textContent = t("modal.close");
  $("exportDialog").showModal();
}

$("btnExport").addEventListener("click", openExport);
$("btnExportStart").addEventListener("click", async () => {
  exportAbort = new AbortController();
  $("btnExportStart").hidden = true;
  $("btnExportCancel").textContent = t("modal.cancel");
  try {
    const res = await studio.exportMp4({
      signal: exportAbort.signal,
      onProgress: (p) => {
        $("exportBar").style.width = `${((p.frame / p.total) * 100).toFixed(1)}%`;
        $("exportText").textContent = p.finishing
          ? t("modal.finishing")
          : t("modal.progress", {
              frame: p.frame,
              total: p.total,
              fps: (p.fpsRate || 0).toFixed(0),
              eta: Math.ceil(p.eta || 0),
            });
      },
    });
    const v = res.probe?.streams?.find((s) => s.codec_type === "video");
    const a = res.probe?.streams?.find((s) => s.codec_type === "audio");
    const hdrBadge = v?.color_transfer === "smpte2084" ? " · HDR10" : v?.color_transfer === "arib-std-b67" ? " · HLG" : "";
    const prof = v?.profile ? ` (${v.profile})` : "";
    $("exportResult").hidden = false;
    $("exportResult").innerHTML = `
      <dl class="kv">
        <dt>${t("modal.resFile")}</dt><dd>${res.name}</dd>
        <dt>${t("modal.resVideo")}</dt><dd>${v ? `${v.codec_name}${prof}${hdrBadge} ${v.width}×${v.height}` : "?"}</dd>
        <dt>${t("modal.resAudio")}</dt><dd>${a ? `${a.codec_name} ${a.sample_rate} Hz` : t("modal.noAudio")}</dd>
        <dt>${t("modal.resSize")}</dt><dd>${(res.size / 1048576).toFixed(2)} MB</dd>
        <dt>${t("modal.resTime")}</dt><dd>${res.seconds.toFixed(1)} s (${res.encoder})</dd>
      </dl>
      <p class="hint" style="margin-top:8px">${t("modal.savedIn")}</p>`;
    $("exportText").textContent = t("modal.done");
    const dl = $("btnExportDownload");
    dl.href = `/api/export/${res.id}/file`;
    dl.setAttribute("download", res.name);
    dl.hidden = false;
    $("btnExportCancel").textContent = t("modal.close");
  } catch (e) {
    $("exportText").textContent = e.name === "AbortError" ? t("modal.aborted") : t("modal.failed", { msg: e.message });
    $("btnExportStart").hidden = false;
    $("btnExportCancel").textContent = t("modal.close");
  } finally {
    exportAbort = null;
  }
});

$("btnExportCancel").addEventListener("click", () => {
  if (exportAbort) exportAbort.abort();
  else $("exportDialog").close();
});

// ------------------------------------------------------------------ Layout & Main 60 FPS Loop
function layoutFrame() {
  const vp = $("viewport");
  const fr = $("frame");
  const r = studio.recipe;
  const st = r.stereo !== "off" && r.stereoPreview === "layout" ? stereoLayout(r, 1000) : null;
  const [w, h] = st ? [st.outW, st.outH] : outputSize(r, 1000);
  const cs = getComputedStyle(vp);
  const aw = Math.max(100, vp.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
  const ah = Math.max(100, vp.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
  const s = Math.min(aw / w, ah / h);
  fr.style.width = `${Math.floor(w * s)}px`;
  fr.style.setProperty("--ar", `${w} / ${h}`);
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const short = Math.min(w, h) * s * dpr;
  studio.previewShort = Math.max(360, Math.min(900, Math.round(short / 2) * 2));
  studio.dirty = true;
}

let layoutRaf = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(layoutRaf);
  layoutRaf = requestAnimationFrame(layoutFrame);
}).observe($("viewport"));
window.addEventListener("resize", () => requestAnimationFrame(layoutFrame));

function loop() {
  const pos = studio.tick();
  $("timeNow").textContent = fmtTime(pos);

  // Live HUD meters
  const au = studio.lastAudio;
  $("mBass").style.setProperty("--v", `${Math.min(100, Math.round(au.bass * 100))}%`);
  $("mMid").style.setProperty("--v", `${Math.min(100, Math.round(au.mid * 100))}%`);
  $("mHigh").style.setProperty("--v", `${Math.min(100, Math.round(au.high * 100))}%`);
  $("mBeat").style.setProperty("--v", `${Math.min(100, Math.round(au.beat * 100))}%`);
  $("hudFps").textContent = studio.player.playing ? `${studio.fps} FPS` : t("hud.ready");

  const sc = studio.sceneAt(pos);
  $("nowInfo").innerHTML = `<b>${trShaderName(sc.a)}</b> · ${studio.analysis?.bpm || studio.recipe.bpm} BPM · ${studio.analysis?.beats?.length || 0} ${t("common.beats")}`;
  timeline.draw(pos);
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ Events & Boot
studio.addEventListener("change", (e) => {
  syncPanel();
  if (["generate", "mutate", "history", "open", "favorite", "gallery", "family", "music"].includes(e.detail.reason)) {
    renderTab();
  }
  layoutFrame();
});

studio.addEventListener("audio", (e) => {
  $("busy").hidden = !e.detail.busy;
  $("busyText").textContent = e.detail.text || t("common.audio");
  if (!e.detail.busy) {
    syncPanel();
    if (currentTab === "music" || currentTab === "react") renderTab();
  }
});

studio.addEventListener("error", (e) => toast(e.detail.message, true));
studio.addEventListener("display", () => {
  syncPanel();
  if (currentTab === "export") renderTab();
});

for (const b of $("tabs").querySelectorAll("button")) {
  b.addEventListener("click", () => renderTab(b.dataset.tab));
}

(async function boot() {
  applyI18n({ refreshDynamic: false });
  studio.initHdrDisplay();
  try {
    studio.server = await fetch("/api/health").then((r) => r.json());
  } catch {
    studio.server = null;
  }
  const saved = loadCurrent();
  const initial = saved ? normalize(saved) : normalize(DEFAULTS);
  if (initial.audioSource === "file") {
    const stored = await loadAudio();
    if (stored) {
      try {
        studio.decoded = await decodeAudio(stored.buffer);
      } catch {}
    }
  }
  studio.player.offset = 2.6; // Start right inside the rich visual action
  studio.setRecipe(initial, { record: false, reason: "open" });
  renderTab("shader");
  renderFavs();
  layoutFrame();
  syncTransport();
  requestAnimationFrame(loop);
  setTimeout(refreshGallery, 250);
})();
