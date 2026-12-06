/**
 * PoseController — the single predictable bone-pose state shared by:
 *   1. manual per-bone editing (sliders / visibility / mirror),
 *   2. animation playback & timeline scrubbing,
 *   3. model loading / part switching / deletion.
 *
 * Coordinate & channel convention (identical to ysm_engine/renderer.py):
 *   - Geometry bone `rotation` is the static bind rotation in Bedrock degrees.
 *   - Animation rotation tracks are DELTAS added onto that static rotation:
 *       finalRotation = bone.rotation + animRotation
 *     A missing rotation track evaluates to [0,0,0], so the bone naturally
 *     falls back to its static bind rotation. Position tracks default to 0
 *     and scale tracks to 1 (same defaults as the Python evaluator).
 *   - A manual override is stored as ABSOLUTE final Bedrock channels in the
 *     default "replace" (lock) mode: while present, the animation tracks for
 *     that bone are bypassed completely, so playback can never rewrite the
 *     pose the user dialed in. The sidebar sliders show exactly these values,
 *     i.e. preview and inspector always agree.
 *   - The optional "add" mode keeps the legacy additive-offset behaviour:
 *     stored channels are deltas combined with the evaluated animation pose.
 *
 * The module has NO DOM / WebGL dependencies, so the same controller is used
 * by the browser bundle and by the Node-based local acceptance script
 * (tests/accept_pose_state.mjs).
 */

import { evaluateAnimation, getAnimationLength, mergePoses } from "./molang.js";

const ZERO3 = [0, 0, 0];
const ONE3 = [1, 1, 1];

let modelTokenSeq = 0;

export function cloneVec3(v, fallback) {
  if (Array.isArray(v) && v.length >= 3) {
    return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
  }
  return [fallback[0], fallback[1], fallback[2]];
}

/**
 * Build the canonical minimal acceptance fixture: two bones + one looping
 * animation. Both the Node acceptance script and the Python browser
 * acceptance derive their expectations from the same numbers.
 *
 *   BoneA: static rotation [0,0,0], animated RX 0 -> 30 -> 0 over 1.0s loop.
 *   BoneB: static rotation [0,0,12] (exercises static-rotation fallback),
 *          animated RZ delta 0 -> -24 -> 0 (final RZ 12 -> -12 -> 12).
 */
export function buildMinimalFixture() {
  const geo = {
    textureWidth: 64,
    textureHeight: 64,
    boneCount: 2,
    cubeCount: 2,
    bones: [
      {
        name: "BoneA",
        parent: null,
        pivot: [-4, 20, 0],
        rotation: [0, 0, 0],
        neverRender: false,
        cubes: [
          {
            origin: [-6, 18, -1],
            size: [4, 4, 2],
            inflate: 0,
            rotation: null,
            pivot: [-4, 20, 0],
            facesUv: {
              north: { uv: [0, 0], uv_size: [4, 4] },
              south: { uv: [8, 0], uv_size: [4, 4] },
              east: { uv: [4, 0], uv_size: [2, 4] },
              west: { uv: [0, 0], uv_size: [2, 4] },
              up: { uv: [4, 0], uv_size: [4, 2] },
              down: { uv: [8, 0], uv_size: [4, 2] },
            },
          },
        ],
      },
      {
        name: "BoneB",
        parent: null,
        pivot: [4, 20, 0],
        rotation: [0, 0, 12],
        neverRender: false,
        cubes: [
          {
            origin: [2, 18, -1],
            size: [4, 4, 2],
            inflate: 0,
            rotation: null,
            pivot: [4, 20, 0],
            facesUv: {
              north: { uv: [0, 0], uv_size: [4, 4] },
              south: { uv: [8, 0], uv_size: [4, 4] },
              east: { uv: [4, 0], uv_size: [2, 4] },
              west: { uv: [0, 0], uv_size: [2, 4] },
              up: { uv: [4, 0], uv_size: [4, 2] },
              down: { uv: [8, 0], uv_size: [4, 2] },
            },
          },
        ],
      },
    ],
  };

  const loopSwing = {
    loop: true,
    animation_length: 1.0,
    bones: {
      BoneA: {
        rotation: {
          0.0: [0, 0, 0],
          0.5: [30, 0, 0],
          1.0: [0, 0, 0],
        },
      },
      BoneB: {
        rotation: {
          0.0: [0, 0, 0],
          0.5: [0, 0, -24],
          1.0: [0, 0, 0],
        },
      },
    },
  };

  // A second, distinct animation used by the browser acceptance to prove the
  // override set survives an animation switch.
  const idle = {
    loop: true,
    animation_length: 2.0,
    bones: {
      BoneA: {
        rotation: {
          0.0: [0, 0, 0],
          1.0: [10, 0, 0],
          2.0: [0, 0, 0],
        },
      },
      BoneB: {
        rotation: {
          0.0: [0, 0, 0],
          1.0: [0, 0, -6],
          2.0: [0, 0, 0],
        },
      },
    },
  };

  // Same bone NAMES but a different model (different static rotations) —
  // used to prove overrides never leak into a freshly loaded same-named model.
  const geoSameNames = {
    ...geo,
    bones: geo.bones.map((b) =>
      b.name === "BoneA"
        ? { ...b, rotation: [11, 0, 0] }
        : { ...b, rotation: [0, 0, 9] }
    ),
  };
  const reloadAnim = {
    loop: true,
    animation_length: 1.0,
    bones: {
      BoneA: { rotation: { 0.0: [0, 0, 0], 0.5: [8, 0, 0], 1.0: [0, 0, 0] } },
      BoneB: { rotation: { 0.0: [0, 0, 0], 0.5: [0, 0, -10], 1.0: [0, 0, 0] } },
    },
  };

  return {
    geo,
    animations: { loop_swing: loopSwing, idle },
    reloadPack: { geo: geoSameNames, animations: { loop_swing: reloadAnim } },
  };
}

export class PoseController {
  constructor() {
    /** Bumped on every bindModel(); identities the currently loaded model. */
    this.modelToken = 0;
    this.geo = null;
    this.part = "main";

    /** Playback clock in seconds (already loop-wrapped by advance()). */
    this.time = 0;
    this.parallelTime = 0;
    this.playing = true;
    this.loop = true;
    this.speed = 1.0;

    /** Explicit interactive head-look channels (separate UI panel). */
    this.headYaw = 0;
    this.headPitch = 0;

    this.selectedBone = null;

    /**
     * Manual override set: boneName ->
     *   { mode: "replace"|"add",
     *     rotation:[...], position:[...], scale:[...], hidden:bool }
     * Presence in this Map IS the "manual override" state.
     */
    this.overrides = new Map();

    /** Most recent computed effective pose (used to seed first drag). */
    this.lastEffectivePose = {};

    this._listeners = new Set();
  }

  // -------------------------------------------------------------------------
  // Change notification (UI/tests can subscribe; the render loop polls anyway)
  // -------------------------------------------------------------------------
  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  emit(reason) {
    for (const fn of this._listeners) {
      try {
        fn(reason, this);
      } catch {
        /* listener errors must never break the render loop */
      }
    }
  }

  // -------------------------------------------------------------------------
  // Model lifecycle — the ONLY way to change the bound geometry.
  // Loading a new model / switching part / deleting must reset everything:
  // bone pose, override set, playback time and selection.
  // -------------------------------------------------------------------------
  bindModel(geo, options = {}) {
    this.modelToken = ++modelTokenSeq;
    this.geo = geo || null;
    this.part = options.part || "main";

    this.time = 0;
    this.parallelTime = 0;
    this.playing = options.playing ?? true;
    this.loop = options.loop ?? true;
    this.speed = options.speed ?? 1.0;
    this.headYaw = 0;
    this.headPitch = 0;

    this.overrides.clear();
    this.lastEffectivePose = {};

    const bones = this.geo?.bones || [];
    this.selectedBone =
      bones.find((b) => b.name === "RightArm")?.name || bones[0]?.name || null;

    this.emit("model-load");
    return this.modelToken;
  }

  /** Full teardown of the current model (the "remove model" action). */
  unbindModel() {
    return this.bindModel(null);
  }

  /** Reset playback clock + override set WITHOUT changing the model. */
  resetPose() {
    this.time = 0;
    this.parallelTime = 0;
    this.overrides.clear();
    this.lastEffectivePose = {};
    this.emit("reset-pose");
  }

  // -------------------------------------------------------------------------
  // Playback / timeline controls
  // -------------------------------------------------------------------------
  setPlaying(playing) {
    this.playing = Boolean(playing);
    this.emit("playing");
    return this.playing;
  }

  togglePlaying() {
    return this.setPlaying(!this.playing);
  }

  setLoop(loop) {
    this.loop = Boolean(loop);
  }

  setSpeed(speed) {
    this.speed = Number.isFinite(Number(speed)) && Number(speed) > 0 ? Number(speed) : 1;
  }

  setHeadLook(yaw, pitch) {
    this.headYaw = Number(yaw) || 0;
    this.headPitch = Number(pitch) || 0;
  }

  /** Scrub the timeline; scrubbing pauses playback (matches the UI). */
  setTime(time, { pause = true } = {}) {
    const t = Number(time);
    this.time = Number.isFinite(t) ? Math.max(0, t) : 0;
    if (pause) this.playing = false;
    this.emit("seek");
    return this.time;
  }

  /**
   * Advance the playback clocks by dt seconds. Mirrors app.js's previous
   * transport logic and the Python loop semantics: clock modulo length when
   * looping, clamp at the last frame otherwise.
   */
  advance(dtSeconds, anim) {
    const dt = Math.max(0, Math.min(0.05, Number(dtSeconds) || 0));
    this.parallelTime += dt * this.speed;

    if (this.playing && anim) {
      const len = getAnimationLength(anim);
      this.time += dt * this.speed;
      if (len > 1e-6) {
        const shouldLoop = this.loop && anim.loop !== "hold_on_last_frame";
        if (shouldLoop) {
          this.time = ((this.time % len) + len) % len;
        } else {
          this.time = Math.min(this.time, len);
        }
      }
    }
    return this.time;
  }

  // -------------------------------------------------------------------------
  // Manual override set
  // -------------------------------------------------------------------------
  hasOverride(boneName) {
    return this.overrides.has(boneName);
  }

  getOverride(boneName) {
    return this.overrides.get(boneName) || null;
  }

  overrideNames() {
    return Array.from(this.overrides.keys());
  }

  overrideCount() {
    return this.overrides.size;
  }

  boneStaticRotation(boneName) {
    const b = this.geo?.bones?.find((x) => x.name === boneName);
    return cloneVec3(b?.rotation, ZERO3);
  }

  /**
   * Promote a bone into the manual-override set.
   * For mode "replace" the entry is seeded from the current effective pose so
   * the first slider move starts exactly where the animation currently is
   * (no jump, no lost baseline). For mode "add" the entry starts as identity
   * deltas.
   */
  beginOverride(boneName, { mode = "replace", seed = null } = {}) {
    let ov = this.overrides.get(boneName);
    if (ov) return ov;

    if (mode === "add") {
      ov = {
        mode: "add",
        rotation: [0, 0, 0],
        position: [0, 0, 0],
        scale: [1, 1, 1],
        hidden: false,
      };
    } else {
      const eff = seed || this.lastEffectivePose[boneName];
      const base = this.boneStaticRotation(boneName);
      ov = {
        mode: "replace",
        rotation: eff ? cloneVec3(eff.rotation, base) : base,
        position: eff ? cloneVec3(eff.position, ZERO3) : [0, 0, 0],
        scale: eff ? cloneVec3(eff.scale, ONE3) : [1, 1, 1],
        hidden: false,
      };
    }
    this.overrides.set(boneName, ov);
    this.emit("override-begin");
    return ov;
  }

  /** Change the combination mode of an existing (or new) override. */
  setOverrideMode(boneName, mode) {
    if (mode !== "replace" && mode !== "add") return this.getOverride(boneName);
    const ov = this.beginOverride(boneName, { mode });
    if (ov.mode === mode) return ov;

    if (mode === "replace" && ov.mode === "add") {
      // Switching additive deltas -> absolute lock: bake the current effective
      // (static + animation + delta) into absolute channels.
      const eff = this.lastEffectivePose[boneName];
      if (eff) {
        ov.rotation = cloneVec3(eff.rotation, ov.rotation);
        ov.position = cloneVec3(eff.position, ov.position);
        ov.scale = cloneVec3(eff.scale, ov.scale);
      }
      ov.mode = "replace";
    } else {
      // Absolute lock -> additive deltas: reset to identity deltas so the
      // animation baseline is what the sliders start from.
      ov.mode = "add";
      ov.rotation = [0, 0, 0];
      ov.position = [0, 0, 0];
      ov.scale = [1, 1, 1];
    }
    this.emit("override-mode");
    return ov;
  }

  /** Set one full channel group (used by tests / programmatic posing). */
  setManualChannels(boneName, channels, { mode = "replace" } = {}) {
    const ov = this.beginOverride(boneName, { mode });
    if (channels.rotation) ov.rotation = cloneVec3(channels.rotation, ov.rotation);
    if (channels.position) ov.position = cloneVec3(channels.position, ov.position);
    if (channels.scale) ov.scale = cloneVec3(channels.scale, ov.scale);
    if (typeof channels.hidden === "boolean") ov.hidden = channels.hidden;
    if (channels.mode === "replace" || channels.mode === "add") ov.mode = channels.mode;
    this.emit("override-edit");
    return ov;
  }

  /** Set a single axis of a channel group (slider binding). */
  setManualAxis(boneName, channel, axisIndex, value) {
    const ov = this.overrides.get(boneName) || this.beginOverride(boneName);
    const v = Number(value);
    if (!Number.isFinite(v)) return ov;
    if (channel === "scale") {
      ov.scale[axisIndex] = Math.max(0, v);
    } else if (channel === "rotation" || channel === "position") {
      ov[channel][axisIndex] = v;
    }
    this.emit("override-edit");
    return ov;
  }

  toggleHidden(boneName) {
    const ov = this.beginOverride(boneName);
    ov.hidden = !ov.hidden;
    this.emit("override-hidden");
    return ov;
  }

  setHidden(boneName, hidden) {
    const ov = this.beginOverride(boneName);
    ov.hidden = Boolean(hidden);
    this.emit("override-hidden");
    return ov;
  }

  /** Reset one channel group of the selected bone to its neutral value. */
  resetChannel(boneName, channel) {
    const ov = this.beginOverride(boneName);
    if (channel === "rotation") ov.rotation = [0, 0, 0];
    else if (channel === "position") ov.position = [0, 0, 0];
    else if (channel === "scale") ov.scale = [1, 1, 1];
    this.emit("override-edit");
    return ov;
  }

  /**
   * Clear a single bone's override. The very next effective-pose evaluation
   * returns the animation-driven pose at the CURRENT time, so the bone snaps
   * back to the animation immediately (the render loop evaluates every frame).
   */
  clearOverride(boneName) {
    const had = this.overrides.delete(boneName);
    if (had) this.emit("override-clear");
    return had;
  }

  /** Clear every manual override (the "重置全部骨骼" action). */
  clearAllOverrides() {
    if (this.overrides.size === 0) return false;
    this.overrides.clear();
    this.emit("overrides-clear-all");
    return true;
  }

  /**
   * Values for the bone editor sliders. For an overridden bone these are the
   * stored manual channels (WYSIWYG). For a non-overridden bone they are the
   * current effective channels (static + animation at this.time), so opening
   * the editor always shows what the viewport is rendering.
   */
  editorValues(boneName) {
    const ov = this.overrides.get(boneName);
    const eff = this.lastEffectivePose[boneName];
    if (ov) {
      return {
        overridden: true,
        mode: ov.mode,
        hidden: ov.hidden,
        rotation: [...ov.rotation],
        position: [...ov.position],
        scale: [...ov.scale],
      };
    }
    const base = this.boneStaticRotation(boneName);
    return {
      overridden: false,
      mode: "replace",
      hidden: false,
      rotation: eff ? cloneVec3(eff.rotation, base) : base,
      position: eff ? cloneVec3(eff.position, ZERO3) : [0, 0, 0],
      scale: eff ? cloneVec3(eff.scale, ONE3) : [1, 1, 1],
    };
  }

  // -------------------------------------------------------------------------
  // The shared evaluation: static bind + animation + manual overrides
  // -------------------------------------------------------------------------
  computeEffectivePose(anim, parallelAnim = null) {
    const out = {};
    const geo = this.geo;
    if (!geo) {
      this.lastEffectivePose = out;
      return out;
    }

    let animPose = anim
      ? evaluateAnimation(anim, this.time, this.headYaw, this.headPitch, this.loop)
      : {};

    // Optional parallel0 breeze layer, merged exactly like the old tick.
    if (parallelAnim) {
      const pPose = evaluateAnimation(
        parallelAnim,
        this.parallelTime,
        this.headYaw,
        this.headPitch,
        true
      );
      animPose = mergePoses(animPose, pPose);
    }

    for (const b of geo.bones) {
      const baseRot = cloneVec3(b.rotation, ZERO3);
      const track = animPose[b.name];
      const ar = track ? cloneVec3(track.rotation, ZERO3) : ZERO3.slice();
      const ap = track ? cloneVec3(track.position, ZERO3) : ZERO3.slice();
      const as = track ? cloneVec3(track.scale, ONE3) : ONE3.slice();
      const ov = this.overrides.get(b.name);

      if (ov && ov.mode === "replace") {
        // Manual lock: animation tracks are NOT consulted for this bone.
        out[b.name] = {
          rotation: cloneVec3(ov.rotation, baseRot),
          position: cloneVec3(ov.position, ZERO3),
          scale: cloneVec3(ov.scale, ONE3),
          manual: true,
          mode: "replace",
          hidden: Boolean(ov.hidden),
        };
      } else if (ov && ov.mode === "add") {
        out[b.name] = {
          rotation: [
            baseRot[0] + ar[0] + ov.rotation[0],
            baseRot[1] + ar[1] + ov.rotation[1],
            baseRot[2] + ar[2] + ov.rotation[2],
          ],
          position: [ap[0] + ov.position[0], ap[1] + ov.position[1], ap[2] + ov.position[2]],
          scale: [as[0] * ov.scale[0], as[1] * ov.scale[1], as[2] * ov.scale[2]],
          manual: true,
          mode: "add",
          hidden: Boolean(ov.hidden),
        };
      } else {
        // Default path — identical math to ysm_engine/renderer.py:
        // final rotation = bone static rotation + evaluated track delta;
        // missing tracks evaluate to zero/identity -> static fallback.
        out[b.name] = {
          rotation: [baseRot[0] + ar[0], baseRot[1] + ar[1], baseRot[2] + ar[2]],
          position: [ap[0], ap[1], ap[2]],
          scale: [as[0], as[1], as[2]],
          manual: false,
          mode: null,
          hidden: false,
        };
      }
    }

    this.lastEffectivePose = out;
    return out;
  }

  /**
   * Serialize the current manual pose as a Bedrock animation payload.
   * Absolute "replace" values are converted back to track deltas relative to
   * each bone's static bind rotation so the exported JSON reproduces the
   * WYSIWYG pose in the Python renderer / a fresh viewer load.
   */
  buildCustomPoseAnimation({ name = "custom_pose", length = 1.0 } = {}) {
    const bonesOut = {};
    for (const [bname, ov] of this.overrides.entries()) {
      const bone = this.geo?.bones?.find((b) => b.name === bname);
      const baseRot = cloneVec3(bone?.rotation, ZERO3);
      const track = {};

      if (ov.mode === "add") {
        if (ov.rotation.some((v) => Math.abs(v) > 1e-3)) {
          track.rotation = ov.rotation.map((v) => Number(v.toFixed(2)));
        }
      } else {
        const deltaRot = [
          ov.rotation[0] - baseRot[0],
          ov.rotation[1] - baseRot[1],
          ov.rotation[2] - baseRot[2],
        ];
        if (deltaRot.some((v) => Math.abs(v) > 1e-3)) {
          track.rotation = deltaRot.map((v) => Number(v.toFixed(2)));
        }
      }

      if (ov.position.some((v) => Math.abs(v) > 1e-3)) {
        track.position = ov.position.map((v) => Number(v.toFixed(2)));
      }
      if (ov.scale.some((v) => Math.abs(v - 1) > 1e-3)) {
        track.scale = ov.scale.map((v) => Number(v.toFixed(3)));
      }
      if (ov.hidden) {
        track.scale = [0, 0, 0];
      }
      if (Object.keys(track).length > 0) bonesOut[bname] = track;
    }

    return {
      format_version: "1.8.0",
      animations: {
        [name]: { loop: true, animation_length: length, bones: bonesOut },
      },
    };
  }
}
