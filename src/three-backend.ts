import type { Page } from "playwright-core";
import {
  canvasFormatIsBlueFirst,
  paddedBytesPerRow,
  readWebGpuTextureToCanvas,
  restoreRgbaPixel,
} from "./webgpu-readback.js";
import {
  createWebGpuSession,
  type SessionHandle,
  type WebGpuReadbackPrimitives,
  type WebGpuSessionEnvironment,
} from "./webgpu-session.js";

export type ThreeBackend = "webgl" | "webgpu";

export type GraphicsInfo = {
  actual: "webgl" | "webgpu";
  adapter: {
    architecture: string | null;
    available: boolean;
    description: string | null;
    device: string | null;
    isFallbackAdapter: boolean | null;
    vendor: string | null;
  };
  fallback: boolean;
  rasterizer: string | null;
  renderer: "WebGLRenderer" | "WebGPURenderer";
  requested: ThreeBackend;
};

export type BrowserRendererHandle = {
  captureCanvas: () => Promise<HTMLCanvasElement>;
  graphics: GraphicsInfo;
  ownsRenderer: boolean;
  pipeline: (
    draw?: import("./three-fixture.js").ThreeFixtureResult["draw"]
  ) => ThreePipelineInfo;
  renderFrame: (
    scene: import("three").Scene,
    camera: import("three").Camera,
    viewport: import("./three-fixture.js").ThreeFixtureDrawContext["viewport"],
    draw?: import("./three-fixture.js").ThreeFixtureResult["draw"]
  ) => Promise<void>;
  renderer:
    | import("three").WebGLRenderer
    | import("three/webgpu").WebGPURenderer;
};

export type ThreePipelineInfo = {
  drawOwner: "fixture" | "sceneproof";
  outputColorSpace: string;
  rendererOwner: "fixture" | "sceneproof";
  toneMapping: string;
  toneMappingExposure: number;
};

type SessionRuntime = {
  getState: () => {
    adapter: GPUAdapter | null;
    device: GPUDevice | null;
  };
  resolveHandle: () => Promise<SessionHandle>;
  teardown: () => void;
};

/**
 * Serializes the imported readback/session factories into the fixture page.
 * Playwright can only move self-contained functions across the boundary; the
 * readback helpers are rebuilt in one namespace object and handed to the
 * session factory as explicit primitives, so the browser executes exactly the
 * code covered by the local stub tests.
 */
async function installWebGpuFactories(page: Page): Promise<void> {
  await page.evaluate(
    (factories) => {
      if (Reflect.has(window, factories.namespace)) {
        return;
      }
      const primitives: WebGpuReadbackPrimitives = {
        canvasFormatIsBlueFirst: new Function(
          `return (${factories.readback.canvasFormatIsBlueFirst})`
        )(),
        paddedBytesPerRow: new Function(
          `return (${factories.readback.paddedBytesPerRow})`
        )(),
        readWebGpuTextureToCanvas: new Function(
          `return (${factories.readback.readWebGpuTextureToCanvas})`
        )(),
        restoreRgbaPixel: new Function(
          `return (${factories.readback.restoreRgbaPixel})`
        )(),
      };
      const sessionFactory = new Function(
        "primitives",
        `return (${factories.sessionFactory})`
      )(primitives) as typeof createWebGpuSession;
      Reflect.set(window, factories.namespace, {
        createWebGpuSession: sessionFactory,
        primitives,
      });
    },
    {
      namespace: "__SCENEPROOF_WEBGPU__",
      readback: {
        canvasFormatIsBlueFirst: canvasFormatIsBlueFirst.toString(),
        paddedBytesPerRow: paddedBytesPerRow.toString(),
        readWebGpuTextureToCanvas: readWebGpuTextureToCanvas.toString(),
        restoreRgbaPixel: restoreRgbaPixel.toString(),
      },
      sessionFactory: createWebGpuSession.toString(),
    }
  );
}

/**
 * Releases a SceneProof-owned WebGPU session after a failed view. Renderer
 * disposal destroys the shared device; the cached session makes the operation
 * idempotent so neither success nor failure can leak GPU resources.
 */
export async function releaseThreeWebGpuSession(page: Page): Promise<void> {
  await page.evaluate(() => {
    const runtime = Reflect.get(window, "__UISCENE_THREE__") as
      | { webgpuSession?: SessionRuntime }
      | undefined;
    return runtime?.webgpuSession?.teardown();
  });
}

/**
 * Installs backend policy into a prepared fixture without initializing a GPU
 * renderer. WebGPU initialization and the first render must share the consuming
 * browser task: separating them can invalidate SwiftShader's external objects.
 */
export async function ensureThreeRenderer(
  page: Page,
  requested: ThreeBackend
): Promise<void> {
  await installWebGpuFactories(page);
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: This serialized browser boundary owns backend selection, strict compatibility, initialization, and provenance as one atomic policy.
  await page.evaluate((requestedBackend) => {
    const runtime = Reflect.get(window, "__UISCENE_THREE__") as
      | {
          THREE: typeof import("three");
          WebGPURenderer: typeof import("three/webgpu").WebGPURenderer;
          ensureRenderer?: () => Promise<BrowserRendererHandle>;
          requestedBackend?: ThreeBackend;
          result: {
            renderer?:
              | import("three").WebGLRenderer
              | import("three/webgpu").WebGPURenderer;
            scene: import("three").Scene;
          };
          webgpuSession?: SessionRuntime;
        }
      | undefined;
    if (!runtime) {
      throw new Error("Three.js runtime was not created.");
    }
    if (runtime.ensureRenderer) {
      if (runtime.requestedBackend !== requestedBackend) {
        throw new Error(
          `Prepared Three.js lifecycle already uses ${runtime.requestedBackend}; cannot switch to ${requestedBackend}.`
        );
      }
      return;
    }

    const { THREE, WebGPURenderer, result } = runtime;
    const supplied = result.renderer;
    let suppliedKind: ThreeBackend | null = null;
    if (Reflect.get(supplied ?? {}, "isWebGLRenderer") === true) {
      suppliedKind = "webgl";
    } else if (Reflect.get(supplied ?? {}, "isWebGPURenderer") === true) {
      suppliedKind = "webgpu";
    }
    if (supplied && suppliedKind === null) {
      throw new Error(
        "Fixture renderer is neither a Three.js WebGLRenderer nor WebGPURenderer."
      );
    }
    if (suppliedKind && suppliedKind !== requestedBackend) {
      throw new Error(
        `Fixture returned a ${suppliedKind === "webgl" ? "WebGLRenderer" : "WebGPURenderer"}, but --three-backend ${requestedBackend} was requested. Omit the fixture renderer or return the requested renderer family.`
      );
    }

    if (requestedBackend === "webgpu") {
      const incompatible: string[] = [];
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: One traversal classifies all WebGPU-incompatible material paths with attributable owners.
      result.scene.traverse((object) => {
        if (!object.visible) {
          return;
        }
        const rawMaterial = Reflect.get(object, "material") as
          | import("three").Material
          | import("three").Material[]
          | undefined;
        let materials: import("three").Material[] = [];
        if (Array.isArray(rawMaterial)) {
          materials = rawMaterial;
        } else if (rawMaterial) {
          materials = [rawMaterial];
        }
        for (const material of materials) {
          const glslMaterial =
            Reflect.get(material, "isShaderMaterial") === true ||
            Reflect.get(material, "isRawShaderMaterial") === true;
          const customCompile =
            Object.hasOwn(material, "onBeforeCompile") &&
            material.onBeforeCompile !==
              THREE.Material.prototype.onBeforeCompile;
          if (!(glslMaterial || customCompile)) {
            continue;
          }
          const objectId =
            (typeof object.userData.__uisceneRuntimeId === "string" &&
              object.userData.__uisceneRuntimeId) ||
            object.name ||
            object.uuid;
          incompatible.push(
            `${objectId} (${material.type}${customCompile && !glslMaterial ? ", custom onBeforeCompile" : ""})`
          );
        }
      });
      if (incompatible.length > 0) {
        throw new Error(
          `WebGPU compatibility check failed: GLSL-only materials cannot be rendered faithfully by Three.js WebGPURenderer. Migrate them to TSL/NodeMaterial or request --three-backend webgl. Offenders: ${incompatible.join(
            "; "
          )}`
        );
      }
    }

    runtime.requestedBackend = requestedBackend;

    // SceneProof-owned WebGPU sessions request the adapter and device once and
    // reuse one renderer across every view in the fixture lifecycle.
    if (requestedBackend === "webgpu" && !supplied) {
      const factories = Reflect.get(window, "__SCENEPROOF_WEBGPU__") as {
        createWebGpuSession: typeof createWebGpuSession;
        primitives: WebGpuReadbackPrimitives;
      };
      runtime.webgpuSession = factories.createWebGpuSession({
        environment: {
          createWebGpuRenderer: async (descriptor: {
            alpha: boolean;
            antialias: boolean;
            device?: GPUDevice;
          }) => {
            const renderer = new WebGPURenderer(descriptor);
            await renderer.init();
            return renderer as unknown as Awaited<
              ReturnType<WebGpuSessionEnvironment["createWebGpuRenderer"]>
            >;
          },
          document,
          gpu: navigator.gpu as GPU,
        },
        primitives: factories.primitives,
        requested: requestedBackend,
      });
    }

    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Renderer construction and post-init backend provenance must remain one browser-task transaction for WebGPU validity.
    runtime.ensureRenderer = async () => {
      const ownsRenderer = !supplied;

      if (requestedBackend === "webgpu" && ownsRenderer) {
        const session = runtime.webgpuSession;
        if (!session) {
          throw new Error("WebGPU session was not initialized.");
        }
        const handle = await session.resolveHandle();
        const webgpuRenderer =
          handle.renderer as import("three/webgpu").WebGPURenderer;
        return {
          captureCanvas: handle.captureCanvas,
          graphics: handle.graphics,
          ownsRenderer,
          pipeline: (draw) => ({
            drawOwner: draw ? "fixture" : "sceneproof",
            outputColorSpace: String(webgpuRenderer.outputColorSpace),
            rendererOwner: "sceneproof",
            toneMapping:
              Object.entries(THREE).find(
                ([key, value]) =>
                  key.endsWith("ToneMapping") &&
                  value === webgpuRenderer.toneMapping
              )?.[0] ?? String(webgpuRenderer.toneMapping),
            toneMappingExposure: webgpuRenderer.toneMappingExposure,
          }),
          renderer: webgpuRenderer,
          renderFrame:
            handle.renderFrame as BrowserRendererHandle["renderFrame"],
        };
      }

      const renderer =
        supplied ??
        new THREE.WebGLRenderer({
          alpha: true,
          antialias: true,
          preserveDrawingBuffer: true,
        });

      if (!renderer.domElement.isConnected) {
        (document.getElementById("uiscene-root") ?? document.body).append(
          renderer.domElement
        );
      }

      let graphics: GraphicsInfo;
      if (Reflect.get(renderer, "isWebGPURenderer") === true) {
        const adapter = await navigator.gpu?.requestAdapter({
          powerPreference: "high-performance",
        });
        const text = (value: unknown): string | null =>
          typeof value === "string" && value.length > 0 ? value : null;
        const architecture = text(adapter?.info.architecture);
        const description = text(adapter?.info.description);
        const device = text(adapter?.info.device);
        const vendor = text(adapter?.info.vendor);
        const isFallbackAdapter = adapter
          ? adapter.info.isFallbackAdapter
          : null;
        graphics = {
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
          requested: requestedBackend,
        };
      } else {
        const webglRenderer = renderer as import("three").WebGLRenderer;
        const gl = webglRenderer.getContext();
        const extension = gl.getExtension("WEBGL_debug_renderer_info");
        const rawRenderer =
          extension === null
            ? gl.getParameter(gl.RENDERER)
            : gl.getParameter(extension.UNMASKED_RENDERER_WEBGL);
        graphics = {
          actual: "webgl",
          adapter: {
            architecture: null,
            available: false,
            description: null,
            device: null,
            isFallbackAdapter: null,
            vendor: null,
          },
          fallback: false,
          rasterizer:
            typeof rawRenderer === "string" ? rawRenderer : String(rawRenderer),
          renderer: "WebGLRenderer",
          requested: requestedBackend,
        };
      }

      return {
        captureCanvas: async () => renderer.domElement,
        graphics,
        ownsRenderer,
        pipeline: (draw) => ({
          drawOwner: draw ? "fixture" : "sceneproof",
          outputColorSpace: String(renderer.outputColorSpace),
          rendererOwner: ownsRenderer ? "sceneproof" : "fixture",
          toneMapping:
            Object.entries(THREE).find(
              ([key, value]) =>
                key.endsWith("ToneMapping") && value === renderer.toneMapping
            )?.[0] ?? String(renderer.toneMapping),
          toneMappingExposure: renderer.toneMappingExposure,
        }),
        renderer,
        renderFrame: async (scene, camera, viewport, draw) => {
          if (draw) {
            await draw({ camera, renderer, scene, viewport });
            return;
          }
          renderer.render(scene, camera);
        },
      };
    };
  }, requested);
}
