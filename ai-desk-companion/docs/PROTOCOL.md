# Simulation protocol

## WebSocket `/ws`
Envelope (server → client): `{"v":1,"type":string,"ts":unix_seconds,"data":...}`. The authoritative schema is
`serverMessageSchema` in `packages/shared-types/src/index.ts`.

| type | rate | data |
|---|---|---|
| hello | on connect | `{timestep, simulated}` |
| state | ~20 Hz and after commands | full snapshot (robot, joints, grippers, objects, batteries, camera, audio, simulation) |
| sensors | ~5 Hz | array of channels `{id, group, value, unit, status, fault, enabled, noise_scale, rate_hz, offset, t, simulated}` |
| audio | ~15 Hz while the virtual mic is on | `{waveform[96], level, db, threshold_db, voice, signal}` |
| event | immediately | `{id, type, message, timestamp, severity, sim_time}` |
| speech | after a simulated utterance | `{transcript, confidence}` |
| ai.delta / ai.done | during replies | `{conversation_id, text}` / `{conversation_id, cancelled}` |
| data.changed | after writes | `{keys:[resource]}` |
| pong / error | on request | `{id}` / `{detail, code}` |

Client → server: `{"type":"ping","id":n}` and `{"type":"drive","data":{"linear":-1..1,"angular":-1..1}}`.
Drive has a 400 ms dead-man timer (simulation time): resend while held. Real microphone audio is never sent.

Local model replies stream token by token; tool and mock replies are delivered in chunks.

## Engine
- Fixed timestep 1/60 s. Wall time × speed fills an accumulator; rendering never advances the simulation.
- All mutations pass through `Engine.execute(name, params)`, which validates them.
- Order per step: replay commands → body physics → objects → joints → gesture sequencer → head → audio → power/thermal → sensors.
- Deterministic mode seeds sensor noise; randomised mode draws a new seed at reset.
- Recording stores a state snapshot plus `(step, command)` pairs; replay restores and re-applies them, reproducing
  the run exactly. Recordings live in memory (last 10).
- Scenarios: default, near_edge, cluttered, low_battery, overheating, sensor_faults.
- Sensor faults: offline, stuck, spike, drift, noisy. Servo faults: stuck, offline.

## Persistence
SQLite with a versioned migration runner (`services/simulator-api/app/db.py`). Telemetry is sampled at a
configurable interval (default 1 s) and capped at 3600 rows; events are capped at about 5000.

## Awareness, wake word and body link
- The user counts as present only while the virtual camera is live and the face is in view. Break reminder,
  quiet check-in and away-reset thresholds are configurable (defaults 90, 90 and 5 minutes).
- With the wake word on, speech must start with "Hey companion"; the remainder is answered automatically in the
  "Voice session" conversation and timed. With it off, the transcript goes to the chat box (push-to-talk).
- Link states: standalone, docked, disconnected (500 ms watchdog), reconnecting (1 s). Motion never auto-resumes.
- Intents: see `simulation/adapters/base.py`. `issued_at` is simulation time; stale or duplicate IDs are rejected.
- Physical serial framing: `simulation/adapters/serial.py`; reference firmware in `firmware/` (never compiled).
