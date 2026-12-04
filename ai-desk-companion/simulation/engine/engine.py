"""Fixed-timestep simulation engine. All state changes enter through execute(), so a
recorded command stream replays deterministically. Rendering never advances time."""
from __future__ import annotations
import copy
import math
import random
from collections import deque

from ..adapters.base import INTENTS
from ..audio import synth
from ..awareness import rules
from ..physics import world
from ..robot import calibration, link, model
from ..robot.manipulation import graspable
from ..sensors import suite
from ..vision import camera as vision
from .tasks import Manipulation

DT = 1.0 / 60.0
WAKE_WORD = "hey companion"
BOOL_CONFIG = ("collisions", "awareness_enabled", "checkin_gesture", "face_tracking", "push_objects", "extended_mobility")
DRIVE_TIMEOUT_STEPS = 24            # 400 ms dead-man timer
SCENARIOS = ("default", "near_edge", "cluttered", "low_battery", "overheating", "sensor_faults")

DEFAULT_CONFIG = {
    "max_speed": 0.18, "acceleration": 0.45, "deceleration": 0.8, "turn_speed": 110.0,
    "gravity": 9.81, "collisions": True, "speed": 1.0, "noise_mode": "deterministic", "seed": 42,
    "servo_speed": 140.0, "servo_accel": 700.0, "servo_delay_ms": 40.0, "travel_scale": 1.0,
    "proximity_range_cm": 30.0, "edge_warning_cm": 6.0, "ambient_c": 23.0, "heat_scale": 1.0,
    "awareness_enabled": True, "break_after_min": 90.0, "idle_checkin_min": 90.0, "break_reset_min": 5.0,
    "checkin_gesture": True, "face_tracking": False, "push_objects": False, "extended_mobility": True,
}
CONFIG_LIMITS = {
    "max_speed": (0.02, 0.25), "acceleration": (0.05, 2.0), "deceleration": (0.1, 3.0),
    "turn_speed": (20, 240), "gravity": (0.5, 25), "speed": (0.1, 4.0), "seed": (0, 2**31),
    "servo_speed": (20, 400), "servo_accel": (50, 3000), "servo_delay_ms": (0, 1000),
    "travel_scale": (0.2, 1.0), "proximity_range_cm": (2, 100), "edge_warning_cm": (1, 30),
    "ambient_c": (0, 45), "heat_scale": (0, 5),
    "break_after_min": (1, 240), "idle_checkin_min": (1, 240), "break_reset_min": (0.5, 60),
}
DEFAULT_CAMERA = {"on": True, "shutter_closed": False, "resolution": "1280x720", "fps": 30,
                  "exposure": 0.0, "brightness": 1.0, "contrast": 1.0, "fov": 66.0}
CAMERA_LIMITS = {"fps": (1, 60), "exposure": (-2, 2), "brightness": (0.2, 2), "contrast": (0.2, 2), "fov": (40, 120)}
RESOLUTIONS = ("640x480", "1280x720", "1920x1080", "2304x1296")
DEFAULT_AUDIO = {"mic_enabled": False, "signal": "silence", "gain": 1.0, "sensitivity": 0.6, "noise": 0.03,
                 "tone_hz": 440.0, "speaker_volume": 0.5, "assistant_state": "idle",
                 "utterance": "", "utterance_left": 0.0, "wake_word_enabled": True}
AUDIO_LIMITS = {"gain": (0, 4), "sensitivity": (0, 1), "noise": (0, 1), "tone_hz": (50, 2000), "speaker_volume": (0, 1)}
EXPRESSIONS = ("neutral", "happy", "curious", "focused", "sleepy", "surprised")


class CommandError(ValueError):
    def __init__(self, message: str, code: str = "invalid_command"):
        super().__init__(message)
        self.code = code


def _num(value, name, limits):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise CommandError(f"{name} must be a finite number")
    lo, hi = limits
    if not lo <= value <= hi:
        raise CommandError(f"{name} must be between {lo} and {hi}", "out_of_range")
    return float(value)


class Engine(Manipulation):
    @staticmethod
    def error(message, code):
        return CommandError(message, code)

    def __init__(self, config: dict | None = None, scenario: str = "default"):
        self.events: deque = deque(maxlen=1000)
        self.outbox: list[dict] = []
        self.recording: dict | None = None
        self.replay: dict | None = None
        self._event_id = 0
        self.config = {**DEFAULT_CONFIG, **(config or {})}
        self.privacy_switch = False          # physical switch: survives simulation resets
        self.calibration = calibration.load()
        self.reset(scenario)

    # ---------------------------------------------------------------- lifecycle
    def reset(self, scenario: str = "default"):
        if scenario not in SCENARIOS:
            raise CommandError(f"unknown scenario '{scenario}'")
        seed = int(self.config["seed"]) if self.config["noise_mode"] == "deterministic" else random.SystemRandom().randrange(2**31)
        self.rng = random.Random(seed)
        self.scenario, self.step_count, self.paused, self.estop = scenario, 0, False, False
        self.body = world.Body()
        self.objects = world.default_objects()
        self.joints = {n: model.Joint(n, self.calibration[n]["min"], self.calibration[n]["max"], neutral, neutral)
                       for n, (_, _, neutral) in model.JOINT_SPECS.items()}
        self.head_yaw = self.head_target = 0.0
        self.expression = "neutral"
        self.docked = True
        self.link = link.BodyLink()
        self.user = rules.User()
        self.awareness = rules.Awareness()
        self.seen_commands: deque = deque(maxlen=200)
        self.object_memory: dict[str, dict] = {}
        self.task: dict | None = None
        self.holding: dict | None = None
        self.crouch = self.lean = 0.0
        self.posture_goal = (0.0, 0.0)
        self.drive = {"linear": 0.0, "angular": 0.0, "until": 0}
        self.gesture: dict | None = None
        self.activity = "Idle"
        self.batteries = {
            "head": {"charge": 86.0, "capacity_wh": 18.5, "charging": False, "current": 0.0, "voltage": 4.0},
            "body": {"charge": 74.0, "capacity_wh": 9.6, "charging": False, "current": 0.0, "voltage": 3.9}}
        self.temps = {"pi": 44.0, "body": 31.0}
        self.cpu = 12.0
        self.cpu_burst = 0.0
        self.camera = dict(DEFAULT_CAMERA)
        self.audio = dict(DEFAULT_AUDIO)
        self.audio_frame = synth.frame(self.audio, 0, random.Random(0))
        self.sensors = suite.build_channels(self.joints, self.rng)
        self.host = {"api_latency": 0.0, "sim_rate": 60.0}
        self._apply_scenario(scenario)
        self._sample_sensors(force=True)
        self.log("simulation", f"Simulation reset (scenario: {scenario})")

    def _apply_scenario(self, scenario):
        if scenario == "near_edge":
            self.body.x, self.body.z, self.body.yaw = 0.47, 0.28, math.pi / 2
        elif scenario == "cluttered":
            for oid, x, z in (("cube", 0.0, 0.31), ("mug", 0.14, 0.14), ("ball", -0.13, 0.14)):
                o = self.object(oid); o.x, o.z = x, z
        elif scenario == "low_battery":
            self.batteries["head"]["charge"], self.batteries["body"]["charge"] = 9.0, 6.0
        elif scenario == "overheating":
            self.temps["pi"], self.cpu_burst = 79.0, 600.0
        elif scenario == "sensor_faults":
            self.sensors["proximity.front"].fault = "offline"
            self.sensors["imu.gyro_z"].fault = "drift"
            self.joints["right_elbow"].fault = "stuck"

    @property
    def time(self) -> float:
        return self.step_count * DT

    def log(self, kind: str, message: str, severity: str = "info", **data):
        self._event_id += 1
        event = {"id": self._event_id, "type": kind, "message": message, "severity": severity,
                 "sim_time": round(self.time, 3) if hasattr(self, "step_count") else 0, "data": data}
        self.events.append(event)
        self.outbox.append(event)
        return event

    def object(self, oid: str) -> world.DeskObject:
        for o in self.objects:
            if o.id == oid:
                return o
        raise CommandError(f"unknown object '{oid}'", "not_found")

    # ----------------------------------------------------------------- commands
    def execute(self, name: str, params: dict | None = None, source: str = "user"):
        params = params or {}
        handler = getattr(self, f"cmd_{name}", None)
        if handler is None:
            raise CommandError(f"unknown command '{name}'")
        if self.replay and source != "replay" and name != "stop_replay":
            if name == "estop":
                self.replay = None
            else:
                raise CommandError("a session replay is running", "replay_active")
        try:
            result = handler(source=source, **params)
        except TypeError as exc:
            raise CommandError(f"bad parameters for {name}: {exc}") from exc
        if source in ("user", "ai") and name not in ("config", "sensor", "presence"):
            self.awareness.activity()
        if self.recording is not None and source != "replay" and name not in ("stop_replay",):
            self.recording["commands"].append([self.step_count, name, copy.deepcopy(params)])
        return result

    def _require_motion(self):
        if self.estop:
            raise CommandError("emergency stop is latched; release it first", "estop_active")
        if not self.docked:
            raise CommandError("head is detached: the body stays inert", "body_undocked")
        if not self.link.ready:
            raise CommandError(f"body link is {self.link.state}", "body_disconnected")

    def cmd_drive(self, linear=0.0, angular=0.0, source="user"):
        linear, angular = _num(linear, "linear", (-1, 1)), _num(angular, "angular", (-1, 1))
        if linear or angular:
            self._require_motion()
            if self.task:
                self._abort("manual driving took over")
            self.posture_goal = (0.0, 0.0)
        self.drive = {"linear": linear, "angular": angular, "until": self.step_count + DRIVE_TIMEOUT_STEPS}

    def _check_joint(self, name, angle) -> float:
        if name not in self.joints:
            raise CommandError(f"unknown joint '{name}'", "not_found")
        lo, hi = self.joints[name].limits(self.config["travel_scale"])
        return _num(angle, f"{name} angle", (round(lo, 3), round(hi, 3)))

    def _send_joint(self, name, angle, source):
        self.joints[name].command(angle, self.config["servo_delay_ms"] / 1000, source, self.time)

    def cmd_set_joint(self, joint, angle, source="user"):
        self._require_motion()
        angle = self._check_joint(joint, angle)
        self._cancel_gesture()
        self._send_joint(joint, angle, source)
        self.log("command", f"Joint {joint} commanded to {angle:g}°", source=source)

    def cmd_pose(self, targets, label="custom", source="user"):
        self._require_motion()
        if not isinstance(targets, dict) or not targets:
            raise CommandError("pose needs joint targets")
        checked = {n: self._check_joint(n, a) for n, a in targets.items()}
        self._cancel_gesture()
        for n, a in checked.items():
            self._send_joint(n, a, source)
        self.log("command", f"Pose '{str(label)[:40]}' commanded", source=source)

    def cmd_gesture(self, name, source="user"):
        self._require_motion()
        if name not in model.GESTURES:
            raise CommandError(f"unknown gesture '{name}'", "not_found")
        self._cancel_gesture()
        self.posture_goal = (0.0, 0.0)
        self.gesture = {"name": name, "index": -1, "hold": 0.0, "elapsed": 0.0, "source": source}
        self.log("gesture", f"Gesture '{name}' started", source=source)
        self._next_keyframe()

    def _next_keyframe(self):
        g = self.gesture
        g["index"] += 1
        frames = model.GESTURES[g["name"]]
        if g["index"] >= len(frames):
            self.log("gesture", f"Gesture '{g['name']}' completed")
            self.gesture = None
            return
        targets, hold = frames[g["index"]]
        g["hold"], g["elapsed"] = hold, 0.0
        for n, a in targets.items():
            lo, hi = self.joints[n].limits(self.config["travel_scale"])
            self._send_joint(n, max(lo, min(hi, a)), g["source"])

    def _cancel_gesture(self):
        self.gesture = None
        if getattr(self, "task", None):
            self._abort("another command took over")

    def cmd_stop(self, source="user"):
        self._cancel_gesture()
        self.posture_goal = (0.0, 0.0)               # stand back up: Stop must never leave a crouch behind
        self.drive = {"linear": 0.0, "angular": 0.0, "until": 0}
        for j in self.joints.values():
            j.hold()
        self.head_target = self.head_yaw
        self.audio["utterance_left"], self.audio["assistant_state"] = 0.0, "idle"
        self.log("command", "Active motion stopped", source=source)

    def cmd_estop(self, source="user"):
        self.cmd_stop(source=source)
        self.body.v = self.body.w = 0.0
        self.estop = True
        self.log("safety", "EMERGENCY STOP latched", "error", source=source)

    def cmd_release_estop(self, source="user"):
        self.estop = False
        self.posture_goal = (0.0, 0.0)
        self.log("safety", "Emergency stop released", "warning")

    def cmd_head(self, yaw, source="user"):
        if self.estop:
            raise CommandError("emergency stop is latched", "estop_active")
        self.head_target = _num(yaw, "head yaw", (-60, 60))

    def cmd_reset_position(self, source="user"):
        if self.task:
            self._abort("position reset")
        self.posture_goal = (0.0, 0.0)
        self.body = world.Body()
        self.drive = {"linear": 0.0, "angular": 0.0, "until": 0}
        self.head_target = 0.0
        self.log("command", "Virtual robot position reset")

    def cmd_drop(self, height=0.08, source="user"):
        self._require_motion()
        self.body.y = _num(height, "height", (0.01, 0.2))

    def cmd_move_object(self, id, x, z, drop_height=0.0, source="user"):
        o = self.object(id)
        if (self.holding and self.holding["id"] == id) or (self.task and self.task["object"] == id):
            raise CommandError("the robot is handling that object", "hand_full")
        x = _num(x, "x", (-world.DESK_W / 2 + o.w / 2, world.DESK_W / 2 - o.w / 2))
        z = _num(z, "z", (-world.DESK_D / 2 + o.d / 2, world.DESK_D / 2 - o.d / 2))
        old = (o.x, o.z)
        o.x, o.z = x, z
        if o.distance_to(self.body.x, self.body.z) < world.ROBOT_RADIUS or any(
                p is not o and world.objects_overlap(o, p) for p in self.objects):
            o.x, o.z = old
            raise CommandError("that position overlaps the robot or another object", "collision")
        o.y = _num(drop_height, "drop height", (0, 0.3))
        self.log("environment", f"{o.name} moved")

    def cmd_config(self, changes, source="user"):
        clean = {}
        for key, value in dict(changes).items():
            if key in BOOL_CONFIG:
                clean[key] = bool(value)
            elif key == "noise_mode":
                if value not in ("deterministic", "random"):
                    raise CommandError("noise_mode must be deterministic or random")
                clean[key] = value
            elif key in CONFIG_LIMITS:
                clean[key] = _num(value, key, CONFIG_LIMITS[key])
            else:
                raise CommandError(f"unknown setting '{key}'")
        self.config.update(clean)
        self.log("configuration", "Simulation settings updated: " + ", ".join(clean))

    def cmd_pause(self, paused=True, source="user"):
        self.paused = bool(paused)
        self.log("simulation", "Paused" if self.paused else "Resumed")

    def cmd_sensor(self, id, enabled=None, fault=None, noise_scale=None, rate_hz=None, source="user"):
        if id not in self.sensors:
            raise CommandError(f"unknown sensor '{id}'", "not_found")
        c = self.sensors[id]
        if fault is not None and fault not in suite.FAULTS:
            raise CommandError(f"fault must be one of {suite.FAULTS}")
        if noise_scale is not None:
            c.noise_scale = _num(noise_scale, "noise_scale", (0, 20))
        if rate_hz is not None:
            c.rate_hz = _num(rate_hz, "rate_hz", (0.2, 30))
            c.due = 0
        if enabled is not None:
            c.enabled = bool(enabled)
        if fault is not None:
            c.fault = fault
            self.log("fault", f"{c.label}: fault '{fault}'" if fault != "none" else f"{c.label}: fault cleared",
                     "warning" if fault != "none" else "info", sensor=id)
        c.due = 0

    def cmd_calibrate(self, id, source="user"):
        if id not in self.sensors:
            raise CommandError(f"unknown sensor '{id}'", "not_found")
        c = self.sensors[id]
        c.offset = -c.bias
        self.log("calibration", f"{c.label} calibrated (bias removed)")

    def cmd_joint_fault(self, joint, fault, source="user"):
        if joint not in self.joints:
            raise CommandError(f"unknown joint '{joint}'", "not_found")
        if fault not in ("none", "stuck", "offline"):
            raise CommandError("fault must be none, stuck or offline")
        j = self.joints[joint]
        j.fault = None if fault == "none" else fault
        j.hold()
        self.log("fault", f"{joint}: {'fault cleared' if fault == 'none' else fault}",
                 "info" if fault == "none" else "error")

    def cmd_device(self, docked=None, head_charging=None, body_charging=None, head_charge=None,
                   body_charge=None, expression=None, source="user"):
        if docked is not None:
            self.docked = bool(docked)
            if not self.docked:
                self.cmd_stop(source=source)
                self.body.v = self.body.w = 0.0
            self._step_link(0.0)
            self.log("device", "Head docked" if self.docked else "Head detached (standalone mode)")
        for pack, charging, charge in (("head", head_charging, head_charge), ("body", body_charging, body_charge)):
            if charging is not None:
                self.batteries[pack]["charging"] = bool(charging)
                self.log("power", f"{pack.title()} charger {'connected' if charging else 'removed'}")
            if charge is not None:
                self.batteries[pack]["charge"] = _num(charge, "charge", (0, 100))
        if expression is not None:
            if expression not in EXPRESSIONS:
                raise CommandError(f"expression must be one of {EXPRESSIONS}")
            self.expression = expression

    def cmd_camera(self, changes, source="user"):
        clean = {}
        for k, v in dict(changes).items():
            if self.privacy_switch and ((k == "on" and v) or (k == "shutter_closed" and not v)):
                raise CommandError("the physical privacy switch is on; software cannot override it", "privacy_switch")
            if k in ("on", "shutter_closed"):
                clean[k] = bool(v)
            elif k == "resolution" and v in RESOLUTIONS:
                clean[k] = v
            elif k in CAMERA_LIMITS:
                clean[k] = _num(v, k, CAMERA_LIMITS[k])
            else:
                raise CommandError(f"invalid camera setting '{k}'")
        self.camera.update(clean)
        if "on" in clean or "shutter_closed" in clean:
            self.log("privacy", f"Virtual camera {'live' if self.camera_live else 'blocked/off'}")

    @property
    def camera_live(self) -> bool:
        return self.camera["on"] and not self.camera["shutter_closed"] and not self.privacy_switch

    def cmd_audio(self, changes, source="user"):
        clean = {}
        for k, v in dict(changes).items():
            if k == "mic_enabled" and v and self.privacy_switch:
                raise CommandError("the physical privacy switch is on; software cannot override it", "privacy_switch")
            if k in ("mic_enabled", "wake_word_enabled"):
                clean[k] = bool(v)
            elif k == "signal" and v in synth.SIGNALS:
                clean[k] = v
            elif k == "assistant_state" and v in ("idle", "listening", "thinking", "speaking"):
                clean[k] = v
            elif k in AUDIO_LIMITS:
                clean[k] = _num(v, k, AUDIO_LIMITS[k])
            else:
                raise CommandError(f"invalid audio setting '{k}'")
        self.audio.update(clean)
        if "mic_enabled" in clean:
            if not clean["mic_enabled"]:
                self.audio["utterance_left"] = 0.0
            self.log("privacy", f"Simulated microphone {'enabled' if clean['mic_enabled'] else 'disabled'}")

    def cmd_utterance(self, text, source="user"):
        if not self.audio["mic_enabled"]:
            raise CommandError("simulated microphone is disabled", "mic_disabled")
        text = str(text).strip()
        if not 0 < len(text) <= 300:
            raise CommandError("utterance must be 1-300 characters")
        self.audio.update(utterance=text, utterance_left=min(6.0, 0.6 + len(text) * 0.045),
                          assistant_state="listening" if not self.audio["wake_word_enabled"]
                          or text.lower().startswith(WAKE_WORD) else "idle")

    def cmd_privacy_switch(self, on, source="user"):
        if source == "ai":
            raise CommandError("the AI cannot operate the physical switch", "privacy_switch")
        self.privacy_switch = bool(on)
        if self.privacy_switch:
            self.audio.update(mic_enabled=False, utterance_left=0.0, assistant_state="idle")
        self.log("privacy", "Physical privacy switch ON: camera and microphone cut" if self.privacy_switch
                 else "Physical privacy switch OFF (microphone stays disabled until re-enabled)", "warning" if on else "info")

    def cmd_presence(self, present=None, bearing_deg=None, distance_cm=None, source="user"):
        if bearing_deg is not None:
            self.user.bearing_deg = _num(bearing_deg, "bearing", (-90, 90))
        if distance_cm is not None:
            self.user.distance_cm = _num(distance_cm, "distance", (20, 300))
        if present is not None and bool(present) != self.user.present:
            self.user.present = bool(present)
            self.log("presence", "Virtual user sat down" if present else "Virtual user left the desk")

    def cmd_activity(self, source="user"):
        pass                                          # execute() records the activity

    def cmd_advance_time(self, minutes, source="user"):
        """Fast-forward only the awareness clock, to test long thresholds."""
        seconds = _num(minutes, "minutes", (0.1, 240)) * 60
        while seconds > 0:
            chunk = min(10.0, seconds)
            self._step_awareness(chunk)
            seconds -= chunk
        self.log("simulation", f"Awareness clock advanced {minutes:g} min")

    def cmd_checkin(self, id, action="dismiss", source="user"):
        item = next((c for c in self.awareness.checkins if c["id"] == id), None)
        if not item:
            raise CommandError("unknown check-in", "not_found")
        if action not in ("dismiss", "break"):
            raise CommandError("action must be dismiss or break")
        item["open"] = False
        if action == "break":
            self.awareness.desk_s, self.awareness.break_sent_at = 0.0, -1.0
            self.log("awareness", "Break taken: desk timer reset")

    def cmd_link(self, fault, source="user"):
        self.link.fault = bool(fault)
        self.log("link", "Head-body heartbeat interrupted" if fault else "Head-body heartbeat restored",
                 "warning" if fault else "info")

    def cmd_intent(self, command_id, intent, issued_at=None, ttl_ms=1000, source="user"):
        if not isinstance(command_id, str) or not 0 < len(command_id) <= 64:
            raise CommandError("command id must be 1-64 characters")
        if intent not in INTENTS:
            raise CommandError(f"unknown intent '{intent}'", "not_found")
        ttl = _num(ttl_ms, "ttl_ms", (50, 10000)) / 1000
        if issued_at is not None:
            age = self.time - _num(issued_at, "issued_at", (0, 1e9))
            if age > ttl or age < -1:
                raise CommandError("command expired or has an invalid timestamp", "stale_command")
        if command_id in self.seen_commands:
            raise CommandError("duplicate command id", "duplicate_command")
        gesture, grips = INTENTS[intent]
        if intent == "STOP":
            self.cmd_stop(source=source)
        elif gesture:
            self.cmd_gesture(gesture, source=source)
        else:
            self.cmd_pose({j: model.JAW_OPEN_DEG if s == "open" else 0.0 for j, s in grips.items()}, intent, source=source)
        self.seen_commands.append(command_id)

    def capture(self, mode="describe_scene", target_id=None) -> dict:
        if mode not in vision.MODES:
            raise CommandError(f"mode must be one of {vision.MODES}")
        if not self.camera_live:
            raise CommandError("camera is off or the privacy shutter is closed", "camera_blocked")
        if target_id:
            self.object(target_id)
        result = vision.analyse(mode, self.camera, self.visible(), self.objects, target_id)
        self.cpu_burst = max(self.cpu_burst, 2.0)
        self._remember_visible()
        self.log("vision", f"Simulated capture ({mode}): {len(result['detections'])} object(s)")
        return {**result, "mode": mode, "simulated": True, "sim_time": round(self.time, 2)}

    def visible(self):
        if not self.camera_live:
            return []
        return vision.visible_objects(self.body.x, self.body.z, self.body.yaw + math.radians(self.head_yaw),
                                      self.camera["fov"], self.objects)

    # ------------------------------------------------------------ record/replay
    def _capture_state(self):
        skip = ("events", "outbox", "recording", "replay", "privacy_switch")
        return copy.deepcopy({k: v for k, v in self.__dict__.items() if k not in skip})

    def start_recording(self):
        if self.replay:
            raise CommandError("cannot record during replay", "replay_active")
        self.recording = {"start": self._capture_state(), "start_step": self.step_count, "commands": []}
        self.log("recording", "Session recording started")

    def stop_recording(self) -> dict:
        if self.recording is None:
            raise CommandError("not recording")
        rec, self.recording = self.recording, None
        rec["end_step"] = self.step_count
        self.log("recording", f"Recording stopped: {len(rec['commands'])} command(s)")
        return rec

    def start_replay(self, rec: dict):
        if self.recording is not None:
            raise CommandError("stop recording before replaying")
        event_id = self._event_id
        self.__dict__.update(copy.deepcopy(rec["start"]))
        self._event_id = event_id
        self.paused = False
        self.replay = {"commands": list(rec["commands"]), "index": 0, "end_step": rec["end_step"]}
        self.log("recording", "Replay started")

    def cmd_stop_replay(self, source="user"):
        self.replay = None
        self.log("recording", "Replay stopped")

    def _feed_replay(self):
        r = self.replay
        while self.replay and r["index"] < len(r["commands"]) and r["commands"][r["index"]][0] <= self.step_count:
            _, name, params = r["commands"][r["index"]]
            r["index"] += 1
            try:
                self.execute(name, copy.deepcopy(params), source="replay")
            except CommandError as exc:
                self.log("recording", f"Replay command rejected: {exc}", "warning")
        if self.replay and self.step_count >= r["end_step"]:
            self.replay = None
            self.paused = True
            self.log("recording", "Replay finished (paused)")

    # --------------------------------------------------------------------- step
    def step(self, n: int = 1):
        for _ in range(n):
            if self.replay:
                self._feed_replay()
                if self.paused and not self.replay:
                    return
            self._step_once()

    def _step_once(self):
        self.step_count += 1
        cfg = self.config
        active = self.step_count <= self.drive["until"] and not self.estop and self.docked and self.batteries["body"]["charge"] > 0
        if self.task and not self.estop:
            self._step_task(DT)
        else:
            hit = world.step_body(self.body, self.drive["linear"] if active else 0.0,
                                  self.drive["angular"] if active else 0.0, cfg, self.obstacles(), DT)
            if hit:
                self.log("collision", f"Virtual robot stopped before {hit}", "warning")
        world.step_objects(self.obstacles(), cfg["gravity"], DT)
        for j in self.joints.values():
            if not self.estop:
                j.step(DT, cfg["servo_speed"], cfg["servo_accel"])
        if self.gesture:
            g = self.gesture
            targets = model.GESTURES[g["name"]][g["index"]][0]
            g["elapsed"] += DT
            if all(self.joints[n].settled for n in targets):
                g["hold"] -= DT
                if g["hold"] <= 0:
                    self._next_keyframe()
            elif g["elapsed"] > 8:
                self.log("fault", f"Gesture '{g['name']}' aborted: joint did not reach target", "error")
                self.gesture = None
        delta = self.head_target - self.head_yaw
        self.head_yaw += max(-120 * DT, min(120 * DT, delta))
        if not self.estop:
            self._step_posture(DT)
        self._step_link(DT)
        self._step_awareness(DT)
        self._step_audio()
        if self.step_count % 30 == 0:
            self._remember_visible()
        self._step_power()
        self._sample_sensors()
        self.activity = ("Emergency stop" if self.estop else f"{'Picking up' if self.task['action'] == 'grab' else 'Putting down'} ({self.task['stage']})" if self.task else f"Gesture: {self.gesture['name']}" if self.gesture
                         else "Driving (virtual)" if abs(self.body.v) > 0.005 or abs(self.body.w) > 0.05
                         else self.audio["assistant_state"].title() if self.audio["assistant_state"] != "idle" else "Idle")

    def _step_link(self, dt):
        changed = self.link.step(dt, self.docked)
        if not changed:
            return
        if changed == "disconnected":
            self._cancel_gesture()
            self.drive = {"linear": 0.0, "angular": 0.0, "until": 0}
            self.body.v = self.body.w = 0.0
            for j in self.joints.values():
                j.hold()
            if self.task:
                self._abort("body link lost")
            self.posture_goal = (self.crouch, self.lean)
            self.log("link", "Watchdog tripped: body motion stopped", "error")
        else:
            self.log("link", f"Body link: {changed}")

    def _remember_visible(self):
        """Last-seen positions, recorded only while the camera is live."""
        for seen in self.visible():
            o = self.object(seen["id"])
            self.object_memory[o.id] = {"name": o.name, "x": round(o.x, 3), "z": round(o.z, 3), "seen_at": round(self.time, 1)}

    def cmd_locate(self, object_id, source="user"):
        """Turn the (virtual) head toward a remembered object and point with the arm on that side."""
        o = self.object(object_id)
        self._remember_visible()
        memory = self.object_memory.get(o.id)
        if not memory:
            raise CommandError(f"I haven't seen the {o.name.lower()} yet. Let me look around first", "not_seen")
        dx, dz = memory["x"] - self.body.x, memory["z"] - self.body.z
        bearing = math.degrees((math.atan2(dx, dz) - self.body.yaw + math.pi) % (2 * math.pi) - math.pi)
        side = "left" if bearing >= 0 else "right"
        distance = math.hypot(dx, dz) * 100
        reachable = abs(bearing) <= 100
        if reachable:
            self.cmd_gesture(f"point_{side}", source=source)
            self.head_target = max(-60.0, min(60.0, bearing))
        where = "behind me" if not reachable else "straight ahead" if abs(bearing) < 12 else f"on my {side}"
        ago = self.time - memory["seen_at"]
        text = (f"I last saw the {o.name.lower()} {where}, about {distance:.0f} cm away"
                + ("." if ago < 3 else f", {ago:.0f} seconds ago."))
        self.log("memory", text)
        return text

    def face_visible(self) -> bool:
        if not (self.user.present and self.camera_live):
            return False
        offset = self.user.bearing_deg - self.head_yaw
        return abs(offset) <= self.camera["fov"] / 2 and self.user.distance_cm <= 200

    def _step_awareness(self, dt):
        if self.config["face_tracking"] and self.user.present and self.camera_live and not self.estop and self.face_visible():
            self.head_target += (max(-60.0, min(60.0, self.user.bearing_deg)) - self.head_target) * min(1.0, dt * 4)
        item = self.awareness.step(dt, self.face_visible(), self.config, self.time)
        if item:
            self.log("awareness", item["message"], "warning", checkin=item["id"])
            self.expression = "curious"
            if self.config["checkin_gesture"] and self.link.ready and not self.estop and not self.gesture:
                self.cmd_gesture("nudge", source="rules")

    def _step_audio(self):
        a = self.audio
        if a["utterance_left"] > 0:
            a["utterance_left"] = max(0.0, a["utterance_left"] - DT)
            if a["utterance_left"] == 0:
                confidence = round(max(0.2, 0.98 - a["noise"] * 0.9 - abs(a["gain"] - 1) * 0.12), 2)
                a["assistant_state"] = "idle"
                self._finish_utterance(a["utterance"], confidence)
        if self.step_count % 4 == 0 and a["mic_enabled"]:
            self.audio_frame = synth.frame(a, self.time, self.rng)

    def _finish_utterance(self, text, confidence):
        woke = False
        if self.audio["wake_word_enabled"]:
            lowered = text.lower().replace(",", "")
            if not lowered.startswith(WAKE_WORD):
                self.log("wake", "Speech ignored: no wake word")
                return
            text, woke = text[len(WAKE_WORD):].lstrip(" ,.!") or "hello", True
        self.awareness.activity()
        self.log("speech", f"Simulated transcript: \"{text}\"", transcript=text, confidence=confidence, wake=woke)

    def _step_power(self):
        moving = sum(1 for j in self.joints.values() if abs(j.velocity) > 1)
        driving = abs(self.body.v) / 0.25 + abs(self.body.w) / 4
        self.cpu_burst = max(0.0, self.cpu_burst - DT)
        goal = 11 + (45 if self.cpu_burst else 0) + (8 if self.camera_live else 0) + (6 if self.audio["mic_enabled"] else 0)
        self.cpu += (goal - self.cpu) * DT
        loads = {"head": 3.2 + self.cpu * 0.07 + (0.8 if self.camera_live else 0) +
                         (self.audio["speaker_volume"] * 1.5 if self.audio["assistant_state"] == "speaking" else 0),
                 "body": 0.45 + moving * 1.1 + driving * 3.5}
        for pack, b in self.batteries.items():
            net = loads[pack] - (12.0 if b["charging"] else 0.0)
            b["charge"] = max(0.0, min(100.0, b["charge"] - net * DT / 36 / b["capacity_wh"]))
            b["voltage"] = 3.3 + 0.9 * b["charge"] / 100 - max(0, net) * 0.012
            b["current"] = net / max(b["voltage"], 3.0)
            b["runtime"] = b["charge"] / 100 * b["capacity_wh"] / loads[pack] * 60
        amb, k = self.config["ambient_c"], self.config["heat_scale"]
        self.temps["pi"] += (amb + loads["head"] * 5.2 * k - self.temps["pi"]) * DT / 45
        self.temps["body"] += (amb + loads["body"] * 4.0 * k - self.temps["body"]) * DT / 60

    def _truths(self) -> dict:
        b, cfg = self.body, self.config
        heading = b.yaw
        dist, _ = world.ray_to_objects(b.x, b.z, heading, self.obstacles(), cfg["proximity_range_cm"] / 100)
        edges = {n: world.ray_to_edge(b.x, b.z, heading + off) * 100
                 for n, off in (("front", 0), ("rear", math.pi), ("left", math.pi / 2), ("right", -math.pi / 2))}
        falling = b.y > 0
        out = {"imu.accel_x": b.v * b.w, "imu.accel_y": b.ax,
               "imu.accel_z": 0.0 if falling else cfg["gravity"] * (1 + b.impact * 2),
               "imu.gyro_x": 0.0, "imu.gyro_y": 0.0, "imu.gyro_z": math.degrees(b.w),
               "imu.roll": 0.0, "imu.pitch": -b.ax * 1.5, "imu.yaw": math.degrees(b.yaw),
               "proximity.front": dist * 100,
               "proximity.detected": float(dist * 100 < cfg["proximity_range_cm"] - 0.01),
               "edge.boundary": float(min(edges.values()) < cfg["edge_warning_cm"]),
               "temperature.pi": self.temps["pi"], "temperature.body": self.temps["body"],
               "system.cpu": self.cpu, "system.memory": 31 + self.cpu * 0.18,
               "system.measured.api_latency": self.host["api_latency"],
               "system.measured.sim_rate": self.host["sim_rate"]}
        out.update({f"edge.{n}": v for n, v in edges.items()})
        for pack, bat in self.batteries.items():
            for key in ("charge", "voltage", "current"):
                out[f"battery.{pack}.{key}"] = bat[key]
            out[f"battery.{pack}.runtime"] = bat.get("runtime", 0)
            out[f"battery.{pack}.charging"] = float(bat["charging"])
        for n, j in self.joints.items():
            out[f"joint.{n}.position"], out[f"joint.{n}.load"] = j.current, j.load
        return out

    def _sample_sensors(self, force=False):
        due = [c for c in self.sensors.values() if force or self.time >= c.due]
        if not due:
            return
        truths = self._truths()
        for c in due:
            before = c.value
            c.sample(truths[c.id], self.time, self.rng, noisy=True)
            c.due = self.time + 1 / c.rate_hz
            if c.id == "edge.boundary" and not force and c.value == 1 and before == 0:
                self.log("safety", "Virtual robot is near the desk edge", "warning")

    # ---------------------------------------------------------------- snapshots
    def snapshot(self) -> dict:
        b = self.body
        joints = []
        for j in self.joints.values():
            lo, hi = j.limits(self.config["travel_scale"])
            joints.append({"id": j.name, "name": j.name.replace("_", " ").title(), "current": round(j.current, 2),
                           "target": round(j.target if j.pending is None else j.pending, 2),
                           "min": round(lo, 2), "max": round(hi, 2), "velocity": round(j.velocity, 1),
                           "status": j.status, "fault": j.fault, "load": round(j.load, 1)})
        tips = {}
        for side in ("left", "right"):
            p = model.arm_points(side, self.joints[f"{side}_shoulder"].current, self.joints[f"{side}_elbow"].current)["palm"]
            lx, lz, height = p[0] / 1000, (-p[1] + 18) / 1000, p[2] / 1000
            tx = b.x + lx * math.cos(b.yaw) + lz * math.sin(b.yaw)
            tz = b.z - lx * math.sin(b.yaw) + lz * math.cos(b.yaw)
            near = min(self.objects, key=lambda o: o.distance_to(tx, tz))
            gap = max(0.0, near.distance_to(tx, tz))
            tips[side] = {"x": round(tx, 4), "y": round(height, 4), "z": round(tz, 4), "nearest": near.id,
                          "distance_cm": round(gap * 100, 1), "contact": gap == 0 and height <= near.h + b.y,
                          "gap_mm": round(model.gripper_gap_mm(self.joints[f"{side}_gripper"].current), 1)}
        state = "estop" if self.estop else "fault" if any(j.fault for j in self.joints.values()) else "ready"
        return {
            "robot": {"id": 1, "name": "Companion", "model": "AI Desk Companion R1 (virtual)", "state": state,
                      "activity": self.activity, "expression": self.expression, "docked": self.docked,
                      "mode": "virtual", "position": {"x": round(b.x, 4), "y": round(b.y, 4), "z": round(b.z, 4)},
                      "orientation": round(math.degrees(b.yaw), 2), "velocity": round(b.v, 4),
                      "angular_velocity": round(math.degrees(b.w), 2), "head_yaw": round(self.head_yaw, 2),
                      "blocked": b.blocked},
            "joints": joints, "grippers": tips,
            "gesture": self.gesture["name"] if self.gesture else None,
            "link": {"state": self.link.state, "fault": self.link.fault},
            "user": {"present": self.user.present, "bearing_deg": self.user.bearing_deg, "distance_cm": self.user.distance_cm},
            "awareness": self.awareness.to_dict(),
            "posture": {"crouch": round(self.crouch, 2), "lean": round(self.lean, 2)},
            "holding": {"id": self.holding["id"], "side": self.holding["side"]} if self.holding else None,
            "task": {"action": self.task["action"], "object": self.task["object"], "stage": self.task["stage"],
                     "path": [[round(a, 3), round(b, 3)] for a, b in self.task["path"]]} if self.task else None,
            "graspable": [o.id for o in self.objects if graspable(o)],
            "memory": [{"id": k, **v} for k, v in self.object_memory.items()],
            "privacy": {"switch": self.privacy_switch, "camera_indicator": self.camera_live,
                        "mic_indicator": self.audio["mic_enabled"]},
            "objects": [o.to_dict() for o in self.objects],
            "desk": {"width": world.DESK_W, "depth": world.DESK_D, "robot_radius": world.ROBOT_RADIUS},
            "batteries": {k: {"charge": round(v["charge"], 2), "voltage": round(v["voltage"], 3),
                              "current": round(v["current"], 3), "runtime_min": round(v.get("runtime", 0)),
                              "charging": v["charging"],
                              "temperature": round(self.temps["pi" if k == "head" else "body"] - 6, 1)}
                          for k, v in self.batteries.items()},
            "camera": {**self.camera, "live": self.camera_live, "visible": self.visible()},
            "audio": {k: v for k, v in self.audio.items() if k != "utterance_left"},
            "simulation": {"time": round(self.time, 2), "step": self.step_count, "timestep": DT,
                           "paused": self.paused, "estop": self.estop, "scenario": self.scenario,
                           "recording": self.recording is not None, "replaying": self.replay is not None,
                           "config": dict(self.config), "scenarios": list(SCENARIOS)},
        }

    def sensor_list(self):
        return [c.to_dict() for c in self.sensors.values()]
