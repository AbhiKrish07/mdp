"""Planar desk physics: acceleration-limited drive, collision, pushing and gravity.

Units are metres/seconds. Desk plane is (x, z), origin at desk centre, yaw 0 faces +z.
This is a kinematic approximation: no mass, friction model, torque or stability analysis.
"""
from __future__ import annotations
import math
from dataclasses import dataclass, asdict

DESK_W, DESK_D = 1.2, 0.8
ROBOT_RADIUS = 0.078
EDGE_MARGIN = 0.012          # the robot stops this far before the edge
OBJECT_MARGIN = 0.03         # pushed or placed objects stay this far inside the desk


@dataclass
class DeskObject:
    id: str
    name: str
    kind: str
    shape: str            # box | circle
    x: float
    z: float
    w: float              # box width (x) or circle diameter
    d: float              # box depth (z) or circle diameter
    h: float
    movable: bool
    color: str
    description: str
    document: str = ""
    y: float = 0.0
    vy: float = 0.0
    rot: float = 0.0      # visual yaw while carried

    def to_dict(self):
        return asdict(self)

    def distance_to(self, x: float, z: float) -> float:
        """Distance from a point to this object's footprint (negative inside)."""
        if self.shape == "circle":
            return math.hypot(x - self.x, z - self.z) - self.w / 2
        qx, qz = abs(x - self.x) - self.w / 2, abs(z - self.z) - self.d / 2
        return math.hypot(max(qx, 0), max(qz, 0)) + min(max(qx, qz), 0)


def default_objects() -> list[DeskObject]:
    return [
        DeskObject("laptop", "Laptop", "laptop", "box", -0.02, -0.24, 0.31, 0.21, 0.018, False, "#8d9296",
                   "An open laptop with a code editor on screen."),
        DeskObject("notebook", "Notebook", "notebook", "box", -0.36, 0.10, 0.15, 0.21, 0.012, False, "#e8e2d4",
                   "A ruled notebook with handwritten kinematics notes.",
                   "Arm kinematics - elbow position = shoulder + 28 mm along the shoulder pitch. "
                   "Wrist = elbow + 26 mm along (shoulder + elbow). Check limits before every motion."),
        DeskObject("book", "Textbook", "book", "box", 0.40, -0.14, 0.17, 0.23, 0.042, False, "#46636f",
                   "A robotics textbook showing a block diagram.",
                   "Figure 3.2: Sense -> Plan -> Validate -> Act. Every command passes a safety validator "
                   "before reaching an actuator; sensor feedback closes the loop."),
        DeskObject("mug", "Mug", "mug", "circle", 0.30, 0.17, 0.084, 0.084, 0.095, True, "#b8643c",
                   "A ceramic coffee mug."),
        DeskObject("pen", "Pen", "pen", "box", -0.18, 0.29, 0.09, 0.012, 0.012, True, "#27313a", "A short black pen."),
        DeskObject("cube", "Wooden cube", "cube", "box", 0.11, 0.34, 0.019, 0.019, 0.019, True, "#c9a574",
                   "A small wooden test cube."),
        DeskObject("ball", "Foam ball", "ball", "circle", -0.46, -0.22, 0.021, 0.021, 0.021, True, "#c9793a",
                   "A small foam ball."),
        DeskObject("battery", "AA battery", "battery", "box", 0.30, 0.31, 0.05, 0.0145, 0.0145, True, "#3d6b57", "An AA battery."),
        DeskObject("eraser", "Eraser", "eraser", "box", 0.0, 0.31, 0.018, 0.034, 0.012, True, "#d9d3c7", "A small eraser."),
    ]


@dataclass
class Body:
    x: float = 0.0
    z: float = 0.16
    yaw: float = 0.0       # radians
    v: float = 0.0
    w: float = 0.0
    ax: float = 0.0        # forward acceleration, for the IMU
    y: float = 0.0         # height above desk
    vy: float = 0.0
    impact: float = 0.0
    blocked: str | None = None


def _approach(value, goal, up, down, dt):
    rate = up if abs(goal) > abs(value) and value * goal >= 0 else down
    return value + max(-rate * dt, min(rate * dt, goal - value))


def objects_overlap(a: DeskObject, b: DeskObject) -> bool:
    if a.shape == "circle":
        return b.distance_to(a.x, a.z) < a.w / 2
    if b.shape == "circle":
        return a.distance_to(b.x, b.z) < b.w / 2
    return abs(a.x - b.x) < (a.w + b.w) / 2 and abs(a.z - b.z) < (a.d + b.d) / 2


def inside_desk(x, z, half_w, half_d) -> bool:
    return abs(x) + half_w <= DESK_W / 2 + 1e-9 and abs(z) + half_d <= DESK_D / 2 + 1e-9


def _try_push(obj: DeskObject, dx: float, dz: float, objects) -> bool:
    if not obj.movable:
        return False
    ox, oz = obj.x, obj.z
    obj.x, obj.z = ox + dx, oz + dz
    ok = inside_desk(obj.x, obj.z, obj.w / 2 + OBJECT_MARGIN, obj.d / 2 + OBJECT_MARGIN) and not any(
        o is not obj and objects_overlap(obj, o) for o in objects)
    if not ok:
        obj.x, obj.z = ox, oz
    return ok


def step_body(body: Body, linear: float, angular: float, cfg: dict, objects, dt: float) -> str | None:
    """Advance the base one tick. linear/angular are -1..1. Returns a new collision name, if any."""
    previous = body.blocked
    prev_v = body.v
    if body.y > 0 or body.vy != 0:                      # airborne: gravity only
        body.vy -= cfg["gravity"] * dt
        body.y += body.vy * dt
        body.v = body.w = 0.0
        if body.y <= 0:
            body.impact, body.y, body.vy = -body.vy, 0.0, 0.0
        body.ax = 0.0
        return None
    body.impact *= 0.9
    body.v = _approach(body.v, linear * cfg["max_speed"], cfg["acceleration"], cfg["deceleration"], dt)
    body.w = _approach(body.w, angular * math.radians(cfg["turn_speed"]), 8.0, 12.0, dt)
    body.yaw = (body.yaw + body.w * dt + math.pi) % (2 * math.pi) - math.pi
    body.blocked = None
    if abs(body.v) > 1e-6:
        dx, dz = math.sin(body.yaw) * body.v * dt, math.cos(body.yaw) * body.v * dt
        nx, nz = body.x + dx, body.z + dz
        limit = ROBOT_RADIUS + EDGE_MARGIN
        outward = abs(nx) > abs(body.x) + 1e-9 or abs(nz) > abs(body.z) + 1e-9
        if not inside_desk(nx, nz, limit, limit) and (outward or not inside_desk(nx, nz, ROBOT_RADIUS, ROBOT_RADIUS)):
            body.blocked = "desk boundary"
        elif cfg["collisions"]:
            for obj in objects:
                gap = obj.distance_to(nx, nz)
                if gap < ROBOT_RADIUS and gap < obj.distance_to(body.x, body.z):
                    if not cfg.get("push_objects") or not _try_push(obj, dx * 1.05, dz * 1.05, objects) or obj.distance_to(nx, nz) < ROBOT_RADIUS - 0.002:
                        body.blocked = obj.name
                        break
        if body.blocked:
            body.v = 0.0
        else:
            body.x, body.z = nx, nz
    elif previous and linear != 0:
        body.blocked = previous
    body.ax = (body.v - prev_v) / dt
    return body.blocked if body.blocked and body.blocked != previous else None


def step_objects(objects, gravity: float, dt: float):
    for o in objects:
        if o.y > 0 or o.vy:
            o.vy -= gravity * dt
            o.y = max(0.0, o.y + o.vy * dt)
            if o.y == 0:
                o.vy = 0.0


def ray_to_edge(x: float, z: float, heading: float) -> float:
    """Distance from the robot hull to the desk edge along a heading."""
    dx, dz = math.sin(heading), math.cos(heading)
    hits = []
    if abs(dx) > 1e-9:
        hits.append((math.copysign(DESK_W / 2, dx) - x) / dx)
    if abs(dz) > 1e-9:
        hits.append((math.copysign(DESK_D / 2, dz) - z) / dz)
    return max(0.0, min(hits) - ROBOT_RADIUS)


def ray_to_objects(x, z, heading, objects, max_range: float) -> tuple[float, str | None]:
    """March a thin proximity beam; returns (distance from hull, object id)."""
    dx, dz = math.sin(heading), math.cos(heading)
    t = ROBOT_RADIUS
    while t <= ROBOT_RADIUS + max_range:
        px, pz = x + dx * t, z + dz * t
        best = min(((o.distance_to(px, pz), o.id) for o in objects), default=(9.0, None))
        if best[0] <= 0.004:
            return t - ROBOT_RADIUS, best[1]
        t += max(0.004, best[0])
    return max_range, None
