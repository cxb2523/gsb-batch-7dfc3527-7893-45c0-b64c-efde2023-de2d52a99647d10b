#!/usr/bin/env node
/**
 * Repeatable local acceptance for the WebGL2 pose-state fix (A1–A6).
 *
 * Runs with plain Node (>= 18), zero npm dependencies:
 *   node tests/accept_pose_state.mjs
 *   npm run accept:pose
 *
 * It constructs the canonical minimal model — two bones (BoneA / BoneB) and
 * one looping 1s animation — and verifies, against the REAL browser modules
 * (ysm_engine/viewer_static/js/pose_state.js + molang.js +
 * webgl_renderer.js):
 *   A1  overriding a bone freezes it while animation advances; other bones move
 *   A2  clearing the override snaps the bone to the animation at current time
 *   A3  switching animation / scrubbing keeps the override set; a newly loaded
 *       same-named model never receives old override values
 *   A4  loading a new model resets overrides/time and releases old GPU buffers
 *       and textures (exercised through the real setGeometry/setTexture code
 *       with a recording WebGL fake), leaving only the new bone batches
 *   A5  loop modulo + keyframe interval interpolation + missing-track fallback
 *       to the bone's static rotation (numbers cross-checked against the
 *       Python renderer semantics in ysm_engine/renderer.py)
 *   A6  this script itself is the repeatable three-path acceptance
 *
 * Exit code 0 = all assertions passed.
 */

import assert from "node:assert/strict";
import { PoseController, buildMinimalFixture } from "../ysm_engine/viewer_static/js/pose_state.js";
import { YsmWebGLRenderer } from "../ysm_engine/viewer_static/js/webgl_renderer.js";

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`  ✗ ${name}\n    ${err && err.stack ? err.stack.split("\n").slice(0, 4).join("\n    ") : err}`);
  }
}

function approx(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}
function vecApprox(actual, expected, eps = 1e-6) {
  assert.equal(actual.length, expected.length, `vec length ${actual} != ${expected}`);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(
      approx(actual[i], expected[i], eps),
      `axis ${i}: got ${actual[i]} expected ~${expected[i]} (±${eps})`
    );
  }
}

// ---------------------------------------------------------------------------
// Recording WebGL2 fake: only the entry points used by setGeometry/setTexture
// are needed; every deletion/creation is recorded for the A4 resource check.
// ---------------------------------------------------------------------------
function createFakeGL() {
  const gl = {
    ARRAY_BUFFER: 34962,
    STATIC_DRAW: 35044,
    FLOAT: 5126,
    TEXTURE_2D: 3553,
    RGBA: 6408,
    UNSIGNED_BYTE: 5121,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    NEAREST: 9728,
    CLAMP_TO_EDGE: 33071,
    deletedVAOs: [],
    deletedBuffers: [],
    deletedTextures: [],
    createdVAOs: [],
    createdBuffers: [],
    createdTextures: [],
    bindVertexArray() {},
    bindBuffer() {},
    bindTexture() {},
    bufferData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    pixelStorei() {},
    texImage2D() {},
    texParameteri() {},
  };
  let id = 1;
  gl.createVertexArray = () => {
    const h = { kind: "vao", id: id++ };
    gl.createdVAOs.push(h);
    return h;
  };
  gl.createBuffer = () => {
    const h = { kind: "buffer", id: id++ };
    gl.createdBuffers.push(h);
    return h;
  };
  gl.createTexture = () => {
    const h = { kind: "texture", id: id++ };
    gl.createdTextures.push(h);
    return h;
  };
  gl.deleteVertexArray = (h) => gl.deletedVAOs.push(h);
  gl.deleteBuffer = (h) => gl.deletedBuffers.push(h);
  gl.deleteTexture = (h) => gl.deletedTextures.push(h);
  return gl;
}

const fixture = buildMinimalFixture();
const { geo, animations, reloadPack } = fixture;
const anim = animations.loop_swing;
const idleAnim = animations.idle;

console.log("A5 — animation evaluation parity with ysm_engine/renderer.py");

test("keyframe interval interpolation + static rotation baseline", () => {
  const pose = new PoseController();
  pose.bindModel(geo);

  const evalAt = (t) => {
    pose.setTime(t, { pause: true });
    return pose.computeEffectivePose(anim);
  };

  let e = evalAt(0.0);
  vecApprox(e.BoneA.rotation, [0, 0, 0]);
  vecApprox(e.BoneB.rotation, [0, 0, 12]); // static bind rotation + zero delta

  e = evalAt(0.25); // mid of [0, 0.5] segment, u=0.5
  vecApprox(e.BoneA.rotation, [15, 0, 0]);
  vecApprox(e.BoneB.rotation, [0, 0, 0]); // 12 + (-24 * 0.5)

  e = evalAt(0.5); // keyframe
  vecApprox(e.BoneA.rotation, [30, 0, 0]);
  vecApprox(e.BoneB.rotation, [0, 0, -12]); // 12 - 24

  e = evalAt(0.75); // mid of [0.5, 1.0] segment
  vecApprox(e.BoneA.rotation, [15, 0, 0]);
  vecApprox(e.BoneB.rotation, [0, 0, 0]); // 12 + (-24 + 12)

  e = evalAt(1.0); // last keyframe == first (loop seam)
  vecApprox(e.BoneA.rotation, [0, 0, 0]);
  vecApprox(e.BoneB.rotation, [0, 0, 12]);
});

test("loop modulo wraps times beyond animation_length", () => {
  const pose = new PoseController();
  pose.bindModel(geo);
  pose.setTime(1.25, { pause: true }); // 1.25 % 1.0 == 0.25
  const e = pose.computeEffectivePose(anim);
  vecApprox(e.BoneA.rotation, [15, 0, 0]);
  vecApprox(e.BoneB.rotation, [0, 0, 0]);

  // Clock-level wrapping during playback (advance crosses the length boundary;
  // advance() clamps a single step to 0.05s exactly like the render loop).
  pose.setPlaying(true);
  pose.time = 0.99;
  pose.advance(0.05, anim); // 0.99 + 0.05 = 1.04 -> modulo 1.0 -> 0.04
  assert.ok(approx(pose.time, 0.04, 1e-9), `wrapped clock=${pose.time}`);
  const e2 = pose.computeEffectivePose(anim);
  // t=0.04 on segment [0,0.5]: u=0.08 -> BoneA rx = 30 * 0.08 = 2.4
  vecApprox(e2.BoneA.rotation, [2.4, 0, 0], 1e-9);
});

test("missing bone track falls back to static rotation; missing channel defaults", () => {
  const pose = new PoseController();
  pose.bindModel(geo);
  const partialAnim = {
    loop: true,
    animation_length: 1.0,
    bones: {
      BoneA: { rotation: { 0.0: [0, 0, 0], 0.5: [40, 0, 0], 1.0: [0, 0, 0] } },
      // BoneB has a position track only — no rotation track at all.
      BoneB: { position: { 0.0: [0, 0, 0], 0.5: [0, 2, 0], 1.0: [0, 0, 0] } },
    },
  };
  pose.setTime(0.5, { pause: true });
  const e = pose.computeEffectivePose(partialAnim);
  vecApprox(e.BoneA.rotation, [40, 0, 0]);
  vecApprox(e.BoneB.rotation, [0, 0, 12], 1e-9); // static fallback
  vecApprox(e.BoneB.position, [0, 2, 0], 1e-9);
  vecApprox(e.BoneB.scale, [1, 1, 1], 1e-9); // missing scale -> identity
});

console.log("A1 — manual override freezes the bone during animation advance");

const gl = createFakeGL();
const renderer = Object.create(YsmWebGLRenderer.prototype);
renderer.gl = gl;
renderer.setGeometry(geo);
renderer.setTexture({ name: "fake.png" });
const oldTexture = gl.createdTextures[0];

const pose = new PoseController();
pose.bindModel(geo);
pose.setTime(0, { pause: true });
pose.computeEffectivePose(anim); // warm lastEffectivePose for drag seeding

// Simulate dragging the BoneA RX slider to 45° (the real UI path calls
// beginOverride() seeded from the current effective pose, then setManualAxis).
pose.beginOverride("BoneA", { mode: "replace" });
pose.setManualAxis("BoneA", "rotation", 0, 45);

test("dragged bone enters the override set with absolute WYSIWYG values", () => {
  assert.equal(pose.overrideCount(), 1);
  assert.deepEqual(pose.overrideNames(), ["BoneA"]);
  const ov = pose.getOverride("BoneA");
  assert.equal(ov.mode, "replace");
  vecApprox(ov.rotation, [45, 0, 0]);
});

test("overridden BoneA pose AND world matrix stay identical across all times", () => {
  const times = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0, 1.25];
  let boneBChanged = false;
  let prevBRz = null;
  let boneABaseMat = null;
  let boneBBaseMat = null;
  for (const t of times) {
    pose.setTime(t, { pause: true });
    const e = pose.computeEffectivePose(anim);
    // State-level invariant: animation never rewrites the locked bone.
    vecApprox(e.BoneA.rotation, [45, 0, 0]);
    assert.equal(e.BoneA.manual, true);
    // The other bone keeps following the animation.
    const bRz = e.BoneB.rotation[2];
    if (prevBRz !== null && !approx(bRz, prevBRz, 1e-9)) boneBChanged = true;
    prevBRz = bRz;
    // Renderer-level invariant: the exact matrix fed to the draw calls is frozen.
    const xforms = renderer.computeBoneTransforms(e, { yaw: 0, pitch: 0 });
    const aMat = Array.from(xforms.get("BoneA").mat);
    const bMat = Array.from(xforms.get("BoneB").mat);
    if (boneABaseMat === null) {
      boneABaseMat = aMat;
      boneBBaseMat = bMat;
    } else {
      assert.deepEqual(aMat, boneABaseMat, `BoneA matrix changed at t=${t}`);
      // t=1.0 is the loop seam (same keyframe as t=0) so BoneB returns to the
      // base matrix there; every other sampled time must differ.
      if (t !== 1.0) {
        assert.ok(
          !bMat.every((v, i) => approx(v, boneBBaseMat[i], 1e-9)),
          `BoneB matrix should animate by t=${t}`
        );
      }
    }
  }
  assert.ok(boneBChanged, "BoneB rotation should change as animation advances");
});

console.log("A2 — clearing the override returns the bone to the current-time pose");

test("clearOverride immediately restores animation evaluation at current time", () => {
  pose.setTime(0.5, { pause: true });
  pose.computeEffectivePose(anim);
  assert.equal(pose.clearOverride("BoneA"), true);
  assert.equal(pose.overrideCount(), 0);

  let e = pose.computeEffectivePose(anim); // still t=0.5
  vecApprox(e.BoneA.rotation, [30, 0, 0]); // current animation time, not t=0

  pose.setTime(0.25, { pause: true });
  e = pose.computeEffectivePose(anim);
  vecApprox(e.BoneA.rotation, [15, 0, 0]); // follows timeline immediately

  // Re-lock then clearAll path
  pose.setManualChannels("BoneA", { rotation: [60, 0, 0] });
  assert.equal(pose.overrideCount(), 1);
  assert.equal(pose.clearAllOverrides(), true);
  assert.equal(pose.overrideCount(), 0);
  e = pose.computeEffectivePose(anim);
  vecApprox(e.BoneA.rotation, [15, 0, 0]);
});

console.log("A3 — animation switch / scrub keep overrides; same-named new model is isolated");

test("override set survives switching to another animation and scrubbing", () => {
  pose.setManualChannels("BoneA", { rotation: [45, 0, 0] });
  pose.setTime(1.0, { pause: true });
  let e = pose.computeEffectivePose(idleAnim); // idle at t=1 -> BoneA delta 10
  vecApprox(e.BoneA.rotation, [45, 0, 0]); // still locked at manual value
  vecApprox(e.BoneB.rotation, [0, 0, 6]); // static 12 + idle delta -6

  pose.setTime(1.5, { pause: true }); // idle mid segment
  e = pose.computeEffectivePose(idleAnim);
  vecApprox(e.BoneA.rotation, [45, 0, 0]);
  assert.equal(pose.overrideCount(), 1);
  assert.deepEqual(pose.overrideNames(), ["BoneA"]);
});

test("loading a same-named new model fully resets overrides/time and never leaks values", () => {
  const oldToken = pose.modelToken;
  pose.bindModel(reloadPack.geo, { part: "main" }); // "load new model"
  assert.notEqual(pose.modelToken, oldToken);
  assert.equal(pose.overrideCount(), 0, "override set must be empty after reload");
  assert.deepEqual(pose.overrideNames(), []);
  assert.equal(pose.time, 0);
  assert.equal(pose.selectedBone, "BoneA");
  assert.equal(pose.getOverride("BoneA"), null);

  const e0 = pose.computeEffectivePose(reloadPack.animations.loop_swing);
  // New model BoneA has static rotation [11,0,0]; at t=0 track delta is 0.
  vecApprox(e0.BoneA.rotation, [11, 0, 0]); // NOT the old manual 45
  vecApprox(e0.BoneB.rotation, [0, 0, 9]); // new static RZ 9

  pose.setTime(0.5, { pause: true });
  const eHalf = pose.computeEffectivePose(reloadPack.animations.loop_swing);
  vecApprox(eHalf.BoneA.rotation, [19, 0, 0]); // 11 + 8 (new anim keyframe)
  vecApprox(eHalf.BoneB.rotation, [0, 0, -1]); // 9 + (-10)
  // The old locked value 45 must not appear in any bone of the new model.
  for (const [name, bp] of Object.entries(eHalf)) {
    assert.ok(
      !bp.rotation.some((v) => approx(v, 45, 1e-9)),
      `old manual value 45 leaked into ${name} after reload`
    );
  }
});

console.log("A4 — GPU buffer/texture release and no stale bone batches on reload");

test("setGeometry deletes old VAO/VBO and replaces bone batches with the new model", () => {
  const vao1 = gl.createdVAOs[0];
  const vbo1 = gl.createdBuffers[0];
  renderer.setGeometry(reloadPack.geo); // reload into the SAME renderer
  assert.ok(gl.deletedVAOs.includes(vao1), "old model VAO must be deleted");
  assert.ok(gl.deletedBuffers.includes(vbo1), "old model VBO must be deleted");
  assert.deepEqual(
    renderer.boneBatches.map((b) => b.boneName),
    ["BoneA", "BoneB"]
  );
  assert.equal(renderer.geo, reloadPack.geo);
  assert.ok(renderer.boneMap.has("BoneA") && renderer.boneMap.has("BoneB"));
});

test("setTexture deletes the previous model texture on reload", () => {
  renderer.setTexture({ name: "fake2.png" });
  assert.ok(gl.deletedTextures.includes(oldTexture), "old GL texture must be deleted");
  assert.equal(gl.createdTextures.length, 2);
});

test("a later model with different bone names leaves no old bone batches", () => {
  const otherGeo = {
    textureWidth: 32,
    textureHeight: 32,
    bones: [
      { name: "NewOnly1", parent: null, pivot: [0, 8, 0], rotation: [0, 0, 0], cubes: [] },
      { name: "NewOnly2", parent: "NewOnly1", pivot: [0, 4, 0], rotation: [0, 0, 0], cubes: [] },
    ],
  };
  renderer.setGeometry(otherGeo);
  assert.deepEqual(
    renderer.boneBatches.map((b) => b.boneName),
    ["NewOnly1", "NewOnly2"]
  );
  assert.equal(renderer.boneMap.has("BoneA"), false);
  assert.equal(renderer.boneMap.has("BoneB"), false);
  // Transforms for the new geometry evaluate without any stale BoneA state.
  const pose2 = new PoseController();
  pose2.bindModel(otherGeo);
  const e = pose2.computeEffectivePose(null);
  const x = renderer.computeBoneTransforms(e);
  assert.ok(x.has("NewOnly1") && x.has("NewOnly2"));
  assert.ok(!x.has("BoneA"));
});

test("clearModel (remove model) releases geometry + texture and detaches geo", () => {
  const vao = renderer.modelVao;
  const vbo = renderer.modelVbo;
  const tex = renderer.texture;
  renderer.clearModel();
  assert.ok(gl.deletedVAOs.includes(vao));
  assert.ok(gl.deletedBuffers.includes(vbo));
  assert.ok(gl.deletedTextures.includes(tex));
  assert.equal(renderer.geo, null);
  assert.equal(renderer.modelVao, null);
  assert.equal(renderer.modelVbo, null);
  assert.equal(renderer.texture, null);
  assert.deepEqual(renderer.boneBatches, []);
});

console.log("Export — WYSIWYG override serializes back to Bedrock track deltas");

test("replace-mode absolute pose exports as static-relative rotation delta", () => {
  const p = new PoseController();
  p.bindModel(geo); // BoneA static [0,0,0]
  p.setManualChannels("BoneA", { rotation: [45, 0, 0], position: [0, 0, 0], scale: [1, 1, 1] });
  const payload = p.buildCustomPoseAnimation();
  const track = payload.animations.custom_pose.bones.BoneA;
  vecApprox(track.rotation, [45, 0, 0]);
});

test("absolute lock on a tilted same-name model exports delta against its static rotation", () => {
  const p = new PoseController();
  p.bindModel(reloadPack.geo); // BoneA static [11,0,0]
  p.setManualChannels("BoneA", { rotation: [45, 0, 0] });
  const payload = p.buildCustomPoseAnimation();
  vecApprox(payload.animations.custom_pose.bones.BoneA.rotation, [34, 0, 0]); // 45 - 11
});

console.log("Modes — legacy additive offset still composes with animation");

test("add mode stacks deltas on top of static+animation and stays live with time", () => {
  const p = new PoseController();
  p.bindModel(geo);
  p.beginOverride("BoneA", { mode: "add" });
  p.setManualAxis("BoneA", "rotation", 0, 10); // +10 RX offset
  p.setTime(0.5, { pause: true });
  let e = p.computeEffectivePose(anim);
  // static 0 + anim 30 + additive 10 = 40
  vecApprox(e.BoneA.rotation, [40, 0, 0]);
  p.setTime(0.25, { pause: true });
  e = p.computeEffectivePose(anim);
  // static 0 + anim 15 + additive 10 = 25 (the offset rides the animation)
  vecApprox(e.BoneA.rotation, [25, 0, 0]);
  assert.equal(p.getOverride("BoneA").mode, "add");
});

test("switching add -> replace bakes the current effective pose into absolute values", () => {
  const p = new PoseController();
  p.bindModel(geo);
  p.beginOverride("BoneA", { mode: "add" });
  p.setManualAxis("BoneA", "rotation", 0, 10);
  p.setTime(0.5, { pause: true });
  p.computeEffectivePose(anim); // warm cache at t=0.5 (effective RX = 40)
  p.setOverrideMode("BoneA", "replace");
  const ov = p.getOverride("BoneA");
  assert.equal(ov.mode, "replace");
  vecApprox(ov.rotation, [40, 0, 0]); // baked absolute
  // From now on the animation no longer moves this bone.
  p.setTime(0.25, { pause: true });
  const e = p.computeEffectivePose(anim);
  vecApprox(e.BoneA.rotation, [40, 0, 0]);
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log("");
if (failures.length > 0) {
  console.error(`ACCEPTANCE FAILED: ${failures.length} assertion group(s) failed, ${passed} passed.`);
  process.exit(1);
}
console.log(`ACCEPTANCE PASSED: ${passed} checks covering A1-A6 (override freeze, clear-follow,`);
console.log(`  anim-switch/scrub retention, same-name reload isolation, GPU release,`);
console.log(`  loop modulo/interpolation/static fallback).`);
process.exit(0);
