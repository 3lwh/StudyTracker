import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from studytracker import create_app  # noqa: E402


@pytest.fixture
def app(tmp_path):
    return create_app({"TESTING": True, "DATABASE": str(tmp_path / "test.db")})


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def subject(client):
    return client.post("/api/subjects", json={"name": "Databases", "color": "#2563eb"}).get_json()


@pytest.fixture
def task(client, subject):
    return client.post(
        "/api/tasks", json={"title": "Normalize schema", "subject_id": subject["id"], "estimate_hours": 2}
    ).get_json()
