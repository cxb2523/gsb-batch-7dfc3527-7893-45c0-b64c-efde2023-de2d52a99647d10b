/**
 * WebGPU texture readback primitives with explicit resource ownership.
 *
 * This module has no runtime imports and references DOM/WebGPU globals only
 * inside function bodies. Playwright serializes the factory functions into the
 * page, while the unit tests in tests/three-backend.test.ts drive the exact
 * same code paths with local stubs instead of a real GPU.
 */

export type ReadbackFormat = "bgra8-unorm" | "rgba8-unorm" | string;

/** Minimal structural surface the readback needs from a GPUBuffer. */
export type ReadbackBuffer = {
  destroy: () => void;
  getMappedRange: () => ArrayBufferLike;
  mapAsync: (mode: number) => Promise<void>;
  unmap: () => void;
};

/**
 * Minimal surface of a GPUTexture. It is opaque to this module and only
 * forwarded into copyTextureToBuffer, so `unknown` is the honest type.
 */
export type ReadbackTexture = unknown;

/** Minimal structural surface the readback needs from a GPUCommandEncoder. */
export type ReadbackEncoder = {
  copyTextureToBuffer: (
    source: { texture: ReadbackTexture },
    destination: { buffer: ReadbackBuffer; bytesPerRow: number },
    extent: { height: number; width: number }
  ) => void;
  finish: () => unknown;
};

/** Minimal structural surface the readback needs from a GPUDevice. */
export type ReadbackDevice = {
  createBuffer: (descriptor: { size: number; usage: number }) => ReadbackBuffer;
  createCommandEncoder: () => ReadbackEncoder;
  queue: { submit: (commands: unknown[]) => void };
};

/** Minimal structural surface the readback needs from a GPUCanvasContext. */
export type ReadbackCanvasContext = {
  getCurrentTexture: () => ReadbackTexture;
};

/** Minimal structural surface the readback needs from a 2D canvas context. */
export type Readback2DContext = {
  createImageData: (width: number, height: number) => ImageDataLike;
  putImageData: (image: ImageDataLike, x: number, y: number) => void;
};

export type ImageDataLike = { data: Uint8ClampedArray };

export type ReadbackCanvasLike = {
  getContext: (kind: "2d") => Readback2DContext | null;
  height: number;
  width: number;
};

export type ReadbackEnvironment = {
  /** Must return a fresh canvas each call so repeated captures never alias. */
  createCanvas: () => ReadbackCanvasLike;
  preferredFormat: ReadbackFormat;
};

/**
 * WebGPU requires bytesPerRow to be a non-zero multiple of 256.
 * Padding is allocated per row and skipped while restoring rgba pixels.
 */
export function paddedBytesPerRow(width: number): number {
  return Math.ceil((width * 4) / 256) * 256;
}

/**
 * Canvas formats are little-endian. BGRA-ordered storage puts the blue channel
 * in the lowest byte; RGBA-ordered storage keeps the red channel first.
 */
export function canvasFormatIsBlueFirst(format: ReadbackFormat): boolean {
  return format.startsWith("bgra");
}

/**
 * Restores one rgba pixel from one four-byte GPU texel, honoring the canvas
 * preferred format. The alpha channel is always last. Returning the channels
 * in the wrong order here produces red/blue-swapped evidence.
 */
export function restoreRgbaPixel(
  texel: ArrayLike<number>,
  blueFirst: boolean
): [number, number, number, number] {
  const red = texel[blueFirst ? 2 : 0] ?? 0;
  const green = texel[1] ?? 0;
  const blue = texel[blueFirst ? 0 : 2] ?? 0;
  const alpha = texel[3] ?? 0;
  return [red, green, blue, alpha];
}

/**
 * Copies a canvas texture into a freshly created 2D canvas through a mapped
 * GPU buffer. The readback buffer is a per-call resource: it is always unmapped
 * (when the mapping succeeded) and destroyed on every path — success, mapping
 * failure, command failure, or 2D canvas creation failure — so no GPU buffer
 * can leak across the two context-pair views.
 */
export async function readWebGpuTextureToCanvas(input: {
  context: ReadbackCanvasContext;
  device: ReadbackDevice;
  environment: ReadbackEnvironment;
  height: number;
  width: number;
}): Promise<ReadbackCanvasLike> {
  const { context, device, environment, height, width } = input;
  // Literals and local helpers on purpose: this function is serialized across
  // the Playwright boundary and cannot resolve module-scope identifiers.
  const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
  const blueFirst = environment.preferredFormat.startsWith("bgra");
  const texture = context.getCurrentTexture();
  const readBuffer = device.createBuffer({
    size: bytesPerRow * height,
    usage: 0x08 + 0x01, // COPY_DST + MAP_READ
  });

  let mapped = false;
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture },
      { buffer: readBuffer, bytesPerRow },
      { height, width }
    );
    device.queue.submit([encoder.finish()]);

    await readBuffer.mapAsync(0x01); // MAP_READ
    mapped = true;
    const bytes = new Uint8Array(readBuffer.getMappedRange());

    const canvas = environment.createCanvas();
    canvas.width = width;
    canvas.height = height;
    const context2d = canvas.getContext("2d");
    if (!context2d) {
      throw new Error("A 2D canvas is required to capture WebGPU evidence.");
    }

    const image = context2d.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      const sourceRow = y * bytesPerRow;
      const targetRow = y * width * 4;
      for (let x = 0; x < width; x += 1) {
        const source = sourceRow + x * 4;
        const target = targetRow + x * 4;
        image.data[target] = bytes[source + (blueFirst ? 2 : 0)] ?? 0;
        image.data[target + 1] = bytes[source + 1] ?? 0;
        image.data[target + 2] = bytes[source + (blueFirst ? 0 : 2)] ?? 0;
        image.data[target + 3] = bytes[source + 3] ?? 0;
      }
    }
    context2d.putImageData(image, 0, 0);
    return canvas;
  } finally {
    // A mapped buffer must be unmapped before destroy; an unmapped or
    // never-mapped buffer can only be destroyed.
    if (mapped) {
      readBuffer.unmap();
    }
    readBuffer.destroy();
  }
}
