"""Pick-up / put-down state machine, mixed into the Engine. Every motion still obeys joint limits,
desk boundaries and the emergency stop."""
from __future__ import annotations
import math

from ..physics import world
from ..robot import manipulation as man
from ..robot import model

STAGE_TIMEOUT_S = 12.0


def _wrap(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


class Manipulation:
    def obstacles(self):
        held = self.holding["id"] if self.holding else None
        return [o for o in self.objects if o.id != held]

    def _require_extended(self):
        self._require_motion()
        if not self.config["extended_mobility"]:
            raise self.error("grasping needs extended mobility (simulation only): the R1 hardware cannot reach the desk",
                             "mobility_disabled")

    def _plan(self, x, z, o, height_mm, obstacles):
        """Choose hand, heading and path to reach desk point (x, z)."""
        elongated = abs(o.w - o.d) > 0.004
        if elongated:
            yaws = [math.pi / 2, -math.pi / 2] if o.w > o.d else [0.0, math.pi]
        else:
            yaws = [k * math.pi / 8 - math.pi for k in range(16)]
        best = None
        for side in ("left", "right"):
            if self.joints[f"{side}_shoulder"].fault or self.joints[f"{side}_elbow"].fault or self.joints[f"{side}_gripper"].fault:
                continue
            cfg = self.config["travel_scale"]
            ik = man.solve(height_mm, self.joints[f"{side}_shoulder"].limits(cfg), self.joints[f"{side}_elbow"].limits(cfg))
            if not ik:
                continue
            for yaw in yaws:
                goal = man.stand_pose(x, z, yaw, side, ik["forward"] / 1000)
                others = [p for p in obstacles if p.id != o.id or p.distance_to(*goal) >= world.ROBOT_RADIUS + 0.003]
                path = man.plan_path((self.body.x, self.body.z), goal, others)
                if not path:
                    continue
                points = [(self.body.x, self.body.z), *path]
                length = sum(math.dist(a, b) for a, b in zip(points, points[1:], strict=False))
                score = length + abs(_wrap(yaw - self.body.yaw)) * 0.03
                if best is None or score < best["score"]:
                    best = {"score": score, "side": side, "yaw": yaw, "path": path, "ik": ik}
        if not best:
            raise self.error("there is no clear path to stand there; drive into open space or press Reset position", "unreachable")
        return best

    def cmd_grab(self, object_id, source="user"):
        self._require_extended()
        o = self.object(object_id)
        if self.body.y > 0:
            raise self.error("wait until the robot has landed", "unreachable")
        if self.holding:
            raise self.error(f"already holding the {self.object(self.holding['id']).name.lower()}; put it down first", "hand_full")
        if not man.graspable(o):
            raise self.error(f"the {o.name.lower()} does not fit: the gripper opens to only {model.GAP_OPEN} mm", "too_big")
        if o.y > 0.001:
            raise self.error("wait until the object has landed", "unreachable")
        plan = self._plan(o.x, o.z, o, o.h * 500, self.objects)
        self._cancel_gesture()
        self.task = {"action": "grab", "object": o.id, "stage": "walk", "t": 0.0, **plan}
        self.log("manipulation", f"Going to pick up the {o.name.lower()} with the {plan['side']} hand", source=source)
        return f"Picking up the {o.name.lower()}."

    def cmd_place(self, x=None, z=None, source="user"):
        self._require_extended()
        if not self.holding:
            raise self.error("nothing is being held", "empty_hand")
        o = self.object(self.holding["id"])
        side = self.holding["side"]
        if x is None or z is None:
            lateral = man.SHOULDER_LAT / 1000 * (1 if side == "left" else -1)
            candidates = [man.to_world(self.body.x, self.body.z, self.body.yaw, lateral, 0.1)]
            candidates += [(i * 0.08, j * 0.07) for i in range(-6, 7) for j in range(-4, 5)]
            candidates[1:] = sorted(candidates[1:], key=lambda p: math.dist(p, (self.body.x, self.body.z)))
        else:
            candidates = [(float(x), float(z))]
        others = self.obstacles()
        for cx, cz in candidates:
            probe = world.DeskObject(**{**o.to_dict(), "x": cx, "z": cz})
            if not world.inside_desk(cx, cz, probe.w / 2 + 0.03, probe.d / 2 + 0.03) or any(
                    world.objects_overlap(probe, p) for p in others):
                continue
            try:
                plan = self._plan(cx, cz, probe, probe.h * 500 + 1.5, others)
            except ValueError:
                continue
            self._cancel_gesture()
            self.task = {"action": "place", "object": o.id, "stage": "walk", "t": 0.0, "x": cx, "z": cz, **plan, "side": plan["side"]}
            if plan["side"] != side:          # the object stays in the hand that holds it
                continue
            self.log("manipulation", f"Putting the {o.name.lower()} down", source=source)
            return f"Putting the {o.name.lower()} down."
        self.task = None
        raise self.error("no safe free spot to put it down (it must stay 3 cm inside the desk)", "no_space")

    def _abort(self, reason):
        self.task = None
        self.posture_goal = (0.0, 0.0)
        self.body.v = self.body.w = 0.0
        self.log("manipulation", f"Task stopped: {reason}", "warning")

    def _walk(self, dt) -> bool:
        """Follow the planned path exactly; returns True once at the final position and heading."""
        t, b = self.task, self.body
        if t["path"]:
            wx, wz = t["path"][0]
            dist = math.hypot(wx - b.x, wz - b.z)
            if dist < 1e-4:
                t["path"] = t["path"][1:]
                t["t"] = 0.0
                return False
            err = _wrap(math.atan2(wx - b.x, wz - b.z) - b.yaw)
            if abs(err) > 0.01:
                self._turn(err, dt)
                return False
            b.yaw = _wrap(b.yaw + err)
            speed = min(self.config["max_speed"] * 0.7, math.sqrt(2 * 0.25 * dist) + 0.004)
            move = min(speed * dt, dist)
            nx, nz = b.x + math.sin(b.yaw) * move, b.z + math.cos(b.yaw) * move
            hit = next((o for o in self.obstacles() if o.id != t["object"]
                        and o.distance_to(nx, nz) < world.ROBOT_RADIUS - 0.001 and o.distance_to(nx, nz) < o.distance_to(b.x, b.z)), None)
            if hit:
                self._abort(f"{hit.name} is in the way")
                return False
            b.x, b.z, b.v, b.w = nx, nz, move / dt, 0.0
            t["t"] = 0.0
            return False
        err = _wrap(t["yaw"] - b.yaw)
        b.v = 0.0
        if abs(err) > 0.002:
            self._turn(err, dt)
            return False
        b.yaw, b.w = _wrap(t["yaw"]), 0.0
        return True

    def _turn(self, err, dt):
        rate = min(math.radians(self.config["turn_speed"]), math.sqrt(2 * 5 * abs(err)) + 0.05)
        step = math.copysign(min(rate * dt, abs(err)), err)
        self.body.yaw = _wrap(self.body.yaw + step)
        self.body.v, self.body.w = 0.0, step / dt
        self.task["t"] = 0.0

    def _arm(self, side, shoulder, elbow, gripper=None):
        targets = {f"{side}_shoulder": shoulder, f"{side}_elbow": elbow}
        if gripper is not None:
            targets[f"{side}_gripper"] = gripper
        for n, a in targets.items():
            self._send_joint(n, a, "task")

    def _posture_ready(self, side):
        return (abs(self.crouch - self.posture_goal[0]) < 0.05 and abs(self.lean - self.posture_goal[1]) < 0.05
                and all(self.joints[f"{side}_{p}"].settled for p in ("shoulder", "elbow", "gripper")))

    def _step_task(self, dt):
        t = self.task
        t["t"] += dt
        if t["t"] > STAGE_TIMEOUT_S:
            return self._abort("a joint did not reach its target")
        o, side, ik = self.object(t["object"]), t["side"], t["ik"]
        neutral = model.NEUTRAL
        if t["stage"] == "walk":
            if self._walk(dt):
                grip = model.JAW_OPEN_DEG if t["action"] == "grab" else None
                # Open and raise the hand first so it comes down onto the object from above.
                self._arm(side, max(ik["shoulder"], 10.0) if ik["shoulder"] < 10 else ik["shoulder"], ik["elbow"], grip)
                self.posture_goal = (ik["crouch"], ik["lean"])
                t.update(stage="reach", t=0.0)
        elif t["stage"] == "reach":
            if self._posture_ready(side):
                self._arm(side, ik["shoulder"], ik["elbow"])
                t.update(stage="lower", t=0.0)
        elif t["stage"] == "lower":
            if self._posture_ready(side):
                grip = max(0.0, man.jaw_angle_for(man.grasp_width_mm(o)) - 0.5) if t["action"] == "grab" else model.JAW_OPEN_DEG
                self._send_joint(f"{side}_gripper", grip, "task")
                t.update(stage="grip", t=0.0)
        elif t["stage"] == "grip":
            if self._posture_ready(side) and t["t"] > 0.25:
                if t["action"] == "place" and not self.holding:
                    return self._abort("the object slipped out early")
                if t["action"] == "grab":
                    px, pz = self._hand(side)[:2]
                    if math.hypot(px - o.x, pz - o.z) > 0.012:
                        return self._abort("the hand missed the object")
                    self.holding = {"id": o.id, "side": side, "rel_yaw": o.rot - self.body.yaw,
                                    "grip": self.joints[f"{side}_gripper"].current}
                    self.log("manipulation", f"Holding the {o.name.lower()}")
                else:
                    self._release(t["x"], t["z"])
                self.posture_goal = (0.0, 0.0)
                grip = self.joints[f"{side}_gripper"].target
                self._arm(side, 5.0 if t["action"] == "grab" else neutral[f"{side}_shoulder"],
                          20.0 if t["action"] == "grab" else neutral[f"{side}_elbow"], grip)
                t.update(stage="rise", t=0.0)
        elif t["stage"] == "rise" and self._posture_ready(side):
            self.log("manipulation", "Pick-up complete" if t["action"] == "grab" else "Object placed")
            self.task = None

    def _hand(self, side) -> tuple[float, float, float]:
        f, h = man.grasp_point(self.crouch, self.lean, self.joints[f"{side}_shoulder"].current, self.joints[f"{side}_elbow"].current)
        lateral = man.SHOULDER_LAT / 1000 * (1 if side == "left" else -1)
        x, z = man.to_world(self.body.x, self.body.z, self.body.yaw, lateral, f / 1000)
        return x, z, h / 1000 + self.body.y

    def _release(self, x=None, z=None):
        """Let go. The object always ends up on the desk, never beyond its edge."""
        h = self.holding
        o = self.object(h["id"])
        if x is not None:
            o.x, o.z = x, z
        if round(o.rot / (math.pi / 2)) % 2:
            o.w, o.d = o.d, o.w
        o.rot = 0.0
        o.x = max(-world.DESK_W / 2 + o.w / 2, min(world.DESK_W / 2 - o.w / 2, o.x))
        o.z = max(-world.DESK_D / 2 + o.d / 2, min(world.DESK_D / 2 - o.d / 2, o.z))
        o.vy = 0.0
        self.holding = None

    def _step_posture(self, dt):
        for attr, goal, rate in (("crouch", self.posture_goal[0], 70.0), ("lean", self.posture_goal[1], 55.0)):
            cur = getattr(self, attr)
            setattr(self, attr, cur + max(-rate * dt, min(rate * dt, goal - cur)))
        if not self.holding:
            return
        h = self.holding
        o = self.object(h["id"])
        deliberate = self.task and self.task["action"] == "place" and self.task["stage"] == "grip"
        if not deliberate and self.joints[f"{h['side']}_gripper"].current > h["grip"] + 4:
            self.log("manipulation", f"Dropped the {o.name.lower()}", "warning")
            self._release()
            return
        o.x, o.z, height = self._hand(h["side"])
        o.y = max(0.0, height - o.h / 2)
        o.rot = h["rel_yaw"] + self.body.yaw
