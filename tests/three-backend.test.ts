import { expect, test } from "bun:test";
import {
  canvasFormatIsBlueFirst,
  paddedBytesPerRow,
  type Readback2DContext,
  type ReadbackBuffer,
  type ReadbackCanvasLike,
  type ReadbackDevice,
  type ReadbackEncoder,
  readWebGpuTextureToCanvas,
  restoreRgbaPixel,
} from "../src/webgpu-readback.js";
import type {
  OwnedWebGPURenderer,
  WebGpuReadbackPrimitives,
} from "../src/webgpu-session.js";
import { createWebGpuSession } from "../src/webgpu-session.js";

const MAP_FAILURE = /mapAsync failed/;
const COPY_FAILURE = /copy failed/;
const CANVAS_FAILURE = /2D canvas/;
const ADAPTER_FAILURE = /GPU adapter/;

class StubBuffer implements ReadbackBuffer {
  destroyed = false;
  mapped = false;
  unmapCount = 0;
  readonly #bytes: Uint8Array;
  readonly #failMap: boolean;

  constructor(size: number, bytes: Uint8Array | undefined, failMap: boolean) {
    this.#bytes = bytes ?? new Uint8Array(size);
    this.#failMap = failMap;
  }

  destroy(): void {
    this.destroyed = true;
  }

  getMappedRange(): ArrayBuffer {
    return this.#bytes.buffer as ArrayBuffer;
  }

  mapAsync(): Promise<void> {
    if (this.#failMap) {
      return Promise.reject(new Error("stub mapAsync failed deliberately"));
    }
    this.mapped = true;
    return Promise.resolve();
  }

  unmap(): void {
    this.unmapCount += 1;
    this.mapped = false;
  }
}

const noop = (): undefined => undefined;

function make2dContext(drawCalls: string[]): Readback2DContext {
  return {
    createImageData: (width, height) => ({
      data: new Uint8ClampedArray(width * height * 4),
    }),
    putImageData: () => {
      drawCalls.push("putImageData");
    },
  };
}

function makeDevice(input: {
  buffers: StubBuffer[];
  failMap?: boolean;
  submitFail?: boolean;
  backing?: Uint8Array;
}): ReadbackDevice {
  const encoder: ReadbackEncoder = {
    copyTextureToBuffer: noop,
    finish: () => ({}),
  };
  return {
    createBuffer: (descriptor) => {
      const buffer = new StubBuffer(
        descriptor.size,
        input.backing,
        input.failMap ?? false
      );
      input.buffers.push(buffer);
      return buffer;
    },
    createCommandEncoder: () => {
      if (input.submitFail) {
        return {
          copyTextureToBuffer: () => {
            throw new Error("stub copy failed deliberately");
          },
          finish: () => ({}),
        };
      }
      return encoder;
    },
    queue: {
      submit: noop,
    },
  };
}

function makeEnvironment(
  format: string,
  drawCalls: string[],
  contextFailure = false
) {
  return {
    createCanvas: (): ReadbackCanvasLike => {
      const canvas: ReadbackCanvasLike = {
        getContext: () => (contextFailure ? null : make2dContext(drawCalls)),
        height: 0,
        width: 0,
      };
      return canvas;
    },
    preferredFormat: format,
  };
}

test("paddedBytesPerRow rounds up to 256-byte multiples", () => {
  expect(paddedBytesPerRow(1)).toBe(256);
  expect(paddedBytesPerRow(64)).toBe(256);
  expect(paddedBytesPerRow(65)).toBe(512);
});

test("channel order follows the canvas preferred format", () => {
  expect(canvasFormatIsBlueFirst("bgra8-unorm")).toBe(true);
  expect(canvasFormatIsBlueFirst("rgba8-unorm")).toBe(false);

  // Texel bytes are little-endian storage order.
  const bgraTexel = [10, 20, 30, 255];
  expect(restoreRgbaPixel(bgraTexel, true)).toEqual([30, 20, 10, 255]);
  const rgbaTexel = [30, 20, 10, 255];
  expect(restoreRgbaPixel(rgbaTexel, false)).toEqual([30, 20, 10, 255]);
});

test("WebGPU two-view success requests one adapter and one device and reuses the renderer", async () => {
  const adapterRequests: unknown[] = [];
  const deviceRequests: unknown[] = [];
  const disposals: unknown[] = [];
  const drawCalls: string[] = [];
  const buffers: StubBuffer[] = [];

  // One padded 2x1 BGRA row: [B,G,R,A][B,G,R,A] then padding.
  const backing = new Uint8Array(256);
  backing.set([10, 20, 30, 255, 40, 50, 60, 255]);

  const adapter = {
    features: new Set<string>(),
    info: {
      architecture: "stub-arch",
      description: "stub adapter",
      device: "stub device",
      isFallbackAdapter: false,
      vendor: "stub-vendor",
    },
    requestDevice: () => {
      deviceRequests.push("device");
      return Promise.resolve({ id: "shared-device" });
    },
  };
  const gpu = {
    getPreferredCanvasFormat: () => "bgra8-unorm",
    requestAdapter: () => {
      adapterRequests.push("adapter");
      return Promise.resolve(adapter);
    },
  } as unknown as GPU;

  const canvasElement = { height: 2, isConnected: true, width: 2 };
  const renderer = {
    backend: {
      context: { getCurrentTexture: () => ({}) },
      device: makeDevice({ backing, buffers }) as unknown,
      isWebGPUBackend: true,
    },
    dispose: () => disposals.push("dispose"),
    domElement: canvasElement,
    render: noop,
    setClearColor: noop,
    setPixelRatio: noop,
    setSize: noop,
  } as unknown as OwnedWebGPURenderer;

  const primitives: WebGpuReadbackPrimitives = {
    canvasFormatIsBlueFirst,
    paddedBytesPerRow,
    readWebGpuTextureToCanvas: readWebGpuTextureToCanvas as never,
    restoreRgbaPixel,
  };

  const session = createWebGpuSession({
    environment: {
      createWebGpuRenderer: () => Promise.resolve(renderer),
      document: {
        body: { append: noop },
        createElement: () =>
          makeEnvironment("bgra8-unorm", drawCalls).createCanvas(),
        getElementById: () => null,
      } as unknown as Document,
      gpu,
    },
    primitives,
    requested: "webgpu",
  });

  // Two views resolve against the same session.
  const first = await session.resolveHandle();
  const second = await session.resolveHandle();
  expect(second).toBe(first);
  expect(adapterRequests).toEqual(["adapter"]);
  expect(deviceRequests).toEqual(["device"]);
  expect(session.getState().renderer).toBe(renderer);
  expect(first.graphics.actual).toBe("webgpu");
  expect(first.graphics.adapter.vendor).toBe("stub-vendor");

  // Each view performs its own readback; every per-call buffer is released.
  const canvasA = await first.captureCanvas();
  const canvasB = await second.captureCanvas();
  expect(canvasA).not.toBe(canvasB);
  expect(buffers).toHaveLength(2);
  for (const buffer of buffers) {
    expect(buffer.destroyed).toBe(true);
    expect(buffer.unmapCount).toBe(1);
  }
  expect(drawCalls).toEqual(["putImageData", "putImageData"]);

  // Teardown disposes the shared renderer exactly once.
  await session.teardown();
  await session.teardown();
  expect(disposals).toEqual(["dispose"]);
  expect(session.getState().renderer).toBeNull();
  expect(session.getState().device).toBeNull();
});

test("readback failure during mapping still unbinds and destroys the buffer", async () => {
  const buffers: StubBuffer[] = [];
  const drawCalls: string[] = [];
  const device = makeDevice({ buffers, failMap: true });

  await expect(
    readWebGpuTextureToCanvas({
      context: { getCurrentTexture: () => ({}) },
      device,
      environment: makeEnvironment("bgra8-unorm", drawCalls),
      height: 1,
      width: 1,
    })
  ).rejects.toThrow(MAP_FAILURE);

  expect(buffers).toHaveLength(1);
  expect(buffers[0]?.destroyed).toBe(true);
  // Mapping failed, so unmap must not be attempted against an unmapped buffer.
  expect(buffers[0]?.unmapCount).toBe(0);
  expect(drawCalls).toEqual([]);
});

test("command encoding failure releases the buffer without mapping it", async () => {
  const buffers: StubBuffer[] = [];
  const device = makeDevice({ buffers, submitFail: true });

  await expect(
    readWebGpuTextureToCanvas({
      context: { getCurrentTexture: () => ({}) },
      device,
      environment: makeEnvironment("rgba8-unorm", []),
      height: 1,
      width: 1,
    })
  ).rejects.toThrow(COPY_FAILURE);

  expect(buffers[0]?.destroyed).toBe(true);
  expect(buffers[0]?.unmapCount).toBe(0);
});

test("2D canvas creation failure still unmaps and destroys the readback buffer", async () => {
  const buffers: StubBuffer[] = [];
  const backing = new Uint8Array(256);
  const device = makeDevice({ backing, buffers });

  await expect(
    readWebGpuTextureToCanvas({
      context: { getCurrentTexture: () => ({}) },
      device,
      environment: makeEnvironment("bgra8-unorm", [], true),
      height: 1,
      width: 1,
    })
  ).rejects.toThrow(CANVAS_FAILURE);

  expect(buffers).toHaveLength(1);
  expect(buffers[0]?.destroyed).toBe(true);
  expect(buffers[0]?.unmapCount).toBe(1);
});

test("BGRA and RGBA readback restore rgba channels without swapping red and blue", async () => {
  const drawCalls: string[] = [];
  const capturedImages: Uint8ClampedArray[] = [];
  const environment = {
    createCanvas: () => ({
      getContext: () => ({
        createImageData: (width: number, height: number) => ({
          data: new Uint8ClampedArray(width * height * 4),
        }),
        putImageData: (image: { data: Uint8ClampedArray }) => {
          capturedImages.push(image.data);
          drawCalls.push("putImageData");
        },
      }),
      height: 0,
      width: 0,
    }),
  };

  // One 2x1 row: red pixel then blue pixel, in storage order.
  const bgraBacking = new Uint8Array(256);
  bgraBacking.set([0, 0, 255, 255, 255, 0, 0, 255]);
  await readWebGpuTextureToCanvas({
    context: { getCurrentTexture: () => ({}) },
    device: makeDevice({ backing: bgraBacking, buffers: [] }),
    environment: { ...environment, preferredFormat: "bgra8-unorm" },
    height: 1,
    width: 2,
  });
  const [bgraImage] = capturedImages;
  expect([...(bgraImage?.subarray(0, 4) ?? [])]).toEqual([255, 0, 0, 255]);
  expect([...(bgraImage?.subarray(4, 8) ?? [])]).toEqual([0, 0, 255, 255]);

  const rgbaBacking = new Uint8Array(256);
  rgbaBacking.set([255, 0, 0, 255, 0, 0, 255, 255]);
  await readWebGpuTextureToCanvas({
    context: { getCurrentTexture: () => ({}) },
    device: makeDevice({ backing: rgbaBacking, buffers: [] }),
    environment: { ...environment, preferredFormat: "rgba8-unorm" },
    height: 1,
    width: 2,
  });
  const [, rgbaImage] = capturedImages;
  expect([...(rgbaImage?.subarray(0, 4) ?? [])]).toEqual([255, 0, 0, 255]);
  expect([...(rgbaImage?.subarray(4, 8) ?? [])]).toEqual([0, 0, 255, 255]);
});

test("session surfaces a missing adapter without allocating a renderer", async () => {
  const session = createWebGpuSession({
    environment: {
      createWebGpuRenderer: () =>
        Promise.reject(
          new Error("renderer must not be created without an adapter")
        ),
      document: {} as Document,
      gpu: {
        getPreferredCanvasFormat: () => "bgra8-unorm",
        requestAdapter: () => Promise.resolve(null),
      } as unknown as GPU,
    },
    primitives: {
      canvasFormatIsBlueFirst,
      paddedBytesPerRow,
      readWebGpuTextureToCanvas: readWebGpuTextureToCanvas as never,
      restoreRgbaPixel,
    },
    requested: "webgpu",
  });

  await expect(session.resolveHandle()).rejects.toThrow(ADAPTER_FAILURE);
  expect(session.getState().adapter).toBeNull();
  expect(session.getState().renderer).toBeNull();
});
