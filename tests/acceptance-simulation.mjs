// Standalone acceptance simulation for the mid-join spectator snapshot feature.
//
//   node tests/acceptance-simulation.mjs
//
// Constructs a room state and native sample bytes in memory and drives the
// exact host registry + spectator gate used by the browser wiring. No browser,
// ROM, wasm runtime or dependencies required. Exits non-zero if any of the
// four acceptance scenarios fails.

import {
  JOIN_SNAPSHOT_TYPE,
  JoinSnapshotRegistry,
  JoinSnapshotGate,
  encodeJoinSnapshot,
  decodeJoinSnapshot,
  buildSpectatorWorldSample,
  readNativeWorldSample
} from '../spectator-join-snapshot.js';
import {worldState, SpectatorWorldBuffer} from '../spectator-world.js';

const EPOCH = 'd'.repeat(32);
let failures = 0;
function check(name, condition, detail = '') {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures++;
}
function sample(overrides = {}) {
  return buildSpectatorWorldSample({frame: 7777, run: 2, scene: 22, course: 2, count: 2, ...overrides});
}

// Locally constructed native sample (real SPW2 layout, validated by the
// production spectator-world parser) and a wasm-like reader adapter.
const sampleBytes = sample();
const heap = new Uint8Array(1 << 20);
const PTR = 0x4000;
heap.set(new Uint8Array(sampleBytes), PTR);
const fakeWasm = {
  HEAPU8: heap,
  _daytona_spectator_world_export: () => PTR,
  _daytona_spectator_world_size: () => sampleBytes.byteLength
};
const nativeSample = readNativeWorldSample(fakeWasm);

// ---------------------------------------------------------------- A1 ---------
console.log('\n[A1] Spectator joins while the race is live');
{
  const host = new JoinSnapshotRegistry();
  const channel = []; // fake room channel to the joining spectator
  const plan = host.request('spectator-001', {epoch: EPOCH, phase: 'playing', sample: nativeSample});
  check('host accepts the join and allocates a sequenced snapshot', plan.ok === true, plan.reason || `seq=${plan.job?.seq}`);
  const delivered = host.deliver('spectator-001', (to, message) => { channel.push({to, message}); return true; });
  check('snapshot is written to the spectator room channel', delivered && channel.length === 1);
  const message = channel[0]?.message;
  check('message carries type/epoch/sequence/scene',
    message?.type === JOIN_SNAPSHOT_TYPE && message.epoch === EPOCH && message.seq === 1 && message.scene === 22,
    `seq=${message?.seq} scene=${message?.scene}`);

  const viewer = new JoinSnapshotGate({epoch: EPOCH});
  const verdict = viewer.handleSnapshot(message);
  check('viewer validates and inserts the snapshot as the start frame',
    verdict.applied === true && verdict.decision === 'start', verdict.reason || verdict.decision);

  const decoded = decodeJoinSnapshot(message.bytes);
  const startState = worldState(decoded.sampleBuffer, 2);
  const clock = new SpectatorWorldBuffer();
  clock.insertStart(startState, performance.now());
  const shown = clock.sample(performance.now());
  check('playback begins on the snapshot scene (not an empty scene)',
    shown.scene === 22 && shown.frame === 7777, `scene=${shown.scene} frame=${shown.frame}`);
}

// ---------------------------------------------------------------- A2 ---------
console.log('\n[A2] Late snapshot with stale sequence / wrong scene is ignored');
{
  const viewer = new JoinSnapshotGate({epoch: EPOCH});
  // Newer regular per-frame packets arrive first and advance the playback clock.
  for (const frame of [8000, 8100, 8200]) {
    viewer.observeRegular(worldState(sample({frame, scene: 22}), 2));
  }
  const staleEnvelope = encodeJoinSnapshot({seq: 1, frame: 7900, run: 2, scene: 22, course: 2, sample: sample({frame: 7900, scene: 22})});
  const stale = viewer.handleSnapshot({type: JOIN_SNAPSHOT_TYPE, epoch: EPOCH, seq: 1, scene: 22, bytes: staleEnvelope});
  check('older same-scene snapshot does not overwrite advanced playback',
    stale.applied === false && stale.reason === 'behind-clock', stale.reason);

  viewer.observeRegular(worldState(sample({frame: 8300, scene: 23}), 2));
  const wrongSceneEnv = encodeJoinSnapshot({seq: 2, frame: 8300, run: 2, scene: 22, course: 2, sample: sample({frame: 8300, scene: 22})});
  const wrong = viewer.handleSnapshot({type: JOIN_SNAPSHOT_TYPE, epoch: EPOCH, seq: 2, scene: 22, bytes: wrongSceneEnv});
  check('wrong-scene snapshot is discarded', wrong.applied === false && wrong.reason === 'scene-mismatch', wrong.reason);

  // Generic clock-sequence form: snapshot seq 5 < playback clock seq 10.
  const generic = new JoinSnapshotGate({epoch: EPOCH});
  generic.observeRegular({scene: 22}, {seq: 10});
  const genericVerdict = generic.handleSnapshot({epoch: EPOCH, seq: 5, scene: 22});
  check('snapshot sequence below the playback sequence is ignored',
    genericVerdict.applied === false && genericVerdict.reason === 'behind-clock', genericVerdict.reason);
}

// ---------------------------------------------------------------- A3 ---------
console.log('\n[A3] No snapshot when the race has not started or has ended');
{
  for (const phase of ['lobby', 'preparing', 'waiting', 'idle']) {
    const host = new JoinSnapshotRegistry();
    const plan = host.request('spectator-lobby', {epoch: EPOCH, phase, sample: nativeSample});
    const writes = [];
    host.flush((id, message) => writes.push(message));
    check(`phase=${phase}: no snapshot produced`, plan.ok === false && plan.reason === 'phase' && writes.length === 0);
  }
  const ended = new JoinSnapshotRegistry();
  const plan = ended.request('spectator-end', {epoch: EPOCH, phase: 'playing', sample: sample({frame: 9000, scene: 23})});
  check('playing room but results scene (race ended): no snapshot', plan.ok === false && plan.reason === 'finished', plan.reason);
}

// ---------------------------------------------------------------- A4 ---------
console.log('\n[A4] Spectator leaves; pending snapshot is cleaned up');
{
  const host = new JoinSnapshotRegistry();
  host.request('spectator-leave', {epoch: EPOCH, phase: 'playing', sample: nativeSample});
  check('job is parked as pending after join', host.pendingIds().includes('spectator-leave'));
  host.leave('spectator-leave'); // departure event interleaves before flush
  const writes = [];
  const flushed = host.flush((id, message) => writes.push({id, message}));
  check('registry drops the job and flush writes nothing to the departed connection',
    !host.has('spectator-leave') && flushed.length === 0 && writes.length === 0);

  // Failed transport keeps the job pending; departure still cancels retries.
  const host2 = new JoinSnapshotRegistry();
  host2.request('spectator-race', {epoch: EPOCH, phase: 'playing', sample: nativeSample});
  const attempted = [];
  host2.deliver('spectator-race', () => { attempted.push('write'); throw new Error('closed'); });
  check('failed delivery keeps the job pending for retry', host2.pendingIds().includes('spectator-race'));
  host2.leave('spectator-race');
  host2.flush(() => { attempted.push('retry-write'); return true; });
  check('no write is attempted after the spectator left', attempted.length === 1 && attempted[0] === 'write');
}

// ---------------------------------------------------------------- A5 ---------
console.log('\n[A5] Snapshot then continuous regular packets keep playback advancing');
{
  const viewer = new JoinSnapshotGate({epoch: EPOCH});
  const clock = new SpectatorWorldBuffer();
  const host = new JoinSnapshotRegistry();
  const plan = host.request('spectator-stream', {epoch: EPOCH, phase: 'playing', sample: sampleBytes});
  const message = plan.job.message;
  const start = viewer.handleSnapshot(message);
  clock.insertStart(worldState(decodeJoinSnapshot(message.bytes).sampleBuffer, 2), 0);
  check('start snapshot applied once', start.applied === true && viewer.status().accepted === 1);

  let frame = 7777;
  let accepted = 0;
  for (let i = 1; i <= 30; i++) {
    frame += 1 + (i % 4);
    const state = worldState(sample({frame, scene: 22}), 2);
    if (clock.accept(state, i * 66)) accepted++;
    viewer.observeRegular(state);
  }
  const current = clock.sample(30 * 66);
  check('regular frames extend the bounded playback buffer', accepted === 30 && clock.frames.length <= 8);
  check('interpolated playback advances beyond the snapshot frame', current.frame >= 7777);
  const duplicate = viewer.handleSnapshot(message);
  check('the start snapshot is not re-inserted on redelivery',
    duplicate.applied === false && duplicate.reason === 'stale-seq');
}

console.log(`\n${failures === 0 ? 'ALL ACCEPTANCE SCENARIOS PASSED' : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
