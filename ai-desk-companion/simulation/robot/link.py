"""Head-body link state machine with a heartbeat watchdog.

standalone: head detached. docked: healthy. disconnected: docked but heartbeat lost (watchdog tripped).
reconnecting: heartbeat restored, handshake in progress. Motion never resumes by itself."""
from __future__ import annotations
from dataclasses import dataclass

WATCHDOG_S = 0.5
HANDSHAKE_S = 1.0


@dataclass
class BodyLink:
    state: str = "docked"
    fault: bool = False
    silent_s: float = 0.0
    handshake_s: float = 0.0

    @property
    def ready(self) -> bool:
        return self.state == "docked"

    def step(self, dt: float, docked: bool) -> str | None:
        """Advance one tick; returns the new state when it changes."""
        before = self.state
        if not docked:
            self.state, self.silent_s = "standalone", 0.0
        elif self.fault:
            self.silent_s += dt
            if self.state == "standalone" or self.silent_s >= WATCHDOG_S - 1e-9:
                self.state = "disconnected"
        else:
            self.silent_s = 0.0
            if self.state in ("standalone", "disconnected"):
                self.state, self.handshake_s = "reconnecting", 0.0
            elif self.state == "reconnecting":
                self.handshake_s += dt
                if self.handshake_s >= HANDSHAKE_S:
                    self.state = "docked"
        return self.state if self.state != before else None
