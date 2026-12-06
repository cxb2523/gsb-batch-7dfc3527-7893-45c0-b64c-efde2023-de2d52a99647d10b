// Service-level acceptance simulation: drives the REAL SpectatorService host
// wiring (spectator-service.js) with constructed room state, a fake wasm sample
// source and fake PeerJS-like connections. Run directly:
//   node --test tests/spectator-service-join-snapshot.test.mjs
// The app modules use browser cache-busting `?v=` specifiers; register a small
// resolve hook that strips those queries before dynamically importing the
// service (the zero-dependency snapshot core is imported statically below).

import test from 'node:test';
import assert from 'node:assert/strict';
import {register} from 'node:module';
register('./query-strip-hooks.mjs', import.meta.url);
const {SpectatorService} = await import('../spectator-service.js');
import {
  JOIN_SNAPSHOT_TYPE,
  JoinSnapshotGate,
  decodeJoinSnapshot,
  encodeJoinSnapshot,
  buildSpectatorWorldSample
} from '../spectator-join-snapshot.js';
import {worldState, SpectatorWorldBuffer} from '../spectator-world.js';

const EPOCH = 'c'.repeat(32);

function sampleBuffer(overrides = {}) {
  return buildSpectatorWorldSample({frame: 4242, run: 3, scene: 22, course: 1, count: 1, ...overrides});
}
function fakeWasm(sample) {
  const heap = new Uint8Array(1 << 20);
  const ptr = 0x3000;
  heap.set(new Uint8Array(sample), ptr);
  return {
    HEAPU8: heap,
    _daytona_spectator_world_export: () => ptr,
    _daytona_spectator_world_size: () => sample.byteLength
  };
}
function fakeConn(id, {failSend = false} = {}) {
  const sends = [];
  return {
    peer: id,
    open: true,
    metadata: {role: 'spectator-control'},
    dataChannel: {bufferedAmount: 0},
    sends,
    closed: false,
    send(message) {
      if (failSend) throw new Error('simulated transport failure');
      sends.push(message);
      return true;
    },
    close() { this.open = false; this.closed = true; }
  };
}
function fakeHostRoom({phase = 'playing', viewerId = 'viewer-1', conn, waiter = true} = {}) {
  const connections = new Map();
  if (conn) connections.set(viewerId, conn);
  const waiters = new Map();
  if (waiter) waiters.set(viewerId, {id: viewerId, name: 'Test Spectator', spectator: true, needsApproval: false});
  return {
    isHost: true,
    id: 'host-self',
    host: 'host-self',
    epoch: EPOCH,
    phase,
    secret: 's'.repeat(32),
    active: phase === 'playing',
    members: [{id: 'host-self', name: 'Host Cabinet', cabinet: 1}],
    waiters,
    connections,
    chatScenes: new Map(),
    environmentState: () => ({run: 1, elapsed: 12.5})
  };
}

test('S1/A1 real SpectatorService sends join snapshot on mid-race integration and client gate starts at its scene', () => {
  const sample = sampleBuffer();
  const conn = fakeConn('viewer-1');
  const room = fakeHostRoom({conn});
  const guestMessages = [];
  const svc = new SpectatorService(room, {getWasm: () => fakeWasm(sample), onChange: () => {}, onMessage: d => guestMessages.push(d)});

  // The room snapshot change that discovers the newly admitted spectator.
  svc.sync({phase: 'playing'});

  const snapshotMessages = conn.sends.filter(m => m.type === JOIN_SNAPSHOT_TYPE);
  assert.equal(snapshotMessages.length, 1, 'exactly one join snapshot is sent');
  const message = snapshotMessages[0];
  assert.equal(message.epoch, EPOCH);
  assert.equal(message.seq, 1);
  assert.equal(message.scene, 22);
  assert.equal(message.frame, 4242);
  assert.ok(message.bytes instanceof ArrayBuffer);

  // Snapshot is written to the room channel before the relay assignment.
  const types = conn.sends.map(m => m.type);
  assert.ok(types.indexOf(JOIN_SNAPSHOT_TYPE) < types.indexOf('spectator-assignment'), `order: ${types.join(',')}`);

  // The spectator playback gate validates and seeds the real world buffer.
  const gate = new JoinSnapshotGate({epoch: EPOCH});
  const verdict = gate.handleSnapshot(message);
  assert.equal(verdict.applied, true);
  assert.equal(verdict.decision, 'start');
  const decoded = decodeJoinSnapshot(message.bytes);
  const state = worldState(decoded.sampleBuffer, room.members.length);
  const clock = new SpectatorWorldBuffer();
  clock.insertStart(state, performance.now());
  assert.equal(clock.sample(performance.now()).scene, 22);
  assert.equal(clock.sample(performance.now()).frame, 4242);

  // A second unchanged sync must not produce another snapshot for the same viewer.
  conn.sends.length = 0;
  svc.sync({phase: 'playing'});
  assert.equal(conn.sends.filter(m => m.type === JOIN_SNAPSHOT_TYPE).length, 0);

  svc.close();
});

test('S2/A3 real SpectatorService sends no snapshot while the room is in lobby/preparing', () => {
  for (const phase of ['lobby', 'preparing', 'waiting']) {
    const conn = fakeConn(`viewer-${phase}`);
    const room = fakeHostRoom({phase, viewerId: `viewer-${phase}`, conn});
    const svc = new SpectatorService(room, {getWasm: () => fakeWasm(sampleBuffer()), onChange: () => {}, onMessage: () => {}});
    svc.sync({phase});
    assert.equal(conn.sends.filter(m => m.type === JOIN_SNAPSHOT_TYPE).length, 0, `${phase} must not send a snapshot`);
    assert.equal(svc.joinSnapshots.snapshot().jobs, 0);
    svc.close();
  }
  // Playing but the wasm sample cannot be read: the join flow must not throw.
  const conn = fakeConn('viewer-nosample');
  const room = fakeHostRoom({viewerId: 'viewer-nosample', conn});
  const svc = new SpectatorService(room, {getWasm: () => null, onChange: () => {}, onMessage: () => {}});
  assert.doesNotThrow(() => svc.sync({phase: 'playing'}));
  assert.equal(conn.sends.filter(m => m.type === JOIN_SNAPSHOT_TYPE).length, 0);
  svc.close();
});

test('S3/A4 spectator departure removes the pending snapshot and stops writes', () => {
  // Healthy join: snapshot delivered, registry job recorded as sent.
  const conn = fakeConn('viewer-leave');
  const room = fakeHostRoom({viewerId: 'viewer-leave', conn});
  const svc = new SpectatorService(room, {getWasm: () => fakeWasm(sampleBuffer()), onChange: () => {}, onMessage: () => {}});
  svc.sync({phase: 'playing'});
  assert.equal(conn.sends.filter(m => m.type === JOIN_SNAPSHOT_TYPE).length, 1);
  assert.equal(svc.joinSnapshots.has('viewer-leave'), true);

  // Spectator leaves: room roster drops the waiter and the transport closes.
  room.waiters.delete('viewer-leave');
  room.connections.delete('viewer-leave');
  conn.close();
  conn.sends.length = 0;
  svc.sync({phase: 'playing'});

  assert.equal(svc.viewers.has('viewer-leave'), false);
  assert.equal(svc.joinSnapshots.has('viewer-leave'), false);
  const flushed = svc.flushJoinSnapshots();
  assert.deepEqual(flushed, []);
  assert.equal(conn.sends.filter(m => m.type === JOIN_SNAPSHOT_TYPE).length, 0);
  svc.close();

  // Interleaved failure/leave: the first write fails and the job stays pending;
  // departure cancels it before any later flush can write to the connection.
  const badConn = fakeConn('viewer-race', {failSend: true});
  const room2 = fakeHostRoom({viewerId: 'viewer-race', conn: badConn});
  const svc2 = new SpectatorService(room2, {getWasm: () => fakeWasm(sampleBuffer()), onChange: () => {}, onMessage: () => {}});
  svc2.sync({phase: 'playing'});
  assert.equal(svc2.joinSnapshots.pendingIds().includes('viewer-race'), true);
  const attemptsBeforeLeave = badConn.sends.length; // spy never recorded because send threw
  assert.equal(attemptsBeforeLeave, 0);

  room2.waiters.delete('viewer-race');
  room2.connections.delete('viewer-race');
  badConn.open = false;
  svc2.sync({phase: 'playing'});
  assert.equal(svc2.joinSnapshots.has('viewer-race'), false);
  svc2.flushJoinSnapshots(); // must not attempt another write
  assert.equal(badConn.sends.length, 0);
  svc2.close();
});

test('S4 guest SpectatorService routes join snapshots from the room server to playback', () => {
  const server = fakeConn('host-peer');
  const guestRoom = {
    isHost: false,
    id: 'guest-self',
    host: 'host-peer',
    epoch: EPOCH,
    phase: 'playing',
    server,
    connections: new Map()
  };
  const received = [];
  const guest = new SpectatorService(guestRoom, {getWasm: () => null, onChange: () => {}, onMessage: d => received.push(d)});
  const envelope = encodeJoinSnapshot({seq: 1, frame: 10, run: 1, scene: 22, course: 0, sample: sampleBuffer({frame: 10})});
  const message = {type: JOIN_SNAPSHOT_TYPE, epoch: EPOCH, seq: 1, scene: 22, bytes: envelope};
  const handled = guest.handle(server, message);
  assert.equal(handled, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].type, JOIN_SNAPSHOT_TYPE);
  guest.close();

  // On the host, inbound snapshot-shaped messages are swallowed, never echoed
  // to the local playback callback.
  const hostConn = fakeConn('some-spectator');
  const hostRoom = fakeHostRoom({conn: hostConn});
  const hostReceived = [];
  const host = new SpectatorService(hostRoom, {getWasm: () => null, onChange: () => {}, onMessage: d => hostReceived.push(d)});
  assert.equal(host.handle(hostConn, message), true);
  assert.equal(hostReceived.length, 0);
  host.close();
});

test('S5 host watching its own room receives the snapshot through the local message callback', () => {
  // sync() fabricates a local conn for id===room.id whose send() routes to the
  // service onMessage callback (the in-page spectator playback controller).
  const room = fakeHostRoom({viewerId: 'host-self'});
  const localMessages = [];
  const svc = new SpectatorService(room, {getWasm: () => fakeWasm(sampleBuffer()), onChange: () => {}, onMessage: d => localMessages.push(d)});
  svc.sync({phase: 'playing'});
  const snapshots = localMessages.filter(m => m.type === JOIN_SNAPSHOT_TYPE);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].seq, 1);
  assert.equal(snapshots[0].scene, 22);
  const gate = new JoinSnapshotGate({epoch: EPOCH});
  assert.equal(gate.handleSnapshot(snapshots[0]).applied, true);
  svc.close();
});
