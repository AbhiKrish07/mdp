"""Explicit, configurable situational-awareness rules. Nothing here learns or adapts.

The user is "sensed" only while the virtual camera is live and the face is in view. Time runs on the
simulation clock."""
from __future__ import annotations
from dataclasses import dataclass, field


@dataclass
class User:
    present: bool = True
    bearing_deg: float = 0.0       # relative to the body heading, positive = robot's left
    distance_cm: float = 60.0


@dataclass
class Awareness:
    desk_s: float = 0.0            # time at desk since the last real break
    away_s: float = 0.0
    idle_s: float = 0.0            # sensed, but no speech or interaction
    break_sent_at: float = -1.0    # desk_s when the last break reminder fired
    idle_sent: bool = False
    face_detected: bool = False
    checkins: list = field(default_factory=list)
    next_id: int = 1

    def activity(self):
        self.idle_s, self.idle_sent = 0.0, False

    def add(self, kind: str, message: str, t: float) -> dict:
        item = {"id": self.next_id, "kind": kind, "message": message, "sim_time": round(t, 1), "open": True}
        self.next_id += 1
        self.checkins = [*self.checkins[-19:], item]
        return item

    def step(self, dt: float, sensed: bool, cfg: dict, t: float) -> dict | None:
        self.face_detected = sensed
        if not sensed:
            self.away_s += dt
            if self.away_s >= cfg["break_reset_min"] * 60 and self.desk_s:
                self.desk_s, self.break_sent_at = 0.0, -1.0
                self.activity()
            return None
        self.away_s = 0.0
        self.desk_s += dt
        self.idle_s += dt
        if not cfg["awareness_enabled"]:
            return None
        limit = cfg["break_after_min"] * 60
        # Repeats once per further full interval if ignored.
        if self.desk_s >= limit and (self.break_sent_at < 0 or self.desk_s - self.break_sent_at >= limit):
            self.break_sent_at = self.desk_s
            return self.add("break", f"You've been at your desk for {self.desk_s / 60:.0f} minutes. Time for a short break?", t)
        if self.idle_s >= cfg["idle_checkin_min"] * 60 and not self.idle_sent:
            self.idle_sent = True
            return self.add("idle", f"It's been quiet for {self.idle_s / 60:.0f} minutes. How is it going?", t)
        return None

    def to_dict(self) -> dict:
        return {"desk_minutes": round(self.desk_s / 60, 1), "away_minutes": round(self.away_s / 60, 1),
                "idle_minutes": round(self.idle_s / 60, 1), "face_detected": self.face_detected,
                "checkins": self.checkins}
