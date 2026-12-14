# StudyTracker

[![CI](https://github.com/3lwh/StudyTracker/actions/workflows/ci.yml/badge.svg)](https://github.com/3lwh/StudyTracker/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live%20demo-online-111827)](https://3lwh.github.io/StudyTracker/)
![Python](https://img.shields.io/badge/Python-Flask-3776ab)
![JavaScript](https://img.shields.io/badge/JavaScript-no%20build%20step-f5b301)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

**Know where your study time actually goes.** Plan each task with an estimate, time your sessions with one click, and get an automatic weekly report that compares your plans with reality. It also tells you which subjects you keep underestimating.

### ▶ [Try the live demo](https://3lwh.github.io/StudyTracker/)
The demo runs entirely in your browser with five weeks of sample data, so nothing to install. Your changes stay in your browser, and **Reset sample data** starts over.

![Dashboard](docs/screenshots/dashboard.png)

## Why

Students (me included) are bad at estimating how long work takes. A problem set that "should take two hours" takes three, every time, and the week falls apart. StudyTracker makes that gap visible and then helps close it:

1. **Plan:** add a task with a subject, an estimate and a due date.
2. **Track:** start a timer when you sit down, or log the minutes afterwards.
3. **Learn:** every finished task teaches the app how *you* estimate each subject. Next time, it suggests a calibrated estimate.

## Features

| | |
|---|---|
| **Automatic weekly report** | Total hours, active days, change compared with the same point last week, hours per day by subject, finished tasks with estimate vs. actual, and plain-language insights. One click copies it as Markdown. |
| **Smart estimates** | After two finished tasks in a subject, the app learns your bias ("Algorithms usually takes 29% longer than estimated") and suggests a calibrated estimate you can apply in one click. |
| **One-click timer** | Start a timer on any task; it survives page reloads, and **Stop & log** saves the session. Logging time moves a task to *In progress* automatically. |
| **Dashboard** | Weekly goal progress, today's hours, study streak, overall estimation accuracy, what's due next, and overdue tasks. |
| **Estimation by subject** | Bars show hours spent on finished tasks per subject, with a marker where your estimate was. |
| **Fair comparisons** | A week in progress is compared with the *same point* of the previous week, so Monday never looks like a 70% drop. |
| **Two ways to run** | With the Flask API (data in SQLite) or fully in the browser (data in localStorage). The app detects which one is available. |

| Weekly report | Tasks with timer and smart estimate |
|---|---|
| ![Weekly report](docs/screenshots/weekly-report.png) | ![Tasks](docs/screenshots/tasks.png) |

<p align="center"><img src="docs/screenshots/mobile.png" alt="Mobile view" width="300"></p>

## How it works

```mermaid
flowchart LR
    UI["Frontend<br/>HTML · CSS · ES modules<br/>(no build step)"] --> A["analytics.js<br/>weekly report · insights<br/>smart estimates · streaks"]
    UI --> S{"store.js"}
    S -- "API available" --> API["Flask REST API<br/>validation · import/export"]
    API --> DB[("SQLite")]
    S -- "static hosting / demo" --> LS[("localStorage")]
```

- **One analytics engine.** All reporting lives in [`frontend/js/analytics.js`](frontend/js/analytics.js) as pure functions over `{ subjects, tasks, sessions }`. The dashboard, the weekly report, the Markdown export and the tests all use the same code, so the demo and a self-hosted server always agree.
- **Thin, strict API.** The Flask backend stores data and validates every write: required fields, positive estimates, minutes between 1 and 1440, ISO dates, unique subject names and cascading deletes. It returns clear JSON errors.
- **Sessions, not a single number.** Time is stored as individual sessions (start time + minutes), so reports can be cut by day, week and subject.
- **Estimation ratio** = hours actually spent ÷ hours estimated, over finished tasks. A smart estimate multiplies a new estimate by the subject's ratio and rounds to the nearest half hour.
- Weeks run **Sunday to Saturday**.

## Run it locally

```bash
cd backend
python -m venv venv && source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
python run.py                                      # http://localhost:5000
```

Flask serves the app and the API from the same address. On an empty database, click **Load sample data** to explore with five weeks of example data. The database file is `backend/studytracker.db`; set `STUDYTRACKER_DB` to use another path.

**No Python?** Open the `frontend/` folder with any static file server (for example `npx serve frontend`) and it runs in browser-only mode.

## API

All responses are JSON. Errors look like `{"error": "'estimate_hours' must be a number greater than 0."}`.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Liveness check |
| GET / POST | `/api/subjects` | List or create subjects (`name`, `color` as `#rrggbb`) |
| DELETE | `/api/subjects/<id>` | Delete a subject with its tasks and sessions |
| GET / POST | `/api/tasks` | List (`?status=todo\|doing\|done`) or create (`title`, `subject_id`, `estimate_hours`, optional `due_date`) |
| PATCH / DELETE | `/api/tasks/<id>` | Update fields or status (`done` stamps `completed_at`), or delete |
| GET / POST | `/api/sessions` | List (`?task_id=`) or log time (`task_id`, `minutes`, optional `started_at`, `note`) |
| DELETE | `/api/sessions/<id>` | Remove a time log |
| GET | `/api/export` | Everything, as one JSON backup |
| POST | `/api/import` | Replace all data with an export (atomic: rolls back on error) |

## Tests

```bash
cd backend && pip install -r requirements-dev.txt && pytest -q   # 22 API tests
cd frontend && npm test                                          # 13 analytics tests (Node's built-in runner)
```

The analytics tests cover week boundaries, partial-week comparisons, estimation ratios, smart estimates, streaks, insights and the sample data. They pass in any time zone. CI runs both suites on every push and deploys the live demo to GitHub Pages.

## Project structure

```
├── backend/
│   ├── studytracker/      # app factory, SQLite schema, REST API
│   ├── tests/             # pytest suite
│   └── run.py
├── frontend/
│   ├── index.html
│   ├── css/app.css
│   ├── js/
│   │   ├── app.js         # views, timer, events
│   │   ├── analytics.js   # reports, insights, smart estimates (pure)
│   │   ├── store.js       # API store + browser store
│   │   └── seed.js        # deterministic sample data
│   └── tests/             # node --test suite
└── docs/screenshots/
```

## Roadmap

- User accounts so several students can share one server
- Calendar view and reminders before due dates
- Pomodoro mode with breaks
- Export the weekly report as a PDF

## License

MIT © 2026 Ali AlHussain
