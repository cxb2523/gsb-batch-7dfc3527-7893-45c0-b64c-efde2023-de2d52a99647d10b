// Interactive Beat-Waveform & Multi-Scene Timeline

import { trShaderName } from "../core/i18n.js";

const SCENE_COLORS = ["#2b2621", "#3a2820", "#272d25", "#352e22"];

export class Timeline {
  constructor(el, canvas, studio, onSeek) {
    this.el = el;
    this.canvas = canvas;
    this.studio = studio;
    this.onSeek = onSeek;

    const seekFromEvent = (e) => {
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      onSeek(x * studio.recipe.duration);
    };

    let dragging = false;
    el.addEventListener("pointerdown", (e) => {
      dragging = true;
      el.setPointerCapture(e.pointerId);
      seekFromEvent(e);
    });
    el.addEventListener("pointermove", (e) => dragging && seekFromEvent(e));
    el.addEventListener("pointerup", () => (dragging = false));
    el.addEventListener("keydown", (e) => {
      const t = studio.player.position();
      if (e.key === "ArrowRight") onSeek(Math.min(studio.recipe.duration, t + (e.shiftKey ? 4 : 0.5)));
      else if (e.key === "ArrowLeft") onSeek(Math.max(0, t - (e.shiftKey ? 4 : 0.5)));
      else if (e.key === "Home") onSeek(0);
      else return;
      e.preventDefault();
    });
  }

  draw(t) {
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(c.clientWidth * dpr);
    const H = Math.round(c.clientHeight * dpr);
    if (!W || !H) return;
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const g = c.getContext("2d");
    const r = this.studio.recipe;
    const dur = Math.max(0.1, r.duration);
    const X = (sec) => (sec / dur) * W;

    g.clearRect(0, 0, W, H);

    // 1. Multi-scene bar at top
    const top = 6 * dpr;
    const barH = 18 * dpr;
    const scenes = this.studio.scenes;
    const segLen = dur / Math.max(1, scenes.length);
    g.font = `600 ${9.5 * dpr}px ui-monospace, Consolas, monospace`;
    g.textBaseline = "middle";
    for (let i = 0; i < scenes.length; i++) {
      const x0 = X(i * segLen);
      const x1 = X((i + 1) * segLen);
      g.fillStyle = SCENE_COLORS[i % SCENE_COLORS.length];
      g.fillRect(x0 + 1, top, Math.max(1, x1 - x0 - 2), barH);
      g.fillStyle = "rgba(255,255,255,0.88)";
      if (x1 - x0 > 55 * dpr) {
        g.fillText(trShaderName(scenes[i]).toUpperCase(), x0 + 7 * dpr, top + barH / 2);
      }
    }

    // Seamless loop blend zone indicator on the right edge
    const loopX = this.studio.loopWindow?.() || 0;
    if (loopX > 0.01) {
      const lx0 = X(dur - loopX);
      const grad = g.createLinearGradient(lx0, 0, W, 0);
      grad.addColorStop(0, "rgba(232, 90, 36, 0)");
      grad.addColorStop(1, "rgba(232, 90, 36, 0.62)");
      g.fillStyle = grad;
      g.fillRect(lx0, top, W - lx0, barH);
      g.fillStyle = "rgba(232, 90, 36, 0.7)";
      g.fillRect(0, top, 2 * dpr, barH);
      if (W - lx0 > 34 * dpr) {
        g.fillStyle = "rgba(255,255,255,0.92)";
        g.textAlign = "right";
        g.fillText("LOOP", W - 6 * dpr, top + barH / 2);
        g.textAlign = "left";
      }
    }

    // 2. Waveform + Beat ticks
    const wy = top + barH + 7 * dpr;
    const wh = H - wy - 10 * dpr;
    g.fillStyle = "#24211d";
    g.fillRect(0, wy + wh / 2, W, 1);

    const an = this.studio.analysis;
    if (an?.wave) {
      const wave = an.wave;
      const n = wave.length;
      const step = Math.max(1, Math.round(dpr));
      for (let x = 0; x < W; x += step) {
        const idx = Math.floor((x / W) * n);
        const v = wave[idx] || 0;
        const h = Math.max(1.5, v * wh * 0.92);
        const passed = x <= X(t);
        g.fillStyle = passed ? "rgba(240, 236, 228, 0.72)" : "rgba(156, 149, 138, 0.36)";
        g.fillRect(x, wy + (wh - h) / 2, step, h);
      }
    }

    // Detected beats (warm signal-orange / brass markers)
    if (an?.beats?.length) {
      for (const b of an.beats) {
        const bx = X(b.t);
        const alpha = 0.22 + 0.55 * (b.strength || 0.7);
        g.fillStyle = `rgba(214, 162, 74, ${alpha})`;
        g.fillRect(bx - dpr * 0.5, wy, dpr, wh);
        g.fillStyle = "rgba(232, 90, 36, 0.92)";
        g.fillRect(bx - dpr, H - 6 * dpr, 2 * dpr, 4 * dpr);
      }
    }

    // 3. Playhead
    const px = X(t);
    g.fillStyle = "#e85a24";
    g.fillRect(px - dpr, 0, 2 * dpr, H);
    g.beginPath();
    g.moveTo(px - 5 * dpr, 0);
    g.lineTo(px + 5 * dpr, 0);
    g.lineTo(px, 6 * dpr);
    g.fill();

    this.el.setAttribute("aria-valuenow", t.toFixed(1));
    this.el.setAttribute("aria-valuemax", dur);
  }
}
