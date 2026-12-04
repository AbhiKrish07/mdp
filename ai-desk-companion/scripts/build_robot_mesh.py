"""Convert the CAD R1 part meshes into one indexed binary grouped by kinematic link.

Source of truth: ../AI_Desk_Companion_CAD_and_Motion_R1 (read-only).
Output: data/robot-mesh/{robot.json,robot.bin}. Vertices stay in CAD millimetres,
neutral pose. CAD names sides from the viewer; the simulator uses the robot's own
left/right, so CAD "R_" arm parts become the simulator's left arm (+X).
"""
import json
import re
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CAD = ROOT.parent / "AI_Desk_Companion_CAD_and_Motion_R1"
OUT = ROOT / "data" / "robot-mesh"

def pack_parts():
    text = (CAD / "components_manifest.js").read_text()
    manifest = json.loads(text[text.index("["):text.rindex("]") + 1])
    blob = (CAD / "components_pack.bin").read_bytes()
    for part in manifest:
        if part["module"] == "arms":
            continue  # superseded by the articulated R1 arm meshes
        n = part["byteLength"] // 4
        v = struct.unpack_from("<%df" % n, blob, part["byteOffset"])
        t = (part["tx"], part["ty"], part["tz"])
        verts = [(v[i] + t[0], v[i+1] + t[1], v[i+2] + t[2]) for i in range(0, n, 3)]
        yield part["name"], link_for_static(part["name"], part["module"]), part["color"], verts

def link_for_static(name, module):
    if module == "head":
        internal = ("Pi5", "Battery", "Speaker", "Microphone", "Contact")
        return "head_internal" if any(k in name for k in internal) else "head"
    if module == "body":
        internal = ("ESP32", "Battery", "Pogo", "Contact", "Key")
        return "torso_internal" if any(k in name for k in internal) else "torso"
    side = "left" if (name.endswith("_R")) else "right"
    return f"{side}_{'leg' if module == 'legs' else 'foot'}"

def read_stl(path):
    data = path.read_bytes()
    if data[:5] == b"solid" and b"facet" in data[:400]:
        nums = re.findall(r"vertex\s+(\S+)\s+(\S+)\s+(\S+)", data.decode())
        return [tuple(float(c) for c in m) for m in nums]
    count = struct.unpack_from("<I", data, 80)[0]
    verts = []
    for i in range(count):
        f = struct.unpack_from("<9f", data, 84 + i * 50 + 12)
        verts += [f[0:3], f[3:6], f[6:9]]
    return verts

def scad_offsets():
    """Assembly placement of each exported (locally centred) part, from the CAD SCAD file."""
    text = (CAD / "motion_revision_R1" / "assembly_Neutral_Open.scad").read_text()
    pat = r'translate\(\[([-\d.]+),([-\d.]+),([-\d.]+)\]\)[^\n]*?import\("([^"]+)"\)'
    return {Path(f).stem: (float(x), float(y), float(z)) for x, y, z, f in re.findall(pat, text)}

def arm_parts():
    offsets = scad_offsets()
    for path in sorted((CAD / "motion_revision_R1" / "parts_Neutral_Open").glob("*.stl")):
        cad_side, rest = path.stem[0], path.stem.split("_Neutral_Open_")[1]
        side = "left" if cad_side == "R" else "right"
        if rest.startswith(("Shoulder_Pod", "Shoulder_Ring", "Shoulder_Servo")):
            link = "shoulder"
        elif rest.startswith(("Shoulder_Pivot", "Upper_Arm", "Elbow_Servo")):
            link = "upper_arm"
        elif rest.startswith("Inner_L_"):
            link = "jaw_a"
        elif rest.startswith("Inner_R_"):
            link = "jaw_b"
        elif rest.startswith("Palm"):
            link = "gripper"
        else:
            link = "forearm"
        if "Soft_Tip" in rest: color = "#17181a"
        elif "Ring" in rest: color = "#c9793a"
        elif "Servo" in rest or "Pivot" in rest or "Joint" in rest or "Hinge" in rest: color = "#33383d"
        else: color = "#b9bdbd"
        t = offsets[path.stem]
        yield path.stem, f"{side}_{link}", color, [(x + t[0], y + t[1], z + t[2]) for x, y, z in read_stl(path)]

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    blob, parts = bytearray(), []
    for name, link, color, verts in [*pack_parts(), *arm_parts()]:
        index, uniq, ids = {}, [], []
        for v in verts:
            key = (round(v[0], 3), round(v[1], 3), round(v[2], 3))
            if key not in index:
                index[key] = len(uniq); uniq.append(key)
            ids.append(index[key])
        color = "#c9793a" if color.lower() == "#00c6d1" else color
        entry = {"name": name, "link": link, "color": color, "vertexOffset": len(blob),
                 "vertexCount": len(uniq)}
        blob += struct.pack("<%df" % (len(uniq) * 3), *[c for v in uniq for c in v])
        entry["indexOffset"], entry["indexCount"] = len(blob), len(ids)
        blob += struct.pack("<%dI" % len(ids), *ids)
        xs = list(zip(*uniq, strict=False))
        entry["bbox"] = [[min(a), max(a)] for a in xs]
        parts.append(entry)
    (OUT / "robot.bin").write_bytes(blob)
    (OUT / "robot.json").write_text(json.dumps({"units": "mm", "pose": "Neutral_Open", "parts": parts}))
    print(len(parts), "parts,", len(blob) // 1024, "KiB")
    for link in sorted({p["link"] for p in parts}):
        ps = [p for p in parts if p["link"] == link]
        bb = [[round(min(p["bbox"][i][0] for p in ps)), round(max(p["bbox"][i][1] for p in ps))] for i in range(3)]
        print(link, len(ps), bb)

if __name__ == "__main__":
    main()
