import type { IVehicle } from '../../core/entities';
import type { Game } from '../../core/Game';
import type { Vehicle } from '../../entities/Vehicle';
import type { LanePolyline, RoadGraph } from '../../world/RoadGraph';
import { assert, horizontalDistance, Suite, waitFor, waitFrames, wait } from './util';

/**
 * Vehicle destruction → occupant exit → player-control release chain.
 *
 * Covers the task acceptance:
 *  A1 enter a car, detonate it: player is on foot, `state.vehicle` is gone
 *     (synchronously, not a frame later), the HUD speed readout tracks the car,
 *     and another car can be entered.
 *  A2 a target recycled during the enter timer never completes a remote mount
 *     and leaves no stale prompt / pending state.
 *  A3 recycling a car with the player seated emits `vehicle:exited`, clears
 *     `playerDriven` and empties the seats.
 *  A4 save while driving then load in the same session restores exactly one
 *     car; the old session car is recycled (no duplicate / ghost) and
 *     PlayerControl + HUD read model stay consistent; the restored car enters.
 *  A5 dying in the seat still releases the car.
 *
 * The lifecycle assertions are synchronous right after the debug trigger where
 * the chain must release state itself. Driving-feel numbers are covered by
 * tests/vehicles/handling.test.ts and the `vehicles` autotest; here the drive
 * segment only checks the HUD read model stays consistent.
 *
 * Run: ?systems=world,player,camera,vehicles&autotest=vehicleLifecycle
 */
export default async function vehicleLifecycle(game: Game): Promise<void> {
  const suite = new Suite('vehicle-lifecycle', game);
  const player = game.player;
  const run = (path: string, ...args: unknown[]): unknown => game.debug.run(path, ...args);
  const vehicles = game.vehicles;
  assert(vehicles, 'vehicles peer missing');

  const vs = game.systems.get('vehicles') as unknown as {
    control: {
      vehicle: { id: number } | null;
      pending: { vehicle: { id: number } } | null;
      promptShown: boolean;
      prompt: { text: string };
    };
  } | undefined;
  assert(vs?.control, 'VehicleSystem.control unavailable');

  const snapshot = (): {
    drivingId: number | null;
    pendingId: number | null;
    promptShown: boolean;
    promptText: string;
    hud: { id: string; speedKmh: number; health: number } | null;
  } => ({
    drivingId: vs!.control.vehicle?.id ?? null,
    pendingId: vs!.control.pending?.vehicle?.id ?? null,
    promptShown: vs!.control.promptShown,
    promptText: vs!.control.prompt.text,
    hud: game.state.vehicle
      ? { id: game.state.vehicle.id, speedKmh: game.state.vehicle.speedKmh, health: game.state.vehicle.health }
      : null,
  });

  const find = (id: number): IVehicle | undefined => vehicles!.all.find((v) => v.id === id);

  /** Drop any scripted keys and leave the current car so a scenario starts on foot. */
  const resetFoot = async (): Promise<void> => {
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']) game.input.release(k);
    if (player.isMounted) run('vehicles.exit');
    await waitFrames(game, 4);
    if (player.isMounted) {
      // Last-resort cleanup for a binding whose control reference was lost.
      player.dismount({ x: player.position.x, y: player.position.y, z: player.position.z });
      await waitFrames(game, 2);
    }
    assert(!player.isMounted, 'resetFoot could not put the player on foot');
  };

  /** Remove every vehicle within `radius` of `pos` so a test arena is deterministic. */
  const clearAround = (pos: { x: number; z: number }, radius: number): void => {
    const buf: IVehicle[] = [];
    vehicles!.query({ x: pos.x, y: 0, z: pos.z }, radius, buf);
    for (const v of buf) vehicles!.despawn(v);
  };

  const flatLane = longestFlatLane(game.systems.has('world') ? game.world.roadGraph : undefined);
  assert(flatLane, 'no flat street lane found');
  const lanePoint = (fraction: number): { x: number; y: number; z: number; heading: number } => {
    const pts = flatLane.points;
    const i = Math.min(pts.length - 2, Math.max(0, Math.floor(pts.length * fraction)));
    const a = pts[i];
    const b = pts[i + 1] ?? pts[i];
    return { x: a.x, y: a.y, z: a.z, heading: Math.atan2(b.x - a.x, b.z - a.z) };
  };

  // ---------------------------------------------------------------- A1
  const p0 = lanePoint(0.02);
  await suite.check('A1-explode-releases-chain-and-reenter', async () => {
    await resetFoot();
    player.teleport({ x: p0.x, y: p0.y + 0.2, z: p0.z }, p0.heading);
    await waitFrames(game, 5);
    clearAround(p0, 14);
    await waitFrames(game, 2);

    const sedanId = run('vehicles.spawnHere', 'sedan') as number;
    assert(typeof sedanId === 'number', 'spawnHere sedan did not return an id');
    const sedan = find(sedanId);
    assert(sedan, 'spawned sedan missing');

    const picked = run('vehicles.enterNearest') as number | null;
    assert(picked === sedanId, `enterNearest picked ${picked}, expected sedan ${sedanId}`);
    await waitFor(() => player.isMounted && player.mountedVehicle?.id === sedanId, 3000, 'player to mount sedan');
    assert(snapshot().drivingId === sedanId, 'PlayerControl did not bind the sedan');
    assert(snapshot().hud?.id === 'sedan', 'HUD vehicle read model missing while driving');

    // Apply throttle briefly and confirm the HUD speed readout is the same data
    // the debug state reports (pacing-independent; real acceleration is unit-tested).
    game.input.hold('KeyW');
    await waitFrames(game, 30);
    game.input.release('KeyW');
    await waitFrames(game, 3);
    const driving = run('vehicles.state') as { speedMs: number } | null;
    assert(driving, 'no player vehicle state while driving');
    assert(snapshot().hud !== null, 'HUD read model vanished while driving');
    const hudSpeed = snapshot().hud!.speedKmh;
    const stateKmh = Math.round(driving.speedMs * 3.6);
    assert(Math.abs(hudSpeed - stateKmh) <= 1, `HUD speed ${hudSpeed} != state ${stateKmh} km/h`);

    const exited: number[] = [];
    const offExit = game.events.on('vehicle:exited', (e) => {
      if (e.vehicle.id === sedanId) exited.push(e.who.id);
    });
    const ok = run('vehicles.explodeCurrent') as boolean;
    offExit();
    assert(ok, 'explodeCurrent returned false');

    // Synchronous state immediately after the debug action (no frame in between):
    // the chain must be released by the destruction path itself.
    assert(exited.includes(player.entity.id), 'vehicle:exited did not fire for the player');
    assert(!player.isMounted, 'player still mounted synchronously after explosion');
    assert(player.mountedVehicle === null, 'player.mountedVehicle still set after explosion');
    assert(snapshot().drivingId === null, `PlayerControl.vehicle still ${snapshot().drivingId} after explosion`);
    assert(snapshot().pendingId === null, 'pending enter survived explosion');
    assert(game.state.vehicle === null, `HUD state.vehicle still set after explosion: ${JSON.stringify(game.state.vehicle)}`);
    assert((sedan as Vehicle).playerDriven === false, 'sedan.playerDriven still true after explosion');
    assert(sedan.state.occupants.length === 0, `sedan occupants not empty: ${sedan.state.occupants.length}`);
    assert(sedan.driverEntity === null, 'sedan still reports a driver entity');

    // Converged state after a few frames stays clean.
    await waitFrames(game, 6);
    assert(!player.isMounted, 'player remounted after explosion');
    assert(snapshot().drivingId === null, 'PlayerControl rebound the exploded car');
    assert(game.state.vehicle === null, 'HUD vehicle came back after explosion');

    // The blast is point-blank; the fixed damage path leaves the player alive
    // through armor; heal/armor anyway so the next enter is not blocked.
    run('player.heal');
    run('player.armor', 100);
    assert(player.isAlive, 'player died in the point-blank blast');

    // Move back to the lane start and enter a DIFFERENT car.
    await resetFoot();
    player.teleport({ x: p0.x, y: p0.y + 0.2, z: p0.z }, p0.heading);
    await waitFrames(game, 5);
    clearAround(p0, 14);
    await waitFrames(game, 2);
    const suvId = run('vehicles.spawnHere', 'suv') as number;
    const picked2 = run('vehicles.enterNearest') as number | null;
    assert(picked2 === suvId, `post-explosion enter picked ${picked2}, expected fresh suv ${suvId}`);
    await waitFor(() => player.isMounted && player.mountedVehicle?.id === suvId, 3000, 're-enter a second car');
    assert(snapshot().drivingId === suvId, 'PlayerControl did not bind the suv');
    assert(snapshot().hud?.id === 'suv', `HUD did not switch to the suv: ${JSON.stringify(snapshot().hud)}`);
    run('vehicles.exit');
    await waitFrames(game, 4);
    assert(!player.isMounted, 'player still mounted after explicit exit');
  });

  // ---------------------------------------------------------------- A2
  const p2 = lanePoint(0.35);
  await suite.check('A2-recycle-during-pending-enter-no-remote-mount', async () => {
    await resetFoot();
    player.teleport({ x: p2.x, y: p2.y + 0.2, z: p2.z }, p2.heading);
    await waitFrames(game, 5);
    clearAround(p2, 14);
    await waitFrames(game, 2);

    const muscleId = run('vehicles.spawnHere', 'muscle') as number;
    const muscle = find(muscleId);
    assert(muscle, 'muscle missing');

    const picked = run('vehicles.enterNearest') as number | null;
    assert(picked === muscleId, `enterNearest picked ${picked}, expected muscle ${muscleId}`);
    // The enter timer is 0.8 s; the prompt is already withdrawn while pending.
    assert(snapshot().pendingId === muscleId, 'pending enter was not registered');
    assert(snapshot().promptShown === false, 'enter prompt should be hidden during the enter animation');
    const posBefore = { x: player.position.x, z: player.position.z };

    // Recycle the target immediately, inside the pending window.
    vehicles!.despawn(muscle);

    // Synchronous release.
    assert(snapshot().pendingId === null, 'pending timer survived target recycle');
    assert(snapshot().drivingId === null, 'control bound the recycled pending car');
    assert(!player.isMounted, 'player mounted while the pending target was recycled');
    assert(game.state.vehicle === null, 'HUD vehicle set during a pending enter');
    assert(find(muscleId) === undefined || !muscle.isAlive, 'recycled car still live');
    const stalePrompt = game.state.prompts.some((p) => /enter|steal/i.test(p.text) && p.text.includes('Muscle'));
    assert(!stalePrompt, 'stale Enter Muscle prompt remained after recycle');

    // Wait well past the enter duration in wall time (the pending binding was
    // already cleared synchronously by the recycle; this just lets several ticks
    // pass to prove no delayed / remote mount can complete).
    await wait(2000);
    assert(snapshot().pendingId === null, 'pending reappeared after recycle');
    assert(!player.isMounted, 'player remotely entered the recycled car');
    assert(player.mountedVehicle === null, 'player.mountedVehicle points at a recycled car');
    assert(horizontalDistance(player.position, posBefore) < 4, 'player was dragged toward the recycled car');
  });

  // ---------------------------------------------------------------- A3
  const p3 = lanePoint(0.6);
  await suite.check('A3-despawn-occupied-car-clears-seats-and-control', async () => {
    await resetFoot();
    player.teleport({ x: p3.x, y: p3.y + 0.2, z: p3.z }, p3.heading);
    await waitFrames(game, 5);
    clearAround(p3, 14);
    await waitFrames(game, 2);

    const vanId = run('vehicles.spawnHere', 'van') as number;
    const van = find(vanId);
    assert(van, 'van missing');
    const picked = run('vehicles.enterNearest') as number | null;
    assert(picked === vanId, `enterNearest picked ${picked}, expected van ${vanId}`);
    await waitFor(() => player.isMounted && player.mountedVehicle?.id === vanId, 3000, 'player to mount van');

    let exitedId: number | null = null;
    const off = game.events.on('vehicle:exited', (e) => {
      if (e.vehicle.id === vanId) exitedId = e.who.id;
    });
    vehicles!.despawn(van);
    off();

    assert(exitedId === player.entity.id, `vehicle:exited not emitted for the player (got ${exitedId})`);
    assert((van as Vehicle).playerDriven === false, 'playerDriven not cleared before/at recycle');
    assert(van.state.occupants.length === 0, 'seats not emptied at recycle');
    assert(van.driverEntity === null, 'driverEntity still occupied after recycle');
    assert(!player.isMounted, 'player still mounted after occupied-car recycle');
    assert(snapshot().drivingId === null, 'PlayerControl still holds the recycled car');
    assert(game.state.vehicle === null, 'HUD still shows the recycled car');
    assert(player.isAlive, 'silent recycle must not damage/kill the player');

    // The player can immediately use another car.
    await waitFrames(game, 4);
    clearAround({ x: player.position.x, z: player.position.z }, 12);
    const taxiId = run('vehicles.spawnHere', 'taxi') as number;
    const picked2 = run('vehicles.enterNearest') as number | null;
    assert(picked2 === taxiId, `after recycle enter picked ${picked2}, expected taxi ${taxiId}`);
    await waitFor(() => player.isMounted && player.mountedVehicle?.id === taxiId, 3000, 'enter taxi after recycle');
    assert(snapshot().hud?.id === 'taxi', `HUD did not publish the taxi: ${JSON.stringify(snapshot().hud)}`);
    run('vehicles.exit');
    await waitFrames(game, 4);
    assert(!player.isMounted, 'could not exit the taxi');
  });

  // ---------------------------------------------------------------- A4
  const p4 = lanePoint(0.85);
  await suite.check('A4-save-load-restores-one-car-no-ghost', async () => {
    const SLOT = 'vehicle-lifecycle';
    game.save.clear(SLOT);
    await resetFoot();
    player.teleport({ x: p4.x, y: p4.y + 0.2, z: p4.z }, p4.heading);
    await waitFrames(game, 5);
    clearAround(p4, 16);
    await waitFrames(game, 2);

    const sportsId = run('vehicles.spawnHere', 'sports') as number;
    const sports = find(sportsId);
    assert(sports, 'sports car missing');
    const savedId = sports.archetypeId;
    const savedColor = sports.color;
    const savePos = { x: sports.position.x, y: sports.position.y, z: sports.position.z };
    const picked = run('vehicles.enterNearest') as number | null;
    assert(picked === sportsId, `enterNearest picked ${picked}, expected sports ${sportsId}`);
    await waitFor(() => player.isMounted && player.mountedVehicle?.id === sportsId, 3000, 'player to mount sports');
    await waitFrames(game, 5);
    assert(snapshot().drivingId === sportsId, 'control not bound before save');

    assert(game.save.save(SLOT), 'save failed');
    const payload = game.save.snapshot().vehicles as { vehicle?: { id: string } | null } | undefined;
    assert(payload?.vehicle?.id === savedId, `save did not record the driven car: ${JSON.stringify(payload)}`);

    const liveBeforeLoad = vehicles!.all.length;
    const oldId = sportsId;

    assert(game.save.load(SLOT), 'load failed');

    // Control + HUD must be consistent immediately after the load hook.
    assert(snapshot().drivingId === null, `control still holds old car after load: ${snapshot().drivingId}`);
    assert(snapshot().pendingId === null, 'pending survived load');
    assert(game.state.vehicle === null, `HUD stale after load: ${JSON.stringify(game.state.vehicle)}`);
    assert(!player.isMounted, 'player still mounted in the pre-load car after load');

    // The pre-load session car must have been recycled: no duplicate / ghost id.
    assert(find(oldId) === undefined, 'old driven car survived the load as a duplicate/ghost');
    assert(
      vehicles!.all.length === liveBeforeLoad,
      `vehicle count changed by ${vehicles!.all.length - liveBeforeLoad} on load (expected 0: -1 old +1 restored)`,
    );

    // Exactly one restored car matching the save (archetype + color) near the save point.
    const restored = vehicles!.all.filter(
      (v) => v.archetypeId === savedId && v.color === savedColor && horizontalDistance(v.position, savePos) < 12,
    );
    assert(restored.length === 1, `expected exactly 1 restored ${savedId} (color ${savedColor}) near save point, found ${restored.length}`);
    const restoredCar = restored[0];
    assert(restoredCar.id !== oldId, 'restored car reused the old entity id');

    await waitFrames(game, 6);
    assert(game.state.vehicle === null, 'HUD became non-null after load without mounting');

    // The restored car is drivable: enter it and bind control/HUD.
    const enterPicked = run('vehicles.enterNearest') as number | null;
    assert(enterPicked === restoredCar.id, `post-load enter picked ${enterPicked}, expected restored ${restoredCar.id}`);
    await waitFor(() => player.isMounted && player.mountedVehicle?.id === restoredCar.id, 3000, 'enter restored car');
    assert(snapshot().drivingId === restoredCar.id, 'PlayerControl did not bind the restored car');
    assert(snapshot().hud?.id === savedId, `HUD mismatch after restore: ${JSON.stringify(snapshot().hud)}`);

    run('vehicles.exit');
    await waitFrames(game, 4);
    game.save.clear(SLOT);
  });

  // ---------------------------------------------------------------- A5 death in seat
  const p5 = lanePoint(0.5);
  await suite.check('A5-death-in-seat-releases-car', async () => {
    await resetFoot();
    player.teleport({ x: p5.x, y: p5.y + 0.2, z: p5.z }, p5.heading);
    await waitFrames(game, 5);
    clearAround(p5, 14);
    await waitFrames(game, 2);
    const coupeId = run('vehicles.spawnHere', 'sedan') as number;
    const coupe = find(coupeId);
    assert(coupe, 'sedan missing for death check');
    const picked = run('vehicles.enterNearest') as number | null;
    assert(picked === coupeId, `enterNearest picked ${picked}, expected sedan ${coupeId}`);
    await waitFor(() => player.isMounted, 3000, 'player to mount');

    run('player.kill');
    await waitFor(() => !player.isMounted, 2000, 'death in seat did not dismount the player');
    await waitFrames(game, 4);
    assert(snapshot().drivingId === null, 'PlayerControl kept the car after the player died');
    assert(game.state.vehicle === null, 'HUD kept the dead player vehicle');
    assert(snapshot().pendingId === null, 'pending survived death');
    assert((coupe as Vehicle).playerDriven === false, 'playerDriven remained after death exit');
    // Revive directly so the session does not run the 4 s Wasted respawn/autosave.
    player.entity.respawn({ x: p5.x, y: p5.y + 0.2, z: p5.z }, p5.heading, 'wasted');
    run('player.heal');
  });

  await suite.check('no-console-errors', () => {
    assert(game.debug.errorCount === 0, `${game.debug.errorCount} console errors: ${game.debug.errors.join(' | ')}`);
  });

  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']) game.input.release(k);
  suite.finish();
}

function longestFlatLane(graph: RoadGraph | undefined): LanePolyline | null {
  if (!graph) return null;
  let best: LanePolyline | null = null;
  let bestLen = 0;
  for (const edge of graph.edges) {
    if (edge.kind === 'dirt' || edge.isHighway || edge.lanes.length === 0) continue;
    const lane = graph.lanes[edge.lanes[0]];
    let flat = true;
    for (let i = 1; i < lane.points.length && flat; i++) {
      flat = Math.abs(lane.points[i].y - lane.points[0].y) < 0.5;
    }
    if (flat && edge.length > bestLen) {
      bestLen = edge.length;
      best = lane;
    }
  }
  return best;
}
