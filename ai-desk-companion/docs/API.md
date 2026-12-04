# REST API
Base `http://127.0.0.1:8710/api`. Interactive schema: `/docs`. Bodies are JSON; unknown fields are rejected.
Errors are `{"detail": str, "code": str}`: 422 invalid/out of range, 404 unknown, 409 blocked by state
(`estop_active`, `body_undocked`, `camera_blocked`, `mic_disabled`, `replay_active`, `collision`), 429 rate limit.

| Area | Endpoints |
|---|---|
| State | `GET /health`, `GET /state`, `GET /robot/model`, `GET/POST /device` |
| Control | `POST /control/{drive,stop,estop,estop/release,reset-position,drop,head}` |
| Joints | `POST /joints/{id}` `{angle}`, `POST /joints/{id}/fault`, `GET /joints/{id}/history`, `POST /pose`, `POST /gestures/{name}`, `GET/POST /poses`, `DELETE /poses/{name}` |
| Environment | `POST /objects/{id}` `{x,z,drop_height}` |
| Simulation | `POST /simulation/{config,pause,step,reset}`, `POST /simulation/record/{start,stop}`, `GET /simulation/recordings`, `POST /simulation/replay/{id}`, `POST /simulation/replay-stop` |
| Sensors | `GET /sensors`, `GET /sensors/{id}/history`, `POST /sensors/{id}`, `POST /sensors/{id}/calibrate` |
| Telemetry | `GET /telemetry/history`, `GET/POST /telemetry/settings`, `GET /telemetry/export?format=json\|csv` |
| Events | `GET /events?limit_=&severity=&type=`, `GET /events/export` |
| Audio / camera | `POST /audio/config`, `POST /audio/utterance`, `POST /camera/config`, `POST /camera/capture` |
| AI | `GET/POST /ai/settings`, `GET /ai/tools`, `GET /ai/requests`, `POST /ai/chat`, `POST /ai/cancel/{conversation}`, `POST /ai/summarize` |
| Conversations | `GET /conversations`, `GET /conversations/{id}/messages`, `DELETE /conversations/{id}` |
| Workspace | CRUD on `/projects`, `/tasks`, `/notes`, `/reminders`; `GET/POST /focus`, `POST /focus/{id}/end` |
| Awareness | `POST /presence`, `POST /awareness/advance`, `POST /awareness/checkins/{id}`, CRUD `/context`, `GET /voice/latency` |
| Body and safety | `GET /body/status`, `POST /body/command` `{id,intent,issued_at?,ttl_ms}`, `POST /link`, `POST /hardware/privacy-switch`, `GET /calibration`, `POST /calibration/reload` |
| Real camera | `POST /camera/analyze-image` (local vision model) |
| Grasping (sim only) | `POST /objects/{id}/grab`, `POST /manipulation/place` `{x?,z?}` |
| Desk memory | `POST /objects/{id}/locate`, `GET /recap` |
| User data | `GET/POST /preferences`, `GET /data/export`, `DELETE /data/conversations` |

## Joints
| id | range (deg) | neutral |
|---|---|---|
| left/right_shoulder | -35 … 50 | -25 |
| left/right_elbow (relative) | -60 … 65 | 40 |
| left/right_gripper (jaw swing; 0 closed = 5.6 mm gap, 35 open = 22.6 mm) | 0 … 35 | 35 |

## Security
Binds to 127.0.0.1; Host header and Origin allow-lists; strict input validation; rate limits on motion, AI,
capture and AI settings (emergency stop is never limited); request size cap; no API keys; AI calls go only to a loopback Ollama server.
There is no user authentication: do not expose the API beyond your own computer.
