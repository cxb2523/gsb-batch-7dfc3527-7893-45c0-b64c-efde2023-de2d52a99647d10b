# Verification report

Date: 4 October 2026. This report records the implementation tested in this delivery. It does not assert exhaustive Windows XP equivalence.

## Automated checks

`npm test`: **94 passed, 0 failed** using Node's built-in test runner. The final reported aggregate test duration was approximately 441 ms in the build environment; that is test execution time, not a startup or frame-rate benchmark.

| Area | Tests | Main coverage |
| --- | ---: | --- |
| Core filesystem, storage and settings | 22 | Canonical Windows paths, atomic operations, identity, quotas, recycle/restore, corruption preservation, snapshot validation, serialized writes, adapter failures, profiles and event cleanup. |
| Editors | 17 | Calculator parsing, arithmetic/state/memory/statistics, injection rejection, contact validation and Unicode vCard round trips. |
| Card games and Minesweeper | 15 | Legal moves and state invariants, first-click safety, flags/chording, deck conservation, FreeCell capacity, Spider sequences and complete Hearts AI rounds. |
| Graphics | 7 | Flood fill against a reference traversal, pixel history and memory bounds, line octants, image sizes and wallpaper mapping. |
| Internet/media/command tools | 15 | Local HTML isolation, command paths/redirection and filesystem work, mail snapshots and MIME export, shared contact migration, rejected quota writes, queue behavior and valid WAV encoding. |
| Pinball | 8 | Contacts, flipper/plunger energy, mission scoring, ball lifecycle and deterministic long-running simulation. |
| Accessibility | 10 | US keyboard modifiers, Unicode deletion, selection and caret navigation, magnifier fit mapping and bounded screen saver simulation. |
| **Total** | **94** | |

`npm run build` validates **70 runtime JavaScript modules**, their relative module references and the entry document's linked assets. It is a static validation command: there is no transpiler or generated application bundle. The package tests are additional files beyond those runtime modules.

## Browser acceptance checks

The desktop was exercised through its visible controls in Chromium at a 1363 × 936 viewport, DPR 1. Test documents were created in the isolated preview origin, so those checks do not prepopulate the deployed site's virtual drive.

| Workflow | Observed result |
| --- | --- |
| Startup and shell | XP desktop, native-sized icon assets, taskbar, Start menu and Explorer appeared. Multiple windows could be activated and moved by title bar; the final screenshot shows the resulting layout. |
| Notepad persistence | Entered a multi-line document, saved it through the shared Save As dialog, reloaded the whole page, opened it from My Documents, and confirmed the text was preserved. |
| Modal file dialogs | Save As received focus and exposed the virtual folder listing while the other windows and taskbar became inert. |
| Calculator | Entered `12 + 34 =` using its buttons and observed `46`. |
| Paint and picture viewer | Drew a blue rectangle on a real 640 × 400 bitmap, saved a PNG, closed Paint, and opened the saved image in the viewer. The rectangle was visible in the reopened file. |
| Local HTML | Opened `Welcome.html` from Explorer into the browser app's isolated local-document frame and observed the rendered page. |
| WordPad | Entered text, selected it, applied Bold, inspected the resulting styled HTML, and saved it as `Rich Text Check.html`. |
| Command Prompt | Executed `echo` with a quoted redirection target and `type` to read the resulting virtual file. The exact expected line appeared. |
| Recycle Bin | Deleted that test file through Explorer's confirmation dialog, observed it in the Recycle Bin, restored it, and observed it again in its original My Documents folder. |
| Media Player | Opened the generated demo WAV and clicked Play. The media element reported an eight-second duration, `paused: false`, advancing time and no media error. |
| On-Screen Keyboard | Kept a Notepad editing target while launching OSK through Run; pressed X and P on OSK and observed `Keyboard: xp` in Notepad. Saved the document. |
| Display Properties | Selected and applied Silver, observed the applied theme, then restored Blue. |
| Screen saver | Launched the Starfield preview from Display Properties, observed the full-desktop overlay, and dismissed it with Escape. |
| Minesweeper | Revealed a first square and observed adjacent counts and the timer. |
| Solitaire | Drew from stock: 24 became 23 cards. Undo restored 24. |
| Outlook Express | Composed a local draft, saved it, closed and relaunched the app, opened the Drafts folder and verified the exact saved body. No message was sent. |

The final desktop screenshot was inspected during browser validation. The browser file synchronization did not make that image available for inclusion in this archive.

## Graphics and persistence environment

System Information reported **Canvas2D** as the active wallpaper renderer, **IndexedDB** as durable storage, and no exposed WebGPU capability in the HTTP preview. The WebGPU and WebGL2 implementations are included, but hardware execution of those two backends was **not verified** in this environment. Their initialization performs runtime validation and falls through to available backends. A compatible secure browser origin and GPU are needed to exercise WebGPU.

## Scope of the evidence

The tests establish the listed algorithms, invariants and browser workflows. They do not cover every command/menu combination in all 56 registered apps, exact Microsoft game deals, native Windows compatibility or byte-for-byte screenshot matching.

Microphone permission and recording, native print/download dialogs, external-site embedding, full backup restore through the native file chooser, long idle scheduling, touch/mobile layouts, device-loss recovery and cross-browser rendering were not exercised end to end in this session. Relevant pure engines and validation paths were tested where listed above.

No formal startup, memory, GPU throughput or frame-rate benchmark was performed. The renderer is demand-driven for a still wallpaper; applications own and clean up their active timers, event listeners and animation resources.

## Pinball lifecycle hardening addendum (run-A)

The Pinball package (`dist/packages/apps-pinball/`) was extended to close the pause / drain-countdown / ball-number / high-score lifecycle gaps while keeping the 120 Hz fixed-step physics and immutable transition convention unchanged:

- `engine.js`: pause is a hard gate before time, cooldown, flash and drain-timer updates; drain resolution is the guarded once-only `settleDrain` transition; the countdown duration is exported as `DRAIN_COUNTDOWN`.
- `storage.js` (new): stable `pinball.highScore` / `pinball.sound` keys and defensive `loadHighScore` / `saveHighScore` / `syncHighScore` helpers used by `apps-pinball/index.js` to seed each new game and persist the record at drain/game-over/new-game/close boundaries.
- `index.js`: the terminal game-over frame forces a final UI render so the score panel cannot stay stale when the RAF loop stops; cleanup cancels RAF, disconnects all observers, unsubscribes resize and removes every window/document listener.

Added tests: `apps-pinball/lifecycle.test.js` (8), `apps-pinball/highscore.test.js` (5, using the real core `Settings`), and `apps-pinball/ui.lifecycle.test.js` (2, dependency-free DOM/RAF harness mounting the real `create`, including a scripted three-ball run with a mid-drain pause/resume and post-close listener/timer/observer assertions).

Verification after the change: `node scripts/test.mjs` reports **109 passed, 0 failed** (the original 94 plus 15 new); `node scripts/check.mjs` validates **74 JavaScript modules** and relative imports. A headless Chromium smoke of the real UI plus `Settings`/localStorage confirmed record loading, canvas drawing, F3 pause rendering and complete listener removal on close.
