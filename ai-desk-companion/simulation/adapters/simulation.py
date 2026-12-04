from __future__ import annotations

from ..robot.model import JAW_OPEN_DEG
from .base import INTENTS


class SimulationAdapter:
    name = "simulation"

    def __init__(self, execute, engine_ref):
        self._execute, self._engine = execute, engine_ref

    def send_intent(self, command_id, intent, issued_at=None, ttl_ms=1000):
        self._execute("intent", {"command_id": command_id, "intent": intent, "issued_at": issued_at, "ttl_ms": ttl_ms})
        return {"id": command_id, "intent": intent, "accepted": True}

    def heartbeat(self):
        pass                                   # the engine generates the virtual heartbeat

    def stop(self):
        self._execute("stop", {})

    def estop(self):
        self._execute("estop", {})

    def status(self):
        e = self._engine()
        return {"adapter": self.name, "simulated": True, "link": e.link.state, "estop": e.estop,
                "intents": list(INTENTS), "gripper_open_deg": JAW_OPEN_DEG}
