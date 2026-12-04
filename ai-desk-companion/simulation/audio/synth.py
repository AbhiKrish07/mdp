"""Simulated microphone signal. No real audio ever reaches this module."""
from __future__ import annotations
import math

SIGNALS = ("silence", "tone", "noise", "speech")


def frame(audio: dict, t: float, rng, samples: int = 96) -> dict:
    signal = "speech" if audio["utterance_left"] > 0 else audio["signal"]
    wave = []
    for i in range(samples):
        s = t + i / 4000.0
        v = rng.gauss(0, 0.004 + 0.12 * audio["noise"])
        if signal == "tone":
            v += 0.35 * math.sin(2 * math.pi * audio["tone_hz"] * s)
        elif signal == "noise":
            v += rng.gauss(0, 0.12)
        elif signal == "speech":
            envelope = 0.35 + 0.65 * abs(math.sin(2 * math.pi * 2.7 * s) * math.sin(2 * math.pi * 0.9 * s + 1))
            v += envelope * (0.28 * math.sin(2 * math.pi * 170 * s) + 0.14 * math.sin(2 * math.pi * 720 * s)
                             + rng.gauss(0, 0.03))
        wave.append(max(-1.0, min(1.0, v * audio["gain"])))
    rms = math.sqrt(sum(v * v for v in wave) / samples)
    db = 20 * math.log10(max(rms, 1e-5))
    threshold = -12 - 36 * audio["sensitivity"]          # more sensitive = lower threshold
    return {"waveform": [round(v, 3) for v in wave], "level": round(min(1.0, rms * 3), 3),
            "db": round(db, 1), "threshold_db": round(threshold, 1),
            "voice": signal == "speech" and db > threshold, "signal": signal}
