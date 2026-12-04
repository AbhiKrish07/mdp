"""Robot kinematics, joint model and gesture library.

Dimensions, pivots, ranges and poses come from the CAD R1 motion package
(kinematic_pose_definitions.json). Gripper "angle" is jaw swing: 0 deg = closed
(5.6 mm tip gap), 35 deg = open (22.6 mm tip gap), linearly interpolated.
"""
from __future__ import annotations
import math
from collections import deque
from dataclasses import dataclass, field

SHOULDER_X, SHOULDER_Y, SHOULDER_Z = 37.0, -20.0, 147.0  # CAD mm
UPPER_LEN, FOREARM_LEN, PALM_LEN = 28.0, 26.0, 5.0
GAP_CLOSED, GAP_OPEN, JAW_OPEN_DEG = 5.6, 22.6, 35.0

JOINT_SPECS = {
    "left_shoulder": (-35.0, 50.0, -25.0), "left_elbow": (-60.0, 65.0, 40.0),
    "left_gripper": (0.0, JAW_OPEN_DEG, JAW_OPEN_DEG),
    "right_shoulder": (-35.0, 50.0, -25.0), "right_elbow": (-60.0, 65.0, 40.0),
    "right_gripper": (0.0, JAW_OPEN_DEG, JAW_OPEN_DEG),
}
NEUTRAL = {name: spec[2] for name, spec in JOINT_SPECS.items()}


def arm(side: str, shoulder: float, elbow: float) -> dict:
    return {f"{side}_shoulder": shoulder, f"{side}_elbow": elbow}


def both(shoulder: float, elbow: float) -> dict:
    return {**arm("left", shoulder, elbow), **arm("right", shoulder, elbow)}


def grips(angle: float, sides=("left", "right")) -> dict:
    return {f"{s}_gripper": angle for s in sides}


def _wave(sides):
    def frame(shoulder, elbow):
        out = {}
        for s in sides:
            out.update(arm(s, shoulder, elbow))
        return out
    return [(frame(45, -55), 0.1), (frame(45, -20), 0.05), (frame(45, -55), 0.05),
            (frame(45, -20), 0.05), (frame(45, -55), 0.1), (frame(-25, 40), 0.0)]


# Each gesture is a list of (joint targets, hold seconds) keyframes.
GESTURES: dict[str, list[tuple[dict, float]]] = {
    "neutral": [(dict(NEUTRAL), 0.0)],
    "wave_left": _wave(["left"]),
    "wave_right": _wave(["right"]),
    "wave_both": _wave(["left", "right"]),
    "point": [(both(0, 0), 1.2), (both(-25, 40), 0.0)],
    "point_left": [(arm("left", 0, 0), 1.2), (arm("left", -25, 40), 0.0)],
    "point_right": [(arm("right", 0, 0), 1.2), (arm("right", -25, 40), 0.0)],
    "reach": [(both(-8, 10), 0.0)],
    "nudge": [(both(-20, 55), 0.1), (both(-8, 10), 0.15), (both(-20, 55), 0.1),
              (both(-8, 10), 0.15), (both(-25, 40), 0.0)],
    "open_hands": [(grips(JAW_OPEN_DEG), 0.0)],
    "close_hands": [(grips(0), 0.0)],
}


def gripper_gap_mm(angle: float) -> float:
    return GAP_CLOSED + (GAP_OPEN - GAP_CLOSED) * angle / JAW_OPEN_DEG


def arm_points(side: str, shoulder: float, elbow: float) -> dict:
    """Forward kinematics in CAD mm (front = -Y, Z up). Sim 'left' is the robot's own left (+X)."""
    sx = SHOULDER_X if side == "left" else -SHOULDER_X
    s = (sx, SHOULDER_Y, SHOULDER_Z)

    def step(o, length, deg):
        r = math.radians(deg)
        return (o[0], o[1] - length * math.cos(r), o[2] + length * math.sin(r))

    e = step(s, UPPER_LEN, shoulder)
    w = step(e, FOREARM_LEN, shoulder + elbow)
    return {"shoulder": s, "elbow": e, "wrist": w, "palm": (w[0], w[1] - PALM_LEN, w[2])}


@dataclass
class Joint:
    name: str
    min_angle: float
    max_angle: float
    current: float
    target: float
    velocity: float = 0.0
    status: str = "idle"          # idle | delayed | moving | fault
    fault: str | None = None      # stuck | offline
    pending: float | None = None
    delay_left: float = 0.0
    load: float = 0.0
    history: deque = field(default_factory=lambda: deque(maxlen=25))

    def limits(self, travel_scale: float) -> tuple[float, float]:
        neutral = NEUTRAL[self.name]
        return (neutral + (self.min_angle - neutral) * travel_scale,
                neutral + (self.max_angle - neutral) * travel_scale)

    def command(self, angle: float, delay_s: float, source: str, t: float):
        self.history.append({"t": round(t, 3), "target": round(angle, 2), "source": source})
        self.pending, self.delay_left = angle, delay_s

    def hold(self):
        self.target, self.pending, self.velocity = self.current, None, 0.0
        self.status = "fault" if self.fault else "idle"

    @property
    def settled(self) -> bool:
        return self.pending is None and abs(self.target - self.current) < 0.3 and abs(self.velocity) < 5

    def step(self, dt: float, max_speed: float, accel: float):
        if self.pending is not None:
            self.delay_left -= dt
            if self.delay_left <= 0:
                self.target, self.pending = self.pending, None
        if self.fault:
            self.velocity, self.status = 0.0, "fault"
            self.load = 90.0 if self.fault == "stuck" and abs(self.target - self.current) > 1 else 0.0
            return
        error = self.target - self.current
        # Trapezoidal profile: never faster than what can still stop at the target.
        desired = math.copysign(min(max_speed, math.sqrt(2 * accel * abs(error))), error)
        dv = max(-accel * dt, min(accel * dt, desired - self.velocity))
        self.velocity += dv
        move = self.velocity * dt
        if abs(move) >= abs(error) and abs(self.velocity) <= accel * dt * 4:
            self.current, self.velocity = self.target, 0.0
        else:
            self.current = max(self.min_angle, min(self.max_angle, self.current + move))
        moving = abs(self.velocity) > 0.5
        self.status = "delayed" if self.pending is not None else "moving" if moving else "idle"
        gravity = 28 * abs(math.cos(math.radians(self.current))) if "shoulder" in self.name else 12
        self.load = min(100.0, gravity + abs(self.velocity) * 0.18 + abs(dv / dt) * 0.02)
