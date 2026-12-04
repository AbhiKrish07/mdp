"""Servo calibration loaded from config/calibration.json. It can only narrow CAD travel."""
from __future__ import annotations
import json
import math
from pathlib import Path

from .model import JOINT_SPECS, NEUTRAL

DEFAULT_PATH = Path(__file__).resolve().parents[2] / "config" / "calibration.json"


class CalibrationError(ValueError):
    pass


def load(path: Path | str = DEFAULT_PATH) -> dict:
    result = {n: {"offset_deg": 0.0, "min": lo, "max": hi} for n, (lo, hi, _) in JOINT_SPECS.items()}
    path = Path(path)
    if not path.exists():
        return result
    try:
        data = json.loads(path.read_text()).get("joints", {})
        for name, entry in data.items():
            if name not in result:
                raise CalibrationError(f"unknown joint '{name}'")
            unknown = set(entry) - {"offset_deg", "min", "max"}
            if unknown:
                raise CalibrationError(f"{name}: unknown keys {sorted(unknown)}")
            values = {k: float(v) for k, v in entry.items()}
            if not all(math.isfinite(v) for v in values.values()) or abs(values.get("offset_deg", 0)) > 15:
                raise CalibrationError(f"{name}: offset must be within ±15 degrees")
            cur = result[name]
            lo = max(cur["min"], values.get("min", cur["min"]))
            hi = min(cur["max"], values.get("max", cur["max"]))
            if not lo <= NEUTRAL[name] <= hi:
                raise CalibrationError(f"{name}: limits must include the neutral angle {NEUTRAL[name]}")
            result[name] = {"offset_deg": values.get("offset_deg", 0.0), "min": lo, "max": hi}
    except CalibrationError:
        raise
    except (ValueError, TypeError, AttributeError) as exc:
        raise CalibrationError(f"invalid calibration file: {exc}") from exc
    return result
