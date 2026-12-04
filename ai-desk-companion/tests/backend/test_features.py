import io

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from simulation.adapters.base import INTENTS
from simulation.adapters.serial import SerialAdapter, decode
from simulation.engine.engine import CommandError, Engine
from simulation.robot import calibration


def kinds(e):
    return [c["kind"] for c in e.awareness.checkins]


def test_break_reminder_and_idle_checkin():
    e = Engine()
    e.execute("config", {"changes": {"break_after_min": 30, "idle_checkin_min": 20}})
    e.execute("advance_time", {"minutes": 19}, source="rules")
    assert kinds(e) == []
    e.execute("advance_time", {"minutes": 12}, source="rules")
    assert kinds(e) == ["idle", "break"]
    e.execute("checkin", {"id": 2, "action": "break"})
    assert e.awareness.desk_s == 0


def test_leaving_resets_only_after_a_real_break():
    e = Engine()
    e.execute("advance_time", {"minutes": 10})
    e.execute("presence", {"present": False})
    e.execute("advance_time", {"minutes": 2})
    assert e.awareness.desk_s > 0
    e.execute("advance_time", {"minutes": 4})
    assert e.awareness.desk_s == 0


def test_face_detection_and_tracking_respect_camera():
    e = Engine()
    e.execute("presence", {"bearing_deg": 25})
    e.execute("config", {"changes": {"face_tracking": True}})
    e.step(240)
    assert e.face_visible() and e.head_yaw == pytest.approx(25, abs=2)
    e.execute("camera", {"changes": {"shutter_closed": True}})
    e.step(2)
    assert not e.awareness.face_detected


def test_privacy_switch_cannot_be_overridden():
    e = Engine()
    e.execute("audio", {"changes": {"mic_enabled": True}})
    e.execute("privacy_switch", {"on": True})
    assert not e.camera_live and not e.audio["mic_enabled"]
    for name, changes in (("camera", {"shutter_closed": False}), ("audio", {"mic_enabled": True})):
        with pytest.raises(CommandError, match="physical privacy switch"):
            e.execute(name, {"changes": changes})
    with pytest.raises(CommandError):
        e.execute("privacy_switch", {"on": False}, source="ai")
    e.reset()
    assert e.privacy_switch


def test_watchdog_stops_and_never_auto_resumes():
    e = Engine()
    e.execute("gesture", {"name": "wave_both"})
    e.step(5)
    e.execute("link", {"fault": True})
    e.step(35)
    assert e.link.state == "disconnected" and e.gesture is None
    held = e.joints["left_shoulder"].current
    with pytest.raises(CommandError, match="body link"):
        e.execute("gesture", {"name": "point"})
    e.execute("link", {"fault": False})
    e.step(5)
    assert e.link.state == "reconnecting"
    e.step(90)
    assert e.link.state == "docked" and e.joints["left_shoulder"].current == held


def test_intents_expire_and_do_not_repeat():
    e = Engine()
    e.step(300)
    with pytest.raises(CommandError, match="expired"):
        e.execute("intent", {"command_id": "a", "intent": "WAVE_LEFT", "issued_at": 1.0})
    e.execute("intent", {"command_id": "b", "intent": "POINT_LEFT", "issued_at": e.time})
    with pytest.raises(CommandError, match="duplicate"):
        e.execute("intent", {"command_id": "b", "intent": "POINT_LEFT"})
    e.step(30)
    assert e.joints["left_shoulder"].current > -20 and e.joints["right_shoulder"].current == -25


@pytest.mark.parametrize("intent", list(INTENTS))
def test_every_intent_runs_and_serialises(intent):
    Engine().execute("intent", {"command_id": "x", "intent": intent})
    port = io.BytesIO()
    SerialAdapter(port).send_intent("x", intent)
    frame = decode(port.getvalue())
    assert frame["type"] in ("motion", "stop")


def test_corrupt_serial_frame_is_rejected():
    port = io.BytesIO()
    SerialAdapter(port).heartbeat()
    with pytest.raises(ValueError):
        decode(port.getvalue().replace(b"heartbeat", b"motion___"))


def test_calibration_only_narrows(tmp_path):
    f = tmp_path / "c.json"
    f.write_text('{"joints":{"left_elbow":{"max":500,"min":-10,"offset_deg":3}}}')
    c = calibration.load(f)["left_elbow"]
    assert (c["min"], c["max"], c["offset_deg"]) == (-10, 65, 3)
    f.write_text('{"joints":{"left_elbow":{"offset_deg":90}}}')
    with pytest.raises(calibration.CalibrationError):
        calibration.load(f)


def test_voice_loop_and_work_context(tmp_path, monkeypatch):
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:9")
    with TestClient(create_app(str(tmp_path / "v.sqlite3"))) as c:
        c.post("/api/ai/chat", json={"message": "I'm working on the dock pinout"})
        r = c.post("/api/ai/chat", json={"message": "what was I working on?"}).json()
        assert "dock pinout" in r["text"]
        c.post("/api/audio/config", json={"changes": {"mic_enabled": True}})
        c.post("/api/audio/utterance", json={"text": "Hey companion, wave"})
        for _ in range(100):
            log = c.get("/api/voice/latency").json()
            if log:
                break
            import time
            time.sleep(0.1)
        assert log and log[0]["transcript"] == "wave"
        assert any(x["title"] == "Voice session" for x in c.get("/api/conversations").json())
        assert c.post("/api/body/command", json={"id": "1", "intent": "FLY"}).status_code == 404
        assert c.post("/api/camera/analyze-image", json={"image": "data:image/jpeg;base64,AA=="}).status_code == 409


def test_command_model_quality_and_safety():
    from simulation.brain.router import Router
    from training.dataset import TEST
    router = Router()
    assert router.ready
    correct = 0
    for want, text in TEST:
        plan, got, _ = router.plan(text)
        correct += (got if plan is not None else "chat") == want
        if want == "chat":
            assert plan is None, text
    assert correct / len(TEST) >= 0.9
    assert router.plan("shut your left gripper")[0][0][0] == "close_gripper"
    assert router.plan("don't wave your arms")[0] is None


def test_locate_points_on_the_correct_side_and_needs_sight():
    e = Engine()
    with pytest.raises(CommandError, match="haven't seen"):
        e.execute("locate", {"object_id": "laptop"})
    e.step(60)
    assert "left" in e.execute("locate", {"object_id": "cube"})
    e.step(40)
    assert e.joints["left_shoulder"].current > -20 and e.joints["right_shoulder"].current == -25


def test_ollama_must_be_local(monkeypatch):
    from simulation.brain import ollama
    monkeypatch.setenv("OLLAMA_URL", "https://example.com")
    with pytest.raises(ollama.LocalModelError):
        ollama.base_url()
