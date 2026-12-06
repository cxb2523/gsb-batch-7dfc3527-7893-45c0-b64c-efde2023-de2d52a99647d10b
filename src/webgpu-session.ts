/**
 * Browser-side WebGPU session ownership.
 *
 * A context pair renders two views against the same fixture page. WebGPU
 * adapters, devices, and renderers are expensive and the Three.js
 * WebGPUBackend destroys its device on dispose, so this session requests the
 * adapter and device once, constructs one renderer on top of them, and reuses
 * that renderer for every view. Teardown happens exactly once.
 *
 * The module has no runtime value imports (type imports are erased), and the
 * exported factory is self-contained: Playwright serializes it into the page
 * while the unit tests drive the exact same code with local stubs.
 */

import type { GraphicsInfo, ThreeBackend } from "./three-backend.js";

/** Renderer surface the session relies on; satisfied by both Three.js backends. */
export type SessionRenderer = {
  domElement: { height: number; isConnected: boolean; width: number };
  dispose: () => void;
  render: (scene: unknown, camera: unknown) => void;
  compileAsync?: (scene: unknown, camera: unknown) => Promise<void>;
  outputColorSpace?: unknown;
  toneMapping?: unknown;
  toneMappingExposure?: unknown;
  setClearColor: (color: unknown, alpha?: number) => void;
  setPixelRatio: (ratio: number) => void;
  setSize: (width: number, height: number, updateStyle: boolean) => void;
};

export type OwnedWebGPURenderer = SessionRenderer & {
  backend: {
    context: { getCurrentTexture: () => unknown };
    device: unknown;
    isWebGPUBackend?: boolean;
  };
};

export type SessionHandle = {
  captureCanvas: () => Promise<HTMLCanvasElement>;
  graphics: GraphicsInfo;
  renderFrame: (
    scene: unknown,
    camera: unknown,
    viewport: unknown,
    draw?: (context: unknown) => unknown
  ) => Promise<void>;
  renderer: SessionRenderer;
};

export type SessionState = {
  adapter: GPUAdapter | null;
  device: GPUDevice | null;
  handle: SessionHandle | null;
  renderer: OwnedWebGPURenderer | null;
};

export type WebGpuSessionEnvironment = {
  createWebGpuRenderer: (descriptor: {
    alpha: boolean;
    antialias: boolean;
    device?: GPUDevice;
  }) => Promise<OwnedWebGPURenderer>;
  document: Document;
  gpu: GPU;
};

export type WebGpuReadbackPrimitives = {
  canvasFormatIsBlueFirst: (format: string) => boolean;
  paddedBytesPerRow: (width: number) => number;
  readWebGpuTextureToCanvas: (input: unknown) => Promise<HTMLCanvasElement>;
  restoreRgbaPixel: (
    texel: ArrayLike<number>,
    blueFirst: boolean
  ) => [number, number, number, number];
};

/**
 * Creates the session state container and an idempotent handle factory.
 * Repeated factory calls return the same renderer handle, so a two-view
 * lifecycle performs exactly one adapter request and one device request.
 *
 * The primitives argument bundles the readback helpers so the serialized
 * function never resolves a bare module identifier inside the browser.
 */
export function createWebGpuSession(input: {
  environment: WebGpuSessionEnvironment;
  primitives: WebGpuReadbackPrimitives;
  requested: ThreeBackend;
}): {
  getState: () => SessionState;
  resolveHandle: () => Promise<SessionHandle>;
  teardown: () => void;
} {
  const { environment, primitives, requested } = input;
  const state: SessionState = {
    adapter: null,
    device: null,
    handle: null,
    renderer: null,
  };

  function graphicsFromAdapter(adapter: GPUAdapter | null): GraphicsInfo {
    // Local helper on purpose: this factory is serialized across the Playwright
    // boundary, so it cannot reference any module-scope identifier.
    const text = (value: unknown): string | null =>
      typeof value === "string" && value.length > 0 ? value : null;
    const architecture = text(adapter?.info.architecture);
    const description = text(adapter?.info.description);
    const device = text(adapter?.info.device);
    const vendor = text(adapter?.info.vendor);
    const isFallbackAdapter = adapter ? adapter.info.isFallbackAdapter : null;
    return {
      actual: "webgpu",
      adapter: {
        architecture,
        available: Boolean(adapter),
        description,
        device,
        isFallbackAdapter,
        vendor,
      },
      fallback: false,
      rasterizer:
        [
          "WebGPU",
          vendor,
          architecture,
          isFallbackAdapter ? "fallback-adapter" : null,
        ]
          .filter(Boolean)
          .join(" ") || "WebGPU",
      renderer: "WebGPURenderer",
      requested,
    };
  }

  async function resolveHandle(): Promise<SessionHandle> {
    if (state.handle && state.renderer) {
      return state.handle;
    }
    const adapter =
      (await environment.gpu.requestAdapter({
        powerPreference: "high-performance",
      })) ?? null;
    if (!adapter) {
      throw new Error(
        "WebGPU was requested, but Chromium did not provide a GPU adapter. Run sceneproof doctor or request --three-backend webgl."
      );
    }
    const device = await adapter.requestDevice({
      requiredFeatures: [...adapter.features] as GPUFeatureName[],
    });

    const renderer = await environment.createWebGpuRenderer({
      alpha: true,
      antialias: true,
      device,
    });
    if (renderer.backend.isWebGPUBackend !== true) {
      renderer.dispose();
      throw new Error(
        "WebGPU was requested, but Three.js fell back to WebGL2. SceneProof refuses silent backend fallback; run sceneproof doctor and use --three-backend webgl when WebGPU is unavailable."
      );
    }
    if (!renderer.domElement.isConnected) {
      (
        environment.document.getElementById("uiscene-root") ??
        environment.document.body
      ).append(renderer.domElement as unknown as Node);
    }

    const graphics = graphicsFromAdapter(adapter);
    const handle: SessionHandle = {
      captureCanvas: async () =>
        primitives.readWebGpuTextureToCanvas({
          context: renderer.backend.context,
          device: renderer.backend.device,
          environment: {
            createCanvas: () => environment.document.createElement("canvas"),
            preferredFormat: environment.gpu.getPreferredCanvasFormat(),
          },
          height: renderer.domElement.height,
          width: renderer.domElement.width,
        }),
      graphics,
      renderer,
      renderFrame: async (scene, camera, viewport, draw) => {
        if (draw) {
          await draw({ camera, renderer, scene, viewport });
          return;
        }
        await renderer.compileAsync?.(scene, camera);
        renderer.render(scene, camera);
      },
    };

    state.adapter = adapter;
    state.device = device;
    state.renderer = renderer;
    state.handle = handle;
    return handle;
  }

  function teardown(): void {
    // Renderer dispose destroys the shared device through WebGPUBackend; run
    // it once so a failed view cannot leak or double-destroy GPU resources.
    const { renderer } = state;
    state.handle = null;
    state.renderer = null;
    renderer?.dispose();
    state.device = null;
    state.adapter = null;
  }

  return { getState: () => state, resolveHandle, teardown };
}
