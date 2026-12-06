import { Rng, clamp } from "./rng.js";

// ------------------------------------------------------------------ Shader Families
export const FAMILIES = {
  apollonian: {
    id: "apollonian",
    label: "Apollonian Fraktal",
    short: "Apollonian",
    desc: "3D-Kugelinversions-Fraktale wie im 1KB-Demo — organisch, metallisch, endlose Tiefe.",
    weight: 1.5,
  },
  mandelbox: {
    id: "mandelbox",
    label: "Mandelbox / KIFS",
    short: "Mandelbox",
    desc: "Alien-Architektur und gefaltete geometrische Kathedralen mit scharfem Licht.",
    weight: 1.2,
  },
  gyroid: {
    id: "gyroid",
    label: "Gyroid Organik",
    short: "Gyroid",
    desc: "Minimalflächen-Höhlen, schillernde Korallen und endlose organische Tunnel.",
    weight: 1.15,
  },
  plasma: {
    id: "plasma",
    label: "Plasma-Volumen",
    short: "Plasma",
    desc: "Leuchtende 1KB-Volumen-Nebel, Laser-Wirbel und kosmische Lichtfelder.",
    weight: 1.35,
  },
  kaleido: {
    id: "kaleido",
    label: "Kaleido-Tunnel",
    short: "Kaleido",
    desc: "Symmetrische Spiegel-Tunnel mit Licht-Ringen im Takt des Beats.",
    weight: 1.1,
  },
  menger: {
    id: "menger",
    label: "Menger Architektur",
    short: "Menger",
    desc: "Unendliche Escher-Schwämme und leuchtende Cyber-Korridore.",
    weight: 1.05,
  },
  warp: {
    id: "warp",
    label: "Flüssig-Warp",
    short: "Warp",
    desc: "Irisierende Flüssigkeits-Fraktale, Kaustiken und psychedelische Interferenzen.",
    weight: 1.1,
  },
  mandelbulb: {
    id: "mandelbulb",
    label: "Mandelbulb 3D",
    short: "Mandelbulb",
    desc: "Skulpturale 3D-Fraktal-Organismen mit Juwelen-Farben und Rim-Light.",
    weight: 1.0,
  },
  lattice: {
    id: "lattice",
    label: "Cyber-Gitter",
    short: "Gitter",
    desc: "Leuchtende 3D-Drahtgitter-Strukturen, Schaltkreise und Neon-Ringe.",
    weight: 1.05,
  },
  singularity: {
    id: "singularity",
    label: "Singularität",
    short: "Vortex",
    desc: "Gravitationslinsen, leuchtende Akkretionsscheiben und Raumzeit-Wirbel.",
    weight: 1.0,
  },
  cybercity: {
    id: "cybercity",
    label: "Neon-Megacity",
    short: "Megacity",
    desc: "Futuristische Hochhausschlucht mit leuchtenden Fenster-Rastern, Flugverkehr & Dunst.",
    weight: 1.25,
  },
  crystal: {
    id: "crystal",
    label: "Kristall-Grotte",
    short: "Kristall",
    desc: "Prismatische Kristall-Kathedrale mit Regenbogen-Dispersion und leuchtenden Adern.",
    weight: 1.2,
  },
};

export const FAMILY_LIST = Object.keys(FAMILIES);

// Demoscene Complexity / Richness Classes
export const DETAIL_TIERS = {
  "1k": {
    id: "1k",
    label: "1K",
    title: "1K · Pur",
    desc: "Reiner, ultrakompakter Fraktal-Code (~1 KB). Minimalistisch, scharf und extrem schnell.",
    level: 0,
  },
  "4k": {
    id: "4k",
    label: "4K",
    title: "4K · Intro",
    desc: "Plus Oberflächen-Mikrodetails, Zweipunkt-Licht, dezenter 3D-Raumstaub und Beat-Schockwellen.",
    level: 1,
  },
  "16k": {
    id: "16k",
    label: "16K",
    title: "16K · Demo",
    desc: "Plus schwebende 3D-Ringe/Monolithen, irisierende Reflektionen, Lichtnebel und breiterer Sound.",
    level: 2,
  },
  "64k": {
    id: "64k",
    label: "64K",
    title: "64K · Produktion",
    desc: "Maximale Fülle: 3D-Partikel-Nebel, leuchtende Energie-Adern, Lichtstrahlen, Laser-Scan & voller Mix.",
    level: 3,
  },
};

export const TIER_LIST = ["1k", "4k", "16k", "64k"];

// ------------------------------------------------------------------ Cosine Color Palettes (IQ formula: a + b*cos(TAU*(c*t + d)))
export const PALETTES = {
  apollonian: {
    label: "Apollonian Gold & Kobalt",
    a: [0.52, 0.48, 0.56],
    b: [0.46, 0.42, 0.44],
    c: [1.0, 1.0, 0.95],
    d: [0.05, 0.24, 0.56],
  },
  cobaltGold: {
    label: "Tiefblau & Bernstein",
    a: [0.48, 0.46, 0.54],
    b: [0.48, 0.44, 0.46],
    c: [1.0, 0.95, 0.9],
    d: [0.0, 0.18, 0.52],
  },
  cyberNeon: {
    label: "Cyber Magenta & Cyan",
    a: [0.5, 0.45, 0.58],
    b: [0.5, 0.48, 0.42],
    c: [1.0, 1.0, 1.0],
    d: [0.82, 0.15, 0.45],
  },
  bioDeep: {
    label: "Biolumineszenz",
    a: [0.35, 0.52, 0.58],
    b: [0.38, 0.46, 0.42],
    c: [1.0, 1.0, 1.0],
    d: [0.42, 0.12, 0.05],
  },
  molten: {
    label: "Obsidian & Glut",
    a: [0.52, 0.34, 0.24],
    b: [0.48, 0.38, 0.3],
    c: [1.0, 0.9, 0.8],
    d: [0.0, 0.15, 0.38],
  },
  opal: {
    label: "Irisierender Opal",
    a: [0.58, 0.55, 0.62],
    b: [0.42, 0.42, 0.38],
    c: [1.0, 1.0, 1.0],
    d: [0.0, 0.33, 0.67],
  },
  acidChrome: {
    label: "Acid Smaragd",
    a: [0.42, 0.56, 0.44],
    b: [0.44, 0.44, 0.48],
    c: [1.0, 1.0, 0.85],
    d: [0.28, 0.05, 0.62],
  },
  ultraviolet: {
    label: "Ultraviolett",
    a: [0.46, 0.36, 0.62],
    b: [0.46, 0.38, 0.38],
    c: [1.0, 1.0, 1.0],
    d: [0.68, 0.32, 0.08],
  },
  solar: {
    label: "Solar Plasma",
    a: [0.6, 0.45, 0.32],
    b: [0.42, 0.44, 0.36],
    c: [1.0, 1.0, 1.0],
    d: [0.02, 0.2, 0.48],
  },
  arctic: {
    label: "Arktis Kristall",
    a: [0.48, 0.56, 0.68],
    b: [0.36, 0.38, 0.32],
    c: [0.9, 1.0, 1.0],
    d: [0.52, 0.26, 0.08],
  },
  copperTeal: {
    label: "Kupfer & Türkis",
    a: [0.48, 0.48, 0.48],
    b: [0.46, 0.4, 0.42],
    c: [1.0, 0.9, 1.0],
    d: [0.06, 0.38, 0.54],
  },
  sakura: {
    label: "Sakura Chrom",
    a: [0.64, 0.48, 0.58],
    b: [0.36, 0.4, 0.4],
    c: [1.0, 0.85, 1.0],
    d: [0.92, 0.22, 0.42],
  },
  infrared: {
    label: "Thermal Infrarot",
    a: [0.5, 0.42, 0.5],
    b: [0.5, 0.48, 0.5],
    c: [1.0, 1.0, 0.7],
    d: [0.0, 0.25, 0.72],
  },
  monochromeGold: {
    label: "Platin & Gold",
    a: [0.52, 0.48, 0.44],
    b: [0.44, 0.42, 0.38],
    c: [0.75, 0.78, 0.82],
    d: [0.04, 0.1, 0.2],
  },
};

export const PALETTE_LIST = Object.keys(PALETTES);

// ------------------------------------------------------------------ Music Genres
export const MUSIC_GENRES = {
  psytrance: { label: "Psytrance / Fraktal", bpm: [134, 144], defaultBpm: 138, energy: 0.88 },
  techno: { label: "Acid Techno", bpm: [126, 138], defaultBpm: 132, energy: 0.85 },
  synthwave: { label: "Synthwave / Outrun", bpm: [100, 118], defaultBpm: 110, energy: 0.78 },
  dnb: { label: "Drum & Bass", bpm: [164, 176], defaultBpm: 170, energy: 0.9 },
  cyberpunk: { label: "Cyberpunk / Industrial", bpm: [110, 126], defaultBpm: 118, energy: 0.86 },
  deephouse: { label: "Hypnotic Deep House", bpm: [118, 125], defaultBpm: 122, energy: 0.72 },
  idm: { label: "Glitch / IDM", bpm: [116, 134], defaultBpm: 124, energy: 0.76 },
  ambient: { label: "Cosmic Ambient", bpm: [68, 86], defaultBpm: 76, energy: 0.38 },
};

export const GENRE_LIST = Object.keys(MUSIC_GENRES);

export const SCALES = {
  minor: { label: "Moll", steps: [0, 2, 3, 5, 7, 8, 10] },
  phrygian: { label: "Phrygisch (Psy)", steps: [0, 1, 3, 5, 7, 8, 10] },
  dorian: { label: "Dorisch", steps: [0, 2, 3, 5, 7, 9, 10] },
  harmonicMinor: { label: "Harmonisch Moll", steps: [0, 2, 3, 5, 7, 8, 11] },
  lydian: { label: "Lydisch (Kosmisch)", steps: [0, 2, 4, 6, 7, 9, 11] },
  pentatonic: { label: "Pentatonisch", steps: [0, 3, 5, 7, 10] },
};

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const ASPECTS = {
  "16:9": { label: "16:9 Querformat", w: 16, h: 9 },
  "9:16": { label: "9:16 Hochformat (Reels/Shorts)", w: 9, h: 16 },
  "1:1": { label: "1:1 Quadrat", w: 1, h: 1 },
  "4:5": { label: "4:5 Portrait", w: 4, h: 5 },
  "21:9": { label: "21:9 Kino", w: 21, h: 9 },
};

export const STEREO_MODES = {
  off: { label: "Aus (2D)" },
  sbs: { label: "Side by Side, volle Breite (Full SBS)", layout: "sbs", half: false, tag: "3D-SBS" },
  "sbs-half": { label: "Side by Side, halbe Breite (Half SBS)", layout: "sbs", half: true, tag: "3D-HSBS" },
  tb: { label: "Top & Bottom, volle Höhe (Full TAB)", layout: "tb", half: false, tag: "3D-TAB" },
  "tb-half": { label: "Top & Bottom, halbe Höhe (Half TAB)", layout: "tb", half: true, tag: "3D-HTAB" },
};

export const HDR_MODES = {
  sdr: { label: "SDR (8-Bit Standard)", tag: "" },
  hdr10: { label: "HDR10 (10-Bit PQ · Empfohlen)", tag: "HDR10" },
  hlg: { label: "HLG (10-Bit Hybrid Log-Gamma)", tag: "HLG" },
};

export const HDR_CODECS = {
  hevc: { label: "HEVC / H.265 (10-Bit)" },
  av1: { label: "AV1 (10-Bit)" },
};

export const HDR_PEAKS = [600, 1000, 1600, 4000];

export const DEFAULTS = {
  app: "seedreal-shader",
  version: 1,
  seed: 42077,
  tier: "16k", // "1k" | "4k" | "16k" | "64k"
  familyFilter: "any", // "any" or family id
  family: "apollonian",
  sceneCount: 1, // 1..4 shaders auto-switching on beats/bars
  sceneTransition: "crossfade", // "crossfade" | "cut" | "morph"
  speed: 1.0,
  zoom: 1.0,
  detail: 1.0,
  palette: "apollonian",
  palA: [0.52, 0.48, 0.56],
  palB: [0.46, 0.42, 0.44],
  palC: [1.0, 1.0, 0.95],
  palD: [0.05, 0.24, 0.56],
  hueShift: 0.0,
  saturation: 1.12,
  exposure: 1.08,
  bloom: 0.38,
  aberration: 0.18,
  vignette: 0.28,
  grain: 0.06,
  // Audio Reactivity & Beat-FX
  reactivity: 0.85,
  beatSurge: 0.65,
  bassMorph: 0.72,
  colorPulse: 0.55,
  beatFlash: 0.35,
  beatSensitivity: 1.0,
  particlesFx: 0.75, // 0..1 3D floating embers/starfield dust (4K+)
  shockwaveFx: 0.65, // 0..1 3D energy shockwave / laser scan on beat (4K+)
  beatZoom: 0.28, // 0..1 punchy FOV kick pump
  kaleidoFx: 0, // 0 (off) or 4, 6, 8, 12 mirror segments
  // Audio Source
  audioSource: "synth", // "synth" | "file" | "silent"
  musicSeed: 42077,
  musicGenre: "psytrance",
  bpm: 138,
  key: 2, // D
  scale: "phrygian",
  energy: 0.85,
  loop: true,
  levels: { drums: 0.92, bass: 0.88, synth: 0.82, pad: 0.7, master: 0.86 },
  audioName: "",
  audioOffset: 0,
  // Output
  duration: 24,
  aspect: "16:9",
  resolution: 1080, // short edge in px
  fps: 60,
  quality: "high", // "low" | "medium" | "high"
  encoder: "auto", // "auto" | "nvenc" | "x264"
  bitrate: 0, // 0 = constant quality, else Mbps
  // Stereo 3D
  stereo: "off", // "off" | "sbs" | "sbs-half" | "tb" | "tb-half"
  stereoDepth: 0.5, // 0..1 eye separation (0.5 = natural 3D)
  stereoPreview: "2d", // "2d" | "layout" | "anaglyph"
  // HDR (10-Bit Rec.2020)
  hdr: "sdr", // "sdr" | "hdr10" | "hlg"
  hdrCodec: "hevc", // "hevc" | "av1"
  hdrPeak: 1000, // 600 | 1000 | 1600 | 4000 nits
  hdrBoost: 1.0, // 0.5..1.6 highlight boost
  hdrPreview: "sdr", // "sdr" | "hdr" | "heatmap"
  // Custom GLSL override (null = auto generated from seed)
  customGlsl: null,
  // Locks
  locks: { family: false, colors: false, music: false, reactivity: false },
};

export function outputSize(recipe, shortEdge = recipe.resolution) {
  const asp = ASPECTS[recipe.aspect] || ASPECTS["16:9"];
  const s = Math.max(160, Math.round(shortEdge));
  let w, h;
  if (asp.w >= asp.h) {
    h = s;
    w = Math.round((s * asp.w) / asp.h);
  } else {
    w = s;
    h = Math.round((s * asp.h) / asp.w);
  }
  // Ensure width divisible by 8 (for fast GPU YUV420p packing) and height even
  w = Math.max(16, Math.round(w / 8) * 8);
  h = Math.max(16, Math.round(h / 2) * 2);
  return [w, h];
}

// Stereoscopic 3D packing geometry: left eye on left (SBS) or on top (TAB).
// Falls back cleanly to half layout if full layout exceeds 4096 px (H.264/NVENC limit).
export function stereoLayout(recipe, shortEdge = recipe.resolution) {
  const m = STEREO_MODES[recipe.stereo];
  if (!m || !m.layout) return null;
  const [W, H] = outputSize(recipe, shortEdge);
  const sbs = m.layout === "sbs";
  let half = m.half;
  if (!half && (sbs ? 2 * W : 2 * H) > 4096) half = true;
  let outW = sbs && !half ? 2 * W : W;
  let outH = !sbs && !half ? 2 * H : H;
  // Keep outW divisible by 16 for SBS (so each eyeW is divisible by 8) and outH divisible by 4 for TAB
  outW = Math.max(32, Math.round(outW / (sbs ? 16 : 8)) * (sbs ? 16 : 8));
  outH = Math.max(32, Math.round(outH / (sbs ? 2 : 4)) * (sbs ? 2 : 4));
  const eyeW = sbs ? outW / 2 : outW;
  const eyeH = sbs ? outH : outH / 2;
  // WebGL pixel coords (origin bottom-left): left eye left (SBS) or top (TAB)
  const left = sbs ? [0, 0, eyeW, eyeH] : [0, outH - eyeH, eyeW, eyeH];
  const right = sbs ? [eyeW, 0, eyeW, eyeH] : [0, 0, eyeW, eyeH];
  const resolvedKey = sbs ? (half ? "sbs-half" : "sbs") : half ? "tb-half" : "tb";
  return {
    mode: m.layout,
    half,
    displayW: W,
    displayH: H,
    outW,
    outH,
    eyeW,
    eyeH,
    left,
    right,
    tag: STEREO_MODES[resolvedKey].tag,
    fellBack: half !== m.half,
  };
}

export function stereoSeparation(recipe) {
  // Returns full interocular separation in shader world units; 0.5 depth -> 0.14 (comfortable 3D)
  return clamp(Number(recipe.stereoDepth ?? 0.5), 0, 1) * 0.28;
}

export function normalize(raw = {}) {
  const r = structuredClone(DEFAULTS);
  if (!raw || typeof raw !== "object") return r;
  for (const k of Object.keys(DEFAULTS)) {
    if (raw[k] !== undefined) {
      if (k === "levels" || k === "locks") r[k] = { ...r[k], ...raw[k] };
      else if (Array.isArray(DEFAULTS[k]) && Array.isArray(raw[k])) r[k] = raw[k].slice(0, DEFAULTS[k].length);
      else r[k] = raw[k];
    }
  }
  if (!FAMILIES[r.family]) r.family = "apollonian";
  if (!DETAIL_TIERS[r.tier]) r.tier = "16k";
  if (r.familyFilter !== "any" && !FAMILIES[r.familyFilter]) r.familyFilter = "any";
  r.particlesFx = clamp(Number.isFinite(Number(r.particlesFx)) ? Number(r.particlesFx) : 0.75, 0, 1.5);
  r.shockwaveFx = clamp(Number.isFinite(Number(r.shockwaveFx)) ? Number(r.shockwaveFx) : 0.65, 0, 1.5);
  r.beatZoom = clamp(Number.isFinite(Number(r.beatZoom)) ? Number(r.beatZoom) : 0.28, 0, 1);
  r.kaleidoFx = [0, 4, 6, 8, 12].includes(Number(r.kaleidoFx)) ? Number(r.kaleidoFx) : 0;
  if (!MUSIC_GENRES[r.musicGenre]) r.musicGenre = "psytrance";
  if (!SCALES[r.scale]) r.scale = "minor";
  if (!ASPECTS[r.aspect]) r.aspect = "16:9";
  if (!STEREO_MODES[r.stereo]) r.stereo = "off";
  r.stereoDepth = clamp(Number.isFinite(Number(r.stereoDepth)) ? Number(r.stereoDepth) : 0.5, 0, 1);
  if (!["2d", "layout", "anaglyph"].includes(r.stereoPreview)) r.stereoPreview = "2d";
  if (!HDR_MODES[r.hdr]) r.hdr = "sdr";
  if (!HDR_CODECS[r.hdrCodec]) r.hdrCodec = "hevc";
  r.hdrPeak = HDR_PEAKS.includes(Number(r.hdrPeak)) ? Number(r.hdrPeak) : 1000;
  r.hdrBoost = clamp(Number.isFinite(Number(r.hdrBoost)) ? Number(r.hdrBoost) : 1.0, 0.5, 1.6);
  if (!["sdr", "hdr", "heatmap"].includes(r.hdrPreview)) r.hdrPreview = "sdr";
  r.seed = Math.max(1, Math.min(2147483646, Math.round(Number(r.seed) || 1)));
  r.musicSeed = Math.max(1, Math.min(2147483646, Math.round(Number(r.musicSeed) || r.seed)));
  r.bpm = clamp(Math.round(Number(r.bpm) || 128), 60, 190);
  r.fps = [24, 25, 30, 50, 60].includes(Number(r.fps)) ? Number(r.fps) : 60;
  r.duration = clamp(Number(r.duration) || 24, 4, 600);
  r.loop = !!r.loop;
  if (r.loop && r.audioSource !== "file") {
    r.duration = loopDuration(r);
  }
  r.sceneCount = clamp(Math.round(Number(r.sceneCount) || 1), 1, 4);
  return r;
}

// Snap loop duration to a whole musical phrase (multiple of 4 bars, or 2 bars for very short clips)
// AND an exact integer number of video frames so both audio and video loop with zero drift.
export function loopBars(recipe) {
  const bpm = clamp(Number(recipe.bpm) || 128, 60, 190);
  const bar = 240 / bpm;
  const want = Math.max(2, (Number(recipe.duration) || 24) / bar);
  const maxBars = Math.max(2, Math.floor(300 / bar));
  if (want >= 3) {
    const b4 = Math.max(4, Math.min(maxBars, Math.round(want / 4) * 4));
    return b4;
  }
  return Math.max(2, Math.min(maxBars, Math.round(want / 2) * 2));
}

export function loopDuration(recipe) {
  const bpm = clamp(Number(recipe.bpm) || 128, 60, 190);
  const fps = [24, 25, 30, 50, 60].includes(Number(recipe.fps)) ? Number(recipe.fps) : 60;
  const bars = loopBars(recipe);
  const exactSec = (bars * 240) / bpm;
  const frames = Math.max(fps * 2, Math.round(exactSec * fps));
  return frames / fps;
}

export function applyPalette(recipe, palId) {
  const p = PALETTES[palId];
  if (!p) return recipe;
  recipe.palette = palId;
  recipe.palA = [...p.a];
  recipe.palB = [...p.b];
  recipe.palC = [...p.c];
  recipe.palD = [...p.d];
  return recipe;
}

export function randomCosinePalette(rng) {
  if (rng.bool(0.55)) {
    const id = rng.pick(PALETTE_LIST);
    const p = PALETTES[id];
    const jitter = () => rng.range(-0.08, 0.08);
    return {
      palette: id,
      palA: p.a.map((v) => clamp(v + jitter() * 0.5, 0.28, 0.72)),
      palB: p.b.map((v) => clamp(v + jitter() * 0.5, 0.25, 0.55)),
      palC: p.c.map((v) => clamp(v + jitter(), 0.65, 1.35)),
      palD: p.d.map((v) => (v + jitter() + 1) % 1),
    };
  }
  // Wild completely procedural IQ cosine palette with guaranteed luminance contrast
  const basePhase = rng.range(0, 1);
  const spread = rng.range(0.14, 0.42);
  return {
    palette: "custom",
    palA: [rng.range(0.38, 0.62), rng.range(0.38, 0.62), rng.range(0.4, 0.65)],
    palB: [rng.range(0.34, 0.52), rng.range(0.34, 0.52), rng.range(0.34, 0.52)],
    palC: [rng.range(0.75, 1.25), rng.range(0.75, 1.25), rng.range(0.75, 1.25)],
    palD: [basePhase, (basePhase + spread) % 1, (basePhase + spread * rng.range(1.6, 2.5)) % 1],
  };
}

export function generateRecipe(seed, current = DEFAULTS, { ignoreLocks = false, keepAudio = false } = {}) {
  const prev = normalize(current);
  const locks = ignoreLocks ? { family: false, colors: false, music: false, reactivity: false } : prev.locks;
  const rng = new Rng(seed, "recipe");
  const next = structuredClone(prev);
  next.seed = Math.max(1, Math.min(2147483646, Math.round(seed) || 1));
  next.customGlsl = null;

  // Family selection
  if (!locks.family) {
    if (prev.familyFilter && prev.familyFilter !== "any") {
      next.family = prev.familyFilter;
    } else {
      next.family = rng.weighted(FAMILY_LIST.map((id) => [id, FAMILIES[id].weight]));
    }
    next.speed = Number(rng.range(0.72, 1.38).toFixed(2));
    next.zoom = Number(rng.range(0.82, 1.28).toFixed(2));
    next.detail = Number(rng.range(0.85, 1.2).toFixed(2));
  }

  // Palette & look
  if (!locks.colors) {
    const pal = randomCosinePalette(rng);
    next.palette = pal.palette;
    next.palA = pal.palA;
    next.palB = pal.palB;
    next.palC = pal.palC;
    next.palD = pal.palD;
    next.hueShift = 0;
    next.saturation = Number(rng.range(1.0, 1.25).toFixed(2));
    next.exposure = Number(rng.range(0.96, 1.18).toFixed(2));
    next.bloom = Number(rng.range(0.22, 0.58).toFixed(2));
    next.aberration = Number(rng.range(0.06, 0.34).toFixed(2));
    next.vignette = Number(rng.range(0.18, 0.42).toFixed(2));
  }

  // Reactivity
  if (!locks.reactivity) {
    next.reactivity = Number(rng.range(0.68, 1.0).toFixed(2));
    next.beatSurge = Number(rng.range(0.35, 0.92).toFixed(2));
    next.bassMorph = Number(rng.range(0.45, 0.95).toFixed(2));
    next.colorPulse = Number(rng.range(0.25, 0.82).toFixed(2));
    next.beatFlash = Number(rng.range(0.15, 0.55).toFixed(2));
    next.particlesFx = Number(rng.range(0.45, 1.0).toFixed(2));
    next.shockwaveFx = Number(rng.range(0.4, 0.95).toFixed(2));
    next.beatZoom = Number(rng.range(0.12, 0.42).toFixed(2));
  }

  // Music (only regenerate if not locked, not keepAudio, and audioSource === "synth")
  if (!locks.music && !keepAudio && prev.audioSource === "synth") {
    next.musicSeed = rng.int(1, 2147483000);
    // Match genre nicely to shader mood while keeping wide randomness
    const genre = rng.pick(GENRE_LIST);
    const g = MUSIC_GENRES[genre];
    next.musicGenre = genre;
    next.bpm = rng.int(g.bpm[0], g.bpm[1]);
    next.key = rng.int(0, 11);
    next.scale = rng.pick(Object.keys(SCALES));
    next.energy = Number(clamp(g.energy + rng.range(-0.15, 0.12), 0.25, 1.0).toFixed(2));
  }

  return normalize(next);
}

export function mutateRecipe(current) {
  const prev = normalize(current);
  const next = structuredClone(prev);
  const rng = new Rng(Date.now(), Math.random() * 1e9, prev.seed);
  // Keep same family & music, mutate seed + subtle color/speed variations!
  next.seed = rng.int(1, 2147483000);
  next.customGlsl = null;
  if (!prev.locks.colors) {
    next.hueShift = Number(((prev.hueShift + rng.range(0.08, 0.32)) % 1).toFixed(3));
    next.bloom = Number(clamp(prev.bloom + rng.range(-0.15, 0.18), 0.1, 0.75).toFixed(2));
  }
  next.speed = Number(clamp(prev.speed + rng.range(-0.22, 0.22), 0.45, 1.8).toFixed(2));
  next.zoom = Number(clamp(prev.zoom + rng.range(-0.15, 0.15), 0.65, 1.55).toFixed(2));
  return normalize(next);
}

export function recipeTitle(recipe) {
  const fam = FAMILIES[recipe.family]?.short || recipe.family;
  const music =
    recipe.audioSource === "file"
      ? recipe.audioName || "Eigene Musik"
      : recipe.audioSource === "synth"
      ? `${MUSIC_GENRES[recipe.musicGenre]?.label || recipe.musicGenre} ${recipe.bpm} BPM`
      : "Stumm";
  return `${fam} · #${recipe.seed} · ${music}`;
}
