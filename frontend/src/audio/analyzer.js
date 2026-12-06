// Deterministic Multi-Band Audio Analyzer, Adaptive Beat Detector & BPM Estimator
// Works identically for uploaded music files (MP3/WAV/OGG/FLAC/M4A) and generated synth tracks.
// Guarantees 100% frame-accurate reactivity in both live scrubbing and offline MP4 export.

export const ANALYSIS_RATE = 120; // 120 Hz envelope resolution (8.33 ms per frame)

export async function decodeAudio(arrayBuffer) {
  const ctx = new OfflineAudioContext(2, 48000, 48000);
  return await ctx.decodeAudioData(arrayBuffer.slice(0));
}

export async function prepareTrack(decoded, offset = 0, duration = 24) {
  const rate = 48000;
  const off = Math.max(0, Math.min(Math.max(0, decoded.duration - 0.1), offset || 0));
  const len = Math.max(rate, Math.round(duration * rate));
  const ctx = new OfflineAudioContext(2, len, rate);
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  src.connect(ctx.destination);
  src.start(0, off);
  const out = await ctx.startRendering();
  return {
    left: out.getChannelData(0).slice(),
    right: out.getChannelData(1).slice(),
    rate,
    duration: len / rate,
  };
}

function percentileNorm(arr, pct = 0.95) {
  const copy = Float32Array.from(arr);
  copy.sort();
  const ref = copy[Math.min(copy.length - 1, Math.floor(copy.length * pct))] || 1e-5;
  const inv = 1 / Math.max(ref, 1e-5);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = Math.min(1.25, arr[i] * inv);
  }
}

export function analyzeTrack(track, { sensitivity = 1.0, knownKicks = null, knownBpm = null } = {}) {
  const rate = track.rate || 48000;
  const L = track.left;
  const R = track.right;
  const totalSamples = L.length;
  const hop = Math.max(1, Math.round(rate / ANALYSIS_RATE));
  const n = Math.max(1, Math.floor(totalSamples / hop));

  const bass = new Float32Array(n);
  const mid = new Float32Array(n);
  const high = new Float32Array(n);
  const full = new Float32Array(n);

  // Fast 1-pole cascade crossover filters (20-145Hz bass, 145-2400Hz mid, 2400+Hz high)
  const aLow = 1 - Math.exp((-2 * Math.PI * 145) / rate);
  const aMid = 1 - Math.exp((-2 * Math.PI * 2400) / rate);
  let lp1 = 0, lp2 = 0, mp1 = 0;

  for (let i = 0; i < n; i++) {
    let sb = 0, sm = 0, sh = 0, sf = 0;
    const start = i * hop;
    const end = Math.min(totalSamples, start + hop);
    for (let j = start; j < end; j++) {
      const x = (L[j] + R[j]) * 0.5;
      lp1 += aLow * (x - lp1);
      lp2 += aLow * (lp1 - lp2); // 2nd-order steep bass isolation
      mp1 += aMid * (x - mp1);
      const bVal = lp2;
      const mVal = mp1 - lp2;
      const hVal = x - mp1;
      sb += bVal * bVal;
      sm += mVal * mVal;
      sh += hVal * hVal;
      sf += x * x;
    }
    const cnt = Math.max(1, end - start);
    bass[i] = Math.sqrt(sb / cnt);
    mid[i] = Math.sqrt(sm / cnt);
    high[i] = Math.sqrt(sh / cnt);
    full[i] = Math.sqrt(sf / cnt);
  }

  percentileNorm(bass, 0.94);
  percentileNorm(mid, 0.94);
  percentileNorm(high, 0.94);
  percentileNorm(full, 0.95);

  // Spectral-band onset flux (emphasizes bass punch + full transient)
  const flux = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    const db = Math.max(0, bass[i] - bass[i - 1]);
    const dm = Math.max(0, mid[i] - mid[i - 1]);
    const df = Math.max(0, full[i] - full[i - 1]);
    flux[i] = db * 1.65 + dm * 0.45 + df * 0.65;
  }

  // Adaptive local mean threshold beat picking
  const win = Math.round(ANALYSIS_RATE * 0.35);
  const minGap = Math.round(ANALYSIS_RATE * 0.21); // max ~285 BPM / avoid double triggers
  const sens = Math.max(0.35, Math.min(2.2, sensitivity || 1.0));
  const threshMult = 1.65 / Math.sqrt(sens);
  const beats = [];
  const beatEnv = new Float32Array(n);

  if (knownKicks && knownKicks.length > 0) {
    // Use exact kick positions from generated synth + blend flux hits
    for (const k of knownKicks) {
      const idx = Math.round(k.t * ANALYSIS_RATE);
      if (idx >= 0 && idx < n) {
        beats.push({ t: k.t, strength: Math.min(1, k.vel || 0.95) });
        beatEnv[idx] = Math.max(beatEnv[idx], Math.min(1, k.vel || 0.95));
      }
    }
  } else {
    let lastIdx = -minGap;
    for (let i = 2; i < n - 2; i++) {
      let sum = 0;
      const a = Math.max(0, i - win);
      const b = Math.min(n - 1, i + win);
      for (let k = a; k <= b; k++) sum += flux[k];
      const avg = sum / Math.max(1, b - a + 1);
      const val = flux[i];
      const isPeak = val >= flux[i - 1] && val > flux[i + 1];
      if (isPeak && val > Math.max(0.055 / sens, avg * threshMult) && i - lastIdx >= minGap) {
        const strength = Math.min(1.0, (val / Math.max(avg * threshMult, 0.04)) * 0.58 + bass[i] * 0.35);
        beats.push({ t: i / ANALYSIS_RATE, strength });
        beatEnv[i] = Math.max(beatEnv[i], strength);
        lastIdx = i;
      }
    }
  }

  // Musical decay envelope on beats & gentle smoothing on bands
  const beatDecay = Math.exp(-1 / (ANALYSIS_RATE * 0.14));
  const bandRel = Math.exp(-1 / (ANALYSIS_RATE * 0.085));
  const smoothBass = new Float32Array(n);
  const smoothMid = new Float32Array(n);
  const smoothHigh = new Float32Array(n);
  const smoothEnergy = new Float32Array(n);
  const beatPhase = new Float32Array(n);

  let bCur = 0, mCur = 0, hCur = 0, eCur = 0, btCur = 0, phase = 0;
  for (let i = 0; i < n; i++) {
    bCur = bass[i] > bCur ? bass[i] * 0.7 + bCur * 0.3 : bCur * bandRel + bass[i] * (1 - bandRel);
    mCur = mid[i] > mCur ? mid[i] * 0.65 + mCur * 0.35 : mCur * bandRel + mid[i] * (1 - bandRel);
    hCur = high[i] > hCur ? high[i] * 0.65 + hCur * 0.35 : hCur * bandRel + high[i] * (1 - bandRel);
    eCur = eCur * 0.94 + full[i] * 0.06;

    // Combine explicit beat spikes with reactive transient impulse
    const impulse = Math.max(beatEnv[i], Math.min(0.85, flux[i] * 1.45 * sens));
    btCur = impulse > btCur ? impulse : btCur * beatDecay;
    beatEnv[i] = Math.min(1.0, btCur);
    smoothBass[i] = Math.min(1.0, bCur);
    smoothMid[i] = Math.min(1.0, mCur);
    smoothHigh[i] = Math.min(1.0, hCur);
    smoothEnergy[i] = Math.min(1.0, eCur);

    // Beat-warped monotonic time accumulator (accelerates cleanly on kicks/bass)
    phase += (1 / ANALYSIS_RATE) * (0.25 + beatEnv[i] * 2.1 + smoothBass[i] * 0.85);
    beatPhase[i] = phase;
  }

  // Autocorrelation BPM estimator (70..180 BPM) when BPM is not known
  let detectedBpm = knownBpm || 126;
  if (!knownBpm && n > ANALYSIS_RATE * 3) {
    let bestLag = Math.round((60 / 124) * ANALYSIS_RATE);
    let bestScore = -1;
    const minLag = Math.round((60 / 180) * ANALYSIS_RATE);
    const maxLag = Math.round((60 / 72) * ANALYSIS_RATE);
    const limit = Math.min(n, ANALYSIS_RATE * 35); // fast autocorrelation on up to 35s
    for (let lag = minLag; lag <= maxLag; lag++) {
      let score = 0;
      for (let i = 0; i < limit - lag; i += 2) {
        score += flux[i] * flux[i + lag];
      }
      // Subtle preference for typical 95..150 BPM range to avoid half/double-time jumps
      const candBpm = (60 * ANALYSIS_RATE) / lag;
      const prior = candBpm >= 95 && candBpm <= 152 ? 1.08 : 1.0;
      if (score * prior > bestScore) {
        bestScore = score * prior;
        bestLag = lag;
      }
    }
    detectedBpm = Math.round((60 * ANALYSIS_RATE) / bestLag);
  }

  // Downsampled waveform for timeline display (900 bins)
  const bins = 900;
  const wave = new Float32Array(bins);
  const wHop = Math.max(1, Math.floor(totalSamples / bins));
  for (let b = 0; b < bins; b++) {
    let peak = 0;
    const s0 = b * wHop;
    const s1 = Math.min(totalSamples, s0 + wHop);
    for (let k = s0; k < s1; k += 6) {
      const a = Math.max(Math.abs(L[k]), Math.abs(R[k]));
      if (a > peak) peak = a;
    }
    wave[b] = peak;
  }

  return makeAnalysisReader({
    n,
    duration: track.duration || totalSamples / rate,
    bpm: detectedBpm,
    beats,
    bass: smoothBass,
    mid: smoothMid,
    high: smoothHigh,
    beat: beatEnv,
    energy: smoothEnergy,
    beatPhase,
    wave,
  });
}

export function makeSilentAnalysis(bpm = 126, duration = 24) {
  const n = Math.max(1, Math.floor(duration * ANALYSIS_RATE));
  const bass = new Float32Array(n);
  const mid = new Float32Array(n);
  const high = new Float32Array(n);
  const beat = new Float32Array(n);
  const energy = new Float32Array(n);
  const beatPhase = new Float32Array(n);
  const beats = [];
  const spb = 60 / Math.max(60, bpm);
  for (let t = 0; t < duration; t += spb) beats.push({ t, strength: 0.7 });

  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / ANALYSIS_RATE;
    const frac = (t / spb) % 1;
    const bt = Math.exp(-frac * 7.0);
    beat[i] = bt * 0.72;
    bass[i] = bt * 0.65 + 0.15;
    mid[i] = 0.25 + 0.2 * Math.sin(t * 2.1);
    high[i] = 0.2 + 0.2 * Math.cos(t * 3.8);
    energy[i] = 0.55;
    phase += (1 / ANALYSIS_RATE) * (0.35 + bt * 1.4);
    beatPhase[i] = phase;
  }
  return makeAnalysisReader({ n, duration, bpm, beats, bass, mid, high, beat, energy, beatPhase, wave: null });
}

function makeAnalysisReader(data) {
  const { n, bass, mid, high, beat, energy, beatPhase } = data;
  return {
    ...data,
    sampleAt(t) {
      const fIdx = Math.max(0, Math.min(n - 1.0001, t * ANALYSIS_RATE));
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(n - 1, i0 + 1);
      const a = fIdx - i0;
      const mix = (arr) => arr[i0] + (arr[i1] - arr[i0]) * a;
      return {
        bass: mix(bass),
        mid: mix(mid),
        high: mix(high),
        beat: mix(beat),
        energy: mix(energy),
        beatPhase: mix(beatPhase),
      };
    },
  };
}
