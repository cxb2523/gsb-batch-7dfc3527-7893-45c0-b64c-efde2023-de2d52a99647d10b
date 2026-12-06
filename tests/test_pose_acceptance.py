"""
Repeatable local acceptance for the WebGL2 per-bone pose-state fix.

Three layers, all executed by the standard repo test command
(`python -m unittest discover -s tests -v`):

1. TestAnimationParityPython
   Builds the canonical two-bone / one-loop-animation fixture as real Bedrock
   JSON and evaluates it with ysm_engine.renderer.evaluate_animation — the
   Python reference the JS evaluator must match (loop modulo, keyframe
   interpolation, static-rotation fallback).

2. TestNodePoseAcceptance
   Runs the zero-dependency Node acceptance script
   ``tests/accept_pose_state.mjs`` which imports the REAL browser modules
   (pose_state.js / molang.js / webgl_renderer.js) and asserts A1-A6 at the
   state + renderer-matrix + GPU-resource level. Skips when no Node runtime
   is discoverable. Run directly with ``node tests/accept_pose_state.mjs``
   or ``npm run accept:pose``.

3. TestBrowserPoseAcceptance (Playwright + Chromium, optional)
   Serves the fixture pack with ysm_engine.viewer, drives the ACTUAL page UI
   (bone slider input events, clear-override button, animation pills,
   timeline scrub, hidden file input with a same-named reload .zip, remove
   model button) and asserts the shared pose state, renderer matrices and
   WebGL deletion counters in a real WebGL2 context. Skips when Playwright or
   a Chromium binary is unavailable.

The canonical fixture numbers are shared with tests/accept_pose_state.mjs:
  BoneA static rotation [0,0,0],  RX keyframes 0 -> 30 -> 0 over 1.0s loop
  BoneB static rotation [0,0,12], RZ deltas   0 -> -24 -> 0
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ysm_engine.renderer import evaluate_animation  # noqa: E402
from ysm_engine.viewer import create_server  # noqa: E402

# ---------------------------------------------------------------------------
# Canonical fixture (kept numerically in sync with accept_pose_state.mjs)
# ---------------------------------------------------------------------------

FIXTURE_ANIMATIONS = {
    "loop_swing": {
        "loop": True,
        "animation_length": 1.0,
        "bones": {
            "BoneA": {
                "rotation": {
                    "0.0": [0, 0, 0],
                    "0.5": [30, 0, 0],
                    "1.0": [0, 0, 0],
                }
            },
            "BoneB": {
                "rotation": {
                    "0.0": [0, 0, 0],
                    "0.5": [0, 0, -24],
                    "1.0": [0, 0, 0],
                }
            },
        },
    },
    "idle": {
        "loop": True,
        "animation_length": 2.0,
        "bones": {
            "BoneA": {
                "rotation": {
                    "0.0": [0, 0, 0],
                    "1.0": [10, 0, 0],
                    "2.0": [0, 0, 0],
                }
            },
            "BoneB": {
                "rotation": {
                    "0.0": [0, 0, 0],
                    "1.0": [0, 0, -6],
                    "2.0": [0, 0, 0],
                }
            },
        },
    },
}

RELOAD_ANIMATIONS = {
    "loop_swing": {
        "loop": True,
        "animation_length": 1.0,
        "bones": {
            "BoneA": {
                "rotation": {
                    "0.0": [0, 0, 0],
                    "0.5": [8, 0, 0],
                    "1.0": [0, 0, 0],
                }
            },
            "BoneB": {
                "rotation": {
                    "0.0": [0, 0, 0],
                    "0.5": [0, 0, -10],
                    "1.0": [0, 0, 0],
                }
            },
        },
    }
}


def _cube_faces(u0=0, v0=0):
    """Per-face integer UVs for a 4x4x2 cube (mirrors the JS fixture)."""
    return {
        "north": {"uv": [u0, v0], "uv_size": [4, 4]},
        "south": {"uv": [u0 + 8, v0], "uv_size": [4, 4]},
        "east": {"uv": [u0 + 4, v0], "uv_size": [2, 4]},
        "west": {"uv": [u0, v0], "uv_size": [2, 4]},
        "up": {"uv": [u0 + 4, v0], "uv_size": [4, 2]},
        "down": {"uv": [u0 + 8, v0], "uv_size": [4, 2]},
    }


def make_geometry(static_rot_a=(0, 0, 0), static_rot_b=(0, 0, 12)):
    return {
        "format_version": "1.12.0",
        "minecraft:geometry": [
            {
                "description": {
                    "identifier": "minimal_two_bone",
                    "texture_width": 64,
                    "texture_height": 64,
                },
                "bones": [
                    {
                        "name": "BoneA",
                        "pivot": [-4, 20, 0],
                        "rotation": list(static_rot_a),
                        "cubes": [
                            {
                                "origin": [-6, 18, -1],
                                "size": [4, 4, 2],
                                "pivot": [-4, 20, 0],
                                "uv": _cube_faces(0, 0),
                            }
                        ],
                    },
                    {
                        "name": "BoneB",
                        "pivot": [4, 20, 0],
                        "rotation": list(static_rot_b),
                        "cubes": [
                            {
                                "origin": [2, 18, -1],
                                "size": [4, 4, 2],
                                "pivot": [4, 20, 0],
                                "uv": _cube_faces(16, 0),
                            }
                        ],
                    },
                ],
            }
        ],
    }


def make_ysm_json(name="MinimalTwoBone", main_anim="animations/main.animation.json"):
    return {
        "format_version": 2,
        "spec": 2,
        "metadata": {"name": name, "tips": "pose acceptance fixture"},
        "files": {
            "player": {
                "model": {"main": "models/main.json"},
                "animation": {"main": main_anim},
                "texture": ["textures/default.png"],
            }
        },
    }


def write_png(path: Path, size=(64, 64), color=(120, 160, 255, 255)):
    from PIL import Image

    img = Image.new("RGBA", size, color)
    px = img.load()
    for x in range(0, size[0], 8):
        for y in range(0, size[1], 8):
            px[x, y] = (255, 255, 255, 255)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)
    return path.read_bytes()


def build_pack_dir(root: Path, *, name="MinimalTwoBone", geometry=None, animations=None) -> Path:
    """Write an unpacked YSM pack and return its directory."""
    pack = root / "pack1"
    (pack / "models").mkdir(parents=True, exist_ok=True)
    (pack / "animations").mkdir(parents=True, exist_ok=True)
    (pack / "textures").mkdir(parents=True, exist_ok=True)

    geometry = geometry or make_geometry()
    animations = animations if animations is not None else FIXTURE_ANIMATIONS

    (pack / "models" / "main.json").write_text(
        json.dumps(geometry, ensure_ascii=False), encoding="utf-8"
    )
    (pack / "animations" / "main.animation.json").write_text(
        json.dumps({"format_version": "1.8.0", "animations": animations}, ensure_ascii=False),
        encoding="utf-8",
    )
    (pack / "ysm.json").write_text(
        json.dumps(make_ysm_json(name), ensure_ascii=False), encoding="utf-8"
    )
    write_png(pack / "textures" / "default.png")
    return pack


def build_reload_zip(path: Path) -> Path:
    """Pack #2: same bone NAMES as pack #1 but different static rotations."""
    geo2 = make_geometry(static_rot_a=(11, 0, 0), static_rot_b=(0, 0, 9))
    png_bytes = write_png(path.parent / "reload_texture.png", color=(255, 170, 120, 255))
    members = {
        "ysm.json": json.dumps(make_ysm_json("ReloadSameNames"), ensure_ascii=False),
        "models/main.json": json.dumps(geo2, ensure_ascii=False),
        "animations/main.animation.json": json.dumps(
            {"format_version": "1.8.0", "animations": RELOAD_ANIMATIONS}, ensure_ascii=False
        ),
        "textures/default.png": None,  # binary below
    }
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in members.items():
            if content is None:
                zf.writestr(name, png_bytes)
            else:
                zf.writestr(name, content.encode("utf-8"))
    return path


def find_node() -> str | None:
    found = shutil.which("node")
    if found:
        return found
    candidates = [
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
        str(Path.home() / "AppData" / "Local" / "Programs" / "nodejs" / "node.exe"),
        "/usr/local/bin/node",
        "/usr/bin/node",
    ]
    for c in candidates:
        if Path(c).exists():
            return c
    return None


def find_chromium_candidates() -> list[str]:
    """
    Return usable Chromium executables, bundled Playwright builds first.
    The sandbox may redirect USERPROFILE/LOCALAPPDATA, so also glob the real
    Windows user profiles and the standard cache locations.
    """
    candidates: list[Path] = []
    seen: set[str] = set()

    def add(p: Path) -> None:
        try:
            rp = str(p.resolve())
        except OSError:
            rp = str(p)
        if p.exists() and rp not in seen:
            seen.add(rp)
            candidates.append(p)

    env_exe = os.environ.get("YSM_ACCEPT_CHROMIUM")
    if env_exe:
        add(Path(env_exe))

    roots = [
        Path.home() / "AppData" / "Local" / "ms-playwright",
        Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright",
        Path(os.environ.get("USERPROFILE", "")) / "AppData" / "Local" / "ms-playwright",
        Path.home() / ".cache" / "ms-playwright",
        Path("/root/.cache/ms-playwright"),
    ]
    # Real Windows user profiles even when USERPROFILE is sandbox-redirected.
    users_root = Path(r"C:\Users")
    if users_root.is_dir():
        roots.extend(users_root.glob("*/AppData/Local/ms-playwright"))

    patterns = (
        "chromium-*/chrome-win64/chrome.exe",
        "chromium_headless_shell-*/chrome-win/headless_shell.exe",
        "chromium-*/chrome-linux/chrome",
        "chromium_headless_shell-*/chrome-linux/headless_shell",
    )
    for root in roots:
        try:
            if not root.is_dir():
                continue
            for pattern in patterns:
                for p in sorted(root.glob(pattern), reverse=True):
                    add(p)
        except OSError:
            continue

    for sys_path in (
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium-browser",
        "/usr/bin/chromium",
    ):
        add(Path(sys_path))
    return [str(c) for c in candidates]


# ---------------------------------------------------------------------------
# Layer 1: Python renderer reference parity
# ---------------------------------------------------------------------------

class TestAnimationParityPython(unittest.TestCase):
    def test_python_evaluator_matches_canonical_fixture_numbers(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = build_pack_dir(Path(tmp))
            anim_json = json.loads((pack / "animations" / "main.animation.json").read_text("utf-8"))

            def pose_at(t, name="loop_swing"):
                return evaluate_animation(anim_json, name, t)

            e0 = pose_at(0.0)
            self.assertAlmostEqual(e0["BoneA"]["rotation"][0], 0.0, places=6)
            self.assertAlmostEqual(e0["BoneB"]["rotation"][2], 0.0, places=6)  # track delta

            e25 = pose_at(0.25)
            self.assertAlmostEqual(e25["BoneA"]["rotation"][0], 15.0, places=6)
            self.assertAlmostEqual(e25["BoneB"]["rotation"][2], -12.0, places=6)

            e50 = pose_at(0.5)
            self.assertAlmostEqual(e50["BoneA"]["rotation"][0], 30.0, places=6)
            self.assertAlmostEqual(e50["BoneB"]["rotation"][2], -24.0, places=6)

            e75 = pose_at(0.75)
            self.assertAlmostEqual(e75["BoneA"]["rotation"][0], 15.0, places=6)
            self.assertAlmostEqual(e75["BoneB"]["rotation"][2], -12.0, places=6)

            # Loop modulo: 1.25s wraps to 0.25s.
            e_wrap = pose_at(1.25)
            self.assertAlmostEqual(e_wrap["BoneA"]["rotation"][0], 15.0, places=6)
            self.assertAlmostEqual(e_wrap["BoneB"]["rotation"][2], -12.0, places=6)

            # Missing track -> empty pose (the scene layer adds the static
            # bone rotation; verify the fixture's static values themselves).
            geo = json.loads((pack / "models" / "main.json").read_text("utf-8"))
            bones = {b["name"]: b for b in geo["minecraft:geometry"][0]["bones"]}
            self.assertEqual(bones["BoneB"]["rotation"], [0, 0, 12])
            self.assertEqual(bones["BoneA"]["rotation"], [0, 0, 0])


# ---------------------------------------------------------------------------
# Layer 2: Node acceptance over the real browser JS modules
# ---------------------------------------------------------------------------

NODE_BIN = find_node()


@unittest.skipUnless(NODE_BIN, "Node.js not found; run `node tests/accept_pose_state.mjs` manually")
class TestNodePoseAcceptance(unittest.TestCase):
    def test_accept_pose_state_script_passes(self):
        script = ROOT / "tests" / "accept_pose_state.mjs"
        proc = subprocess.run(
            [NODE_BIN, str(script)],
            cwd=str(ROOT),
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
        output = f"{proc.stdout or ''}\n{proc.stderr or ''}"
        if proc.returncode != 0 or "ACCEPTANCE PASSED" not in (proc.stdout or ""):
            # Keep the failure message ASCII-safe for GBK Windows consoles.
            detail = output[-6000:].encode("ascii", "replace").decode("ascii")
            self.fail(f"Node pose acceptance failed (exit {proc.returncode}):\n{detail}")
        # ASCII-only progress line (the script itself prints the full report).
        print("  [node] tests/accept_pose_state.mjs -> ACCEPTANCE PASSED")


# ---------------------------------------------------------------------------
# Layer 3: Real browser E2E against the served viewer
# ---------------------------------------------------------------------------

def _playwright_available() -> bool:
    try:
        import playwright  # noqa: F401

        return True
    except Exception:
        return False


BROWSER_CANDIDATES = find_chromium_candidates() if _playwright_available() else []


@unittest.skipUnless(
    _playwright_available() and BROWSER_CANDIDATES,
    "Playwright + Chromium not available; Node layer still covers the state logic",
)
class TestBrowserPoseAcceptance(unittest.TestCase):
    server = None
    server_thread = None
    tmpdir = None
    port = None
    pack_dir = None
    reload_zip = None

    @classmethod
    def setUpClass(cls):
        cls.tmpdir = tempfile.mkdtemp(prefix="ysm_pose_accept_")
        cls.pack_dir = build_pack_dir(Path(cls.tmpdir))
        cls.reload_zip = build_reload_zip(Path(cls.tmpdir) / "reload_same_names.zip")

        cls.httpd = create_server(model_dir=cls.pack_dir, host="127.0.0.1", port=0)
        cls.port = cls.httpd.server_address[1]
        cls.server_thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.server_thread.start()

        # Wait for the socket to accept (server thread starts immediately).
        deadline = 10.0
        while deadline > 0:
            try:
                with socket.create_connection(("127.0.0.1", cls.port), timeout=0.5):
                    break
            except OSError:
                import time

                time.sleep(0.1)
                deadline -= 0.1

    @classmethod
    def tearDownClass(cls):
        try:
            cls.httpd.shutdown()
            cls.httpd.server_close()
        finally:
            shutil.rmtree(cls.tmpdir, ignore_errors=True)

    def setUp(self):
        from playwright.sync_api import sync_playwright

        self._pw = sync_playwright().start()
        launch_args = [
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--no-first-run",
            "--disable-extensions",
            "--disable-gpu-sandbox",
        ]
        last_err = None
        self.browser = None
        for exe in BROWSER_CANDIDATES:
            try:
                self.browser = self._pw.chromium.launch(
                    headless=True,
                    executable_path=exe,
                    args=launch_args,
                )
                # Probe WebGL2 so a non-GL build fails over to the next candidate.
                probe = self.browser.new_page()
                ok = probe.evaluate(
                    "() => { const c = document.createElement('canvas');"
                    " return !!c.getContext('webgl2'); }"
                )
                probe.close()
                if ok:
                    break
                self.browser.close()
                self.browser = None
            except Exception as exc:  # noqa: BLE001 - try the next browser
                last_err = exc
                try:
                    if self.browser is not None:
                        self.browser.close()
                except Exception:
                    pass
                self.browser = None
        if self.browser is None:
            self._pw.stop()
            self.skipTest(f"No launchable WebGL2 Chromium among {BROWSER_CANDIDATES}: {last_err}")

        self.page = self.browser.new_page(viewport={"width": 1440, "height": 900})
        self.page_errors: list[str] = []
        self.console_errors: list[str] = []
        self.page.on("pageerror", lambda exc: self.page_errors.append(str(exc)))
        self.page.on(
            "console",
            lambda msg: self.console_errors.append(msg.text)
            if msg.type == "error"
            else None,
        )
        # Count real WebGL resource deletions across the whole session.
        self.page.add_init_script(
            """
            window.__glDeletes = { buffer: 0, vertexArray: 0, texture: 0 };
            (function () {
              const proto = WebGL2RenderingContext.prototype;
              const wrap = (name, key) => {
                const orig = proto[name];
                proto[name] = function (...args) {
                  window.__glDeletes[key] += 1;
                  return orig.apply(this, args);
                };
              };
              wrap('deleteBuffer', 'buffer');
              wrap('deleteVertexArray', 'vertexArray');
              wrap('deleteTexture', 'texture');
            })();
            """
        )

    def tearDown(self):
        try:
            self.browser.close()
        finally:
            self._pw.stop()

    def _hook(self, expr: str):
        return self.page.evaluate(f"() => {{ const H = window.__YSM_VIEWER__; return ({expr}); }}")

    def test_full_override_clear_switch_reload_flow(self):
        page = self.page
        page.goto(f"http://127.0.0.1:{self.port}/", wait_until="domcontentloaded")

        # The demo pack auto-loads through /api/demo-info + /demo/model/...
        try:
            page.wait_for_function(
                "() => window.__YSM_VIEWER__ && window.__YSM_VIEWER__.pose.geo "
                "&& window.__YSM_VIEWER__.pose.geo.bones.length === 2",
                timeout=45000,
            )
        except Exception:
            diag = page.evaluate(
                "() => ({ hook: !!window.__YSM_VIEWER__,"
                " ready: !!window.__YSM_VIEWER_READY__,"
                " geoBones: window.__YSM_VIEWER__?.pose?.geo?.bones?.length ?? null,"
                " meta: document.getElementById('modelMetaSub')?.textContent ?? null })"
            )
            detail = {
                "page_state": diag,
                "page_errors": self.page_errors,
                "console_errors": self.console_errors[-15:],
            }
            self.fail("viewer did not load the fixture pack: " + json.dumps(detail, ensure_ascii=False))
        page.wait_for_timeout(600)  # let several rAF frames render

        # --- initial state: no overrides, both fixture bones batched ------
        self.assertEqual(self._hook("H.pose.overrideCount()"), 0)
        batches = self._hook("H.renderer.boneBatches.map(b => b.boneName)")
        self.assertEqual(batches, ["BoneA", "BoneB"])

        # --- A1 setup: choose the canonical loop animation on the Anim tab,
        # then pause the transport for deterministic time sweeps. --------------
        page.click("button.anim-pill:has-text('loop_swing')")
        page.click("#btnPlayPause")
        self.assertEqual(self._hook("H.pose.playing"), False)

        # Switch to the Bones tab and select BoneA in the real tree.
        page.click("button.tab-btn[data-tab='bones']")
        page.click(".bone-row:has-text('BoneA')")
        page.wait_for_selector("#boneEditorCard")

        # --- A1: drag the RX slider to 45 through the real input listener --
        page.eval_on_selector(
            "#rngBoneRx",
            "(el) => { el.value = '45'; el.dispatchEvent(new Event('input', { bubbles: true })); }",
        )
        self.assertEqual(self._hook("H.pose.overrideCount()"), 1)
        self.assertEqual(self._hook("H.pose.hasOverride('BoneA')"), True)
        ov_rot = self._hook("H.pose.getOverride('BoneA').rotation")
        self.assertAlmostEqual(ov_rot[0], 45.0, places=6)
        # Sidebar value must match the locked value (preview == inspector).
        self.assertEqual(page.text_content("#valBoneRx"), "45°")
        self.assertFalse(page.locator("#boneLockBadge").evaluate("el => el.classList.contains('hidden')"))

        # Sweep time through the loop; the locked bone + its GPU matrix must
        # stay byte-identical while BoneB keeps animating.
        base_a_mat = None
        bone_b_moved = False
        prev_b_rz = None
        for t in (0.0, 0.25, 0.5, 0.75, 0.9, 1.0, 1.25):
            snap = self._hook(f"H.computeFrame({{ time: {t} }})")
            a_rot = snap["effective"]["BoneA"]["rotation"]
            self.assertAlmostEqual(a_rot[0], 45.0, places=6, msg=f"BoneA unlocked at t={t}")
            self.assertTrue(snap["effective"]["BoneA"]["manual"])
            b_rz = snap["effective"]["BoneB"]["rotation"][2]
            if prev_b_rz is not None and abs(b_rz - prev_b_rz) > 1e-9:
                bone_b_moved = True
            prev_b_rz = b_rz
            a_mat = snap["xforms"]["BoneA"]["mat"]
            if base_a_mat is None:
                base_a_mat = a_mat
            else:
                self.assertEqual(a_mat, base_a_mat, f"BoneA GPU matrix changed at t={t}")
        self.assertTrue(bone_b_moved, "BoneB should animate while BoneA is locked")
        # Spot-check interpolated BoneB values at t=0.5 (final RZ = 12 - 24).
        snap_half = self._hook("H.computeFrame({ time: 0.5 })")
        self.assertAlmostEqual(snap_half["effective"]["BoneB"]["rotation"][2], -12.0, places=5)

        # --- A2: clear override via the real "清除覆盖" button -------------
        self._hook("H.computeFrame({ time: 0.5 })")
        page.wait_for_timeout(120)  # let the rAF loop refresh the editor cache
        self.assertEqual(page.text_content("#btnResetBone"), "✕ 清除覆盖")
        page.click("#btnResetBone")
        self.assertEqual(self._hook("H.pose.overrideCount()"), 0)
        # Sidebar now shows the animation-driven value at t=0.5 (RX = 30).
        self.assertEqual(page.text_content("#valBoneRx"), "30°")
        snap_clear = self._hook("H.computeFrame({ time: 0.5 })")
        self.assertAlmostEqual(snap_clear["effective"]["BoneA"]["rotation"][0], 30.0, places=5)
        snap_q = self._hook("H.computeFrame({ time: 0.25 })")
        self.assertAlmostEqual(snap_q["effective"]["BoneA"]["rotation"][0], 15.0, places=5)

        # --- A3: re-lock, switch animation + scrub; set is retained --------
        page.eval_on_selector(
            "#rngBoneRx",
            "(el) => { el.value = '45'; el.dispatchEvent(new Event('input', { bubbles: true })); }",
        )
        self.assertEqual(self._hook("H.pose.overrideCount()"), 1)
        # Animation pills and the timeline live on the Anim tab.
        page.click("button.tab-btn[data-tab='anim']")
        page.click("button.anim-pill:has-text('idle')")
        self.assertEqual(self._hook("H.pose.overrideCount()"), 1)
        self.assertEqual(self._hook("H.state.activeAnim"), "idle")
        snap_idle = self._hook("H.computeFrame({ time: 1.0 })")
        self.assertAlmostEqual(snap_idle["effective"]["BoneA"]["rotation"][0], 45.0, places=5)
        # Real timeline scrub to 1.5s (idle length 2.0).
        page.eval_on_selector(
            "#rngTime",
            "(el) => { el.value = '1.5'; el.dispatchEvent(new Event('input', { bubbles: true })); }",
        )
        self.assertEqual(self._hook("H.pose.overrideCount()"), 1)
        snap_scrub = self._hook("H.computeFrame({ time: undefined })")
        # computeFrame with time undefined keeps pose.time from the slider (1.5).
        self.assertAlmostEqual(snap_scrub["time"], 1.5, places=6)
        self.assertAlmostEqual(snap_scrub["effective"]["BoneA"]["rotation"][0], 45.0, places=5)

        # --- A4: import a SAME-NAMED new model .zip through the real file
        # input -> full reset + GPU resource release ----------------------
        token_before = self._hook("H.pose.modelToken")
        deletes_before = self._hook("window.__glDeletes")
        page.set_input_files("#fileInput", str(self.reload_zip))
        page.wait_for_function(
            "() => window.__YSM_VIEWER__.pose.overrideCount() === 0"
            " && window.__YSM_VIEWER__.state.pack"
            " && window.__YSM_VIEWER__.state.pack.name === 'ReloadSameNames'",
            timeout=30000,
        )
        page.wait_for_timeout(300)
        # A new pack auto-plays its default animation; pause for deterministic
        # assertions. bindModel() itself reset time to 0 (covered exactly by
        # the Node acceptance), and the model token must have changed.
        self._hook("H.pose.setPlaying(false)")
        self.assertEqual(self._hook("H.pose.overrideCount()"), 0)
        self.assertGreater(self._hook("H.pose.modelToken"), token_before)
        self.assertEqual(
            self._hook("H.renderer.boneBatches.map(b => b.boneName)"), ["BoneA", "BoneB"]
        )
        # Transport UI now binds the new pack's 1.0s loop.
        self.assertIn("/ 1.00s", page.text_content("#timeLabel"))
        # New model's static rotation is [11,0,0] for BoneA: the old 45 lock
        # must not survive under the same bone name.
        snap_reload = self._hook("H.computeFrame({ time: 0 })")
        self.assertAlmostEqual(snap_reload["effective"]["BoneA"]["rotation"][0], 11.0, places=5)
        self.assertAlmostEqual(snap_reload["effective"]["BoneB"]["rotation"][2], 9.0, places=5)
        gl_deletes = self._hook("window.__glDeletes")
        self.assertGreaterEqual(gl_deletes["buffer"], 1, f"old VBO not deleted: {gl_deletes}")
        self.assertGreaterEqual(gl_deletes["vertexArray"], 1, f"old VAO not deleted: {gl_deletes}")
        self.assertGreaterEqual(gl_deletes["texture"], 1, f"old texture not deleted: {gl_deletes}")
        self.assertGreater(gl_deletes["buffer"], deletes_before["buffer"])
        self.assertGreater(gl_deletes["vertexArray"], deletes_before["vertexArray"])
        self.assertGreater(gl_deletes["texture"], deletes_before["texture"])

        # --- Explicit remove-model button releases everything -------------
        page.evaluate("() => document.getElementById('btnClearModel').click()")
        page.wait_for_timeout(200)
        self.assertIsNone(self._hook("H.renderer.geo"))
        self.assertEqual(self._hook("H.renderer.boneBatches.length"), 0)
        self.assertEqual(self._hook("H.pose.overrideCount()"), 0)
        self.assertIsNone(self._hook("H.renderer.texture"))
        gl_after_clear = self._hook("window.__glDeletes")
        self.assertGreater(gl_after_clear["texture"], gl_deletes["texture"])
        self.assertGreater(gl_after_clear["vertexArray"], gl_deletes["vertexArray"])

        # No uncaught errors anywhere in the real page session.
        if self.page_errors:
            detail = "\n".join(self.page_errors).encode("ascii", "replace").decode("ascii")
            self.fail("Uncaught page errors:\n" + detail)
        # Surface console errors for diagnostics (favicon 404 etc. are harmless).
        real_errors = [
            e for e in self.console_errors if "favicon" not in e and "404" not in e
        ]
        if real_errors:
            detail = "\n".join(real_errors[:10]).encode("ascii", "replace").decode("ascii")
            self.fail("Unexpected console errors:\n" + detail)


if __name__ == "__main__":
    unittest.main(verbosity=2)
