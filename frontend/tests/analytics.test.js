import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startOfWeek, isoDate, weeklyReport, estimationBySubject, smartEstimate,
  describeRatio, streak, reportMarkdown, dashboard,
} from '../js/analytics.js';
import { sampleData } from '../js/seed.js';

const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h).toISOString();

const NOW = new Date(2026, 11, 20, 12); // a later week, so 6–12 Dec is complete

// Week of Sun 6 Dec – Sat 12 Dec 2026, plus the week before.
const data = {
  subjects: [{ id: 1, name: 'Algorithms', color: '#2563eb' }, { id: 2, name: 'Databases', color: '#d97706' }],
  tasks: [
    { id: 1, title: 'DP set', subject_id: 1, estimate_hours: 2, status: 'done', completed_at: at(2026, 12, 7, 20), due_date: null },
    { id: 2, title: 'Graphs', subject_id: 1, estimate_hours: 2, status: 'done', completed_at: at(2026, 12, 9, 20), due_date: null },
    { id: 3, title: 'SQL joins', subject_id: 2, estimate_hours: 2, status: 'done', completed_at: at(2026, 12, 10, 20), due_date: null },
    { id: 4, title: 'Indexes', subject_id: 2, estimate_hours: 2, status: 'done', completed_at: at(2026, 11, 30, 20), due_date: null },
    { id: 5, title: 'Open task', subject_id: 2, estimate_hours: 1, status: 'todo', completed_at: null, due_date: '2026-12-01' },
  ],
  sessions: [
    { id: 1, task_id: 1, started_at: at(2026, 12, 6), minutes: 90 },
    { id: 2, task_id: 1, started_at: at(2026, 12, 7), minutes: 90 },   // task 1: 3h vs 2h
    { id: 3, task_id: 2, started_at: at(2026, 12, 9), minutes: 180 },  // task 2: 3h vs 2h
    { id: 4, task_id: 3, started_at: at(2026, 12, 10), minutes: 120 }, // task 3: 2h vs 2h
    { id: 5, task_id: 4, started_at: at(2026, 11, 30), minutes: 120 }, // previous week
  ],
};

test('weeks start on Sunday', () => {
  assert.equal(isoDate(startOfWeek(new Date(2026, 11, 10))), '2026-12-06');
  assert.equal(isoDate(startOfWeek(new Date(2026, 11, 6, 23))), '2026-12-06');
  assert.equal(isoDate(startOfWeek(new Date(2026, 11, 5))), '2026-11-29');
});

test('weekly report totals, change and per-day split', () => {
  const r = weeklyReport(data, new Date(2026, 11, 8), NOW);
  assert.equal(r.start, '2026-12-06');
  assert.equal(r.end, '2026-12-12');
  assert.equal(r.totalHours, 8);
  assert.equal(r.prevHours, 2);
  assert.equal(r.change, 3); // +300%
  assert.equal(r.activeDays, 4);
  assert.deepEqual(r.byDay.map((d) => d.minutes), [90, 90, 0, 180, 120, 0, 0]);
  assert.equal(r.bestDay.label, 'Wed');
  assert.deepEqual(r.bySubject.map((s) => [s.subject.name, s.minutes]), [['Algorithms', 360], ['Databases', 120]]);
});

test('weekly report estimation accuracy uses tasks finished that week', () => {
  const r = weeklyReport(data, new Date(2026, 11, 8), NOW);
  assert.deepEqual(r.completed.map((c) => c.task.id), [1, 2, 3]);
  assert.equal(r.accuracy, 8 / 6);
});

test('insights explain the week in plain sentences', () => {
  const r = weeklyReport(data, new Date(2026, 11, 8), NOW);
  assert.match(r.insights[0], /300% more than the week before/);
  assert.ok(r.insights.some((i) => /Algorithms took 75% of your time/.test(i)));
  assert.ok(r.insights.some((i) => /Wednesday was your most productive day/.test(i)));
  assert.ok(r.insights.some((i) => /Plan extra time for Algorithms: it usually takes 50% longer/.test(i)));
});

test('empty week says so', () => {
  const r = weeklyReport(data, new Date(2026, 10, 15), NOW);
  assert.equal(r.totalHours, 0);
  assert.deepEqual(r.insights, ['No study time logged this week yet.']);
});

test('estimation by subject needs two finished tasks for a ratio', () => {
  const rows = estimationBySubject(data);
  const algo = rows.find((r) => r.subject.name === 'Algorithms');
  const db = rows.find((r) => r.subject.name === 'Databases');
  assert.equal(algo.ratio, 1.5);
  assert.equal(db.ratio, 1);
  const one = estimationBySubject({ ...data, tasks: data.tasks.filter((t) => t.id !== 2) });
  assert.equal(one.find((r) => r.subject.name === 'Algorithms').ratio, null);
});

test('smart estimate calibrates to the nearest half hour', () => {
  assert.deepEqual(smartEstimate(data, 1, 3), { ratio: 1.5, suggested: 4.5, basedOn: 2 });
  assert.equal(smartEstimate(data, 1, 0), null);
  assert.equal(smartEstimate(data, 99, 2), null);
});

test('ratios are described in words', () => {
  assert.equal(describeRatio(1.38), '38% longer than estimated');
  assert.equal(describeRatio(0.8), '20% faster than estimated');
  assert.equal(describeRatio(1.03), 'right on your estimates');
});

test('streak counts consecutive days and tolerates an empty today', () => {
  const s = [at(2026, 12, 8), at(2026, 12, 9), at(2026, 12, 10)].map((started_at, i) => ({ id: i, task_id: 1, started_at, minutes: 30 }));
  assert.equal(streak(s, new Date(2026, 11, 10, 22)), 3);
  assert.equal(streak(s, new Date(2026, 11, 11, 9)), 3);
  assert.equal(streak(s, new Date(2026, 11, 12, 9)), 0);
});

test('markdown export contains the key numbers', () => {
  const md = reportMarkdown(weeklyReport(data, new Date(2026, 11, 8), NOW));
  assert.match(md, /# Study report: 2026-12-06 to 2026-12-12/);
  assert.match(md, /Total: \*\*8h\*\* across 4 sessions on 4 days/);
  assert.match(md, /- DP set \(Algorithms\): 3h of 2h estimated/);
});

test('dashboard sorts open tasks by due date and flags overdue', () => {
  const d = dashboard(data, new Date(2026, 11, 8, 12), 10);
  assert.equal(d.open.length, 1);
  assert.equal(d.overdue.length, 1);
  assert.equal(d.goalProgress, 0.8);
});

test('sample data is consistent', () => {
  const s = sampleData(new Date(2026, 11, 14, 16));
  const taskIds = new Set(s.tasks.map((t) => t.id));
  const subjectIds = new Set(s.subjects.map((x) => x.id));
  assert.ok(s.tasks.length >= 15);
  assert.ok(s.sessions.length >= 40);
  assert.ok(s.sessions.every((x) => taskIds.has(x.task_id) && x.minutes > 0));
  assert.ok(s.tasks.every((t) => subjectIds.has(t.subject_id) && t.estimate_hours > 0));
  assert.ok(s.tasks.filter((t) => t.status === 'done').every((t) => t.completed_at));
  assert.ok(s.sessions.every((x) => new Date(x.started_at) <= new Date(2026, 11, 14, 16)));
  const algo = estimationBySubject(s).find((r) => r.subject.name === 'Algorithms');
  assert.ok(algo.ratio > 1.2, 'Algorithms should be underestimated in the sample');
});

test('a week in progress is compared with the same point of the previous week', () => {
  // Thursday 10 Dec, 23:00: 8h so far; last week up to Thu 3 Dec 23:00 had 2h (Mon 30 Nov).
  const r = weeklyReport(data, new Date(2026, 11, 10), new Date(2026, 11, 10, 23));
  assert.equal(r.partial, true);
  assert.equal(r.totalHours, 8);
  assert.equal(r.prevHours, 2);
  assert.equal(r.daysElapsed, 5);
  assert.match(r.insights[0], /300% more than at this point last week/);
  // a session later in the previous week (Fri 4 Dec) must not count yet
  const later = { ...data, sessions: [...data.sessions, { id: 9, task_id: 4, started_at: at(2026, 12, 4), minutes: 60 }] };
  assert.equal(weeklyReport(later, new Date(2026, 11, 10), new Date(2026, 11, 10, 23)).prevHours, 2);
  assert.equal(weeklyReport(later, new Date(2026, 11, 10), NOW).prevHours, 3);
});
