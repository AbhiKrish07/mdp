import math
import random

import pytest

from simulation.engine.engine import CommandError, Engine
from simulation.physics import world
from simulation.robot import manipulation as man

SMALL = ["cube", "ball", "pen", "battery", "eraser"]


def finish(e, limit=3000):
    for _ in range(limit):
        e.step()
        if not e.task:
            return
    raise AssertionError("task did not finish")


def on_desk(e):
    return all(world.inside_desk(o.x, o.z, o.w / 2 - 1e-6, o.d / 2 - 1e-6) for o in e.objects)


def test_inverse_kinematics_reaches_the_target():
    for height in (6, 10, 25):
        s = man.solve(height, (-35, 50), (-60, 65))
        f, h = man.grasp_point(s["crouch"], s["lean"], s["shoulder"], s["elbow"])
        assert (f, h) == (pytest.approx(s["forward"], abs=0.05), pytest.approx(height, abs=0.05))


@pytest.mark.parametrize("oid", SMALL)
def test_pick_up_carry_and_put_down(oid):
    e = Engine()
    e.execute("grab", {"object_id": oid})
    finish(e)
    assert e.holding and e.holding["id"] == oid, [ev["message"] for ev in e.events][-4:]
    assert e.object(oid).y > 0.04 and e.crouch == 0
    e.execute("place", {})
    finish(e)
    e.step(60)
    assert e.holding is None and e.object(oid).y == 0 and on_desk(e)


def test_large_objects_and_hardware_mode_are_refused():
    e = Engine()
    for oid in ("mug", "laptop", "book"):
        with pytest.raises(CommandError, match="does not fit|gripper"):
            e.execute("grab", {"object_id": oid})
    e.execute("config", {"changes": {"extended_mobility": False}})
    with pytest.raises(CommandError, match="extended mobility"):
        e.execute("grab", {"object_id": "cube"})


def test_opening_the_hand_drops_onto_the_desk_and_estop_freezes():
    e = Engine()
    e.execute("grab", {"object_id": "cube"})
    finish(e)
    side = e.holding["side"]
    e.execute("set_joint", {"joint": f"{side}_gripper", "angle": 35})
    e.step(120)
    assert e.holding is None and e.object("cube").y == 0 and on_desk(e)
    e.execute("grab", {"object_id": "ball"})
    e.step(40)
    e.execute("estop")
    frozen = (e.body.x, e.crouch)
    e.step(60)
    assert e.task is None and (e.body.x, e.crouch) == frozen


@pytest.mark.parametrize("push", [False, True])
def test_random_driving_never_knocks_anything_off(push):
    e = Engine()
    e.execute("config", {"changes": {"push_objects": push, "max_speed": 0.25}})
    start = {o.id: (o.x, o.z) for o in e.objects}
    rng = random.Random(3)
    for i in range(6000):
        if i % 10 == 0:
            if i % 120 == 0:
                turn = rng.uniform(-1, 1)
            e.execute("drive", {"linear": 1, "angular": turn})
        e.step()
        assert world.inside_desk(e.body.x, e.body.z, world.ROBOT_RADIUS, world.ROBOT_RADIUS)
    assert on_desk(e)
    if not push:
        assert {o.id: (o.x, o.z) for o in e.objects} == start


def test_path_goes_around_obstacles():
    e = Engine()
    laptop = e.object("laptop")
    path = man.plan_path((-0.3, -0.24), (0.22, -0.30), [laptop])
    if path:
        points = [(-0.3, -0.24), *path]
        for a, b in zip(points[1:], points[2:], strict=False):
            assert man.clear_line(a, b, [laptop])
    assert man.plan_path((0, 0.16), (laptop.x, laptop.z), [laptop]) is None
    assert math.isfinite(e.body.x)


@pytest.mark.parametrize("how", ["stop", "drive", "gesture"])
def test_interrupting_a_pickup_never_leaves_the_robot_crouched(how):
    e = Engine()
    e.execute("grab", {"object_id": "cube"})
    while e.crouch < 40:
        e.step()
    if how == "stop":
        e.execute("stop")
    elif how == "drive":
        e.execute("drive", {"linear": 1})
    else:
        e.execute("gesture", {"name": "wave_both"})
    e.step(200)
    assert e.task is None and e.crouch == 0 and e.lean == 0


def test_pickup_works_from_inside_a_safety_margin():
    e = Engine()
    e.body.x, e.body.z = -(world.DESK_W / 2 - world.ROBOT_RADIUS - 0.001), 0.1  # pressed against the edge
    e.execute("grab", {"object_id": "cube"})
    finish(e, 6000)
    assert e.holding


def test_soak_has_no_crashes_or_stuck_states():
    from scripts.stress import main
    report = main(25)
    bad = {k: v for k, v in report["issues"].items() if "refused" not in k}
    assert not bad, report["examples"]
