import { connect } from './store.js';
import { sampleData } from './seed.js';
import {
  dashboard, weeklyReport, reportMarkdown, smartEstimate, describeRatio, minutesByTask,
  hours, isoDate, startOfWeek, addDays,
} from './analytics.js';

const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtH = (h) => `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
const fmtDate = (iso, opts = { month: 'short', day: 'numeric' }) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, opts);
const PALETTE = ['#2563eb', '#d97706', '#7c3aed', '#059669', '#db2777', '#0891b2', '#65a30d', '#dc2626'];
const GOAL_KEY = 'studytracker:goal';
const TIMER_KEY = 'studytracker:timer';

let store;
let justSubmitted = false;
let data = { subjects: [], tasks: [], sessions: [] };
const ui = { status: 'open', subject: 'all', week: new Date(), logFor: null };

function lsGet(key, fallback) {
  try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
}
function lsSet(key, value) {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

async function refresh() {
  data = await store.load();
  render();
}

async function act(fn, success) {
  try {
    await fn();
    await refresh();
    if (success) toast(success);
  } catch (e) {
    toast(e.message || 'Something went wrong');
  }
}

const subjectById = () => new Map(data.subjects.map((s) => [s.id, s]));

// ---------------------------------------------------------------- shared views

function dayChart(report) {
  const max = Math.max(4, ...report.byDay.map((d) => d.minutes / 60));
  const top = Math.ceil((max * 1.15) / 2) * 2;
  const today = isoDate(new Date());
  const cols = report.byDay.map((d) => {
    const segs = d.parts
      .filter((p) => p.subject)
      .map((p) => `<span style="height:${((p.minutes / 60) / top) * 100}%;background:${esc(p.subject.color)}" title="${esc(p.subject.name)}: ${fmtH(hours(p.minutes))}"></span>`)
      .join('');
    const h = hours(d.minutes);
    const label = h > 0 ? `<em class="tot" style="bottom:calc(${(h / top) * 100}% + 2px)">${fmtH(h)}</em>` : '';
    return `<div class="col${d.date === today ? ' today' : ''}"><div class="bar">${segs}${label}</div><div class="day">${d.label}</div></div>`;
  }).join('');
  const ticks = [top, (top * 3) / 4, top / 2, top / 4, 0].map((t) => `<span>${Number.isInteger(t) ? t : t.toFixed(1)}h</span>`).join('');
  const used = new Map();
  report.byDay.forEach((d) => d.parts.forEach((p) => p.subject && used.set(p.subject.id, p.subject)));
  const legend = [...used.values()].map((s) => `<span><b style="background:${esc(s.color)}"></b>${esc(s.name)}</span>`).join('');
  return `<div class="days" role="img" aria-label="Hours studied per day">${`<div class="axis">${ticks}</div>`}${cols}</div>
    <div class="legend">${legend || '<span>No sessions logged this week.</span>'}</div>`;
}

function estimationBars(rows) {
  const withData = rows.filter((r) => r.completed > 0);
  if (!withData.length) return '<p class="empty">Finish a few tasks to see how your estimates compare with reality.</p>';
  const max = Math.max(...withData.map((r) => Math.max(r.estimated, r.actual)));
  return `<div class="est">${withData.map((r) => {
    const verdict = r.ratio === null ? '<span class="muted">needs 2+ finished tasks</span>'
      : `<span class="${r.ratio > 1.08 ? 'down' : r.ratio < 0.92 ? 'up' : ''}">${describeRatio(r.ratio)}</span>`;
    return `<div class="est-row">
      <div class="top-line"><span class="chip"><i style="background:${esc(r.subject.color)}"></i>${esc(r.subject.name)}</span><span class="verdict">${verdict}</span></div>
      <div class="pair"><i style="width:${(r.actual / max) * 100}%;background:${esc(r.subject.color)}"></i><b class="mark" style="left:calc(${(r.estimated / max) * 100}% - 1px)" title="Estimated"></b></div>
      <div class="nums">${fmtH(r.actual)} spent · ${fmtH(r.estimated)} estimated · ${r.completed} finished</div>
    </div>`;
  }).join('')}</div>`;
}

function taskItem(t, spent, subjects, { compact = false } = {}) {
  const s = subjects.get(t.subject_id);
  const actual = hours(spent.get(t.id) || 0);
  const pct = Math.min((actual / t.estimate_hours) * 100, 100);
  const over = actual > t.estimate_hours;
  const today = isoDate(new Date());
  const due = t.due_date
    ? `<span class="${t.status !== 'done' && t.due_date < today ? 'overdue' : ''}">${t.status !== 'done' && t.due_date < today ? 'Overdue · ' : 'Due '}${fmtDate(t.due_date)}</span>`
    : '';
  const timer = lsGet(TIMER_KEY, null);
  const running = timer && timer.task_id === t.id;
  const actions = t.status === 'done' ? '' : `
    <button class="btn${running ? ' primary' : ''}" data-act="timer" data-id="${t.id}">${running ? 'Running…' : 'Start timer'}</button>
    ${compact ? '' : `<button class="btn" data-act="log" data-id="${t.id}">Log time</button>`}`;
  const log = ui.logFor === t.id ? `<form class="inline" data-form="log" data-id="${t.id}">
      <input name="minutes" type="number" min="1" max="1440" step="1" required placeholder="Minutes" aria-label="Minutes studied">
      <button class="btn primary" type="submit">Add time</button><button class="btn" type="button" data-act="cancel-log">Cancel</button>
    </form>` : '';
  return `<li class="item${t.status === 'done' ? ' done' : ''}">
    <button class="check${t.status === 'done' ? ' on' : ''}" data-act="toggle" data-id="${t.id}" aria-label="${t.status === 'done' ? 'Mark as not done' : 'Mark as done'}" aria-pressed="${t.status === 'done'}">${t.status === 'done' ? '✓' : ''}</button>
    <div>
      <div class="title">${esc(t.title)}</div>
      <div class="meta"><span class="chip"><i style="background:${esc(s ? s.color : '#999')}"></i>${esc(s ? s.name : 'No subject')}</span>
        <span class="${over ? 'overdue' : ''}">${fmtH(actual)} of ${fmtH(t.estimate_hours)}</span>${due}${t.status === 'doing' ? '<span>In progress</span>' : ''}</div>
      <div class="progress${over ? ' over' : ''}"><i style="width:${pct}%;background:${esc(s ? s.color : 'var(--ink)')}"></i></div>
      ${log}
    </div>
    <div class="actions">${actions}${compact ? '' : `<button class="btn ghost" data-act="delete" data-id="${t.id}" aria-label="Delete ${esc(t.title)}">Delete</button>`}</div>
  </li>`;
}

// ---------------------------------------------------------------- pages

function viewDashboard() {
  const goal = lsGet(GOAL_KEY, 15);
  const d = dashboard(data, new Date(), goal);
  const w = d.week;
  const spent = minutesByTask(data.sessions);
  const subjects = subjectById();
  const allDone = d.estimation.filter((e) => e.completed > 0);
  const est = allDone.reduce((a, e) => a + e.estimated, 0);
  const act = allDone.reduce((a, e) => a + e.actual, 0);
  const overall = est > 0 ? act / est : null;
  const change = w.change === null ? '<span class="muted">first tracked week</span>'
    : `<span class="${w.change >= 0 ? 'up' : 'down'}">${w.change >= 0 ? '▲' : '▼'} ${Math.round(Math.abs(w.change) * 100)}%</span> vs this point last week`;

  return `
  <div class="page-head"><div><h1>This week</h1><p class="muted">${fmtDate(w.start)} – ${fmtDate(w.end, { month: 'short', day: 'numeric', year: 'numeric' })}</p></div>
    <a class="btn primary" href="#tasks">Add a task</a></div>
  <div class="grid kpis">
    <div class="card kpi"><div class="label">Studied this week</div><div class="value">${fmtH(w.totalHours)} <small>of ${goal}h goal</small></div>
      <div class="sub">${change}</div><div class="meter"><i style="width:${d.goalProgress * 100}%"></i></div></div>
    <div class="card kpi"><div class="label">Today</div><div class="value">${fmtH(d.todayHours)}</div><div class="sub">${w.sessions} sessions this week</div></div>
    <div class="card kpi"><div class="label">Streak</div><div class="value">${d.streak} <small>day${d.streak === 1 ? '' : 's'}</small></div><div class="sub">in a row with study time</div></div>
    <div class="card kpi"><div class="label">Estimation, all time</div><div class="value">${overall === null ? '—' : `${Math.round(overall * 100)}%`}</div><div class="sub">${overall === null ? 'finish tasks to measure' : (describeRatio(overall).startsWith('right') ? 'of estimate: right on target' : `of estimate: tasks take ${describeRatio(overall)}`)}</div></div>
  </div>
  <div class="card"><h2>Hours per day</h2>${dayChart(w)}</div>
  <div class="grid two">
    <div class="card"><h2>Up next</h2>${d.open.length ? `<ul class="list">${d.open.slice(0, 6).map((t) => taskItem(t, spent, subjects, { compact: true })).join('')}</ul>` : '<p class="empty">Nothing open. Add a task to plan your next session.</p>'}
      ${d.overdue.length ? `<p class="overdue" style="margin:12px 0 0">${d.overdue.length} overdue task${d.overdue.length > 1 ? 's' : ''}</p>` : ''}</div>
    <div class="card"><h2>How long things really take</h2>${estimationBars(d.estimation)}
      <p class="muted" style="font-size:13.5px;margin:14px 0 0">Bars show hours spent on finished tasks; the line marks what you estimated.</p></div>
  </div>
  <div class="card"><h2>Weekly goal</h2><form class="inline" data-form="goal" style="margin:0">
    <label for="goal" class="muted" style="font-size:14px">Hours per week</label><input id="goal" name="goal" type="number" min="1" max="100" value="${goal}"><button class="btn" type="submit">Save goal</button></form></div>`;
}

function viewTasks() {
  const subjects = subjectById();
  const spent = minutesByTask(data.sessions);
  let tasks = [...data.tasks];
  if (ui.status === 'open') tasks = tasks.filter((t) => t.status !== 'done');
  if (ui.status === 'done') tasks = tasks.filter((t) => t.status === 'done');
  if (ui.subject !== 'all') tasks = tasks.filter((t) => t.subject_id === Number(ui.subject));
  tasks.sort((a, b) => (a.status === 'done') - (b.status === 'done')
    || (a.status === 'done' ? (b.completed_at || '').localeCompare(a.completed_at || '') : (a.due_date || '9999').localeCompare(b.due_date || '9999')));
  const options = data.subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  const seg = [['open', 'Open'], ['done', 'Done'], ['all', 'All']]
    .map(([k, l]) => `<button type="button" data-act="status" data-v="${k}" aria-pressed="${ui.status === k}">${l}</button>`).join('');

  return `
  <div class="page-head"><div><h1>Tasks</h1><p class="muted">Plan with an estimate, then log the real time.</p></div></div>
  <div class="card"><h2>New task</h2>
    ${data.subjects.length ? `<form class="form" data-form="task">
      <div class="field"><label for="t-title">Task</label><input id="t-title" name="title" required maxlength="120" placeholder="e.g. Dynamic programming problem set"></div>
      <div class="field"><label for="t-subject">Subject</label><select id="t-subject" name="subject_id">${options}</select></div>
      <div class="field"><label for="t-est">Estimate (h)</label><input id="t-est" name="estimate_hours" type="number" min="0.25" step="0.25" required placeholder="2"></div>
      <div class="field"><label for="t-due">Due</label><input id="t-due" name="due_date" type="date"></div>
      <button class="btn primary" type="submit" style="min-height:40px">Add task</button>
    </form><div id="hint"></div>` : '<p class="empty">Add a subject below first.</p>'}
  </div>
  <div class="card">
    <div class="filters"><div class="seg" role="group" aria-label="Show">${seg}</div>
      <select data-act="subject-filter" aria-label="Filter by subject"><option value="all">All subjects</option>${data.subjects.map((s) => `<option value="${s.id}"${String(s.id) === ui.subject ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      <span class="muted" style="font-size:13.5px">${tasks.length} task${tasks.length === 1 ? '' : 's'}</span></div>
    ${tasks.length ? `<ul class="list">${tasks.map((t) => taskItem(t, spent, subjects)).join('')}</ul>` : '<p class="empty">No tasks here.</p>'}
  </div>
  <div class="card"><h2>Subjects</h2>
    <div class="subjects">${data.subjects.map((s) => `<span class="s"><span class="chip"><i style="background:${esc(s.color)}"></i>${esc(s.name)}</span><button data-act="del-subject" data-id="${s.id}" aria-label="Delete ${esc(s.name)} and its tasks">×</button></span>`).join('')}</div>
    <form class="inline" data-form="subject"><input name="name" required maxlength="40" placeholder="New subject" aria-label="Subject name" style="width:200px">
      <button class="btn" type="submit">Add subject</button></form>
  </div>`;
}

function viewReport() {
  const r = weeklyReport(data, ui.week);
  const isCurrent = r.start === isoDate(startOfWeek(new Date()));
  const maxSub = Math.max(1, ...r.bySubject.map((s) => s.minutes));
  const change = r.change === null ? '<span class="muted">no data the week before</span>'
    : `<span class="${r.change >= 0 ? 'up' : 'down'}">${r.change >= 0 ? '▲' : '▼'} ${Math.round(Math.abs(r.change) * 100)}%</span> vs ${fmtH(r.prevHours)} ${r.partial ? 'at this point last week' : 'the week before'}`;
  return `
  <div class="page-head"><div><h1>Weekly report</h1><p class="muted">${fmtDate(r.start)} – ${fmtDate(r.end, { month: 'short', day: 'numeric', year: 'numeric' })}${isCurrent ? ' · in progress' : ''}</p></div>
    <div class="week-nav"><button class="btn" data-act="week" data-v="-1">← Previous</button><button class="btn" data-act="week" data-v="1"${isCurrent ? ' disabled' : ''}>Next →</button>
      <button class="btn primary" data-act="copy">Copy as Markdown</button></div></div>
  <div class="card"><p class="headline">${esc(r.insights[0])}</p>
    <div class="grid kpis">
      <div class="kpi"><div class="label">Total</div><div class="value">${fmtH(r.totalHours)}</div><div class="sub">${change}</div></div>
      <div class="kpi"><div class="label">Active days</div><div class="value">${r.activeDays}<small> / ${r.daysElapsed}</small></div><div class="sub">${r.sessions} sessions</div></div>
      <div class="kpi"><div class="label">Finished</div><div class="value">${r.completed.length}</div><div class="sub">task${r.completed.length === 1 ? '' : 's'} completed</div></div>
      <div class="kpi"><div class="label">Estimation</div><div class="value">${r.accuracy === null ? '—' : `${Math.round(r.accuracy * 100)}%`}</div><div class="sub">${r.accuracy === null ? 'no finished tasks' : describeRatio(r.accuracy)}</div></div>
    </div></div>
  <div class="grid two">
    <div class="card"><h2>Hours per day</h2>${dayChart(r)}</div>
    <div class="card"><h2>By subject</h2>${r.bySubject.length ? `<div class="sbars">${r.bySubject.map((s) => `<div class="sbar"><span class="chip"><i style="background:${esc(s.subject.color)}"></i>${esc(s.subject.name)}</span><div class="track"><i style="width:${(s.minutes / maxSub) * 100}%;background:${esc(s.subject.color)}"></i></div><span class="h">${fmtH(hours(s.minutes))}</span></div>`).join('')}</div>` : '<p class="empty">No time logged.</p>'}</div>
  </div>
  <div class="grid two">
    <div class="card"><h2>Finished this week</h2>${r.completed.length ? `<table><thead><tr><th>Task</th><th class="num">Estimate</th><th class="num">Actual</th><th class="num">Diff</th></tr></thead><tbody>${r.completed.map((c) => {
      const diff = Math.round((c.actual - c.estimated) * 10) / 10;
      return `<tr><td>${esc(c.task.title)}<div class="muted" style="font-size:13px">${esc(c.subject ? c.subject.name : '')}</div></td><td class="num">${fmtH(c.estimated)}</td><td class="num">${fmtH(c.actual)}</td><td class="num ${diff > 0 ? 'down' : diff < 0 ? 'up' : ''}">${diff > 0 ? '+' : ''}${diff}h</td></tr>`;
    }).join('')}</tbody></table>` : '<p class="empty">No tasks finished this week.</p>'}</div>
    <div class="card"><h2>Insights</h2><ul class="insights">${r.insights.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>
  </div>`;
}

// ---------------------------------------------------------------- timer

function renderTimer() {
  const el = $('#timer');
  const t = lsGet(TIMER_KEY, null);
  const task = t && data.tasks.find((x) => x.id === t.task_id);
  if (!task) { el.hidden = true; if (t) lsSet(TIMER_KEY, null); return; }
  const secs = Math.max(0, Math.floor((Date.now() - t.started) / 1000));
  const clock = `${String(Math.floor(secs / 3600)).padStart(2, '0')}:${String(Math.floor((secs % 3600) / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
  el.hidden = false;
  el.innerHTML = `<span class="dot"></span><span class="clock">${clock}</span><span class="name">${esc(task.title)}</span><button data-act="stop">Stop &amp; log</button>`;
}

async function startTimer(taskId) {
  const current = lsGet(TIMER_KEY, null);
  if (current && current.task_id === taskId) return;
  if (current) await stopTimer();
  lsSet(TIMER_KEY, { task_id: taskId, started: Date.now() });
  render();
  toast('Timer started');
}

async function stopTimer() {
  const t = lsGet(TIMER_KEY, null);
  if (!t) return;
  lsSet(TIMER_KEY, null);
  const minutes = Math.round((Date.now() - t.started) / 60000);
  if (minutes < 1) { render(); toast('Under a minute, nothing logged'); return; }
  await act(() => store.addSession({ task_id: t.task_id, minutes: Math.min(minutes, 1440), started_at: new Date(t.started).toISOString() }), `Logged ${minutes} min`);
}

// ---------------------------------------------------------------- render & events

const VIEWS = { dashboard: viewDashboard, tasks: viewTasks, report: viewReport };

function currentView() {
  const v = location.hash.replace('#', '');
  return VIEWS[v] ? v : 'dashboard';
}

function render() {
  const view = currentView();
  document.querySelectorAll('.tabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.view === view ? 'page' : 'false'));
  const focusedId = document.activeElement && document.activeElement.id;
  // keep a half-typed task when the page re-renders (e.g. a timer starts)
  const draftForm = document.querySelector('[data-form="task"]');
  const draft = draftForm ? [...draftForm.elements].filter((x) => x.name).map((x) => [x.name, x.value]) : null;
  $('#app').innerHTML = VIEWS[view]() + `<footer class="foot">StudyTracker · ${store.mode === 'local' ? 'data stays in this browser' : 'connected to your server'} · <a href="https://github.com/3lwh/StudyTracker">source on GitHub</a></footer>`;
  if (focusedId && document.getElementById(focusedId)) document.getElementById(focusedId).focus();
  const form = document.querySelector('[data-form="task"]');
  if (form && draft && !justSubmitted) draft.forEach(([name, value]) => { if (form.elements[name]) form.elements[name].value = value; });
  justSubmitted = false;
  renderTimer();
  updateHint();
  if (ui.logFor) { const input = document.querySelector('[data-form="log"] input'); if (input) input.focus(); }
}

function updateHint() {
  const hint = $('#hint');
  if (!hint) return;
  const form = document.querySelector('[data-form="task"]');
  const sid = Number(form.subject_id.value);
  const raw = parseFloat(form.estimate_hours.value);
  const s = smartEstimate(data, sid, raw);
  if (!s || Math.abs(s.suggested - raw) < 0.25) { hint.innerHTML = ''; return; }
  const name = subjectById().get(sid).name;
  hint.innerHTML = `<div class="hint"><span><strong>Smart estimate:</strong> ${esc(name)} usually takes ${describeRatio(s.ratio)} (based on ${s.basedOn} finished tasks). Plan for <strong>${fmtH(s.suggested)}</strong>.</span>
    <button class="btn" type="button" data-act="use-estimate" data-v="${s.suggested}">Use ${fmtH(s.suggested)}</button></div>`;
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const id = Number(el.dataset.id);
  switch (el.dataset.act) {
    case 'toggle': {
      const t = data.tasks.find((x) => x.id === id);
      const done = t.status !== 'done';
      if (done && lsGet(TIMER_KEY, null)?.task_id === id) await stopTimer();
      await act(() => store.updateTask(id, { status: done ? 'done' : (minutesByTask(data.sessions).get(id) ? 'doing' : 'todo') }), done ? 'Nice work. Task done' : 'Task reopened');
      break;
    }
    case 'timer': await startTimer(id); break;
    case 'stop': await stopTimer(); break;
    case 'log': ui.logFor = id; render(); break;
    case 'cancel-log': ui.logFor = null; render(); break;
    case 'delete': {
      if (el.dataset.confirm) { await act(() => store.deleteTask(id), 'Task deleted'); break; }
      el.dataset.confirm = '1'; el.textContent = 'Confirm delete'; el.classList.remove('ghost');
      break;
    }
    case 'del-subject': {
      if (el.dataset.confirm) { await act(() => store.deleteSubject(id), 'Subject and its tasks deleted'); break; }
      el.dataset.confirm = '1'; el.textContent = '✓'; el.setAttribute('aria-label', 'Confirm: delete subject and its tasks');
      toast('Click ✓ to delete the subject and all its tasks');
      break;
    }
    case 'status': ui.status = el.dataset.v; render(); break;
    case 'week': ui.week = addDays(startOfWeek(ui.week), 7 * Number(el.dataset.v)); render(); break;
    case 'use-estimate': document.querySelector('[data-form="task"]').estimate_hours.value = el.dataset.v; updateHint(); break;
    case 'copy': {
      const md = reportMarkdown(weeklyReport(data, ui.week));
      try { await navigator.clipboard.writeText(md); toast('Report copied as Markdown'); } catch (err) { toast('Copy failed: your browser blocked clipboard access'); }
      break;
    }
    case 'reset': store.reset(); lsSet(TIMER_KEY, null); await refresh(); toast('Sample data restored'); break;
    case 'load-sample': await act(() => store.importData(sampleData()), 'Sample data loaded'); break;
    default: break;
  }
});

document.addEventListener('change', (e) => {
  if (e.target.matches('[data-act="subject-filter"]')) { ui.subject = e.target.value; render(); }
});

document.addEventListener('input', (e) => {
  if (e.target.closest('[data-form="task"]')) updateHint();
});

document.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const f = new FormData(form);
  switch (form.dataset.form) {
    case 'task':
      await act(async () => {
        await store.addTask({
          title: f.get('title'),
          subject_id: Number(f.get('subject_id')),
          estimate_hours: parseFloat(f.get('estimate_hours')),
          due_date: f.get('due_date') || null,
        });
        justSubmitted = true; // clear the form only once the task is saved
      }, 'Task added');
      break;
    case 'log': {
      const minutes = parseInt(f.get('minutes'), 10);
      ui.logFor = null;
      await act(() => store.addSession({ task_id: Number(form.dataset.id), minutes }), `Logged ${minutes} min`);
      break;
    }
    case 'subject': {
      const color = PALETTE[data.subjects.length % PALETTE.length];
      await act(() => store.addSubject(f.get('name'), color), 'Subject added');
      break;
    }
    case 'goal': {
      const goal = Math.max(1, Math.min(100, parseInt(f.get('goal'), 10) || 15));
      lsSet(GOAL_KEY, goal); render(); toast(`Weekly goal set to ${goal}h`);
      break;
    }
    default: break;
  }
});

window.addEventListener('hashchange', () => { ui.logFor = null; render(); window.scrollTo(0, 0); });

(async function start() {
  store = await connect();
  if (store.mode === 'local') {
    const demo = $('#demo');
    demo.hidden = false;
    demo.innerHTML = `<div class="wrap"><span><strong>Live demo.</strong> Sample data, saved only in this browser. Run the Flask server to keep your own.</span><button type="button" data-act="reset">Reset sample data</button></div>`;
  }
  await refresh();
  if (store.mode === 'server' && data.subjects.length === 0) {
    $('#app').insertAdjacentHTML('afterbegin', `<div class="card" style="margin-top:24px"><h2>Your tracker is empty</h2><p class="muted">Add a subject on the Tasks page, or load five weeks of sample data to explore.</p><button class="btn primary" data-act="load-sample">Load sample data</button></div>`);
  }
  setInterval(renderTimer, 1000);
})();

