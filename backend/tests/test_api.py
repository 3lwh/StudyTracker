def test_health(client):
    assert client.get("/api/health").get_json() == {"status": "ok"}


def test_serves_frontend(client):
    res = client.get("/")
    assert res.status_code == 200
    assert b"StudyTracker" in res.data


def test_unknown_api_route_is_json_404(client):
    res = client.get("/api/nope")
    assert res.status_code == 404
    assert res.get_json() == {"error": "Not found"}


# --- subjects

def test_create_and_list_subjects(client, subject):
    assert subject["name"] == "Databases"
    assert [s["name"] for s in client.get("/api/subjects").get_json()] == ["Databases"]


def test_subject_names_are_unique_case_insensitive(client, subject):
    res = client.post("/api/subjects", json={"name": "databases", "color": "#000000"})
    assert res.status_code == 409


def test_subject_colour_is_validated(client):
    res = client.post("/api/subjects", json={"name": "Math", "color": "blue"})
    assert res.status_code == 400
    assert "colour" in res.get_json()["error"]


def test_deleting_subject_cascades_to_tasks_and_sessions(client, subject, task):
    client.post("/api/sessions", json={"task_id": task["id"], "minutes": 30})
    assert client.delete(f"/api/subjects/{subject['id']}").status_code == 200
    assert client.get("/api/tasks").get_json() == []
    assert client.get("/api/sessions").get_json() == []


# --- tasks

def test_create_task_defaults(task):
    assert task["status"] == "todo"
    assert task["estimate_hours"] == 2
    assert task["completed_at"] is None
    assert task["created_at"].endswith("Z")


def test_task_requires_title_subject_and_positive_estimate(client, subject):
    assert client.post("/api/tasks", json={"subject_id": subject["id"], "estimate_hours": 1}).status_code == 400
    assert client.post("/api/tasks", json={"title": "x", "estimate_hours": 1}).status_code == 400
    assert client.post("/api/tasks", json={"title": "x", "subject_id": subject["id"], "estimate_hours": 0}).status_code == 400
    assert client.post("/api/tasks", json={"title": "x", "subject_id": subject["id"], "estimate_hours": True}).status_code == 400


def test_task_with_unknown_subject_is_404(client):
    res = client.post("/api/tasks", json={"title": "x", "subject_id": 99, "estimate_hours": 1})
    assert res.status_code == 404


def test_due_date_format_is_validated(client, subject):
    res = client.post("/api/tasks", json={"title": "x", "subject_id": subject["id"], "estimate_hours": 1, "due_date": "31/12/2026"})
    assert res.status_code == 400


def test_completing_a_task_stamps_completed_at_and_reopening_clears_it(client, task):
    done = client.patch(f"/api/tasks/{task['id']}", json={"status": "done"}).get_json()
    assert done["status"] == "done" and done["completed_at"]
    reopened = client.patch(f"/api/tasks/{task['id']}", json={"status": "todo"}).get_json()
    assert reopened["completed_at"] is None


def test_invalid_status_rejected(client, task):
    assert client.patch(f"/api/tasks/{task['id']}", json={"status": "finished"}).status_code == 400


def test_empty_update_rejected(client, task):
    assert client.patch(f"/api/tasks/{task['id']}", json={}).status_code == 400


def test_filter_tasks_by_status(client, task):
    assert len(client.get("/api/tasks?status=todo").get_json()) == 1
    assert client.get("/api/tasks?status=done").get_json() == []


def test_body_must_be_json_object(client):
    res = client.post("/api/tasks", data="nope", content_type="text/plain")
    assert res.status_code == 400


# --- sessions

def test_logging_time_moves_todo_task_to_doing(client, task):
    res = client.post("/api/sessions", json={"task_id": task["id"], "minutes": 45, "note": "ERD"})
    assert res.status_code == 201
    assert res.get_json()["minutes"] == 45
    assert client.get("/api/tasks").get_json()[0]["status"] == "doing"


def test_session_minutes_are_validated(client, task):
    for bad in (0, -5, 1.5, 2000, "30"):
        assert client.post("/api/sessions", json={"task_id": task["id"], "minutes": bad}).status_code == 400


def test_session_timestamp_is_validated(client, task):
    res = client.post("/api/sessions", json={"task_id": task["id"], "minutes": 10, "started_at": "yesterday"})
    assert res.status_code == 400


def test_list_sessions_for_task_and_delete(client, task):
    s = client.post("/api/sessions", json={"task_id": task["id"], "minutes": 20}).get_json()
    assert len(client.get(f"/api/sessions?task_id={task['id']}").get_json()) == 1
    assert client.delete(f"/api/sessions/{s['id']}").status_code == 200
    assert client.get("/api/sessions").get_json() == []


# --- import / export

def test_export_then_import_round_trips(client, task):
    client.post("/api/sessions", json={"task_id": task["id"], "minutes": 25, "started_at": "2026-12-01T09:00:00Z"})
    dump = client.get("/api/export").get_json()
    client.delete(f"/api/tasks/{task['id']}")
    res = client.post("/api/import", json=dump)
    assert res.get_json()["imported"] == {"subjects": 1, "tasks": 1, "sessions": 1}
    assert client.get("/api/export").get_json() == dump


def test_import_rejects_bad_payload_and_keeps_data(client, task):
    res = client.post("/api/import", json={"subjects": [{"id": 1}], "tasks": [], "sessions": []})
    assert res.status_code == 400
    assert len(client.get("/api/tasks").get_json()) == 1
