"""StudyTracker: track study tasks, log time and learn how well you estimate."""
import os
from pathlib import Path

from flask import Flask, jsonify, send_from_directory

from . import db

FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"


def create_app(test_config=None):
    app = Flask(__name__, static_folder=None)
    app.config.from_mapping(
        DATABASE=os.environ.get("STUDYTRACKER_DB", str(Path(__file__).resolve().parents[1] / "studytracker.db")),
        JSON_SORT_KEYS=False,
    )
    if test_config:
        app.config.update(test_config)

    app.teardown_appcontext(db.close_db)
    with app.app_context():
        db.init_db()

    from .api import bp
    app.register_blueprint(bp)

    @app.errorhandler(404)
    def not_found(_err):
        return jsonify(error="Not found"), 404

    @app.errorhandler(405)
    def not_allowed(_err):
        return jsonify(error="Method not allowed"), 405

    # Serve the no-build frontend from the same origin (no CORS needed).
    @app.get("/")
    def index():
        return send_from_directory(FRONTEND_DIR, "index.html")

    @app.get("/<path:path>")
    def assets(path):
        if path.startswith("api/"):
            return not_found(None)
        return send_from_directory(FRONTEND_DIR, path)

    return app
