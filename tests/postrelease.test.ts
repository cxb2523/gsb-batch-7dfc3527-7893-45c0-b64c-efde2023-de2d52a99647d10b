/*
 * The contents of this file are subject to the Common Public Attribution License
 * Version 1.0 (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 * https://github.com/WebWalker3D/Quackwell-General/blob/main/LICENSE. The License is
 * based on the Mozilla Public License Version 1.1 but Sections 14 and 15 have
 * been added to cover use of software over a computer network and provide for
 * limited attribution for the Original Developer. In addition, Exhibit A has
 * been modified to be consistent with Exhibit B.
 *
 * Software distributed under the License is distributed on an "AS IS" basis,
 * WITHOUT WARRANTY OF ANY KIND, either express or implied. See the License for
 * the specific language governing rights and limitations under the License.
 *
 * The Original Code is Quackwell General.
 * The Initial Developer of the Original Code is Blaine Bouvier. All portions of
 * the code written by Blaine Bouvier are Copyright (c) 2026. All Rights Reserved.
 */
import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/world';
import { createState } from '../src/sim/state';
import type { Room, Staff } from '../src/sim/state';
import type { Role } from '../src/sim/catalog';
import type { SimEvent } from '../src/sim/events';
import { serialize, deserialize } from '../src/sim/save';

function world() {
  const s = createState(9);
  s.money = 1_000_000;
  return new World(s, { autoSpawn: false, forceTreatment: 'success' });
}

function hire(w: World, role: Role, skill = 3) {
  const c = w.state.candidates.find((x) => x.role === role)!;
  c.skill = skill;
  const r = w.cmd({ type: 'hire', candidateId: c.id });
  expect(r.ok).toBe(true);
  return w.state.staff.find((s) => s.id === r.id)!;
}

function run(w: World, secs: number, until?: () => boolean) {
  for (let t = 0; t < secs; t += 1 / 30) {
    w.tick(1 / 30);
    w.drainEvents();
    if (until?.()) return true;
  }
  return false;
}

const GP = { type: 'buildRoom' as const, room: 'gp' as const, rect: { x: 12, z: 8, w: 3, h: 3 }, door: { x: 13, z: 10, dir: 'S' as const } };
const GP2 = { type: 'buildRoom' as const, room: 'gp' as const, rect: { x: 32, z: 8, w: 3, h: 3 }, door: { x: 33, z: 10, dir: 'S' as const } };
const STAFFROOM = { type: 'buildRoom' as const, room: 'staffRoom' as const, rect: { x: 24, z: 8, w: 3, h: 3 }, door: { x: 25, z: 10, dir: 'S' as const } };
const TRAINING = { type: 'buildRoom' as const, room: 'training' as const, rect: { x: 28, z: 8, w: 3, h: 4 }, door: { x: 29, z: 11, dir: 'S' as const } };
const DESK = { type: 'placeItem' as const, item: 'reception' as const, x: 20, z: 20, rot: 0 };

/**
 * The three-way invariant from the brief: room occupancy, staff posts and
 * item spot claims must always point at entities that still exist.
 */
function assertNoDanglingRefs(w: World) {
  const s = w.state;
  const roomIds = new Set(s.rooms.map((r) => r.id));
  const itemIds = new Set(s.items.map((i) => i.id));
  const staffIds = new Set(s.staff.map((st) => st.id));
  const patientIds = new Set(s.patients.map((p) => p.id));

  for (const room of s.rooms) {
    expect(roomIds.has(room.id)).toBe(true);
    // room.staffId must reference a living staff member (or -1)
    expect(room.staffId === -1 || staffIds.has(room.staffId)).toBe(true);
    if (room.staffId !== -1) {
      const st = w.staffById(room.staffId)!;
      // the named staff member must still consider this room their post
      expect(st.post).toBe(room.id);
    }
    for (const id of room.occupants) expect(patientIds.has(id)).toBe(true);
    for (const id of room.queue) expect(patientIds.has(id)).toBe(true);
    for (const iid of room.items) expect(itemIds.has(iid)).toBe(true);
  }

  for (const it of s.items) {
    expect(it.roomId === -1 || roomIds.has(it.roomId)).toBe(true);
    for (const claim of it.claims) {
      if (claim === -1) continue;
      expect(staffIds.has(claim) || patientIds.has(claim)).toBe(true);
    }
    for (const id of it.queue) expect(patientIds.has(id)).toBe(true);
  }

  for (const st of s.staff) {
    // st.post: room id, -(item id)-1, or the -1 "no post" sentinel
    if (st.post !== -1 && st.post !== -2) {
      if (st.post >= 0) expect(roomIds.has(st.post)).toBe(true);
      else expect(itemIds.has(-st.post - 1)).toBe(true);
    }
    if (st.spot) {
      expect(itemIds.has(st.spot.item)).toBe(true);
      const it = w.item(st.spot.item)!;
      expect(it.claims[st.spot.idx]).toBe(st.id);
    }
    if (st.job) {
      if (st.job.kind === 'repair') expect(itemIds.has(st.job.id)).toBe(true);
      else expect(s.litter.some((l) => l.id === st.job!.id)).toBe(true);
    }
  }

  for (const p of s.patients) {
    expect(p.target === -1 || roomIds.has(p.target)).toBe(true);
    expect(p.desk === -1 || itemIds.has(p.desk)).toBe(true);
    if (p.spot) {
      expect(itemIds.has(p.spot.item)).toBe(true);
      const it = w.item(p.spot.item)!;
      expect(it.claims[p.spot.idx]).toBe(p.id);
    }
  }
}

function gpRoom(w: World): Room {
  return w.state.rooms.find((r) => r.type === 'gp')!;
}

/** Drive a freshly hired doctor all the way onto the Consult Room post. */
function doctorAtPost(w: World): { doc: Staff; room: Room } {
  const room = gpRoom(w);
  const doc = hire(w, 'doctor');
  expect(run(w, 90, () => doc.state === 'atPost')).toBe(true);
  expect(room.staffId).toBe(doc.id);
  return { doc, room };
}

describe('break releases the post', () => {
  it('frees the consult room while the doctor rests and takes them back afterwards', () => {
    const w = world();
    expect(w.cmd(DESK).ok).toBe(true);
    expect(w.cmd(GP).ok && w.cmd(STAFFROOM).ok).toBe(true);
    hire(w, 'assistant');
    const { doc, room } = doctorAtPost(w);
    const desk = w.state.items.find((i) => i.type === 'gpDesk')!;
    const staffSpotIdx = 0;

    doc.energy = 15;
    expect(run(w, 60, () => doc.state === 'onBreak')).toBe(true);

    // the room is immediately unattended: no staffId, no held post spot
    expect(room.staffId).toBe(-1);
    expect(desk.claims[staffSpotIdx]).toBe(-1);
    // but the doctor still owns the post and is resting on a Staff Room seat
    expect(doc.post).toBe(room.id);
    expect(doc.spot).not.toBeNull();
    const restItem = w.item(doc.spot!.item)!;
    expect(restItem.roomId).toBe(w.state.rooms.find((r) => r.type === 'staffRoom')!.id);
    assertNoDanglingRefs(w);

    // queued patients are not called into an unattended room
    const p = w.spawnPatient('chromaticFlu');
    expect(run(w, 120, () => room.queue.includes(p.id))).toBe(true);
    // keep the doctor resting for the whole observation window
    for (let t = 0; t < 30; t += 1 / 30) {
      w.tick(1 / 30);
      w.drainEvents();
      doc.energy = 50;
    }
    expect(doc.state).toBe('onBreak');
    expect(p.state).not.toBe('toRoom');
    expect(p.state).not.toBe('inRoom');
    expect(room.occupants.includes(p.id)).toBe(false);
    assertNoDanglingRefs(w);

    // back from the break: the same doctor reclaims the original post
    expect(run(w, 120, () => doc.state === 'atPost')).toBe(true);
    expect(doc.post).toBe(room.id);
    expect(room.staffId).toBe(doc.id);
    expect(desk.claims[0]).toBe(doc.id);
    assertNoDanglingRefs(w);

    // and the room starts accepting patients again
    expect(run(w, 300, () => p.gpVisits > 0)).toBe(true);
  });

  it('does not leave the post while a patient is still being served', () => {
    const w = world();
    w.cmd(DESK);
    expect(w.cmd(GP).ok).toBe(true);
    expect(w.cmd(STAFFROOM).ok).toBe(true);
    hire(w, 'assistant');
    const { doc, room } = doctorAtPost(w);
    const p = w.spawnPatient('chromaticFlu');
    expect(run(w, 400, () => p.state === 'inRoom' && p.target === room.id)).toBe(true);

    doc.energy = 1;
    run(w, 5);
    // service is ongoing: the doctor must stay at the post
    expect(doc.state).toBe('atPost');
    expect(room.staffId).toBe(doc.id);
    expect(p.state).toBe('inRoom');

    // once the service ends the doctor is free to step away
    expect(run(w, 120, () => doc.state === 'onBreak' || doc.state === 'toBreak')).toBe(true);
    expect(room.staffId).toBe(-1);
    assertNoDanglingRefs(w);
  });
});

describe('training releases the post', () => {
  it('frees the consult room during training and returns the doctor afterwards', () => {
    const w = world();
    expect(w.cmd(GP).ok && w.cmd(TRAINING).ok).toBe(true);
    const { doc, room } = doctorAtPost(w);
    const desk = w.state.items.find((i) => i.type === 'gpDesk')!;

    expect(w.cmd({ type: 'train', id: doc.id }).ok).toBe(true);
    expect(run(w, 60, () => doc.state === 'training')).toBe(true);

    // the post is released immediately, even though the doctor remembers it
    expect(room.staffId).toBe(-1);
    expect(desk.claims[0]).toBe(-1);
    expect(doc.post).toBe(room.id);
    assertNoDanglingRefs(w);

    // a waiting patient is not called in while the doctor studies
    const p = w.spawnPatient('chromaticFlu');
    p.state = 'seekRoom';
    p.desk = -1;
    expect(run(w, 40, () => room.queue.includes(p.id))).toBe(true);
    run(w, 30);
    expect(p.state).not.toBe('toRoom');
    expect(p.state).not.toBe('inRoom');

    // training completes: skill up, then the doctor walks back to the same post
    const skillBefore = doc.skill;
    expect(run(w, 400, () => doc.skill > skillBefore)).toBe(true);
    expect(run(w, 120, () => doc.state === 'atPost')).toBe(true);
    expect(doc.post).toBe(room.id);
    expect(room.staffId).toBe(doc.id);
    expect(desk.claims[0]).toBe(doc.id);
    assertNoDanglingRefs(w);
  });

  it('goes idle when the original post was taken while training, then takes any free post', () => {
    const w = world();
    expect(w.cmd(GP).ok && w.cmd(GP2).ok && w.cmd(TRAINING).ok).toBe(true);
    const rooms = w.state.rooms.filter((r) => r.type === 'gp').sort((a, b) => a.id - b.id);
    const { doc } = doctorAtPost(w);
    const firstRoom = w.room(doc.post)!;

    expect(w.cmd({ type: 'train', id: doc.id }).ok).toBe(true);
    expect(run(w, 60, () => doc.state === 'training')).toBe(true);

    // a second doctor claims the room the trainee left
    const doc2 = hire(w, 'doctor');
    expect(run(w, 90, () => doc2.state === 'atPost' && doc2.post === firstRoom.id)).toBe(true);
    expect(firstRoom.staffId).toBe(doc2.id);

    // the trainee finishes and cannot reclaim a taken post, so they take the other room
    expect(run(w, 400, () => doc.state === 'atPost')).toBe(true);
    expect(doc.post).toBe(rooms[1].id);
    expect(w.room(doc.post)!.staffId).toBe(doc.id);
    assertNoDanglingRefs(w);
  });
});

describe('selling rest/training facilities', () => {
  it('releases a doctor walking to the Staff Room and reassigns them afterwards', () => {
    const w = world();
    expect(w.cmd(GP).ok).toBe(true);
    const staffRoom = w.cmd(STAFFROOM);
    const { doc, room } = doctorAtPost(w);
    doc.energy = 10;
    expect(run(w, 60, () => doc.state === 'toBreak')).toBe(true);

    // demolish the Staff Room while the doctor is still on the way
    expect(w.cmd({ type: 'sellRoom', id: staffRoom.id! }).ok).toBe(true);
    expect(doc.state).toBe('idle');
    expect(doc.spot).toBeNull();
    expect(doc.post).toBe(-1);
    expect(room.staffId).toBe(-1);
    assertNoDanglingRefs(w);

    // the doctor eventually gets back to work in the consult room
    expect(run(w, 90, () => doc.state === 'atPost')).toBe(true);
    expect(room.staffId).toBe(doc.id);
    assertNoDanglingRefs(w);
  });

  it('releases a doctor resting when the Staff Room is sold and reassigns them', () => {
    const w = world();
    expect(w.cmd(GP).ok).toBe(true);
    const staffRoom = w.cmd(STAFFROOM);
    const { doc, room } = doctorAtPost(w);
    doc.energy = 10;
    expect(run(w, 60, () => doc.state === 'onBreak')).toBe(true);

    expect(w.cmd({ type: 'sellRoom', id: staffRoom.id! }).ok).toBe(true);
    expect(doc.state).toBe('idle');
    expect(doc.spot).toBeNull();
    expect(doc.post).toBe(-1);
    assertNoDanglingRefs(w);

    expect(run(w, 90, () => doc.state === 'atPost')).toBe(true);
    expect(room.staffId).toBe(doc.id);
    assertNoDanglingRefs(w);
  });

  it('releases a trainee when the Training Room is demolished mid-training', () => {
    const w = world();
    expect(w.cmd(GP).ok).toBe(true);
    const training = w.cmd(TRAINING);
    const { doc, room } = doctorAtPost(w);
    expect(w.cmd({ type: 'train', id: doc.id }).ok).toBe(true);
    expect(run(w, 60, () => doc.state === 'training')).toBe(true);

    expect(w.cmd({ type: 'sellRoom', id: training.id! }).ok).toBe(true);
    expect(doc.state).toBe('idle');
    expect(doc.spot).toBeNull();
    expect(doc.post).toBe(-1);
    expect(room.staffId).toBe(-1);
    assertNoDanglingRefs(w);

    expect(run(w, 90, () => doc.state === 'atPost')).toBe(true);
    expect(room.staffId).toBe(doc.id);
    assertNoDanglingRefs(w);
  });

  it('releases a doctor walking to training when the Training Room is sold first', () => {
    const w = world();
    expect(w.cmd(GP).ok).toBe(true);
    const training = w.cmd(TRAINING);
    const { doc, room } = doctorAtPost(w);
    expect(w.cmd({ type: 'train', id: doc.id }).ok).toBe(true);
    expect(run(w, 10, () => doc.state === 'toTraining')).toBe(true);

    expect(w.cmd({ type: 'sellRoom', id: training.id! }).ok).toBe(true);
    expect(doc.state).toBe('idle');
    expect(doc.spot).toBeNull();
    expect(doc.post).toBe(-1);
    assertNoDanglingRefs(w);

    expect(run(w, 90, () => doc.state === 'atPost')).toBe(true);
    expect(room.staffId).toBe(doc.id);
    assertNoDanglingRefs(w);
  });

  it('leaves no references behind when the post room itself is demolished during a break', () => {
    const w = world();
    const gp = w.cmd(GP);
    expect(w.cmd(STAFFROOM).ok).toBe(true);
    const { doc } = doctorAtPost(w);
    doc.energy = 10;
    expect(run(w, 60, () => doc.state === 'onBreak')).toBe(true);
    const restingSpot = doc.spot;
    expect(restingSpot).not.toBeNull();

    expect(w.cmd({ type: 'sellRoom', id: gp.id! }).ok).toBe(true);
    // the post is gone; the doctor keeps resting, and nothing references the deleted room
    expect(doc.post).toBe(-1);
    expect(doc.spot).toEqual(restingSpot);
    assertNoDanglingRefs(w);

    // after the break there is nowhere to return to, so the doctor idles cleanly
    expect(run(w, 120, () => doc.state === 'idle')).toBe(true);
    expect(doc.post).toBe(-1);
    assertNoDanglingRefs(w);
  });
});

describe('firing and quitting', () => {
  it('lets a new doctor take over the post of a colleague fired on their break', () => {
    const w = world();
    expect(w.cmd(GP).ok && w.cmd(STAFFROOM).ok).toBe(true);
    const { doc, room } = doctorAtPost(w);
    doc.energy = 10;
    expect(run(w, 60, () => doc.state === 'onBreak')).toBe(true);

    expect(w.cmd({ type: 'fire', id: doc.id }).ok).toBe(true);
    expect(room.staffId).toBe(-1);
    assertNoDanglingRefs(w);

    const doc2 = hire(w, 'doctor');
    expect(run(w, 90, () => doc2.state === 'atPost')).toBe(true);
    expect(room.staffId).toBe(doc2.id);
    assertNoDanglingRefs(w);

    // the fired doctor walks out and is removed without disturbing the new one
    expect(run(w, 120, () => !w.state.staff.includes(doc))).toBe(true);
    expect(room.staffId).toBe(doc2.id);
    assertNoDanglingRefs(w);
  });

  it('frees everything when a doctor is fired while still walking to the Staff Room', () => {
    const w = world();
    expect(w.cmd(GP).ok && w.cmd(STAFFROOM).ok).toBe(true);
    const { doc, room } = doctorAtPost(w);
    doc.energy = 10;
    expect(run(w, 60, () => doc.state === 'toBreak')).toBe(true);
    const seat = doc.spot!;

    expect(w.cmd({ type: 'fire', id: doc.id }).ok).toBe(true);
    expect(room.staffId).toBe(-1);
    expect(doc.spot).toBeNull();
    expect(w.item(seat.item)!.claims[seat.idx]).toBe(-1);
    assertNoDanglingRefs(w);

    const doc2 = hire(w, 'doctor');
    expect(run(w, 90, () => doc2.state === 'atPost')).toBe(true);
    expect(room.staffId).toBe(doc2.id);
    assertNoDanglingRefs(w);
  });

  it('cleans every claim when an exhausted doctor quits on the spot', () => {
    const w = world();
    expect(w.cmd(GP).ok && w.cmd(STAFFROOM).ok).toBe(true);
    const { doc, room } = doctorAtPost(w);
    const desk = w.state.items.find((i) => i.type === 'gpDesk')!;
    doc.energy = 0;
    doc.mood = 0.01;

    const events: SimEvent[] = [];
    let quitSeen = false;
    for (let t = 0; t < 20 && !quitSeen; t += 1 / 30) {
      w.tick(1 / 30);
      const ev = w.drainEvents();
      events.push(...ev);
      if (ev.some((e) => e.type === 'quit' && e.id === doc.id)) quitSeen = true;
    }
    expect(quitSeen).toBe(true);
    expect(doc.state).toBe('leaving');
    expect(room.staffId).toBe(-1);
    expect(desk.claims[0]).toBe(-1);
    expect(doc.spot).toBeNull();
    assertNoDanglingRefs(w);

    expect(run(w, 120, () => !w.state.staff.includes(doc))).toBe(true);
    assertNoDanglingRefs(w);
  });
});

describe('front desk posts', () => {
  it('releases the reception desk while the assistant rests and reclaims it afterwards', () => {
    const w = world();
    expect(w.cmd(DESK).ok && w.cmd(STAFFROOM).ok).toBe(true);
    const assistant = hire(w, 'assistant');
    expect(run(w, 90, () => assistant.state === 'atPost')).toBe(true);
    const desk = w.state.items.find((i) => i.type === 'reception')!;
    const postIdx = 0;
    expect(desk.claims[postIdx]).toBe(assistant.id);
    expect(assistant.post).toBe(-desk.id - 1);

    assistant.energy = 12;
    expect(run(w, 60, () => assistant.state === 'onBreak')).toBe(true);
    expect(desk.claims[postIdx]).toBe(-1);
    expect(assistant.post).toBe(-desk.id - 1);
    assertNoDanglingRefs(w);

    expect(run(w, 120, () => assistant.state === 'atPost')).toBe(true);
    expect(desk.claims[postIdx]).toBe(assistant.id);
    assertNoDanglingRefs(w);
  });

  it('stays at the desk while a patient is checking in, then breaks', () => {
    const w = world();
    expect(w.cmd(DESK).ok && w.cmd(STAFFROOM).ok).toBe(true);
    const assistant = hire(w, 'assistant');
    expect(run(w, 90, () => assistant.state === 'atPost')).toBe(true);
    const p = w.spawnPatient('chromaticFlu');
    expect(run(w, 120, () => p.state === 'atReception')).toBe(true);

    assistant.energy = 1;
    run(w, 4);
    expect(assistant.state).toBe('atPost');
    expect(p.state).toBe('atReception');

    // once check-in finishes the exhausted assistant is free to rest
    expect(run(w, 120, () => assistant.state === 'onBreak' || assistant.state === 'toBreak')).toBe(true);
    assertNoDanglingRefs(w);
  });

  it('selling the desk detaches the assistant and leaves no claims behind', () => {
    const w = world();
    expect(w.cmd(DESK).ok && w.cmd(STAFFROOM).ok).toBe(true);
    const assistant = hire(w, 'assistant');
    expect(run(w, 90, () => assistant.state === 'atPost')).toBe(true);
    const desk = w.state.items.find((i) => i.type === 'reception')!;

    expect(w.cmd({ type: 'sellItem', id: desk.id }).ok).toBe(true);
    expect(assistant.post).toBe(-1);
    expect(assistant.spot).toBeNull();
    expect(assistant.state).toBe('idle');
    assertNoDanglingRefs(w);
  });

  it('selling the desk mid-check-in reroutes the patient without a dangling desk id', () => {
    const w = world();
    expect(w.cmd(DESK).ok && w.cmd(GP).ok).toBe(true);
    hire(w, 'assistant');
    const p = w.spawnPatient('chromaticFlu');
    expect(run(w, 120, () => p.state === 'atReception')).toBe(true);
    const desk = w.state.items.find((i) => i.type === 'reception')!;

    expect(w.cmd({ type: 'sellItem', id: desk.id }).ok).toBe(true);
    expect(p.desk).toBe(-1);
    expect(p.state).not.toBe('atReception');
    assertNoDanglingRefs(w);
    expect(() => run(w, 60)).not.toThrow();
    assertNoDanglingRefs(w);
  });
});

describe('save and load mid-break', () => {
  it('round-trips a doctor resting off-post and resumes the return correctly', () => {
    const w = world();
    expect(w.cmd(GP).ok && w.cmd(STAFFROOM).ok).toBe(true);
    const { doc, room } = doctorAtPost(w);
    doc.energy = 12;
    expect(run(w, 60, () => doc.state === 'onBreak')).toBe(true);
    expect(room.staffId).toBe(-1);

    const res = deserialize(serialize(w));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const w2 = new World(res.state);
    const doc2 = w2.staffById(doc.id)!;
    const room2 = w2.room(room.id)!;
    expect(doc2.state).toBe('onBreak');
    expect(doc2.post).toBe(room2.id);
    assertNoDanglingRefs(w2);

    expect(run(w2, 120, () => doc2.state === 'atPost')).toBe(true);
    expect(room2.staffId).toBe(doc2.id);
    assertNoDanglingRefs(w2);
  });
});

describe('chaos soak', () => {
  it.each([12345, 67890, 424242, 7, 999983])(
    'keeps every reference valid through random chaos (seed %s)',
    (seed) => {
    const w = world();
    expect(w.cmd(DESK).ok).toBe(true);
    expect(w.cmd(GP).ok && w.cmd(GP2).ok && w.cmd(STAFFROOM).ok && w.cmd(TRAINING).ok).toBe(true);
    const roles: Role[] = ['doctor', 'doctor', 'assistant', 'nurse', 'janitor'];
    const staff = roles.map((r) => hire(w, r));
    for (let i = 0; i < 8; i++) w.spawnPatient('chromaticFlu');
    run(w, 90);
    assertNoDanglingRefs(w);

    let rngState = seed;
    const rnd = () => {
      rngState = (rngState * 1103515245 + 12345) & 0x7fffffff;
      return rngState / 0x7fffffff;
    };

    for (let sec = 0; sec < 600; sec += 1) {
      // periodically exhaust random staff so the break machinery actually runs
      if (sec % 25 === 0) for (const st of w.state.staff) if (rnd() < 0.6) st.energy = 5 + rnd() * 12;
      const roll = rnd();
      const living = w.state.staff.filter((st) => st.state !== 'leaving');
      if (roll < 0.12 && living.length) {
        const st = living[Math.floor(rnd() * living.length)];
        if (st.skill < 5 && !st.busy) w.cmd({ type: 'train', id: st.id });
      } else if (roll < 0.22 && living.length > 1) {
        const st = living[Math.floor(rnd() * living.length)];
        w.cmd({ type: 'fire', id: st.id });
      } else if (roll < 0.32 && w.state.rooms.length > 2) {
        const room = w.state.rooms[Math.floor(rnd() * w.state.rooms.length)];
        w.cmd({ type: 'sellRoom', id: room.id });
      } else if (roll < 0.38) {
        // rebuild whichever facility is missing so staff can keep cycling
        if (!w.state.rooms.some((r) => r.type === 'staffRoom')) w.cmd(STAFFROOM);
        else if (!w.state.rooms.some((r) => r.type === 'training')) w.cmd(TRAINING);
        else if (!w.state.rooms.some((r) => r.type === 'gp')) w.cmd(GP);
      } else if (roll < 0.44 && w.state.staff.length < 7) {
        const role = staff[Math.floor(rnd() * staff.length)]?.role ?? 'doctor';
        const cand = w.state.candidates.find((c) => c.role === role);
        if (cand) w.cmd({ type: 'hire', candidateId: cand.id });
      }
      run(w, 1);
      assertNoDanglingRefs(w);
    }

    // settle: everyone still employed must end in a consistent, reachable state
    run(w, 300);
    assertNoDanglingRefs(w);
    for (const st of w.state.staff) {
      expect(['idle', 'toPost', 'atPost', 'toBreak', 'onBreak', 'toTraining', 'training', 'toJob', 'doingJob']).toContain(st.state);
    }
  });
});
