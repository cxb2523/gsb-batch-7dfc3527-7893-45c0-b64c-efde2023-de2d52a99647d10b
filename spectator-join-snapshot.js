// Mid-join spectator snapshots.
//
// When a spectator joins a live room the host packages its current native race
// sample (the same SPW2 world buffer exported by _daytona_spectator_world_export:
// car poses, race phase/scene and grid/order links) into a self-contained join
// snapshot. Every snapshot carries a monotonic sequence number and the native
// scene identifier, so the viewer can validate ordering and scene before using
// it as the first frame of its playback clock.
//
// The module is deliberately free of DOM/PeerJS/wasm dependencies so the whole
// join flow can be exercised with constructed room state and sample bytes:
//
//   const registry = new JoinSnapshotRegistry();          // host side
//   const plan = registry.request(viewerId, {epoch, phase, sample});
//   registry.deliver(viewerId, (id, msg) => channel.send(msg));
//   const gate = new JoinSnapshotGate({epoch});           // spectator side
//   gate.handleSnapshot(msg);                             // -> {applied, decision}
//   gate.observeRegular(worldState);                      // regular frames advance clock
//
// Wire message (over the existing room data channel):
//   { type:'spectator-join-snapshot', epoch, seq, scene, course, frame, run,
//     format:'raw', bytes:<ArrayBuffer envelope> }
//
// Envelope (little-endian), JOIN_SNAPSHOT_HEADER_BYTES=32:
//   u32 magic 0x314a5053 ('SPJ1') | u16 version | u16 flags
//   u32 seq | u32 frame (native sample sequence) | u32 run
//   u8 scene | u8 course | u16 reserved | u32 sampleBytes | u32 reserved
//   <sampleBytes of the native SPW2 world sample>

export const JOIN_SNAPSHOT_TYPE = 'spectator-join-snapshot';
export const JOIN_SNAPSHOT_MAGIC = 0x314a5053;
export const JOIN_SNAPSHOT_VERSION = 1;
export const JOIN_SNAPSHOT_HEADER_BYTES = 32;
// The native world buffer is at most (32 + 40*40) * 4 = 6528 bytes. Leave room
// for future row growth while staying far below the spectator packet ceiling.
export const JOIN_SNAPSHOT_MAX_SAMPLE_BYTES = 8192;
export const JOIN_SNAPSHOT_EPOCH_RE = /^[a-f0-9]{32}$/;

// Scene ids used by the original engine / existing spectator validation:
//   <=10 attract/menu, 20-21 launch sequence, 22 on-track racing,
//   23..29 finish/results and race-adjacent scenes.
export const RACE_SCENE_MIN = 22;
export const RACE_SCENE_MAX = 29;
export const FINISHED_SCENE_MIN = 23;

export const SNAPSHOT_DECISION = Object.freeze({
  START: 'start', // snapshot seeds an empty playback clock
  SCENE_SWITCH: 'scene-switch', // snapshot seeds a forward scene change
  STALE_SEQ: 'stale-seq', // snapshot sequence is not newer than the watermark
  BEHIND_CLOCK: 'behind-clock', // playback already advanced past this sample
  SCENE_MISMATCH: 'scene-mismatch', // snapshot belongs to an older/wrong scene
  EPOCH: 'epoch', // different race session
  INVALID: 'invalid' // malformed envelope or metadata
});

const isU32 = n => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;
const isU8 = n => Number.isInteger(n) && n >= 0 && n <= 255;

function asSampleBytes(sample) {
  if (sample instanceof ArrayBuffer) return new Uint8Array(sample);
  if (ArrayBuffer.isView(sample)) return new Uint8Array(sample.buffer, sample.byteOffset, sample.byteLength);
  if (sample instanceof Uint8Array) return sample;
  return null;
}

// Read the small native world-sample header without validating every car row.
// Returns null for buffers that do not start with the SPW2 magic/version.
export function readWorldSampleHeader(sample) {
  const u = asSampleBytes(sample);
  if (!u || u.byteLength < 32 || !(u.buffer instanceof ArrayBuffer)) return null;
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (v.getUint32(0, true) !== 0x32575053 || v.getUint16(4, true) !== 2) return null;
  const head = {
    bytes: u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength),
    frame: v.getUint32(2 * 4, true),
    run: v.getUint32(3 * 4, true),
    scene: u[4 * 4], // p[4]
    course: u[5 * 4], // p[5]
    grid: v.getUint32(6 * 4, true), // p[6] linked grid count
    rows: v.getUint32(7 * 4, true) // p[7] car rows
  };
  head.count = head.grid;
  return head;
}

// Build a minimal but protocol-valid SPW2 world sample. This is the local
// construction hook used by acceptance simulations (and useful for fixtures);
// production always supplies bytes exported by the wasm engine.
export function buildSpectatorWorldSample({
  frame = 1,
  run = 1,
  scene = 22,
  course = 0,
  count = 1,
  positions = null
} = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 8) throw Error('Invalid sample grid size.');
  if (!isU32(frame) || !isU32(run) || !isU8(scene) || scene > 31 || !Number.isInteger(course) || course < 0 || course > 2) {
    throw Error('Invalid sample header.');
  }
  const rows = count;
  const buffer = new ArrayBuffer((32 + rows * 40) * 4);
  const p = new Uint32Array(buffer);
  const f = new Float32Array(buffer);
  p[0] = 0x32575053; // 'SPW2'
  p[1] = 2;
  p[2] = frame >>> 0;
  p[3] = run >>> 0;
  p[4] = scene;
  p[5] = course;
  p[6] = count; // linked grid entries
  p[7] = rows; // car rows
  p[8] = 1;
  p[10] = 0;
  p[11] = 0; // donor actor index
  for (let i = 0; i < count; i++) p[16 + i] = i + 1; // seat link ids 1..count
  for (let i = 0; i < rows; i++) {
    const r = 32 + i * 40;
    p[r] = i; // actor id; every grid actor must appear among the rows
    p[r + 2] = 0;
    p[r + 3] = 0;
    p[r + 4] = 0;
    p[r + 5] = 0;
    const pos = positions?.[i] ?? { x: i * 120, y: 0, z: -i * 40 };
    f[r + 6] = Number.isFinite(pos.x) ? pos.x : i * 120;
    f[r + 7] = Number.isFinite(pos.y) ? pos.y : 0;
    f[r + 8] = Number.isFinite(pos.z) ? pos.z : -i * 40;
    for (let k = 11; k < 34; k++) p[r + k] = 0;
    p[r + 33] = 0;
    p[r + 34] = 0;
    p[r + 36] = 0;
    p[r + 37] = 0;
  }
  return buffer;
}

export function encodeJoinSnapshot(input) {
  const { seq, frame = 0, run = 0, scene, course = 0, sample } = input || {};
  if (!isU32(seq) || seq < 1) throw Error('Invalid join snapshot sequence.');
  if (!isU32(frame) || !isU32(run)) throw Error('Invalid join snapshot sample clock.');
  if (!isU8(scene) || scene > 31) throw Error('Invalid join snapshot scene.');
  if (!Number.isInteger(course) || course < 0 || course > 2) throw Error('Invalid join snapshot course.');
  const bytes = asSampleBytes(sample);
  if (!bytes || bytes.byteLength < 1 || bytes.byteLength > JOIN_SNAPSHOT_MAX_SAMPLE_BYTES) {
    throw Error('Invalid join snapshot sample bytes.');
  }
  const size = JOIN_SNAPSHOT_HEADER_BYTES + bytes.byteLength;
  const buffer = new ArrayBuffer(size);
  const v = new DataView(buffer);
  const u = new Uint8Array(buffer);
  v.setUint32(0, JOIN_SNAPSHOT_MAGIC, true);
  v.setUint16(4, JOIN_SNAPSHOT_VERSION, true);
  v.setUint16(6, 0, true);
  v.setUint32(8, seq >>> 0, true);
  v.setUint32(12, frame >>> 0, true);
  v.setUint32(16, run >>> 0, true);
  u[20] = scene;
  u[21] = course;
  v.setUint16(22, 0, true);
  v.setUint32(24, bytes.byteLength, true);
  v.setUint32(28, 0, true);
  u.set(bytes, JOIN_SNAPSHOT_HEADER_BYTES);
  return buffer;
}

export function decodeJoinSnapshot(buffer) {
  if (!(buffer instanceof ArrayBuffer) && !ArrayBuffer.isView(buffer)) throw Error('Invalid join snapshot envelope.');
  const u = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (u.byteLength < JOIN_SNAPSHOT_HEADER_BYTES || u.byteLength > JOIN_SNAPSHOT_HEADER_BYTES + JOIN_SNAPSHOT_MAX_SAMPLE_BYTES) {
    throw Error('Invalid join snapshot size.');
  }
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (v.getUint32(0, true) !== JOIN_SNAPSHOT_MAGIC || v.getUint16(4, true) !== JOIN_SNAPSHOT_VERSION) {
    throw Error('Invalid join snapshot protocol.');
  }
  const seq = v.getUint32(8, true);
  const frame = v.getUint32(12, true);
  const run = v.getUint32(16, true);
  const scene = u[20];
  const course = u[21];
  const sampleSize = v.getUint32(24, true);
  if (seq < 1 || sampleSize < 1 || sampleSize > JOIN_SNAPSHOT_MAX_SAMPLE_BYTES) throw Error('Invalid join snapshot fields.');
  if (JOIN_SNAPSHOT_HEADER_BYTES + sampleSize !== u.byteLength) throw Error('Unexpected join snapshot bytes.');
  const sample = u.slice(JOIN_SNAPSHOT_HEADER_BYTES, JOIN_SNAPSHOT_HEADER_BYTES + sampleSize);
  return { version: JOIN_SNAPSHOT_VERSION, seq, frame, run, scene, course, sample, sampleBuffer: sample.buffer };
}

// Read the native world export through a wasm-like adapter. Duck-typed so the
// acceptance harness can supply a fake module with HEAPU8 + export pointers.
export function readNativeWorldSample(wasm) {
  try {
    if (!wasm || typeof wasm._daytona_spectator_world_export !== 'function') return null;
    const ptr = wasm._daytona_spectator_world_export();
    const size = typeof wasm._daytona_spectator_world_size === 'function' ? wasm._daytona_spectator_world_size() : 0;
    if (!ptr || !size || !Number.isSafeInteger(size) || size <= 0 || size > JOIN_SNAPSHOT_MAX_SAMPLE_BYTES) return null;
    return wasm.HEAPU8.slice(ptr, ptr + size).buffer;
  } catch {
    return null;
  }
}

// Host policy: snapshots exist only while the room is in the active race phase
// and the native sample is a real on-track race sample. Lobby/preparing and the
// post-race results scenes never produce a join snapshot.
export function joinSnapshotEligible({ phase, sample, finishedAllowed = false } = {}) {
  if (phase !== 'playing') return { ok: false, reason: 'phase' };
  const head = readWorldSampleHeader(sample);
  if (!head) return { ok: false, reason: 'sample' };
  if (head.scene < RACE_SCENE_MIN || head.scene > RACE_SCENE_MAX || head.grid < 1) {
    return { ok: false, reason: 'scene' };
  }
  if (!finishedAllowed && head.scene >= FINISHED_SCENE_MIN) return { ok: false, reason: 'finished' };
  return { ok: true, head };
}

function sceneRank(scene) {
  // Race scene ordering is linear for the scenes this feature handles; keep
  // non-race scenes below the race window.
  return Number.isInteger(scene) ? scene : -1;
}

// Normalize any accepted input shape into decoded snapshot metadata.
function normalizeSnapshot(input) {
  if (!input || typeof input !== 'object') throw Error('Invalid snapshot message.');
  if (input.bytes instanceof ArrayBuffer || ArrayBuffer.isView(input.bytes)) {
    const decoded = decodeJoinSnapshot(input.bytes);
    // The room message mirrors the envelope serial/scene; a mismatch means the
    // snapshot is corrupted or from a conflicting producer and must be dropped.
    if (input.seq !== undefined && input.seq !== decoded.seq) throw Error('Snapshot sequence mismatch.');
    if (input.scene !== undefined && Number.isInteger(input.scene) && input.scene !== decoded.scene) {
      throw Error('Snapshot scene mismatch.');
    }
    return { ...decoded, epoch: typeof input.epoch === 'string' ? input.epoch : (decoded.epoch || ''), wireType: input.type };
  }
  if (input instanceof ArrayBuffer || ArrayBuffer.isView(input)) return decodeJoinSnapshot(input);
  if (!isU32(input.seq) || input.seq < 1) throw Error('Invalid snapshot sequence.');
  if (!isU8(input.scene) || input.scene > 31) throw Error('Invalid snapshot scene.');
  return {
    seq: input.seq >>> 0,
    frame: isU32(input.frame) ? input.frame >>> 0 : null,
    run: isU32(input.run) ? input.run >>> 0 : 0,
    scene: input.scene,
    course: Number.isInteger(input.course) ? input.course : 0,
    epoch: typeof input.epoch === 'string' ? input.epoch : '',
    sample: input.sample || null,
    sampleBuffer: input.sampleBuffer || null
  };
}

// Spectator-side validation + playback-clock gate.
//
// The gate owns the ordering policy required by the task:
//  * malformed/epoch-mismatched snapshots are rejected;
//  * snapshot sequences are monotonic per room epoch (old duplicates ignored);
//  * a snapshot only seeds the playback when no clock cursor exists yet (the
//    playback has not started), or when it advances to a forward scene switch;
//  * once regular frames have advanced the clock, an older same-scene snapshot
//    (smaller sample frame / clock sequence) or an older scene is discarded and
//    can never overwrite the advanced playback.
export class JoinSnapshotGate {
  constructor({ epoch = '', now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) } = {}) {
    this.now = now;
    this.epoch = epoch || '';
    this.maxSeq = 0; // highest well-formed snapshot sequence seen
    this.appliedSeq = 0; // highest snapshot sequence applied as a start frame
    this.cursor = null; // current playback clock {seq,frame,scene,run,course,count,at,fromSnapshot}
    this.start = null; // last applied start descriptor
    this.accepted = []; // [{seq,scene,frame,decision,at}]
    this.rejected = []; // [{seq,scene,reason,at}]
  }

  setEpoch(epoch) {
    const next = epoch || '';
    if (next !== this.epoch) {
      this.epoch = next;
      this.reset();
    }
  }

  reset() {
    this.maxSeq = 0;
    this.appliedSeq = 0;
    this.cursor = null;
    this.start = null;
    this.accepted.length = 0;
    this.rejected.length = 0;
  }

  // Advance the playback clock from a regular per-frame packet. Accepts a
  // validated worldState() result, a raw SPW2 buffer, or a plain clock object.
  observeRegular(state, { seq = null, at = this.now() } = {}) {
    let head = null;
    if (state instanceof ArrayBuffer || ArrayBuffer.isView(state)) head = readWorldSampleHeader(state);
    else if (state && Number.isInteger(state.frame) && Number.isInteger(state.scene)) head = state;
    else if (state && state.words) head = { frame: state.frame, run: state.run, scene: state.scene, course: state.course, grid: state.count, count: state.count };
    const frame = head && isU32(head.frame) ? head.frame >>> 0 : null;
    const scene = head && Number.isInteger(head.scene) ? head.scene : (state?.scene ?? null);
    const clockSeq = Number.isSafeInteger(seq) ? seq : frame != null ? frame : (this.cursor?.seq ?? 0) + 1;
    this.cursor = {
      seq: clockSeq,
      frame,
      scene: Number.isInteger(scene) ? scene : null,
      run: head?.run ?? state?.run ?? null,
      course: head?.course ?? state?.course ?? null,
      count: head?.count ?? state?.count ?? null,
      at,
      fromSnapshot: false
    };
    return this.cursor;
  }

  reject(snap, reason) {
    const record = { seq: snap?.seq ?? null, scene: snap?.scene ?? null, frame: snap?.frame ?? null, reason, at: this.now() };
    this.rejected.push(record);
    if (this.rejected.length > 64) this.rejected.shift();
    return { applied: false, accept: false, reason, ...record };
  }

  apply(snap, decision) {
    this.maxSeq = Math.max(this.maxSeq, snap.seq);
    this.appliedSeq = Math.max(this.appliedSeq, snap.seq);
    const at = this.now();
    const descriptor = { seq: snap.seq, frame: snap.frame, run: snap.run, scene: snap.scene, course: snap.course, epoch: snap.epoch || this.epoch, decision, at, sample: snap.sample || null, sampleBuffer: snap.sampleBuffer || null };
    this.start = descriptor;
    this.accepted.push({ seq: snap.seq, scene: snap.scene, frame: snap.frame, decision, at });
    if (this.accepted.length > 32) this.accepted.shift();
    // The seed itself is the clock origin until regular frames advance it.
    this.cursor = { seq: snap.frame != null ? snap.frame : snap.seq, frame: snap.frame, scene: snap.scene, run: snap.run, course: snap.course, count: null, at, fromSnapshot: true };
    return { applied: true, accept: true, decision, reason: null, snapshot: descriptor };
  }

  handleSnapshot(input) {
    let snap;
    try {
      snap = normalizeSnapshot(input);
    } catch {
      return this.reject(null, SNAPSHOT_DECISION.INVALID);
    }
    this.maxSeq = Math.max(this.maxSeq, snap.seq);

    if (this.epoch && snap.epoch && snap.epoch !== this.epoch) {
      return this.reject(snap, SNAPSHOT_DECISION.EPOCH);
    }
    // A repeated/older snapshot serial cannot seed a second start.
    if (snap.seq <= this.appliedSeq) {
      return this.reject(snap, SNAPSHOT_DECISION.STALE_SEQ);
    }

    const cursor = this.cursor;
    if (!cursor) {
      return this.apply(snap, SNAPSHOT_DECISION.START);
    }

    // The playback has started. Only a forward scene switch may reseed it.
    const snapClock = snap.frame != null ? snap.frame : snap.seq;
    const cursorClock = cursor.frame != null ? cursor.frame : cursor.seq;
    const clockBehind = snapClock <= cursorClock;

    if (cursor.scene != null && snap.scene !== cursor.scene && sceneRank(snap.scene) < sceneRank(cursor.scene)) {
      return this.reject(snap, SNAPSHOT_DECISION.SCENE_MISMATCH);
    }
    if (snap.scene === cursor.scene && clockBehind) {
      // A2: newer regular data already advanced the same-scene playback; the
      // late/old snapshot must not overwrite it.
      return this.reject(snap, SNAPSHOT_DECISION.BEHIND_CLOCK);
    }
    if (snap.scene !== cursor.scene) {
      if (clockBehind) return this.reject(snap, SNAPSHOT_DECISION.BEHIND_CLOCK);
      return this.apply(snap, SNAPSHOT_DECISION.SCENE_SWITCH);
    }
    // Same scene but a newer sample clock: regular packets own same-scene
    // progression; a join snapshot never re-seeds an underway playback.
    return this.reject(snap, SNAPSHOT_DECISION.BEHIND_CLOCK);
  }

  status() {
    return {
      epoch: this.epoch,
      maxSeq: this.maxSeq,
      appliedSeq: this.appliedSeq,
      started: !!this.cursor,
      currentScene: this.cursor?.scene ?? null,
      currentFrame: this.cursor?.frame ?? null,
      startScene: this.start?.scene ?? null,
      startSeq: this.start?.seq ?? null,
      accepted: this.accepted.length,
      rejected: this.rejected.length,
      lastRejection: this.rejected.at(-1) || null
    };
  }
}

// Host-side per-viewer pending snapshot registry.
//
// request() allocates the room-epoch sequence, encodes the envelope and parks
// the job as pending. deliver()/flush() write pending jobs through the injected
// transport. leave()/clear() drop every pending job for a departed viewer so
// no snapshot is ever written to a closed connection.
export class JoinSnapshotRegistry {
  constructor({ now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()), maxJobs = 64 } = {}) {
    this.now = now;
    this.maxJobs = maxJobs;
    this.epoch = '';
    this.seq = 0;
    this.jobs = new Map();
    this.sent = 0;
    this.skipped = 0;
    this.deliveredFailures = 0;
  }

  setEpoch(epoch) {
    const next = epoch || '';
    if (next !== this.epoch) {
      this.epoch = next;
      this.jobs.clear();
      this.seq = 0;
    }
  }

  // Returns {ok:true,job,duplicate?} or {ok:false,reason}.
  request(viewerId, { epoch = this.epoch, phase, sample, finishedAllowed = false } = {}) {
    if (typeof viewerId !== 'string' || viewerId.length === 0 || viewerId.length > 128) throw Error('Invalid snapshot viewer id.');
    this.setEpoch(epoch);
    const existing = this.jobs.get(viewerId);
    if (existing) return { ok: true, duplicate: true, job: existing };

    const eligibility = joinSnapshotEligible({ phase, sample, finishedAllowed });
    if (!eligibility.ok) {
      this.skipped++;
      return { ok: false, reason: eligibility.reason };
    }
    const head = eligibility.head;
    this.seq++;
    if (this.seq > 0xffffffff) this.seq = 1; // room epochs are short-lived
    const seq = this.seq;
    const bytes = encodeJoinSnapshot({ seq, frame: head.frame, run: head.run, scene: head.scene, course: head.course, sample: head.bytes });
    const message = {
      type: JOIN_SNAPSHOT_TYPE,
      epoch: this.epoch,
      seq,
      scene: head.scene,
      course: head.course,
      frame: head.frame,
      run: head.run,
      format: 'raw',
      bytes
    };
    const job = { id: viewerId, epoch: this.epoch, seq, scene: head.scene, frame: head.frame, at: this.now(), state: 'pending', message, bytes };
    this.jobs.set(viewerId, job);
    while (this.jobs.size > this.maxJobs) {
      const oldest = this.jobs.keys().next().value;
      this.jobs.delete(oldest);
    }
    return { ok: true, job };
  }

  // Deliver one viewer's pending job. The sender receives (viewerId, message)
  // and returns truthy when the transport accepted the write.
  deliver(viewerId, send) {
    const job = this.jobs.get(viewerId);
    if (!job || job.state !== 'pending') return false;
    let ok = false;
    try {
      ok = !!send?.(viewerId, job.message);
    } catch {
      ok = false;
    }
    if (ok) {
      job.state = 'sent';
      job.sentAt = this.now();
      this.sent++;
      return true;
    }
    this.deliveredFailures++;
    return false;
  }

  // Retry/flush every pending job (e.g. from the service reaper tick).
  flush(send) {
    const results = [];
    for (const job of [...this.jobs.values()]) {
      if (job.state !== 'pending') continue;
      const sent = this.deliver(job.id, send);
      results.push({ id: job.id, seq: job.seq, sent });
    }
    return results;
  }

  // Viewer departure: remove the parked snapshot (pending or sent) so later
  // flushes can never write to this viewer's connection.
  leave(viewerId) {
    const job = this.jobs.get(viewerId) || null;
    if (job) this.jobs.delete(viewerId);
    return job;
  }

  has(viewerId) {
    return this.jobs.has(viewerId);
  }

  get(viewerId) {
    return this.jobs.get(viewerId) || null;
  }

  pendingIds() {
    return [...this.jobs.values()].filter(job => job.state === 'pending').map(job => job.id);
  }

  clear() {
    this.jobs.clear();
  }

  snapshot() {
    return {
      epoch: this.epoch,
      seq: this.seq,
      jobs: this.jobs.size,
      pending: this.pendingIds().length,
      sent: this.sent,
      skipped: this.skipped,
      deliveryFailures: this.deliveredFailures
    };
  }
}
