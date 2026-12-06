# Spectator join-snapshot acceptance checks

Mid-join spectators receive a sequenced, scene-tagged snapshot of the host's
current native race sample (`spectator-join-snapshot.js`) before the regular
15 Hz `spectator-world` stream takes over.

- `spectator-join-snapshot.test.mjs` — protocol codec, host registry policy and
  the spectator `JoinSnapshotGate` state machine against the production
  `spectator-world.js` validator/playback buffer (acceptance A1–A5).
- `spectator-service-join-snapshot.test.mjs` — drives the real
  `SpectatorService` host wiring with constructed room state, a fake wasm
  sample source and fake connections (emit on join, lobby/finished gate,
  leave cleanup, guest routing). It self-registers a small resolve hook
  (`query-strip-hooks.mjs`) so the browser `?v=1.0.1` import specifiers load
  under Node.
- `acceptance-simulation.mjs` — dependency-free end-to-end scenario script
  with human-readable PASS/FAIL output and a non-zero exit on failure.

Run:

```sh
npm test                 # or: node --test
node tests/acceptance-simulation.mjs
```

The checks construct room state and SPW2 sample bytes locally; no browser, ROM,
wasm runtime or network is required.
