"""One contract for the virtual robot and the physical body. Only named intents cross it."""
from __future__ import annotations
from typing import Protocol

# intent -> (gesture name | None, {joint: "open" | "closed"})
INTENTS: dict[str, tuple[str | None, dict]] = {
    "NEUTRAL": ("neutral", {}), "WAVE_LEFT": ("wave_left", {}), "WAVE_RIGHT": ("wave_right", {}),
    "WAVE_BOTH": ("wave_both", {}), "POINT_LEFT": ("point_left", {}), "POINT_RIGHT": ("point_right", {}),
    "POINT_BOTH": ("point", {}), "REACH": ("reach", {}), "NUDGE": ("nudge", {}),
    "OPEN_LEFT_GRIPPER": (None, {"left_gripper": "open"}), "CLOSE_LEFT_GRIPPER": (None, {"left_gripper": "closed"}),
    "OPEN_RIGHT_GRIPPER": (None, {"right_gripper": "open"}), "CLOSE_RIGHT_GRIPPER": (None, {"right_gripper": "closed"}),
    "STOP": (None, {}),
}


class RobotAdapter(Protocol):
    name: str

    def send_intent(self, command_id: str, intent: str, issued_at: float | None, ttl_ms: int) -> dict: ...
    def heartbeat(self) -> None: ...
    def stop(self) -> None: ...
    def estop(self) -> None: ...
    def status(self) -> dict: ...
