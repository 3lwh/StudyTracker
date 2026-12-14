"""REST API for subjects, tasks and time-tracking sessions.

Analytics (weekly reports, estimation accuracy, smart estimates) are computed
from these records by the shared `frontend/js/analytics.js` module, so the
hosted demo and a self-hosted server always produce identical reports.
"""
import re
from datetime import datetime, timezone

from flask import Blueprint, jsonify, request

from .db import get_db, rows

bp = Blueprint("api", __name__, url_prefix="/api")

STATUSES = ("todo", "doing", "done")
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class ValidationError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


@bp.errorhandler(ValidationError)
def _validation_error(err):
    return jsonify(error=err.message), err.status


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ValidationError("Request body must be a JSON object.")
    return data


def _text(data, key, required=True, max_len=120):
    value = data.get(key)
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise ValidationError(f"'{key}' is required.")
        return None
    if not isinstance(value, str):
        raise ValidationError(f"'{key}' must be text.")
    value = value.strip()
    if len(value) > max_len:
        raise ValidationError(f"'{key}' must be at most {max_len} characters.")
    return value


def _positive_number(data, key):
    value = data.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        raise ValidationError(f"'{key}' must be a number greater than 0.")
    return value


def _iso_timestamp(value, key):
    if not isinstance(value, str):
        raise ValidationError(f"'{key}' must be an ISO 8601 timestamp.")
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValidationError(f"'{key}' must be an ISO 8601 timestamp.") from exc
    return value


def _date(value, key):
    if value in (None, ""):
        return None
    if not isinstance(value, str) or not DATE_RE.match(value):
        raise ValidationError(f"'{key}' must be a date like 2026-12-31.")
    return value


def _exists(table, item_id):
    found = get_db().execute(f"SELECT 1 FROM {table} WHERE id = ?", (item_id,)).fetchone()
    if not found:
        raise ValidationError(f"{table[:-1].capitalize()} {item_id} not found.", 404)


# --- health & bulk -----------------------------------------------------------

@bp.get("/health")
def health():
    return jsonify(status="ok")


@bp.get("/export")
def export():
    db = get_db()
    return jsonify(
        subjects=rows(db.execute("SELECT * FROM subjects ORDER BY id")),
        tasks=rows(db.execute("SELECT * FROM tasks ORDER BY id")),
        sessions=rows(db.execute("SELECT * FROM sessions ORDER BY started_at")),
    )


@bp.post("/import")
def import_data():
    """Replace all data with an export (used for backups and the sample dataset)."""
    data = body()
    for key in ("subjects", "tasks", "sessions"):
        if not isinstance(data.get(key), list):
            raise ValidationError(f"'{key}' must be a list.")
    db = get_db()
    try:
        db.execute("DELETE FROM sessions")
        db.execute("DELETE FROM tasks")
        db.execute("DELETE FROM subjects")
        for s in data["subjects"]:
            db.execute("INSERT INTO subjects (id, name, color) VALUES (?, ?, ?)", (s["id"], s["name"], s["color"]))
        for t in data["tasks"]:
            db.execute(
                "INSERT INTO tasks (id, title, subject_id, estimate_hours, due_date, status, created_at, completed_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (t["id"], t["title"], t["subject_id"], t["estimate_hours"], t.get("due_date"),
                 t["status"], t["created_at"], t.get("completed_at")),
            )
        for s in data["sessions"]:
            db.execute(
                "INSERT INTO sessions (id, task_id, started_at, minutes, note) VALUES (?, ?, ?, ?, ?)",
                (s["id"], s["task_id"], s["started_at"], s["minutes"], s.get("note", "")),
            )
        db.commit()
    except (KeyError, TypeError) as exc:
        db.rollback()
        raise ValidationError(f"Import is missing a field: {exc}") from exc
    except Exception as exc:  # integrity errors etc.
        db.rollback()
        raise ValidationError(f"Import failed: {exc}") from exc
    return jsonify(imported={k: len(data[k]) for k in ("subjects", "tasks", "sessions")})


# --- subjects ------------------------------------------------------------------

@bp.get("/subjects")
def list_subjects():
    return jsonify(rows(get_db().execute("SELECT * FROM subjects ORDER BY name")))


@bp.post("/subjects")
def create_subject():
    data = body()
    name = _text(data, "name", max_len=40)
    color = data.get("color", "#2563eb")
    if not isinstance(color, str) or not COLOR_RE.match(color):
        raise ValidationError("'color' must be a hex colour like #2563eb.")
    db = get_db()
    existing = db.execute("SELECT name FROM subjects WHERE name = ? COLLATE NOCASE", (name,)).fetchone()
    if existing:
        raise ValidationError(f"You already have a subject called '{existing['name']}'.", 409)
    cur = db.execute("INSERT INTO subjects (name, color) VALUES (?, ?)", (name, color))
    db.commit()
    return jsonify(dict(db.execute("SELECT * FROM subjects WHERE id = ?", (cur.lastrowid,)).fetchone())), 201


@bp.delete("/subjects/<int:subject_id>")
def delete_subject(subject_id):
    _exists("subjects", subject_id)
    db = get_db()
    db.execute("DELETE FROM subjects WHERE id = ?", (subject_id,))
    db.commit()
    return jsonify(deleted=subject_id)


# --- tasks ---------------------------------------------------------------------

@bp.get("/tasks")
def list_tasks():
    sql = "SELECT * FROM tasks"
    params = []
    status = request.args.get("status")
    if status:
        if status not in STATUSES:
            raise ValidationError(f"'status' must be one of {', '.join(STATUSES)}.")
        sql += " WHERE status = ?"
        params.append(status)
    return jsonify(rows(get_db().execute(sql + " ORDER BY id", params)))


@bp.post("/tasks")
def create_task():
    data = body()
    title = _text(data, "title")
    subject_id = data.get("subject_id")
    if not isinstance(subject_id, int):
        raise ValidationError("'subject_id' is required.")
    _exists("subjects", subject_id)
    estimate = _positive_number(data, "estimate_hours")
    due = _date(data.get("due_date"), "due_date")
    db = get_db()
    cur = db.execute(
        "INSERT INTO tasks (title, subject_id, estimate_hours, due_date, status, created_at)"
        " VALUES (?, ?, ?, ?, 'todo', ?)",
        (title, subject_id, estimate, due, now_iso()),
    )
    db.commit()
    return jsonify(dict(db.execute("SELECT * FROM tasks WHERE id = ?", (cur.lastrowid,)).fetchone())), 201


@bp.patch("/tasks/<int:task_id>")
def update_task(task_id):
    _exists("tasks", task_id)
    data = body()
    fields = {}
    if "title" in data:
        fields["title"] = _text(data, "title")
    if "subject_id" in data:
        if not isinstance(data["subject_id"], int):
            raise ValidationError("'subject_id' must be an id.")
        _exists("subjects", data["subject_id"])
        fields["subject_id"] = data["subject_id"]
    if "estimate_hours" in data:
        fields["estimate_hours"] = _positive_number(data, "estimate_hours")
    if "due_date" in data:
        fields["due_date"] = _date(data["due_date"], "due_date")
    if "status" in data:
        if data["status"] not in STATUSES:
            raise ValidationError(f"'status' must be one of {', '.join(STATUSES)}.")
        fields["status"] = data["status"]
        fields["completed_at"] = now_iso() if data["status"] == "done" else None
    if not fields:
        raise ValidationError("Nothing to update.")
    db = get_db()
    assignments = ", ".join(f"{k} = ?" for k in fields)
    db.execute(f"UPDATE tasks SET {assignments} WHERE id = ?", (*fields.values(), task_id))
    db.commit()
    return jsonify(dict(db.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()))


@bp.delete("/tasks/<int:task_id>")
def delete_task(task_id):
    _exists("tasks", task_id)
    db = get_db()
    db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    db.commit()
    return jsonify(deleted=task_id)


# --- sessions (time logs) --------------------------------------------------------

@bp.get("/sessions")
def list_sessions():
    sql = "SELECT * FROM sessions"
    params = []
    if request.args.get("task_id"):
        sql += " WHERE task_id = ?"
        params.append(request.args.get("task_id", type=int))
    return jsonify(rows(get_db().execute(sql + " ORDER BY started_at", params)))


@bp.post("/sessions")
def create_session():
    data = body()
    task_id = data.get("task_id")
    if not isinstance(task_id, int):
        raise ValidationError("'task_id' is required.")
    _exists("tasks", task_id)
    minutes = data.get("minutes")
    if isinstance(minutes, bool) or not isinstance(minutes, int) or not 1 <= minutes <= 24 * 60:
        raise ValidationError("'minutes' must be a whole number between 1 and 1440.")
    started_at = _iso_timestamp(data.get("started_at") or now_iso(), "started_at")
    note = _text(data, "note", required=False, max_len=200) or ""
    db = get_db()
    cur = db.execute(
        "INSERT INTO sessions (task_id, started_at, minutes, note) VALUES (?, ?, ?, ?)",
        (task_id, started_at, minutes, note),
    )
    # Logging time on a task that hasn't started moves it to "doing".
    db.execute("UPDATE tasks SET status = 'doing' WHERE id = ? AND status = 'todo'", (task_id,))
    db.commit()
    return jsonify(dict(db.execute("SELECT * FROM sessions WHERE id = ?", (cur.lastrowid,)).fetchone())), 201


@bp.delete("/sessions/<int:session_id>")
def delete_session(session_id):
    _exists("sessions", session_id)
    db = get_db()
    db.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
    db.commit()
    return jsonify(deleted=session_id)
