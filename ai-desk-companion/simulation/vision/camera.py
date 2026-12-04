"""Synthetic camera: results are derived from the virtual scene, not from image recognition."""
from __future__ import annotations
import math

MODES = ("identify", "read_document", "explain_diagram", "describe_scene")
CAMERA_HEIGHT_M = 0.25


def visible_objects(x, z, heading, fov_deg, objects, max_range=1.1) -> list[dict]:
    seen = []
    for o in objects:
        dx, dz = o.x - x, o.z - z
        dist = math.hypot(dx, dz)
        bearing = (math.atan2(dx, dz) - heading + math.pi) % (2 * math.pi) - math.pi
        margin = math.atan2(max(o.w, o.d) / 2, max(dist, 0.01))
        if dist <= max_range and abs(bearing) <= math.radians(fov_deg) / 2 + margin:
            seen.append({"id": o.id, "name": o.name, "distance_cm": round(dist * 100, 1),
                         "bearing_deg": round(math.degrees(bearing), 1)})
    return sorted(seen, key=lambda s: s["distance_cm"])


def image_quality(cam: dict) -> float:
    penalty = abs(cam["exposure"]) * 0.18 + abs(cam["brightness"] - 1) * 0.4 + abs(cam["contrast"] - 1) * 0.3
    return max(0.05, min(1.0, 1.0 - penalty))


def analyse(mode, cam, seen, objects, target_id=None) -> dict:
    by_id = {o.id: o for o in objects}
    if target_id:
        seen = [s for s in seen if s["id"] == target_id]
        if not seen:
            return {"ok": False, "summary": "The selected object is not in the camera's field of view. Turn toward it.",
                    "detections": []}
    quality = image_quality(cam)
    detections = [{**s, "confidence": round(max(0.05, quality * (1 - s["distance_cm"] / 260)), 2)} for s in seen]
    if quality < 0.35:
        return {"ok": False, "summary": "Image too poorly exposed to analyse. Adjust exposure, brightness or contrast.",
                "detections": detections}
    if mode == "describe_scene":
        summary = ("I can see " + ", ".join(f"{d['name'].lower()} at {d['distance_cm']:.0f} cm" for d in detections) + "."
                   if detections else "Nothing from the virtual desk is in view.")
    elif mode == "identify":
        summary = (f"{detections[0]['name']}: {by_id[detections[0]['id']].description}"
                   if detections else "No object in view to identify.")
    else:
        wanted = ("notebook",) if mode == "read_document" else ("book",)
        doc = next((d for d in detections if d["id"] in wanted), None) or next(
            (d for d in detections if by_id[d["id"]].document), None)
        if not doc:
            return {"ok": False, "summary": "No readable document in view. Face the notebook or textbook.",
                    "detections": detections}
        text = by_id[doc["id"]].document
        summary = (f"Text from the {doc['name'].lower()}: {text}" if mode == "read_document"
                   else f"Diagram on the {doc['name'].lower()}: {text}")
    return {"ok": True, "summary": summary, "detections": detections}
