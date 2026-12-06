// Live 60 FPS HDR Preview Display via WebGPU (rgba16float + extended tone mapping)
// Zero-copy GPU-to-GPU blit from an RGBA16F WebGL2 canvas straight to the HDR swapchain.

export class HdrDisplay {
  constructor(canvas, onDisplayChange = null) {
    this.canvas = canvas;
    this.onDisplayChange = onDisplayChange;
    this.ready = false;
    this.device = null;
    this.ctx = null;
    this.colorSpace = "display-p3-linear";
    this.w = 0;
    this.h = 0;
    this._errorLogged = false;

    this._mq = typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(dynamic-range: high)")
      : null;
    this.displayHdr = !!this._mq?.matches;
    if (this._mq) {
      const handle = (e) => {
        this.displayHdr = !!e.matches;
        this.onDisplayChange?.(this.displayHdr);
      };
      if (this._mq.addEventListener) this._mq.addEventListener("change", handle);
      else if (this._mq.addListener) this._mq.addListener(handle);
    }
  }

  async init() {
    if (this.ready) return true;
    if (typeof navigator === "undefined" || !navigator.gpu) return false;
    if (typeof WebGL2RenderingContext === "undefined" || typeof WebGL2RenderingContext.prototype.drawingBufferStorage !== "function") {
      return false;
    }
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) return false;
      const device = await adapter.requestDevice();
      const ctx = this.canvas.getContext("webgpu");
      if (!ctx) return false;

      let configured = false;
      for (const cs of ["display-p3-linear", "srgb-linear"]) {
        try {
          ctx.configure({
            device,
            format: "rgba16float",
            colorSpace: cs,
            toneMapping: { mode: "extended" },
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
            alphaMode: "opaque",
          });
          this.colorSpace = cs;
          configured = true;
          break;
        } catch {}
      }
      if (!configured) return false;

      this.device = device;
      this.ctx = ctx;
      this.ready = true;
      device.lost.then(() => {
        this.ready = false;
        this.setVisible(false);
        this.onDisplayChange?.(this.displayHdr);
      });
      this.onDisplayChange?.(this.displayHdr);
      return true;
    } catch {
      return false;
    }
  }

  present(srcCanvas) {
    if (!this.ready || !this.ctx || !this.device || !srcCanvas) return false;
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    if (w < 1 || h < 1) return false;
    try {
      if (this.w !== w || this.h !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.w = w;
        this.h = h;
      }
      const dst = this.ctx.getCurrentTexture();
      this.device.queue.copyExternalImageToTexture(
        { source: srcCanvas },
        { texture: dst, colorSpace: this.colorSpace },
        [w, h]
      );
      return true;
    } catch (e) {
      if (!this._errorLogged) {
        this._errorLogged = true;
        console.warn("HDR Live Preview fallback to SDR:", e);
      }
      return false;
    }
  }

  setVisible(on) {
    if (!this.canvas) return;
    const wantHidden = !on;
    if (this.canvas.hidden !== wantHidden) this.canvas.hidden = wantHidden;
  }
}
