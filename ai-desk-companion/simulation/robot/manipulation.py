"""Grasp kinematics and desk path planning for the simulator's extended-mobility mode.

SIMULATION ONLY: the physical R1 design has fixed legs. Knees, hip lean and therefore reaching the desk
surface do not exist in hardware. Distances in this module are millimetres for the arm and metres for the desk."""
from __future__ import annotations
import heapq
import math

from ..physics import world
from .model import FOREARM_LEN, GAP_CLOSED, GAP_OPEN, JAW_OPEN_DEG, UPPER_LEN

HIP_HEIGHT = 117.0
SHOULDER_FWD, SHOULDER_UP = 20.0, 30.0       # shoulder relative to the hip, upright
SHOULDER_LAT = 37.0
GRASP_FWD = 21.0                             # grasp centre ahead of the wrist; the hand stays level
MAX_CROUCH, MAX_LEAN = 85.0, 55.0
CELL = 0.02


def grasp_width_mm(o) -> float:
    return min(o.w, o.d) * 1000


def graspable(o) -> bool:
    return o.movable and grasp_width_mm(o) <= GAP_OPEN - 0.5


def jaw_angle_for(width_mm: float) -> float:
    return max(0.0, min(JAW_OPEN_DEG, (width_mm - GAP_CLOSED) / (GAP_OPEN - GAP_CLOSED) * JAW_OPEN_DEG))


def shoulder_point(crouch: float, lean: float) -> tuple[float, float]:
    r = math.radians(lean)
    return (SHOULDER_FWD * math.cos(r) + SHOULDER_UP * math.sin(r),
            HIP_HEIGHT - crouch - SHOULDER_FWD * math.sin(r) + SHOULDER_UP * math.cos(r))


def grasp_point(crouch: float, lean: float, shoulder: float, elbow: float) -> tuple[float, float]:
    """(forward, height) of the point between the jaws, in robot-frame millimetres."""
    f, h = shoulder_point(crouch, lean)
    p1, p2 = math.radians(shoulder - lean), math.radians(shoulder + elbow - lean)
    return (f + UPPER_LEN * math.cos(p1) + FOREARM_LEN * math.cos(p2) + GRASP_FWD,
            h + UPPER_LEN * math.sin(p1) + FOREARM_LEN * math.sin(p2))


def solve(height_mm: float, sh_limits, el_limits) -> dict | None:
    """Posture and joint angles that put the grasp point at height_mm, using the least body movement."""
    best = None
    for forward in (100.0, 96.0, 104.0, 92.0, 108.0):
        for ci in range(0, 35):
            crouch = ci * MAX_CROUCH / 34
            for li in range(0, 23):
                lean = li * MAX_LEAN / 22
                sf, sh = shoulder_point(crouch, lean)
                dx, dy = forward - GRASP_FWD - sf, height_mm - sh
                r = math.hypot(dx, dy)
                if not abs(UPPER_LEN - FOREARM_LEN) < r <= UPPER_LEN + FOREARM_LEN:
                    continue
                bend = math.acos(max(-1, min(1, (r * r + UPPER_LEN ** 2 - FOREARM_LEN ** 2) / (2 * r * UPPER_LEN))))
                for p1 in (math.atan2(dy, dx) + bend, math.atan2(dy, dx) - bend):
                    p2 = math.atan2(dy - UPPER_LEN * math.sin(p1), dx - UPPER_LEN * math.cos(p1))
                    shoulder = math.degrees(p1) + lean
                    elbow = math.degrees(p2 - p1)
                    elbow_height = sh + UPPER_LEN * math.sin(p1)
                    if not (sh_limits[0] <= shoulder <= sh_limits[1] and el_limits[0] <= elbow <= el_limits[1]) or elbow_height < 8:
                        continue
                    score = crouch + lean * 0.8 + abs(forward - 100)
                    if best is None or score < best["score"]:
                        best = {"score": score, "forward": forward, "crouch": round(crouch, 2), "lean": round(lean, 2),
                                "shoulder": round(shoulder, 3), "elbow": round(elbow, 3)}
    return best


def to_world(body_x, body_z, yaw, lateral, forward) -> tuple[float, float]:
    return (body_x + lateral * math.cos(yaw) + forward * math.sin(yaw),
            body_z - lateral * math.sin(yaw) + forward * math.cos(yaw))


def stand_pose(x, z, yaw, side, forward_m) -> tuple[float, float]:
    """Where the body centre must be so the given hand's grasp point lands on (x, z)."""
    lateral = SHOULDER_LAT / 1000 * (1 if side == "left" else -1)
    dx, dz = to_world(0, 0, yaw, lateral, forward_m)
    return x - dx, z - dz


def free(x, z, objects, margin=0.003) -> bool:
    r = world.ROBOT_RADIUS
    if not world.inside_desk(x, z, r + world.EDGE_MARGIN, r + world.EDGE_MARGIN):
        return False
    return all(o.distance_to(x, z) >= r + margin for o in objects)


def clear_line(a, b, objects, ok=None) -> bool:
    ok = ok or (lambda x, z: free(x, z, objects))
    n = max(1, int(math.hypot(b[0] - a[0], b[1] - a[1]) / 0.008))
    return all(ok(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n + 1))


def plan_path(start, goal, objects) -> list[tuple[float, float]] | None:
    """A* over a 2 cm desk grid, then line-of-sight smoothing. Deterministic.

    If the robot starts inside a safety margin (after bumping into something or stopping at the edge) it may
    leave through that margin, but never gets meaningfully nearer to anything than it already is."""
    if not free(*goal, objects):
        return None
    r = world.ROBOT_RADIUS
    inside_margin = not free(*start, objects)

    def room(x, z):
        return min(world.DESK_W / 2 - abs(x), world.DESK_D / 2 - abs(z))

    edge_floor = min(r + world.EDGE_MARGIN, room(*start)) - 0.002
    floors = [(o, min(r, o.distance_to(*start)) - 0.0008) for o in objects]

    def ok(x, z):
        if free(x, z, objects):
            return True
        return (inside_margin and math.hypot(x - start[0], z - start[1]) < 0.22 and room(x, z) >= max(r, edge_floor)
                and all(o.distance_to(x, z) >= floor for o, floor in floors))

    if clear_line(start, goal, objects, ok):
        return [goal]

    def key(p):
        return (round(p[0] / CELL), round(p[1] / CELL))

    def point(k):
        return (k[0] * CELL, k[1] * CELL)

    s, g = key(start), key(goal)
    queue, came, cost = [(0.0, s)], {s: None}, {s: 0.0}
    while queue:
        _, cur = heapq.heappop(queue)
        if abs(cur[0] - g[0]) <= 1 and abs(cur[1] - g[1]) <= 1 and clear_line(point(cur), goal, objects, ok):
            path = [goal]
            while cur is not None and cur != s:
                path.append(point(cur))
                cur = came[cur]
            path.reverse()
            smooth, here, i = [], start, 0
            while i < len(path):
                j = next((j for j in range(len(path) - 1, i, -1) if clear_line(here, path[j], objects, ok)), i)
                smooth.append(path[j])
                here, i = path[j], j + 1
            return smooth
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                nxt = (cur[0] + dx, cur[1] + dz)
                if (dx or dz) and ok(*point(nxt)):
                    c = cost[cur] + math.hypot(dx, dz)
                    if c < cost.get(nxt, 1e9):
                        cost[nxt], came[nxt] = c, cur
                        heapq.heappush(queue, (c + math.hypot(nxt[0] - g[0], nxt[1] - g[1]), nxt))
    return None
