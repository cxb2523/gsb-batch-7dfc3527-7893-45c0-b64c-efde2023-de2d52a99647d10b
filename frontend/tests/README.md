# Render-chain acceptance check

Zero-dependency browser/WebGL2 acceptance suite for the thumbnail + scene-transition
render-chain fix in `../src/render/renderer.js` and `../src/studio.js`.

## Run

Serve the `frontend/` directory over HTTP (ES modules require an http origin):

```bash
# from the repository root, e.g. with Node 18+
node -e "const http=require('http'),fs=require('fs'),path=require('path');const root=path.resolve('frontend');http.createServer((q,s)=>{let p=decodeURIComponent(new URL(q.url,'http://x').pathname);if(p==='/')p='/index.html';const f=path.join(root,p);fs.readFile(f,(e,d)=>{if(e){s.writeHead(404);s.end()}else{s.writeHead(200,{'Content-Type':f.endsWith('.js')?'text/javascript':'text/html'});s.end(d)}})}).listen(8123,()=>console.log('http://127.0.0.1:8123/tests/render-chain.check.html'))"
```

Then open `http://127.0.0.1:8123/tests/render-chain.check.html` in Chrome/Edge with
WebGL2 (headless works with `--enable-unsafe-swiftshader --use-angle=swiftshader`
or the default software ANGLE driver). The page lists every check in `<pre id="report">`,
sets `window.__RENDER_CHAIN_CHECK__ = { done, ok, passed, total, checks, ... }`, and
changes the document title to `CHECK PASS` / `CHECK FAIL`.

## Coverage

- **A1** — after a 9-thumbnail refresh the main canvas width/height, renderer internal
  `w/h`, `canvasHdr`, and the `targetA/targetB/bloomA/bloomB` object identities are
  unchanged; the main frame is byte-identical before/after.
- **A2** — each of the 9 thumbnails decodes to the signature of its own GLSL scene
  (nearest-reference match, self-distance ≈ 0.001 vs ≈ 0.1 cross-scene) and the nine
  thumbnails are pairwise distinct (no scene cross-talk).
- **B1** — an A→B scene switch renders the new scene opaquely over the old one
  (large pixel difference, deterministic re-render) with `lastPass.hasB === false`.
- **C1/C2** — at `mix = 0.5` both A and B are drawn (3 draw calls: A scene, B scene,
  composite) and the mid frame is a per-channel blend of the endpoints; at
  `mix = 0` B is excluded (2 draw calls); at `mix = 1` B fully replaces A; after the
  transition (`glslB = null, mix = 0`) the result is byte-identical to the mix-0 path
  (B target no longer participates in compositing).
- **D1** — 93 consecutive thumbnails across 12 families, 4K/1K tiers and cycling
  sizes: live GL texture/framebuffer counts stay constant (dedicated reusable thumbnail
  target), the program cache is capped at 48 with LRU release, and renderer accounting
  matches context-level create/delete counters.
- **E1–E3** — identical GLSL reuses the compiled program; programs pinned by an
  in-flight pass survive cache eviction; `retainPrograms()` releases superseded
  programs while keeping the active scene set.
- **F** — all 12 families compile and render at the 16K tier.
- **G1/G2** — a thumbnail rendered while the main canvas is in HDR (RGBA16F) storage
  leaves the HDR flag, storage marker, canvas size and main targets untouched;
  switching HDR back to SDR restores the flags.

A separate end-to-end driver (outside this directory, in the task scratch workspace)
drives the real `index.html` app via CDP: boot gallery, refresh button, gallery-click
A→B switch, and the `Studio.sceneAt()` fade window, plus resource counts after four
full gallery refreshes.
