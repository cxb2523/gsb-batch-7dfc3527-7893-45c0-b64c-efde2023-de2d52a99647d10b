import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { BrowserContext } from "playwright-core";

import { launchBrowser, mountBundle } from "./browser-runtime.js";
import { executionStatus } from "./report-status.js";
import { bundleBrowserDriver } from "./source-bundle.js";
import {
  type GraphicsInfo,
  releaseThreeWebGpuSession,
} from "./three-backend.js";
import { driverSource, renderThree } from "./three-renderer.js";

type RenderThreeOptions = Parameters<typeof renderThree>[0];
type RenderReport = Awaited<ReturnType<typeof renderThree>>;

type ContextPairOptions = Omit<
  RenderThreeOptions,
  "inContext" | "isolate" | "out" | "preparedPage" | "preserveFixture"
> & { out: string };

type FailedView = {
  error: string;
  execution: { meaning: "command-execution-only"; status: "failed" };
  graphics?: GraphicsInfo;
  success: false;
};

type ViewOutcome = RenderReport | FailedView;

function failedView(error: unknown, graphics?: GraphicsInfo): FailedView {
  return {
    error: error instanceof Error ? error.message : String(error),
    execution: {
      meaning: "command-execution-only" as const,
      status: "failed" as const,
    },
    ...(graphics ? { graphics } : {}),
    success: false,
  };
}

function isRenderReport(view: ViewOutcome): view is RenderReport {
  return !("error" in view);
}

function viewSucceeded(view: ViewOutcome): boolean {
  return isRenderReport(view) && view.success;
}

function failureWarning(label: string, view: ViewOutcome): string[] {
  if (viewSucceeded(view)) {
    return [];
  }
  const reason = "error" in view ? view.error : "render checks did not pass.";
  return [`${label} view failed: ${reason}`];
}

async function buildContactSheet(input: {
  browserContext: BrowserContext;
  contactSheet: string;
  height: number;
  sources: [string, string];
  width: number;
}): Promise<boolean> {
  const { browserContext, contactSheet, height, sources, width } = input;
  const encodedSources = await Promise.all(
    sources.map(
      async (artifact) =>
        `data:image/png;base64,${(await readFile(artifact)).toString("base64")}`
    )
  );
  const contactPage = await browserContext.newPage();
  try {
    await contactPage.setViewportSize({
      height: height + 28,
      width: width * 2,
    });
    await contactPage.evaluate(
      async ({ imageSources, size }) => {
        const main = document.createElement("main");
        main.dataset.sceneproofContextPair = "true";
        main.style.display = "flex";
        main.style.margin = "0";
        for (const [index, source] of imageSources.entries()) {
          const tile = document.createElement("section");
          tile.style.background = "#11111b";
          tile.style.color = "#f4f4f5";
          tile.style.font = "12px monospace";
          const label = document.createElement("div");
          label.style.boxSizing = "border-box";
          label.style.height = "28px";
          label.style.padding = "6px 8px";
          label.textContent = index === 0 ? "in context" : "isolated";
          const image = new Image();
          image.height = size.height;
          image.src = source;
          image.width = size.width;
          // biome-ignore lint/performance/noAwaitInLoops: Decode order preserves exact label-to-image attribution.
          await image.decode();
          tile.append(label, image);
          main.append(tile);
        }
        document.body.style.margin = "0";
        document.body.replaceChildren(main);
      },
      { imageSources: encodedSources, size: { height, width } }
    );
    await contactPage
      .locator("main[data-sceneproof-context-pair='true']")
      .screenshot({ path: contactSheet, scale: "css" });
  } finally {
    await contactPage.close();
  }
  return (await stat(contactSheet)).size > 0;
}

function buildContextPairReport(input: {
  contactSheet: string;
  contactSheetReady: boolean;
  inContext: ViewOutcome;
  inContextArtifact: string;
  isolated: ViewOutcome;
  isolatedArtifact: string;
  manifest: string;
  options: ContextPairOptions;
}): Record<string, unknown> {
  const {
    contactSheet,
    contactSheetReady,
    inContext,
    inContextArtifact,
    isolated,
    isolatedArtifact,
    manifest,
    options,
  } = input;
  const bothViewsSucceeded =
    viewSucceeded(inContext) && viewSucceeded(isolated);
  const executionSucceeded = bothViewsSucceeded && contactSheetReady;

  // graphics reflects the backend/adapter the two views actually shared.
  const sharedGraphics =
    (isRenderReport(isolated) ? isolated.graphics : undefined) ??
    (isRenderReport(inContext) ? inContext.graphics : undefined);
  const inContextReport = isRenderReport(inContext) ? inContext : null;
  const context = inContextReport?.context;
  const contextAvailable = Boolean(
    context &&
      (context.contextRenderableCount > 0 || context.environmentPresent)
  );
  const warnings = [
    ...new Set([
      ...(isRenderReport(inContext) ? (inContext.warnings ?? []) : []),
      ...(isRenderReport(isolated) ? (isolated.warnings ?? []) : []),
      ...failureWarning("In-context", inContext),
      ...failureWarning("Isolated", isolated),
      ...(contextAvailable
        ? []
        : [
            "Context-pair evidence is unjudgeable because no context was available.",
          ]),
    ]),
  ];
  return {
    artifacts: {
      ...(contactSheetReady ? { contactSheet } : {}),
      inContext: inContextArtifact,
      isolated: isolatedArtifact,
      manifest,
    },
    assessment: {
      decisionOwner: "agent" as const,
      reasons: [
        "The agent must compare the contextual and isolated artifacts; execution success is not contextual approval.",
      ],
      verdict: contextAvailable
        ? ("review-required" as const)
        : ("unjudgeable" as const),
    },
    command: "render-context-pair" as const,
    evidence: {
      claims: {
        context: contextAvailable
          ? ("judgeable" as const)
          : ("unjudgeable" as const),
      },
      reasons: contextAvailable
        ? []
        : ["No declared, scene, or environment context was visible."],
      status: contextAvailable
        ? ("judgeable" as const)
        : ("unjudgeable" as const),
    },
    execution: executionStatus(executionSucceeded),
    ...(sharedGraphics ? { graphics: sharedGraphics } : {}),
    lifecycle: {
      browserLaunches: 1 as const,
      bundles: 1 as const,
      sceneInstances: 1 as const,
      views: 2 as const,
    },
    provenance: {
      aliases: options.aliases,
      entry: options.entry,
      export: options.exportName,
      fixture: options.fixture,
    },
    success: executionSucceeded,
    variants: { inContext, isolated },
    warnings,
  };
}

export async function renderThreeContextPair(options: ContextPairOptions) {
  const requested = resolve(options.out);
  const contactSheetIsFile = extname(requested).toLowerCase() === ".png";
  const directory = contactSheetIsFile
    ? join(
        dirname(requested),
        `${basename(requested, extname(requested))}-context`
      )
    : requested;
  const contactSheet = contactSheetIsFile
    ? requested
    : join(directory, "context-pair.png");
  const inContextArtifact = join(directory, "in-context.png");
  const isolatedArtifact = join(directory, "isolated.png");
  const manifest = join(directory, "context-pair.json");
  await mkdir(directory, { recursive: true });

  const bundle = await bundleBrowserDriver({
    aliases: options.aliases,
    discoverCss: false,
    entry: options.entry,
    extraCss: [],
    source: driverSource(options),
    ...(options.threeBackend ? { threeBackend: options.threeBackend } : {}),
  });
  const browser = await launchBrowser({
    threeBackend: options.threeBackend ?? "webgl",
  });
  try {
    const browserContext = await browser.newContext({
      viewport: { height: options.height, width: options.width },
    });
    const page = await browserContext.newPage();
    await mountBundle({
      css: "",
      javascript: bundle.javascript,
      page,
    });

    // One scene instance renders both views against the same page. A failure in
    // either view must tear down any SceneProof-owned GPU session before the
    // browser closes, and the aggregate report must declare the failure.
    let inContext: ViewOutcome;
    try {
      inContext = await renderThree({
        ...options,
        inContext: true,
        isolate: false,
        out: inContextArtifact,
        preparedPage: page,
        preserveFixture: true,
      });
    } catch (error) {
      await releaseThreeWebGpuSession(page);
      inContext = failedView(error);
    }

    let isolated: ViewOutcome;
    try {
      isolated = await renderThree({
        ...options,
        inContext: false,
        isolate: true,
        out: isolatedArtifact,
        preparedPage: page,
        preserveFixture: false,
      });
    } catch (error) {
      await releaseThreeWebGpuSession(page);
      isolated = failedView(error, inContext.graphics);
    }
    await page.close();

    const bothViewsSucceeded =
      viewSucceeded(inContext) && viewSucceeded(isolated);
    let contactSheetReady = false;
    if (bothViewsSucceeded) {
      contactSheetReady = await buildContactSheet({
        browserContext,
        contactSheet,
        height: options.height,
        sources: [inContextArtifact, isolatedArtifact],
        width: options.width,
      });
    }

    const report = buildContextPairReport({
      contactSheet,
      contactSheetReady,
      inContext,
      inContextArtifact,
      isolated,
      isolatedArtifact,
      manifest,
      options,
    });
    await writeFile(manifest, `${JSON.stringify(report, null, 2)}\n`);
    return report;
  } finally {
    await browser.close();
  }
}
