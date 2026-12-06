// Acceptance simulation for mid-join spectator snapshots (task A1..A5).
// Run:  node --test tests/
// or:   node tests/spectator-join-snapshot.test.mjs
//
// Uses only constructed room state and sample bytes — no browser, ROM or wasm
// runtime required. The sample bytes are real SPW2 world buffers validated by
// the production spectator-world.js parser and fed through the production
// SpectatorWorldBuffer playback clock.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOIN_SNAPSHOT_TYPE,
  JOIN_SNAPSHOT_MAGIC,
  JoinSnapshotRegistry,
  JoinSnapshotGate,
  encodeJoinSnapshot,
  decodeJoinSnapshot,
  buildSpectatorWorldSample,
  readWorldSampleHeader,
  readNativeWorldSample,
  joinSnapshotEligible,
  SNAPSHOT_DECISION
} from '../spectator-join-snapshot.js';
import {worldState, SpectatorWorldBuffer} from '../spectator-world.js';

const EPOCH = 'a'.repeat(32);
const otherEpoch = 'b'.repeat(32);

function worldSample(overrides = {}) {
  return buildSpectatorWorldSample({frame: 1000, run: 7, scene: 22, course: 0, count: 2, ...overrides});
}

// A fake wasm module shaped like the production engine exports used by the
// host snapshot reader: export copies the world sample into HEAPU8.
function fakeWasm(sample) {
  const heap = new Uint8Array(1 << 20);
  const ptr = 0x2000;
  heap.set(new Uint8Array(sample), ptr);
  return {
    HEAPU8: heap,
    _daytona_spectator_world_export: () => ptr,
    _daytona_spectator_world_size: () => sample.byteLength
  };
}

function wireMessage(registry, viewerId, overrides = {}) {
  const plan = registry.request(viewerId, {epoch: EPOCH, phase: 'playing', sample: worldSample(overrides)});
  assert.ok(plan.ok, plan.reason);
  const deliveries = [];
  const delivered = registry.deliver(viewerId, (id, message) => {
    deliveries.push({id, message});
    return true;
  });
  assert.equal(delivered, true);
  return {plan, message: deliveries[0].message, deliveries};
}

test('envelope codec round-trips seq/scene/sample and rejects malformed packets', () => {
  const sample = worldSample();
  const envelope = encodeJoinSnapshot({seq: 3, frame: 1000, run: 7, scene: 22, course: 0, sample});
  assert.equal(envelope.byteLength, 32 + sample.byteLength);
  const view = new DataView(envelope);
  assert.equal(view.getUint32(0, true), JOIN_SNAPSHOT_MAGIC);
  const dec = decodeJoinSnapshot(envelope);
  assert.equal(dec.seq, 3);
  assert.equal(dec.frame, 1000);
  assert.equal(dec.run, 7);
  assert.equal(dec.scene, 22);
  assert.equal(dec.course, 0);
  assert.deepEqual([...dec.sample], [...new Uint8Array(sample)]);
  // The embedded sample is accepted by the production world validator.
  const state = worldState(dec.sampleBuffer, 2);
  assert.equal(state.scene, 22);
  assert.equal(state.frame, 1000);
  assert.equal(state.count, 2);

  assert.throws(() => decodeJoinSnapshot(new ArrayBuffer(8)), /Invalid join snapshot/);
  const bad = envelope.slice(0, envelope.byteLength - 4);
  assert.throws(() => decodeJoinSnapshot(bad), /Unexpected join snapshot bytes|Invalid join snapshot size/);
  assert.throws(() => encodeJoinSnapshot({seq: 0, scene: 22, sample}), /sequence/);
  assert.throws(() => encodeJoinSnapshot({seq: 1, scene: 99, sample}), /scene/);
  assert.throws(() => encodeJoinSnapshot({seq: 1, scene: 22, sample: new ArrayBuffer(0)}), /sample/);

  // Wire metadata that disagrees with the envelope is rejected as invalid.
  const gate = new JoinSnapshotGate({epoch: EPOCH});
  const mismatched = gate.handleSnapshot({type: JOIN_SNAPSHOT_TYPE, epoch: EPOCH, seq: 1, scene: 23, bytes: envelope});
  assert.equal(mismatched.applied, false);
  assert.equal(mismatched.reason, SNAPSHOT_DECISION.INVALID);
});

test('sample header reader and wasm adapter extract scene/frame', () => {
  const sample = worldSample({frame: 555, scene: 22, course: 2, count: 1});
  const head = readWorldSampleHeader(sample);
  assert.equal(head.frame, 555);
  assert.equal(head.scene, 22);
  assert.equal(head.course, 2);
  assert.equal(head.grid, 1);
  const wasm = fakeWasm(sample);
  const exported = readNativeWorldSample(wasm);
  assert.ok(exported instanceof ArrayBuffer);
  assert.deepEqual([...new Uint8Array(exported)], [...new Uint8Array(sample)]);
  assert.equal(readNativeWorldSample(null), null);
  assert.equal(readNativeWorldSample({}), null);
});

test('A1 normal mid-race join: host sends sequenced scene snapshot and playback starts from it', () => {
  const registry = new JoinSnapshotRegistry();
  const channel = [];
  const sample = worldSample({frame: 4242, scene: 22, course: 1, count: 1});
  const wasm = fakeWasm(sample);
  const native = readNativeWorldSample(wasm);

  // Host receives the join request and builds the snapshot from wasm.
  const plan = registry.request('viewer-A', {epoch: EPOCH, phase: 'playing', sample: native});
  assert.equal(plan.ok, true);
  assert.equal(plan.job.seq, 1);
  assert.equal(plan.job.scene, 22);
  assert.equal(plan.job.frame, 4242);
  const delivered = registry.deliver('viewer-A', (id, message) => {
    channel.push({to: id, message});
    return true;
  });
  assert.equal(delivered, true);
  assert.equal(channel.length, 1);
  const message = channel[0].message;
  assert.equal(message.type, JOIN_SNAPSHOT_TYPE);
  assert.equal(message.epoch, EPOCH);
  assert.equal(message.seq, 1);
  assert.equal(message.scene, 22);
  assert.ok(message.bytes instanceof ArrayBuffer);

  // Spectator validates and inserts the snapshot as the playback start frame.
  const gate = new JoinSnapshotGate({epoch: EPOCH});
  const verdict = gate.handleSnapshot(message);
  assert.equal(verdict.applied, true);
  assert.equal(verdict.decision, SNAPSHOT_DECISION.START);
  assert.equal(gate.start.scene, 22);
  assert.equal(gate.start.frame, 4242);

  const decoded = decodeJoinSnapshot(message.bytes);
  const startState = worldState(decoded.sampleBuffer, 1);
  const clock = new SpectatorWorldBuffer();
  clock.insertStart(startState, performance.now());
  const rendered = clock.sample(performance.now());
  assert.ok(rendered);
  assert.equal(rendered.scene, 22);
  assert.equal(rendered.frame, 4242);
  // The playback clock's origin is the snapshot scene, not an empty scene.
  assert.equal(clock.frames[0].state.scene, 22);
  assert.equal(clock.startedFrom.frame, 4242);
});

test('A2 stale sequence / older scene snapshot is discarded after playback advanced', () => {
  // Exact acceptance trigger: newer regular packets reach the spectator first
  // and advance the playback clock; the old join snapshot arrives afterwards.
  const gate = new JoinSnapshotGate({epoch: EPOCH});
  gate.observeRegular(worldState(worldSample({frame: 1100, scene: 22}), 2));
  gate.observeRegular(worldState(worldSample({frame: 1200, scene: 22}), 2));
  assert.equal(gate.cursor.frame, 1200);

  // The late snapshot carries a smaller native sample sequence (and its own
  // snapshot serial is the first of this join).
  const oldEnvelope = encodeJoinSnapshot({seq: 1, frame: 1050, run: 7, scene: 22, course: 0, sample: worldSample({frame: 1050, scene: 22})});
  const late = {type: JOIN_SNAPSHOT_TYPE, epoch: EPOCH, seq: 1, scene: 22, bytes: oldEnvelope};
  const verdict = gate.handleSnapshot(late);
  assert.equal(verdict.applied, false);
  assert.equal(verdict.reason, SNAPSHOT_DECISION.BEHIND_CLOCK);

  // Same condition expressed on the generic playback clock sequence
  // ("snapshot sequence smaller than the current playback sequence").
  const clockGate = new JoinSnapshotGate({epoch: EPOCH});
  clockGate.observeRegular({scene: 22}, {seq: 10});
  const genericOld = clockGate.handleSnapshot({epoch: EPOCH, seq: 5, scene: 22});
  assert.equal(genericOld.applied, false);
  assert.equal(genericOld.reason, SNAPSHOT_DECISION.BEHIND_CLOCK);

  // A snapshot that was already applied (same serial / retransmitted) is the
  // stale-sequence case and never seeds the start frame twice.
  const startGate = new JoinSnapshotGate({epoch: EPOCH});
  const first = wireMessage(new JoinSnapshotRegistry(), 'v', {frame: 1000, scene: 22});
  assert.equal(startGate.handleSnapshot(first.message).applied, true);
  const dupVerdict = startGate.handleSnapshot(first.message);
  assert.equal(dupVerdict.applied, false);
  assert.equal(dupVerdict.reason, SNAPSHOT_DECISION.STALE_SEQ);

  // Wrong-scene snapshot: playback is already in the results scene (23) while
  // the snapshot belongs to the on-track scene (22).
  const sceneGate = new JoinSnapshotGate({epoch: EPOCH});
  sceneGate.observeRegular(worldState(worldSample({frame: 1300, scene: 23}), 2));
  const wrongScene = encodeJoinSnapshot({seq: 9, frame: 1250, run: 7, scene: 22, course: 0, sample: worldSample({frame: 1250, scene: 22})});
  const sceneVerdict = sceneGate.handleSnapshot({type: JOIN_SNAPSHOT_TYPE, epoch: EPOCH, seq: 9, scene: 22, bytes: wrongScene});
  assert.equal(sceneVerdict.applied, false);
  assert.equal(sceneVerdict.reason, SNAPSHOT_DECISION.SCENE_MISMATCH);

  // Epoch mismatch is dropped.
  const epochGate = new JoinSnapshotGate({epoch: EPOCH});
  const other = wireMessage(new JoinSnapshotRegistry(), 'v2', {frame: 1400, scene: 22});
  const epochVerdict = epochGate.handleSnapshot({...other.message, epoch: otherEpoch});
  assert.equal(epochVerdict.applied, false);
  assert.equal(epochVerdict.reason, SNAPSHOT_DECISION.EPOCH);

  // The production buffer independently refuses the older frame, so the old
  // snapshot can never overwrite the advanced interpolation buffer.
  const clock = new SpectatorWorldBuffer();
  const start = worldState(worldSample({frame: 1000, scene: 22}), 2);
  clock.insertStart(start);
  assert.equal(clock.accept(worldState(worldSample({frame: 1200, scene: 22}), 2)), true);
  assert.equal(clock.accept(worldState(worldSample({frame: 1050, scene: 22}), 2)), false);
  assert.equal(clock.serial, 1200);
});

test('A3 host produces no snapshot before the race starts or after it ends', () => {
  const sample = worldSample();
  for (const [phase, expectedReason] of [
    ['lobby', 'phase'],
    ['idle', 'phase'],
    ['waiting', 'phase'],
    ['preparing', 'phase'],
    ['error', 'phase'],
    ['reconnecting', 'phase']
  ]) {
    const registry = new JoinSnapshotRegistry();
    const plan = registry.request('v', {epoch: EPOCH, phase, sample});
    assert.equal(plan.ok, false, `${phase} must not snapshot`);
    assert.equal(plan.reason, expectedReason);
    assert.equal(registry.snapshot().jobs, 0);
    const sent = [];
    registry.flush((id, message) => sent.push(message));
    assert.equal(sent.length, 0);
  }
  // Playing but the native sample is still in attract/launch scenes.
  const registryScene = new JoinSnapshotRegistry();
  for (const scene of [0, 10, 20, 21]) {
    const plan = registryScene.request(`v-${scene}`, {epoch: EPOCH, phase: 'playing', sample: worldSample({scene})});
    assert.equal(plan.ok, false);
    assert.equal(['sample', 'scene'].includes(plan.reason), true, `scene ${scene}: ${plan.reason}`);
  }
  // Playing but the race has reached results (scene >= 23): ended.
  const finished = new JoinSnapshotRegistry();
  const planFinished = finished.request('v-fin', {epoch: EPOCH, phase: 'playing', sample: worldSample({scene: 23})});
  assert.equal(planFinished.ok, false);
  assert.equal(planFinished.reason, 'finished');
  // Unreadable/absent sample.
  const noSample = new JoinSnapshotRegistry();
  assert.equal(noSample.request('v', {epoch: EPOCH, phase: 'playing', sample: null}).reason, 'sample');
  // Policy helper directly.
  assert.equal(joinSnapshotEligible({phase: 'playing', sample}).ok, true);
  assert.equal(joinSnapshotEligible({phase: 'lobby', sample}).reason, 'phase');
  assert.equal(joinSnapshotEligible({phase: 'playing', sample: worldSample({scene: 23}), finishedAllowed: true}).ok, true);
});

test('A4 spectator departure cancels the pending snapshot and stops writes', () => {
  const registry = new JoinSnapshotRegistry();
  const plan = registry.request('gone-viewer', {epoch: EPOCH, phase: 'playing', sample: worldSample()});
  assert.equal(plan.ok, true);
  assert.equal(registry.has('gone-viewer'), true);
  assert.deepEqual(registry.pendingIds(), ['gone-viewer']);

  // Join and leave interleave before the pending job is flushed.
  const removed = registry.leave('gone-viewer');
  assert.ok(removed && removed.seq === 1);
  assert.equal(registry.has('gone-viewer'), false);

  const writes = [];
  const flushed = registry.flush((id, message) => writes.push({id, message}));
  assert.equal(flushed.length, 0);
  assert.equal(writes.length, 0);
  // Deliver after leave is a no-op.
  assert.equal(registry.deliver('gone-viewer', () => { throw Error('must not send'); }), false);

  // A failed transport keeps the job pending for retry, but departure removes it.
  const registry2 = new JoinSnapshotRegistry();
  registry2.request('flaky', {epoch: EPOCH, phase: 'playing', sample: worldSample()});
  const attempts = [];
  const ok = registry2.deliver('flaky', (id) => { attempts.push(id); return false; });
  assert.equal(ok, false);
  assert.deepEqual(registry2.pendingIds(), ['flaky']);
  registry2.leave('flaky');
  registry2.flush((id) => attempts.push(`flush:${id}`));
  assert.deepEqual(attempts, ['flaky']); // only the one failed immediate attempt
});

test('A5 snapshot followed by regular packets plays continuously without re-seeding', () => {
  const gate = new JoinSnapshotGate({epoch: EPOCH});
  const clock = new SpectatorWorldBuffer();
  const registry = new JoinSnapshotRegistry();
  const msg = wireMessage(registry, 'live', {frame: 1000, scene: 22, count: 2}).message;

  const verdict = gate.handleSnapshot(msg);
  assert.equal(verdict.applied, true);
  clock.insertStart(worldState(decodeJoinSnapshot(msg.bytes).sampleBuffer, 2), performance.now());

  // Many regular packets arrive right after the snapshot.
  let lastFrame = 1000;
  for (let i = 1; i <= 20; i++) {
    lastFrame += 2 + (i % 3);
    const state = worldState(worldSample({frame: lastFrame, scene: 22, count: 2}), 2);
    assert.equal(clock.accept(state, performance.now() + i * 66), true);
    gate.observeRegular(state);
  }
  const sample = clock.sample(performance.now() + 20 * 66);
  assert.ok(sample.frame >= 1000);
  assert.equal(gate.status().accepted, 1); // the start snapshot was applied exactly once
  assert.equal(gate.status().rejected, 0);

  // A duplicated/late snapshot in the middle of the stream never re-inserts.
  const late = gate.handleSnapshot(msg);
  assert.equal(late.applied, false);
  assert.equal(late.reason, SNAPSHOT_DECISION.STALE_SEQ);
  assert.equal(clock.frames.length <= 8, true); // bounded interpolation window

  // A genuine forward scene switch may seed a new start frame.
  const switchSample = worldSample({frame: lastFrame + 10, scene: 23, count: 2});
  const switchEnv = encodeJoinSnapshot({seq: 2, frame: lastFrame + 10, run: 7, scene: 23, course: 0, sample: switchSample});
  const switchVerdict = gate.handleSnapshot({type: JOIN_SNAPSHOT_TYPE, epoch: EPOCH, seq: 2, scene: 23, bytes: switchEnv});
  assert.equal(switchVerdict.applied, true);
  assert.equal(switchVerdict.decision, SNAPSHOT_DECISION.SCENE_SWITCH);
  clock.insertStart(worldState(switchSample, 2), performance.now());
  assert.equal(clock.sample(performance.now()).scene, 23);
});

test('gate resets on epoch change and tracks rejection reasons', () => {
  const gate = new JoinSnapshotGate({epoch: EPOCH});
  const msg = wireMessage(new JoinSnapshotRegistry(), 'v', {frame: 1, scene: 22}).message;
  assert.equal(gate.handleSnapshot(msg).applied, true);
  gate.setEpoch(otherEpoch);
  assert.equal(gate.status().started, false);
  assert.equal(gate.status().accepted, 0);
  const env = encodeJoinSnapshot({seq: 1, frame: 2, run: 7, scene: 22, course: 0, sample: worldSample({frame: 2})});
  const verdict = gate.handleSnapshot({type: JOIN_SNAPSHOT_TYPE, epoch: otherEpoch, seq: 1, scene: 22, bytes: env});
  assert.equal(verdict.applied, true);
  assert.equal(verdict.decision, SNAPSHOT_DECISION.START);
});
