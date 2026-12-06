// Gapless Web Audio Player synchronized to the preview clock

export class AudioPlayer {
  constructor() {
    this.ctx = null;
    this.buffer = null;
    this.source = null;
    this.playing = false;
    this.repeat = true;
    this.offset = 0;
    this.startedAt = 0;
    this.duration = 24;
    this.silentStart = 0;
    this.onended = null;
  }

  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({
        sampleRate: 48000,
        latencyHint: "playback",
      });
    }
    return this.ctx;
  }

  setMix(mix, duration) {
    this.duration = duration;
    if (!mix) {
      this.buffer = null;
    } else {
      const ctx = this.ensure();
      const b = ctx.createBuffer(2, mix.left.length, mix.rate);
      b.copyToChannel(mix.left, 0);
      b.copyToChannel(mix.right, 1);
      this.buffer = b;
    }
    if (this.offset > duration) this.offset = 0;
    this.restartIfPlaying();
  }

  setRepeat(on) {
    this.repeat = !!on;
    this.restartIfPlaying();
  }

  restartIfPlaying() {
    if (!this.playing) return;
    const pos = this.position();
    this.stopSource();
    this.startAt(pos);
  }

  elapsed() {
    return this.buffer
      ? this.ctx.currentTime - this.startedAt
      : (performance.now() - this.silentStart) / 1000;
  }

  loopLength() {
    return this.buffer ? Math.min(this.buffer.duration, this.duration) : this.duration;
  }

  position() {
    if (!this.playing) return this.offset;
    const p = this.offset + Math.max(0, this.elapsed());
    const len = this.loopLength();
    if (this.repeat && len > 0) return p % len;
    return Math.min(this.duration, p);
  }

  startAt(pos) {
    this.offset = Math.max(0, Math.min(this.duration, pos));
    if (this.repeat && this.offset >= this.duration - 0.001) this.offset = 0;
    if (this.buffer) {
      const ctx = this.ensure();
      if (ctx.state === "suspended") ctx.resume();
      const s = ctx.createBufferSource();
      s.buffer = this.buffer;
      if (this.repeat) {
        s.loop = true;
        s.loopStart = 0;
        s.loopEnd = Math.min(this.buffer.duration, this.duration);
      }
      s.connect(ctx.destination);
      this.startedAt = ctx.currentTime + 0.025;
      s.start(this.startedAt, this.offset);
      this.source = s;
    } else {
      this.silentStart = performance.now();
    }
    this.playing = true;
  }

  play(from = null) {
    if (this.playing) return;
    let pos = from ?? this.offset;
    if (pos >= this.duration - 0.05) pos = 0;
    this.startAt(pos);
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.position();
    this.stopSource();
    this.playing = false;
  }

  seek(t) {
    const was = this.playing;
    if (was) this.stopSource();
    this.playing = false;
    this.offset = Math.max(0, Math.min(this.duration, t));
    if (was) this.startAt(this.offset);
  }

  stopSource() {
    if (this.source) {
      try { this.source.stop(); } catch {}
      this.source.disconnect();
      this.source = null;
    }
  }

  tick() {
    if (this.playing && !this.repeat && this.position() >= this.duration - 0.001) {
      this.pause();
      this.offset = this.duration;
      this.onended?.();
    }
  }
}
