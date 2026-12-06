// Fast Procedural Electronic Music Synthesizer (Web Audio OfflineAudioContext)
// 8 Distinct Visual-Friendly Genres, sidechain kick ducking, stereo reverb/delay, seamless looping & WAV encoder.

import { Rng, clamp, hashSeed, mulberry32 } from "../core/rng.js";
import { SCALES, DETAIL_TIERS, loopBars } from "../core/recipe.js";

export const SAMPLE_RATE = 48000;

const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function degreeToMidi(deg, rootMidi, scaleKey) {
  const steps = (SCALES[scaleKey] || SCALES.minor).steps;
  const n = steps.length;
  const oct = Math.floor(deg / n);
  const idx = ((deg % n) + n) % n;
  return rootMidi + steps[idx] + oct * 12;
}

function euclid(k, n, rot = 0) {
  const out = [];
  if (k <= 0) return out;
  let b = 0;
  for (let i = 0; i < n; i++) {
    b += k;
    if (b >= n) {
      b -= n;
      out.push((i + rot) % n);
    }
  }
  return out.sort((a, c) => a - c);
}

const GENRE_SPEC = {
  psytrance: {
    progs: [[0, 0, 1, 0], [0, 0, 5, 1], [0, 1, 0, 6]],
    kick: [[0, 4, 8, 12]],
    snare: [[4, 12], []],
    hats: [[2, 6, 10, 14], [0, 2, 4, 6, 8, 10, 12, 14]],
    bass: [[1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15]], // Classic rolling 16th psytrance bass!
    bassWave: "sawtooth", bassCut: 950, bassRes: 6, bassDur: 0.82,
    arpRate: 1, arpWave: "sawtooth", arpFilter: 2400, arpRes: 8,
    duck: 0.55, reverb: 2.2, delay: 0.34, padWave: "sawtooth",
  },
  techno: {
    progs: [[0, 0, 0, 5], [0, 0, 3, 2], [0, 5, 0, 6]],
    kick: [[0, 4, 8, 12]],
    snare: [[4, 12]],
    hats: [[2, 6, 10, 14], [0, 2, 3, 6, 8, 10, 11, 14]],
    bass: [[0, 2, 3, 6, 8, 10, 11, 14], [2, 6, 10, 14], [0, 3, 6, 10, 13]],
    bassWave: "sawtooth", bassCut: 780, bassRes: 10, bassDur: 1.1,
    arpRate: 2, arpWave: "square", arpFilter: 1900, arpRes: 9,
    duck: 0.6, reverb: 2.6, delay: 0.38, padWave: "sawtooth",
  },
  synthwave: {
    progs: [[0, 5, 2, 6], [0, 5, 3, 4], [0, 3, 5, 4]],
    kick: [[0, 4, 8, 12], [0, 8]],
    snare: [[4, 12]],
    hats: [[0, 2, 4, 6, 8, 10, 12, 14]],
    bass: [[0, 2, 4, 6, 8, 10, 12, 14], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]],
    bassWave: "sawtooth", bassCut: 1100, bassRes: 3.5, bassDur: 1.1, bassOct: true,
    arpRate: 1, arpWave: "sawtooth", arpFilter: 3200, arpRes: 3,
    duck: 0.42, reverb: 2.8, delay: 0.32, padWave: "sawtooth",
  },
  dnb: {
    progs: [[0, 5, 3, 4], [0, 2, 5, 6], [0, 3, 6, 5]],
    kick: [[0, 10], [0, 6, 10]],
    snare: [[4, 12]],
    hats: [[0, 2, 4, 6, 8, 10, 12, 14]],
    bass: [[0, 10], [0, 6, 10]],
    bassWave: "sawtooth", bassCut: 650, bassRes: 4.5, bassDur: 5.5, reese: true,
    arpRate: 2, arpWave: "triangle", arpFilter: 2600, arpRes: 4,
    duck: 0.35, reverb: 2.0, delay: 0.28, padWave: "sine",
  },
  cyberpunk: {
    progs: [[0, 1, 0, 5], [0, 0, 6, 5], [0, 3, 1, 4]],
    kick: [[0, 4, 8, 12], [0, 3, 8, 12]],
    snare: [[4, 12]],
    hats: [[2, 6, 10, 14], [0, 2, 4, 6, 8, 10, 12, 14]],
    bass: [[0, 2, 3, 4, 8, 10, 11, 14], [0, 3, 6, 8, 11, 14]],
    bassWave: "sawtooth", bassCut: 1350, bassRes: 7, bassDur: 1.3, dirt: true,
    arpRate: 2, arpWave: "sawtooth", arpFilter: 2800, arpRes: 6,
    duck: 0.48, reverb: 2.1, delay: 0.25, padWave: "sawtooth",
  },
  deephouse: {
    progs: [[0, 3, 5, 4], [0, 5, 2, 6], [0, 2, 3, 5]],
    kick: [[0, 4, 8, 12]],
    snare: [[4, 12]],
    hats: [[2, 6, 10, 14]],
    bass: [[0, 3, 6, 10, 14], [2, 6, 10, 14]],
    bassWave: "triangle", bassCut: 520, bassRes: 2.5, bassDur: 2.2,
    arpRate: 4, arpWave: "sine", arpFilter: 1800, arpRes: 2,
    duck: 0.48, reverb: 2.6, delay: 0.35, padWave: "triangle",
  },
  idm: {
    progs: [[0, 4, 2, 5], [0, 2, 6, 3], [0, 5, 1, 4]],
    kick: [[0, 5, 10], [0, 3, 9, 14]],
    snare: [[4, 11], [6, 13]],
    hats: [[0, 2, 3, 5, 7, 10, 12, 15]],
    bass: [[0, 5, 10, 13], [0, 3, 7, 11, 14]],
    bassWave: "square", bassCut: 900, bassRes: 5, bassDur: 1.8,
    arpRate: 1, arpWave: "triangle", arpFilter: 3600, arpRes: 5,
    duck: 0.25, reverb: 2.9, delay: 0.42, padWave: "sine",
  },
  ambient: {
    progs: [[0, 3, 4, 2], [0, 5, 3, 1], [0, 2, 5, 4]],
    kick: [[0], []],
    snare: [[]],
    hats: [[0, 8], []],
    bass: [[0]],
    bassWave: "sine", bassCut: 360, bassRes: 1, bassDur: 15,
    arpRate: 4, arpWave: "sine", arpFilter: 2400, arpRes: 2,
    duck: 0.08, reverb: 4.5, delay: 0.45, padWave: "sine",
  },
};

function makeReverbIR(ctx, seed, seconds) {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.ceil(rate * seconds));
  const buf = ctx.createBuffer(2, len, rate);
  const rnd = mulberry32(hashSeed(seed, "ir"));
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const n = rnd() * 2 - 1;
      lp += (n - lp) * (0.2 + 0.7 * Math.exp(-t * 1.4));
      d[i] = lp * Math.exp((-6.5 * t) / seconds) * Math.min(1, t / 0.005);
    }
  }
  return buf;
}

function makeDriveCurve(amount) {
  const n = 1024;
  const c = new Float32Array(n);
  const norm = Math.tanh(amount) || 1;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * amount) / norm;
  }
  return c;
}

export async function renderProceduralMusic(recipe) {
  const spec = GENRE_SPEC[recipe.musicGenre] || GENRE_SPEC.psytrance;
  const rng = new Rng(recipe.musicSeed, "music", recipe.musicGenre);
  const duration = recipe.duration || 24;
  const bars = recipe.loop ? loopBars(recipe) : Math.max(1, Math.ceil(duration / (240 / (recipe.bpm || 132))));
  // In loop mode, adjust effective BPM by a tiny sub-0.2 BPM fraction so `bars * barDur === duration` down to the exact sample!
  const bpm = recipe.loop ? (bars * 240) / duration : (recipe.bpm || 132);
  const beatDur = 60 / bpm;
  const stepDur = beatDur / 4;
  const barDur = beatDur * 4;
  const totalSamples = Math.round(duration * SAMPLE_RATE);
  const overhang = recipe.loop ? Math.round(Math.min(5.0, spec.reverb * 1.15 + 0.8) * SAMPLE_RATE) : Math.round(0.4 * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(2, totalSamples + overhang, SAMPLE_RATE);

  // Shared noise buffer
  const noiseBuf = ctx.createBuffer(1, SAMPLE_RATE * 2, SAMPLE_RATE);
  const nd = noiseBuf.getChannelData(0);
  const nrnd = mulberry32(hashSeed(recipe.musicSeed, "noise"));
  for (let i = 0; i < nd.length; i++) nd[i] = nrnd() * 2 - 1;

  // Buses
  const lv = recipe.levels || { drums: 0.9, bass: 0.88, synth: 0.82, pad: 0.7, master: 0.86 };
  const gainLaw = (x) => (x <= 0 ? 0 : Math.pow(clamp(x), 1.6));

  const master = ctx.createGain();
  master.gain.value = gainLaw(lv.master ?? 0.86) * 1.15;
  master.connect(ctx.destination);

  const drumBus = ctx.createGain();
  drumBus.gain.value = gainLaw(lv.drums ?? 0.9) * 0.78;
  drumBus.connect(master);

  const musicBus = ctx.createGain(); // sidechain-ducked bus for bass/synth/pad
  musicBus.connect(master);

  const bassBus = ctx.createGain();
  bassBus.gain.value = gainLaw(lv.bass ?? 0.88) * 0.56;
  bassBus.connect(musicBus);

  const synthBus = ctx.createGain();
  synthBus.gain.value = gainLaw(lv.synth ?? 0.82) * 0.42;
  synthBus.connect(musicBus);

  const padBus = ctx.createGain();
  padBus.gain.value = gainLaw(lv.pad ?? 0.7) * 0.36;
  padBus.connect(musicBus);

  // Send FX: Stereo Reverb + Dotted-8th Stereo Delay
  const rev = ctx.createConvolver();
  rev.buffer = makeReverbIR(ctx, recipe.musicSeed, spec.reverb);
  const revHP = ctx.createBiquadFilter();
  revHP.type = "highpass";
  revHP.frequency.value = 200;
  const revOut = ctx.createGain();
  revOut.gain.value = 0.36;
  const revIn = ctx.createGain();
  revIn.connect(revHP).connect(rev).connect(revOut).connect(musicBus);

  const dlyL = ctx.createDelay(2.0);
  const dlyR = ctx.createDelay(2.0);
  dlyL.delayTime.value = Math.min(1.5, beatDur * 0.75);
  dlyR.delayTime.value = Math.min(1.5, beatDur * 0.5);
  const dlyFb = ctx.createGain();
  dlyFb.gain.value = spec.delay;
  const dlyLP = ctx.createBiquadFilter();
  dlyLP.type = "lowpass";
  dlyLP.frequency.value = 3400;
  const panL = ctx.createStereoPanner(); panL.pan.value = -0.65;
  const panR = ctx.createStereoPanner(); panR.pan.value = 0.65;
  const dlyIn = ctx.createGain();
  dlyIn.connect(dlyLP).connect(dlyL);
  dlyL.connect(panL).connect(musicBus);
  dlyL.connect(dlyR);
  dlyR.connect(panR).connect(musicBus);
  dlyR.connect(dlyFb).connect(dlyL);

  const sSendRev = ctx.createGain(); sSendRev.gain.value = 0.32; synthBus.connect(sSendRev).connect(revIn);
  const sSendDly = ctx.createGain(); sSendDly.gain.value = 0.35; synthBus.connect(sSendDly).connect(dlyIn);
  const pSendRev = ctx.createGain(); pSendRev.gain.value = 0.55; padBus.connect(pSendRev).connect(revIn);

  // Composition parameters
  const prog = rng.pick(spec.progs);
  const kickPat = rng.pick(spec.kick);
  const snarePat = rng.pick(spec.snare);
  const hatPat = rng.pick(spec.hats);
  const bassPat = rng.pick(spec.bass);
  const percPat = euclid(rng.int(3, 6), 16, rng.int(0, 7));
  const rootMidi = 36 + ((recipe.key || 0) % 12);
  const energy = clamp(recipe.energy ?? 0.85, 0.2, 1.0);
  const tierLevel = (DETAIL_TIERS[recipe.tier] || DETAIL_TIERS["16k"]).level; // 0..3 fullness!
  const kicks = [];
  // Chord length fits cleanly into `bars` when looping so the progression always resolves right at the seam
  const chordBars = recipe.loop && bars < 8 ? 1 : 2;

  // Arp pattern degrees + melodic lead motif (for 16K/64K fullness)
  const arpSteps = Array.from({ length: 8 }, () => rng.pick([0, 2, 4, 5, 7, 9, 11, 14]));
  const arpOct = rng.bool(0.5) ? 24 : 12;
  const leadMotif = [
    { s: 0, deg: rng.pick([0, 2, 4, 7]), len: 3 },
    { s: 4, deg: rng.pick([2, 4, 5, 7]), len: 2 },
    { s: 6, deg: rng.pick([4, 5, 7, 9]), len: 4 },
    { s: 12, deg: rng.pick([2, 4, 7, 11]), len: 3 },
  ];

  const scheduleKick = (t, vel) => {
    kicks.push({ t, vel });
    const osc = ctx.createOscillator();
    osc.type = "sine";
    const startHz = recipe.musicGenre === "psytrance" ? 240 : recipe.musicGenre === "cyberpunk" ? 210 : 165;
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.055);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.95, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);

    if (spec.dirt) {
      const sh = ctx.createWaveShaper();
      sh.curve = makeDriveCurve(2.6);
      osc.connect(sh).connect(g).connect(drumBus);
    } else {
      osc.connect(g).connect(drumBus);
    }
    osc.start(t);
    osc.stop(t + 0.34);

    // Subtle click transient for punch
    const n = ctx.createBufferSource();
    n.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2600;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(vel * 0.22, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.012);
    n.connect(hp).connect(cg).connect(drumBus);
    n.start(t, rng.next());
    n.stop(t + 0.016);

    // Smooth 5 ms sidechain duck ramp (zero click on folded reverb/pad tails at t = 0)
    const dDepth = spec.duck * energy;
    if (dDepth > 0.02) {
      musicBus.gain.cancelScheduledValues(t);
      musicBus.gain.setTargetAtTime(Math.max(0.18, 1.0 - dDepth * vel), t, 0.003);
      musicBus.gain.setTargetAtTime(1.0, t + 0.018, Math.min(0.11, beatDur * 0.24));
    }
  };

  const scheduleSnare = (t, vel) => {
    const n = ctx.createBufferSource();
    n.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = recipe.musicGenre === "synthwave" ? 1350 : 1850;
    bp.Q.value = 0.8;
    const ng = ctx.createGain();
    const dec = recipe.musicGenre === "synthwave" ? 0.26 : 0.16;
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(vel * 0.55, t + 0.0015);
    ng.gain.exponentialRampToValueAtTime(0.001, t + dec);
    n.connect(bp).connect(ng).connect(drumBus);
    if (recipe.musicGenre === "synthwave") ng.connect(revIn);
    n.start(t, rng.next());
    n.stop(t + dec + 0.02);

    const tone = ctx.createOscillator();
    tone.type = "triangle";
    tone.frequency.setValueAtTime(210, t);
    tone.frequency.exponentialRampToValueAtTime(115, t + 0.07);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, t);
    tg.gain.linearRampToValueAtTime(vel * 0.42, t + 0.0015);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    tone.connect(tg).connect(drumBus);
    tone.start(t);
    tone.stop(t + 0.1);
  };

  const scheduleHat = (t, vel, open = false) => {
    const n = ctx.createBufferSource();
    n.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = open ? 6800 : 8800;
    const g = ctx.createGain();
    const dec = open ? 0.16 : 0.042;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * (open ? 0.24 : 0.19), t + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.001, t + dec);
    const pan = ctx.createStereoPanner();
    pan.pan.value = open ? 0.25 : -0.2;
    n.connect(hp).connect(g).connect(pan).connect(drumBus);
    n.start(t, rng.next());
    n.stop(t + dec + 0.01);
  };

  const scheduleBass = (t, dur, midi, vel, filterMult = 1.0) => {
    const hz = midiToHz(midi);
    const osc = ctx.createOscillator();
    osc.type = spec.bassWave;
    osc.frequency.setValueAtTime(hz, t);

    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    const cut = spec.bassCut * filterMult * (0.65 + 0.7 * energy);
    flt.frequency.setValueAtTime(Math.min(7500, cut * 2.1), t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(120, cut * 0.42), t + Math.min(dur, 0.24));
    flt.Q.value = spec.bassRes;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.75, t + 0.004);
    g.gain.setValueAtTime(vel * 0.65, t + Math.max(0.01, dur * 0.7));
    g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.03);

    if (spec.reese) {
      const osc2 = ctx.createOscillator();
      osc2.type = "sawtooth";
      osc2.frequency.setValueAtTime(hz * 1.007, t);
      osc2.connect(flt);
      osc2.start(t);
      osc2.stop(t + dur + 0.04);
    }

    // 4K+: clean dedicated sub-bass sine layer underneath for weight & fullness
    if (tierLevel >= 1) {
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(hz > 65 ? hz * 0.5 : hz, t);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, t);
      sg.gain.linearRampToValueAtTime(vel * 0.42, t + 0.006);
      sg.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.04);
      sub.connect(sg).connect(bassBus);
      sub.start(t);
      sub.stop(t + dur + 0.05);
    }

    if (spec.dirt) {
      const sh = ctx.createWaveShaper();
      sh.curve = makeDriveCurve(2.2);
      osc.connect(flt).connect(sh).connect(g).connect(bassBus);
    } else {
      osc.connect(flt).connect(g).connect(bassBus);
    }
    osc.start(t);
    osc.stop(t + dur + 0.04);
  };

  // 16K/64K: Detuned stereo supersaw/bell lead voice for lush melodic fullness
  const scheduleLead = (t, dur, midi, vel) => {
    const hz = midiToHz(midi);
    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.setValueAtTime(3400 + energy * 1800, t);
    flt.frequency.exponentialRampToValueAtTime(950, t + Math.min(dur, 0.45));
    flt.Q.value = 3.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * (tierLevel >= 3 ? 0.24 : 0.18), t + 0.014);
    g.gain.setValueAtTime(vel * (tierLevel >= 3 ? 0.19 : 0.14), t + Math.max(0.02, dur * 0.72));
    g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.16);
    flt.connect(g).connect(synthBus);

    const detunes = tierLevel >= 3 ? [-11, 0, 11] : [-7, 7];
    detunes.forEach((cents, idx) => {
      const o = ctx.createOscillator();
      o.type = recipe.musicGenre === "ambient" ? "triangle" : "sawtooth";
      o.frequency.setValueAtTime(hz, t);
      o.detune.setValueAtTime(cents, t);
      const pan = ctx.createStereoPanner();
      pan.pan.value = detunes.length === 3 ? (idx - 1) * 0.55 : idx === 0 ? -0.45 : 0.45;
      o.connect(pan).connect(flt);
      o.start(t);
      o.stop(t + dur + 0.18);
    });
  };

  const scheduleArp = (t, dur, midi, vel, panVal, filterMod) => {
    const osc = ctx.createOscillator();
    osc.type = spec.arpWave;
    osc.frequency.setValueAtTime(midiToHz(midi), t);

    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    const fTop = clamp(spec.arpFilter * filterMod, 400, 9000);
    flt.frequency.setValueAtTime(fTop, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(260, fTop * 0.25), t + Math.min(dur * 1.1, 0.22));
    flt.Q.value = spec.arpRes;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.36, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.06);

    const pan = ctx.createStereoPanner();
    pan.pan.value = panVal;
    osc.connect(flt).connect(g).connect(pan).connect(synthBus);
    osc.start(t);
    osc.stop(t + dur + 0.08);
  };

  const schedulePad = (t, dur, midis, vel) => {
    const flt = ctx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.setValueAtTime(550, t);
    flt.frequency.linearRampToValueAtTime(1600 + energy * 900, t + dur * 0.5);
    flt.frequency.linearRampToValueAtTime(650, t + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * 0.22, t + Math.min(0.65, dur * 0.3));
    g.gain.setValueAtTime(vel * 0.2, t + Math.max(0.7, dur * 0.75));
    g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.35);
    flt.connect(g).connect(padBus);

    for (let i = 0; i < midis.length; i++) {
      const hz = midiToHz(midis[i]);
      const o1 = ctx.createOscillator();
      o1.type = spec.padWave;
      o1.frequency.setValueAtTime(hz * (1 + (i - 1) * 0.003), t);
      if (tierLevel >= 2) {
        // Wide stereo detuned chorus pad layer in 16K / 64K
        const p1 = ctx.createStereoPanner(); p1.pan.value = -0.52;
        const p2 = ctx.createStereoPanner(); p2.pan.value = 0.52;
        const o2 = ctx.createOscillator();
        o2.type = tierLevel >= 3 ? "sawtooth" : spec.padWave;
        o2.frequency.setValueAtTime(hz * (1 - (i - 1) * 0.0045 + 0.002), t);
        o1.connect(p1).connect(flt);
        o2.connect(p2).connect(flt);
        o2.start(t);
        o2.stop(t + dur + 0.4);
      } else {
        o1.connect(flt);
      }
      o1.start(t);
      o1.stop(t + dur + 0.4);
    }
  };

  // Arrange bar-by-bar with dynamic build/drop arc (strictly periodic in loop mode!)
  for (let b = 0; b < bars; b++) {
    const barT = b * barDur;
    if (barT >= duration - 1e-4) break;
    const progress = b / Math.max(1, bars);
    // In loop mode, keep groove energy smooth & periodic so bar `bars-1` flows cleanly into bar `0`
    const sectionEnergy = recipe.loop
      ? 0.88 + 0.12 * Math.cos(progress * Math.PI * 2)
      : bars <= 4
      ? 1.0
      : b === 0
      ? 0.65
      : b % 8 === 3
      ? 0.75
      : b >= Math.floor(bars * 0.5)
      ? 1.0
      : 0.9;

    const chordDeg = prog[Math.floor(b / chordBars) % prog.length];

    // Pad chord every chordBars
    if (b % chordBars === 0) {
      const chordMidis = [
        degreeToMidi(chordDeg, rootMidi + 24, recipe.scale),
        degreeToMidi(chordDeg + 2, rootMidi + 24, recipe.scale),
        degreeToMidi(chordDeg + 4, rootMidi + 24, recipe.scale),
      ];
      schedulePad(barT, Math.min(barDur * chordBars, duration - barT), chordMidis, 0.72 * sectionEnergy);
    }

    // Drums
    for (const s of kickPat) {
      const t = barT + s * stepDur;
      if (t < duration - 0.005) scheduleKick(t, (s === 0 ? 1.0 : 0.92) * sectionEnergy);
    }
    if (b > 0 || recipe.loop || energy > 0.7) {
      for (const s of snarePat) {
        const t = barT + s * stepDur;
        if (t < duration - 0.005) scheduleSnare(t, 0.85 * sectionEnergy);
      }
    }
    for (const s of hatPat) {
      const t = barT + s * stepDur;
      if (t < duration - 0.005) scheduleHat(t, (s % 4 === 2 ? 0.9 : 0.55) * sectionEnergy, s % 8 === 6 && energy > 0.65);
    }
    if (energy > 0.55 && recipe.musicGenre !== "ambient") {
      for (const s of percPat) {
        const t = barT + s * stepDur;
        if (t < duration - 0.005 && !kickPat.includes(s)) scheduleHat(t, 0.35 * sectionEnergy, false);
      }
    }

    // Bass (strictly periodic filter sweep over the loop)
    const filterSweep = 0.8 + 0.55 * Math.sin(progress * Math.PI * 2);
    bassPat.forEach((s, idx) => {
      const t = barT + s * stepDur;
      if (t >= duration - 0.005) return;
      const octShift = spec.bassOct && idx % 2 === 1 ? 12 : 0;
      const midi = degreeToMidi(chordDeg, rootMidi, recipe.scale) + octShift;
      scheduleBass(t, stepDur * spec.bassDur, midi, 0.9 * sectionEnergy, filterSweep);
    });

    // Arpeggio / Acid Synth (strictly periodic filter & step indexing over loop)
    const arpFilterMod = 0.7 + 0.75 * (0.5 + 0.5 * Math.cos(progress * Math.PI * 2));
    for (let s = 0; s < 16; s += spec.arpRate) {
      const t = barT + s * stepDur;
      if (t >= duration - 0.005) break;
      const deg = chordDeg + arpSteps[(s + (b % 4) * 2) % arpSteps.length];
      const midi = degreeToMidi(deg, rootMidi + arpOct, recipe.scale);
      const accent = s % 4 === 0 ? 1.0 : 0.72;
      scheduleArp(t, stepDur * spec.arpRate * 0.85, midi, accent * sectionEnergy, Math.sin(s * 0.8) * 0.55, arpFilterMod);
    }

    // 16K/64K: Expressive Stereo Lead Motif over the chord progression (strictly periodic!)
    if (tierLevel >= 2 && (b % 2 === 0 || tierLevel >= 3)) {
      const lift = (b % 4) >= 2 ? 2 : 0;
      for (const note of leadMotif) {
        const t = barT + note.s * stepDur;
        if (t >= duration - 0.02) break;
        const midi = degreeToMidi(chordDeg + note.deg + lift, rootMidi + 36, recipe.scale);
        scheduleLead(t, Math.min(note.len * stepDur, duration - t), midi, 0.85 * sectionEnergy);
      }
    }
  }

  const rendered = await ctx.startRendering();
  const srcL = rendered.getChannelData(0);
  const srcR = rendered.getChannelData(1);
  const left = srcL.slice(0, totalSamples);
  const right = srcR.slice(0, totalSamples);

  // Fold reverb/delay/note tail seamlessly back onto the start for gapless looping
  if (recipe.loop) {
    for (let i = totalSamples; i < srcL.length; i++) {
      const idx = (i - totalSamples) % totalSamples;
      left[idx] += srcL[i];
      right[idx] += srcR[i];
    }
  }

  // Smooth soft-clip peak limiter (-1.5 dBFS ceiling)
  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.tanh(left[i] * 1.12) * 0.84;
    right[i] = Math.tanh(right[i] * 1.12) * 0.84;
  }

  return {
    mix: { left, right, rate: SAMPLE_RATE, duration },
    kicks,
    bpm: Math.round(bpm),
  };
}

export function encodeWav(mix, bits = 24) {
  const n = mix.left.length;
  const ch = 2;
  const bps = bits / 8;
  const buf = new ArrayBuffer(44 + n * ch * bps);
  const v = new DataView(buf);
  const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF");
  v.setUint32(4, 36 + n * ch * bps, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, bits === 32 ? 3 : 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, mix.rate, true);
  v.setUint32(28, mix.rate * ch * bps, true);
  v.setUint16(32, ch * bps, true);
  v.setUint16(34, bits, true);
  writeStr(36, "data");
  v.setUint32(40, n * ch * bps, true);

  let o = 44;
  for (let i = 0; i < n; i++) {
    for (const d of [mix.left, mix.right]) {
      const x = Math.max(-1, Math.min(1, d[i]));
      if (bits === 32) {
        v.setFloat32(o, x, true);
      } else if (bits === 24) {
        const s = Math.round(x * 8388607);
        v.setUint8(o, s & 255);
        v.setUint8(o + 1, (s >> 8) & 255);
        v.setUint8(o + 2, (s >> 16) & 255);
      } else {
        v.setInt16(o, Math.round(x * 32767), true);
      }
      o += bps;
    }
  }
  return new Blob([buf], { type: "audio/wav" });
}
