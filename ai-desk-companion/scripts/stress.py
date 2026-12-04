"""Randomised soak test: hammer the engine with commands and report crashes or stuck states.

    .venv/bin/python scripts/stress.py [runs]
"""
import math
import random
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from simulation.engine.engine import CommandError, Engine  # noqa: E402
from simulation.physics import world  # noqa: E402
from simulation.robot import model  # noqa: E402

SMALL = ["cube", "ball", "pen", "battery", "eraser"]


def drive(e, linear, angular, steps):
    for i in range(steps):
        if i % 10 == 0:
            e.execute("drive", {"linear": linear, "angular": angular})
        e.step()


def random_action(e, rng):
    kind = rng.choice(["drive"] * 4 + ["grab", "grab", "interrupt", "interrupt", "interrupt", "place", "gesture", "stop", "estop", "link", "dock", "joint", "reset_pos", "drop"])
    if kind == "drive":
        drive(e, rng.choice([-1, 1, 1]), rng.uniform(-1, 1), rng.randrange(10, 200))
    elif kind == "grab":
        e.execute("grab", {"object_id": rng.choice(SMALL)})
    elif kind == "interrupt":
        e.execute("grab", {"object_id": rng.choice(SMALL)}) if not e.holding else e.execute("place", {})
        e.step(rng.randrange(1, 500))
        how = rng.choice(["stop", "gesture", "drive", "link", "estop", "drop", "none"])
        if how == "stop":
            e.execute("stop")
        elif how == "gesture":
            e.execute("gesture", {"name": "wave_both"})
        elif how == "drive":
            drive(e, 1, 0, 30)
        elif how == "link":
            e.execute("link", {"fault": True}); e.step(60); e.execute("link", {"fault": False}); e.step(100)
        elif how == "estop":
            e.execute("estop"); e.step(20); e.execute("release_estop")
        elif how == "drop":
            e.execute("drop", {"height": 0.15})
        if how != "none" and e.step_count % 2:
            return
    elif kind == "place":
        e.execute("place", {})
    elif kind == "gesture":
        e.execute("gesture", {"name": rng.choice(list(model.GESTURES))})
    elif kind == "stop":
        e.execute("stop")
    elif kind == "estop":
        e.execute("estop"); e.step(20); e.execute("release_estop")
    elif kind == "link":
        e.execute("link", {"fault": True}); e.step(rng.randrange(5, 80)); e.execute("link", {"fault": False}); e.step(100)
    elif kind == "dock":
        e.execute("device", {"docked": False}); e.step(20); e.execute("device", {"docked": True}); e.step(100)
    elif kind == "joint":
        e.execute("set_joint", {"joint": rng.choice(list(model.JOINT_SPECS)), "angle": 0})
    elif kind == "reset_pos":
        e.execute("reset_position")
    else:
        e.execute("drop", {"height": 0.15})
    e.step(rng.randrange(1, 240))


def problems(e):
    """Run the recovery a user would try, then report anything still wrong."""
    found = []
    if e.task:
        e.step(3000)
        if e.task:
            found.append("task never ends")
    e.execute("stop"); e.step(400)
    if e.task:
        found.append("task never ends")
    if e.crouch > 1 or e.lean > 1:
        found.append("stays crouched after Stop")
    if e.body.y > 0:
        found.append("left floating")
    b = e.body
    before = (b.x, b.z, b.yaw)
    for linear, angular in ((1, 0), (-1, 0), (0, 1), (1, 1), (-1, 1), (1, -1), (-1, -1)):
        x, z = b.x, b.z
        drive(e, linear, angular, 60)
        if linear and math.hypot(b.x - x, b.z - z) > 0.01:
            break
    else:
        near = min((o.distance_to(b.x, b.z), o.id) for o in e.obstacles())
        found.append("cannot drive away" if before else "")
        found[-1] += f" (x={b.x:.3f} z={b.z:.3f} nearest={near[1]} {near[0]*1000:.0f}mm)"
    if not world.inside_desk(b.x, b.z, world.ROBOT_RADIUS - 1e-6, world.ROBOT_RADIUS - 1e-6):
        found.append("robot off desk")
    for o in e.objects:
        if not world.inside_desk(o.x, o.z, o.w / 2 - 1e-3, o.d / 2 - 1e-3) and not (e.holding and e.holding["id"] == o.id):
            found.append(f"{o.id} off desk")
    return found


def main(runs=60):
    tally, examples = Counter(), {}
    for seed in range(runs):
        rng = random.Random(seed)
        e = Engine()
        for _ in range(25):
            try:
                random_action(e, rng)
            except CommandError as exc:
                if exc.code == "unreachable":
                    tally["grab/place refused: no reachable spot"] += 1
            except Exception as exc:  # a crash here would freeze the live simulation
                tally[f"CRASH {type(exc).__name__}: {exc}"] += 1
                break
        try:
            for p in problems(e):
                key = p.split(" (")[0]
                tally[key] += 1
                examples.setdefault(key, f"seed {seed}: {p}")
        except Exception as exc:
            tally[f"CRASH {type(exc).__name__}: {exc}"] += 1
    # Can a grab still succeed after the robot has bumped into things?
    bumped = refused = 0
    for seed in range(runs):
        rng = random.Random(1000 + seed)
        e = Engine()
        drive(e, 1, rng.uniform(-0.8, 0.8), rng.randrange(60, 400))
        bumped += 1
        try:
            e.execute("grab", {"object_id": rng.choice(SMALL)})
        except CommandError:
            refused += 1
    walled = []
    for target in ("cube", "ball", "pen", "battery", "eraser", "mug", "notebook", "laptop", "book"):
        e = Engine()
        o = e.object(target)
        e.body.yaw = math.atan2(o.x - e.body.x, o.z - e.body.z)
        drive(e, 1, 0, 600)
        try:
            e.execute("grab", {"object_id": "cube"})
            e.step(3000)
            if not e.holding:
                walled.append(f"after walking into {target}: pick-up failed")
        except CommandError as exc:
            walled.append(f"after walking into {target}: {exc}")
    return {"grab_after_bump": walled, "runs": runs, "issues": dict(tally), "examples": examples, "grab_refused_after_driving": f"{refused}/{bumped}"}


if __name__ == "__main__":
    import json
    print(json.dumps(main(int(sys.argv[1]) if len(sys.argv) > 1 else 60), indent=2))
