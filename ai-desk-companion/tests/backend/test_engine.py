import json
import math
from pathlib import Path

import pytest

from simulation.engine.engine import CommandError, Engine
from simulation.physics import world
from simulation.robot import model

CAD = Path(__file__).resolve().parents[3] / "AI_Desk_Companion_CAD_and_Motion_R1/motion_revision_R1/kinematic_pose_definitions.json"


@pytest.mark.skipif(not CAD.exists(), reason="CAD package not present")
def test_forward_kinematics_matches_cad_poses():
    poses = json.loads(CAD.read_text())["poses"]
    for pose in poses.values():
        for cad_side, data in pose.items():
            side = "right" if cad_side == "left" else "left"      # CAD names sides from the viewer
            a = data["angles_deg"]
            got = model.arm_points(side, a["shoulder_pitch"], a["elbow_relative"])
            for key in ("elbow", "wrist", "palm"):
                assert got[key] == pytest.approx(data[key], abs=1e-6)


def test_six_joints_move_independently_and_respect_limits():
    e = Engine()
    for name, (lo, hi, neutral) in model.JOINT_SPECS.items():
        e.reset()
        target = lo if neutral != lo else hi
        e.execute("set_joint", {"joint": name, "angle": target})
        e.step(120)
        assert e.joints[name].current == pytest.approx(target, abs=0.5)
        assert all(j.current == model.NEUTRAL[n] for n, j in e.joints.items() if n != name)
        for bad in (hi + 1, lo - 1, float("nan")):
            with pytest.raises(CommandError):
                e.execute("set_joint", {"joint": name, "angle": bad})


@pytest.mark.parametrize("gesture", list(model.GESTURES))
def test_gestures_complete(gesture):
    e = Engine()
    e.execute("gesture", {"name": gesture})
    e.step(900)
    assert e.gesture is None
    assert not any(ev["severity"] == "error" for ev in e.events)


def drive(e, linear, angular, steps):
    for i in range(steps):
        if i % 10 == 0:
            e.execute("drive", {"linear": linear, "angular": angular})
        e.step()


@pytest.mark.parametrize("yaw", [0, math.pi / 2, math.pi, -math.pi / 2, 0.7])
def test_robot_stays_on_desk_and_out_of_solids(yaw):
    e = Engine()
    e.body.yaw = yaw
    drive(e, 1, 0, 900)
    assert abs(e.body.x) <= world.DESK_W / 2 - world.ROBOT_RADIUS + 1e-6
    assert abs(e.body.z) <= world.DESK_D / 2 - world.ROBOT_RADIUS + 1e-6
    for o in e.objects:
        assert o.distance_to(e.body.x, e.body.z) > world.ROBOT_RADIUS - 0.004


def test_deadman_stops_drive():
    e = Engine()
    e.execute("drive", {"linear": 1})
    e.step(200)
    assert e.body.v == 0


def test_estop_latches():
    e = Engine()
    e.execute("gesture", {"name": "wave_left"})
    e.step(10)
    e.execute("estop")
    held = e.joints["left_shoulder"].current
    e.step(100)
    assert e.joints["left_shoulder"].current == held
    with pytest.raises(CommandError):
        e.execute("gesture", {"name": "point"})
    e.execute("release_estop")
    e.execute("gesture", {"name": "point"})


def test_detached_head_makes_body_inert():
    e = Engine()
    e.execute("device", {"docked": False})
    with pytest.raises(CommandError):
        e.execute("drive", {"linear": 1})


def test_sensor_faults_and_noise():
    e = Engine()
    c = e.sensors["imu.accel_z"]
    seen = set()
    for _ in range(10):
        e.step(10); seen.add(c.value)
    assert len(seen) > 3
    e.execute("sensor", {"id": c.id, "fault": "stuck"})
    e.step(10); first = c.value; e.step(60)
    assert c.value == first and c.status == "fault"
    e.execute("sensor", {"id": c.id, "fault": "offline"})
    e.step(10)
    assert c.value is None and c.status == "offline"


def test_stuck_joint_aborts_gesture():
    e = Engine()
    e.execute("joint_fault", {"joint": "left_shoulder", "fault": "stuck"})
    e.execute("gesture", {"name": "wave_left"})
    e.step(700)
    assert e.gesture is None and any("aborted" in ev["message"] for ev in e.events)


def test_replay_is_deterministic():
    e = Engine()
    e.start_recording()
    e.execute("gesture", {"name": "wave_both"})
    drive(e, 0.6, 0.4, 120)
    e.step(90)
    rec = e.stop_recording()
    expected = (e.body.x, e.body.z, e.sensors["imu.accel_x"].value, e.joints["left_elbow"].current)
    e.reset()
    e.start_replay(rec)
    while e.replay:
        e.step()
    assert (e.body.x, e.body.z, e.sensors["imu.accel_x"].value, e.joints["left_elbow"].current) == expected


def test_camera_shutter_and_speech():
    e = Engine()
    assert e.capture("describe_scene")["ok"]
    e.execute("camera", {"changes": {"shutter_closed": True}})
    with pytest.raises(CommandError):
        e.capture()
    with pytest.raises(CommandError):
        e.execute("utterance", {"text": "hello"})
    e.execute("audio", {"changes": {"mic_enabled": True}})
    e.execute("utterance", {"text": "Hey companion, hello there"})
    e.step(30)
    assert e.audio_frame["voice"]
    e.step(400)
    assert any(ev["type"] == "speech" for ev in e.events)
