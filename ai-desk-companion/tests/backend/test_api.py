import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture()
def path(tmp_path):
    return str(tmp_path / "t.sqlite3")


@pytest.fixture()
def client(path, monkeypatch):
    monkeypatch.setenv("OLLAMA_URL", "http://127.0.0.1:9")     # tests never depend on a running model
    with TestClient(create_app(path)) as c:
        yield c


def test_control_validation(client):
    assert client.post("/api/joints/left_shoulder", json={"angle": 20}).status_code == 200
    r = client.post("/api/joints/left_shoulder", json={"angle": 200})
    assert r.status_code == 422 and r.json()["code"] == "out_of_range"
    assert client.post("/api/joints/neck", json={"angle": 0}).status_code == 404
    assert client.post("/api/control/drive", json={"linear": 5}).status_code == 422
    client.post("/api/control/estop")
    assert client.post("/api/gestures/point").status_code == 409


def test_origin_is_restricted(client):
    r = client.post("/api/control/stop", headers={"origin": "https://example.com"})
    assert r.status_code == 403


def test_websocket_stream(client):
    with client.websocket_connect("/ws") as ws:
        types = [ws.receive_json()["type"] for _ in range(3)]
        assert types == ["hello", "state", "sensors"]
        ws.send_json({"type": "drive", "data": {"linear": 1, "angular": 0}})
        z0 = None
        for _ in range(60):
            msg = ws.receive_json()
            if msg["type"] == "state":
                z0 = msg["data"]["robot"]["position"]["z"]
                if z0 > 0.161:
                    break
        assert z0 > 0.161


def test_ai_mock_runs_validated_tools(client):
    r = client.post("/api/ai/chat", json={"message": "wave your left arm"}).json()
    assert r["model"] == "command-model" and r["tools"][0]["name"] == "run_gesture" and r["tools"][0]["ok"]
    r = client.post("/api/ai/chat", json={"message": "add task: Review notes", "conversation_id": r["conversation_id"]}).json()
    assert client.get("/api/tasks").json()[0]["title"] == "Review notes"
    assert client.app.state.assistant.tools.call("set_joint", {"angle": 999})["ok"] is False
    assert client.app.state.assistant.tools.call("run_gesture", {"name": "backflip"})["ok"] is False
    assert client.post("/api/ai/settings", json={"provider": "groq"}).status_code == 422
    assert client.post("/api/ai/settings", json={"model": "gpt-oss:120b-cloud"}).status_code == 422


def test_user_data_persists_across_restart(path):
    with TestClient(create_app(path)) as c:
        pid = c.post("/api/projects", json={"name": "Thesis"}).json()["id"]
        c.post("/api/tasks", json={"title": "Draft", "project_id": pid})
        c.post("/api/notes", json={"title": "Idea", "content": "Keep it small."})
    with TestClient(create_app(path)) as c:
        assert c.get("/api/projects").json()[0]["name"] == "Thesis"
        assert c.get("/api/tasks").json()[0]["project_id"] == pid
        assert c.get("/api/notes").json()[0]["title"] == "Idea"


def test_events_and_export(client):
    client.post("/api/sensors/proximity.front", json={"fault": "offline"})
    assert any(e["type"] == "fault" for e in client.get("/api/events").json())
    assert client.get("/api/telemetry/export?format=json").json()["samples"]
    csv = client.get("/api/telemetry/export?format=csv")
    assert "sensor.proximity.front" in csv.text.splitlines()[0]
    assert "[WARNING] fault" in client.get("/api/events/export").text
