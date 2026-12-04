# AI Desk Companion — digital twin and companion app

A local, hardware-free simulator of the AI Desk Companion, with two web apps sharing one backend.

| Piece | Where | URL (dev) |
|---|---|---|
| Simulator API (FastAPI + fixed-step engine) | `services/simulator-api`, `simulation/` | http://127.0.0.1:8710 (API docs at `/docs`) |
| Engineering dashboard | `apps/engineering-dashboard` | http://localhost:5280 |
| User companion app | `apps/user-companion` | http://localhost:5281 |

Everything is **virtual**: sensors, camera, battery and movement are simulated. The physical prototype has
structural legs only and does not walk; WASD movement exists for simulation research.

## Requirements
Python 3.11, Node 20.19+, npm. Google Chrome for the end-to-end tests.

## Install
```bash
npm run setup
```

## Run (two terminals)
```bash
npm run api
```
```bash
npm run dev
```
Or both in one: `npm run dev:all`.

## Test
```bash
npm test
```
```bash
npm run test:e2e
```
Randomised soak test for crashes and stuck states:
```bash
.venv/bin/python scripts/stress.py 200
```
```bash
npm run lint && npm run typecheck
```

## Production build
```bash
npm run build
```
Serve the builds locally with `npm run preview` (http://localhost:4280 and http://localhost:4281, API must be running).

## Data
- Initialise / migrate: `npm run db:init`
- Delete all local data and start fresh (stop the API first): `npm run db:reset`
- Reset only the virtual robot: "Reset simulation" in either app. Projects, tasks and notes are kept.
- Rebuild the 3D mesh from the CAD package: `npm run mesh`

## On-device AI (no cloud API)
- **Command model** (trained here): `python training/train_router.py` writes `data/brain/router.npz` and `metrics.json`.
- **Chat and vision**: a local [Ollama](https://ollama.com) model. `python training/build_llm.py` creates
  `desk-companion` from the installed `gemma3:4b` (system prompt and examples, not weight training).
- Only loopback Ollama addresses and non-cloud models are accepted.

## What makes it different
1. **Private desk brain:** commands, conversation and vision all run on your computer.
2. **Show me where:** it remembers where its camera last saw an object, then turns and points with that arm.
3. **Desk journal and break guardian:** transparent rules nudge you, and a daily recap summarises your session.

## Layout
```
apps/            engineering-dashboard, user-companion
packages/        shared-types (Zod), simulation-client (REST/WS/keyboard/mic), ui (components, 3D scene)
services/        simulator-api (FastAPI, SQLite, AI layer)
simulation/      engine, robot, physics, sensors, audio, vision
data/            robot-mesh (generated from CAD), SQLite database
docs/ tests/ scripts/
```
See [docs/API.md](docs/API.md), [docs/PROTOCOL.md](docs/PROTOCOL.md) and [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md).
