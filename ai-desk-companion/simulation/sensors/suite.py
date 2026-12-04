"""Synthetic sensors. Every reading is SIMULATED from engine ground truth + noise + faults."""
from __future__ import annotations
from collections import deque
from dataclasses import dataclass, field

FAULTS = ("none", "offline", "stuck", "spike", "drift", "noisy")


@dataclass
class Channel:
    id: str
    group: str
    label: str
    unit: str
    noise: float
    rate_hz: float = 5.0
    enabled: bool = True
    fault: str = "none"
    noise_scale: float = 1.0
    bias: float = 0.0
    offset: float = 0.0
    value: float | None = None
    status: str = "ok"
    t: float = 0.0
    due: float = 0.0
    drift: float = 0.0
    history: deque = field(default_factory=lambda: deque(maxlen=600))

    def sample(self, truth: float, t: float, rng, noisy: bool):
        self.t = t
        if not self.enabled:
            self.value, self.status = None, "disabled"
        elif self.fault == "offline":
            self.value, self.status = None, "offline"
        elif self.fault == "stuck" and self.value is not None:
            self.status = "fault"
        else:
            sigma = self.noise * self.noise_scale * (12 if self.fault == "noisy" else 1)
            v = truth + self.bias + self.offset
            if noisy and sigma:
                v += rng.gauss(0, sigma)
            if self.fault == "drift":
                self.drift += max(self.noise, 0.05) * 0.6
                v += self.drift
            if self.fault == "spike" and rng.random() < 0.15:
                v += max(self.noise, 0.5) * rng.choice((-40, 40))
            self.value = round(v, 4)
            self.status = "ok" if self.fault == "none" else "fault"
        if self.fault != "drift":
            self.drift = 0.0
        self.history.append((round(t, 3), self.value))

    def to_dict(self):
        return {"id": self.id, "group": self.group, "label": self.label, "unit": self.unit,
                "value": self.value, "status": self.status, "enabled": self.enabled, "fault": self.fault,
                "noise_scale": self.noise_scale, "rate_hz": self.rate_hz, "offset": round(self.offset, 4),
                "t": self.t, "simulated": not self.id.startswith("system.measured")}


def build_channels(joint_names, rng) -> dict[str, Channel]:
    spec = []
    for a in "xyz":
        spec.append((f"imu.accel_{a}", "imu", f"Accelerometer {a.upper()}", "m/s²", 0.03))
    for a in "xyz":
        spec.append((f"imu.gyro_{a}", "imu", f"Gyroscope {a.upper()}", "°/s", 0.12))
    spec += [("imu.roll", "imu", "Roll", "°", 0.08), ("imu.pitch", "imu", "Pitch / tilt", "°", 0.08),
             ("imu.yaw", "imu", "Heading", "°", 0.15),
             ("proximity.front", "proximity", "Front distance", "cm", 0.2),
             ("proximity.detected", "proximity", "Object detected", "bool", 0)]
    for side in ("front", "rear", "left", "right"):
        spec.append((f"edge.{side}", "edge", f"{side.title()} edge", "cm", 0.15))
    spec += [("edge.boundary", "edge", "Desk boundary warning", "bool", 0),
             ("temperature.pi", "temperature", "Pi 5 temperature", "°C", 0.15),
             ("temperature.body", "temperature", "ESP32-S3 temperature", "°C", 0.12)]
    for pack in ("head", "body"):
        spec += [(f"battery.{pack}.charge", "battery", f"{pack.title()} charge", "%", 0),
                 (f"battery.{pack}.voltage", "battery", f"{pack.title()} voltage", "V", 0.006),
                 (f"battery.{pack}.current", "battery", f"{pack.title()} current", "A", 0.008),
                 (f"battery.{pack}.runtime", "battery", f"{pack.title()} time remaining", "min", 0),
                 (f"battery.{pack}.charging", "battery", f"{pack.title()} charging", "bool", 0)]
    for j in joint_names:
        label = j.replace("_", " ").title()
        spec += [(f"joint.{j}.position", "joint", f"{label} position", "°", 0.15),
                 (f"joint.{j}.load", "joint", f"{label} load estimate", "%", 0.5)]
    spec += [("system.cpu", "system", "CPU utilisation (virtual Pi)", "%", 1.2),
             ("system.memory", "system", "Memory utilisation (virtual Pi)", "%", 0.3),
             ("system.measured.api_latency", "system", "API latency (host)", "ms", 0),
             ("system.measured.sim_rate", "system", "Simulation step rate (host)", "Hz", 0)]
    channels = {}
    for cid, group, label, unit, noise in spec:
        c = Channel(cid, group, label, unit, noise)
        if group == "imu":
            c.bias, c.rate_hz = rng.uniform(-1, 1) * noise, 10.0
        elif group in ("temperature", "battery"):
            c.rate_hz = 1.0
        channels[cid] = c
    return channels
