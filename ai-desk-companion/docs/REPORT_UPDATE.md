# AI Desk Companion — report revision (draft sections)

Replaces the parts of the original report that describe the earlier wheeled design. Items marked **TO MEASURE**
or **TO CITE** need your own data or sources; nothing here is a test result for physical hardware.

## Revised description
A modular desk companion with a detachable AI head and a stationary body (two structural legs, wide feet, two
expressive arms with two-finger grippers). It does not walk or drive, and the R1 design has no neck actuator.
Delete the promises of desk-scale movement and of turning to track the user.

## Unique selling points
1. **Private desk brain:** a command model trained for this robot plus local chat and vision models; no cloud AI.
2. **Show me where:** physical referencing; it remembers objects the camera saw and points toward them.
3. **Break guardian and desk journal:** transparent, tunable rules and a daily session recap.
(Check existing products before claiming novelty. Replace Groq with the local models throughout the report.)

## Objectives and measurable requirements
| ID | Requirement | Pass criterion |
|---|---|---|
| R1 | Spoken interaction after a wake word | Median wake-to-first-audio under 2.5 s over 30 prompts (TO MEASURE) |
| R2 | On-request document/object inspection | Success rate on clear, well-placed material (TO MEASURE) |
| R3 | Rule-based break reminder | Fires within 1 min of the configured threshold |
| R4 | Head works detached | Conversation loop passes with the body absent |
| R5 | Body fails safe | Motion stops within 500 ms of heartbeat loss; no automatic resume |
| R6 | Hardware privacy switch | Camera and microphone unpowered when on (verify with meter) |

## Architecture
```
 Engineering dashboard      Companion app
            \                  /
             REST + WebSocket API  (validation, state, AI, rules, SQLite)
                       |
              robot adapter contract (named intents only)
               /                           \
     simulation adapter              serial adapter -- USB serial -- ESP32-S3 -- 6 servos
```
Head: Raspberry Pi 5, Camera Module 3, microphone array, speaker, display, privacy switch, own power.
Body: ESP32-S3, servo power rail separate from Pi logic, dock detection.

## Arms (CAD R1)
Shoulder -35..+50 deg, elbow -60..+65 deg, coupled gripper 22.6 mm open / 5.6 mm closed tip-centre spacing,
per side: six actuator channels. Expressive gestures only; no rated gripping or carrying.

## Dimensions (preliminary CAD)
Head 104 x 77 x 80 mm; torso 70 x 52 x 51 mm; legs 18 x 22 x 100 mm at 62 mm spacing; feet 58 x 92 x 16 mm;
height target 270 mm. R0.1 and R1 bounding boxes differ: fix one baseline before manufacture.

## Command protocol and safety
Named intents only (WAVE_LEFT, POINT_RIGHT, CLOSE_LEFT_GRIPPER, NEUTRAL, STOP, ...), each with a unique ID,
timestamp and expiry. Duplicate or stale commands are rejected. Newline-delimited JSON frames with sequence
number and CRC32. 500 ms watchdog. Emergency stop latches. Add a hardware actuator-power cutoff.

## Power
Use the Pi 5's recommended 5 V / 5 A supply for the head and a separate rail for the servos.
| Load | Current / power |
|---|---|
| Pi 5 head under load | TO MEASURE |
| Display, camera, audio, cooling | TO MEASURE |
| Six servos, typical and stall | TO CITE from chosen datasheets |

## Still required before manufacture
Servo selection from torque calculations (torque = load mass x g x horizontal distance, with margin);
tipping analysis (centre of mass inside the foot support polygon in every pose); arm collision sweep; thermal
test inside the enclosure; dock pinout, current rating and ESD protection; measured bill of materials with cost.

## Software delivered
Browser 3D simulator using the CAD R1 meshes, engineering dashboard, companion app, shared backend with
awareness rules, virtual sensors, on-device AI, and automated tests. All sensor, power and
physics results are simulated. The ESP32 firmware is an uncompiled reference.

## Risks
| Risk | Mitigation |
|---|---|
| Vision unreliable on messy material | Demonstrate with clear documents first |
| Power brownout | Separate rails, measured budget |
| Tipping during asymmetric gestures | Centre-of-mass check, speed limits |
| Local model too slow on the Pi 5 | Benchmark a 1B model; keep the command model for instant actions |

## Related work and timeline
Compare against existing desk companions with proper references (TO CITE, including any engagement claim about
EMO). Add a dated month-by-month schedule following the six milestones in your project context.
