// Deterministic sample data relative to "now": five weeks of a student's term.
// Used by the hosted demo and by the "Load sample data" button on an empty server.
import { addDays, isoDate, startOfWeek } from './analytics.js';

function rng(seed) {
  // mulberry32: small, fast, repeatable
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SUBJECTS = [
  { id: 1, name: 'Algorithms', color: '#2563eb', bias: 1.42 },
  { id: 2, name: 'Databases', color: '#d97706', bias: 1.08 },
  { id: 3, name: 'Software Architecture', color: '#7c3aed', bias: 0.88 },
  { id: 4, name: 'Statistics', color: '#059669', bias: 1.24 },
  { id: 5, name: 'Technical Writing', color: '#db2777', bias: 1.0 },
];

const TITLES = {
  1: ['Dynamic programming problem set', 'Graph traversal (BFS/DFS) notes', 'Shortest paths: Dijkstra vs Bellman-Ford', 'Greedy algorithms quiz prep', 'Big-O practice questions', 'Minimum spanning trees lab'],
  2: ['Normalize the library schema to 3NF', 'SQL joins practice', 'Indexing and query plans reading', 'ER diagram for course project', 'Transactions and isolation levels'],
  3: ['Layered vs microservices comparison', 'Write architecture decision record', 'C4 diagrams for capstone', 'Design patterns review'],
  4: ['Hypothesis testing worksheet', 'Regression lab report', 'Probability distributions review', 'Midterm past paper'],
  5: ['Draft project proposal', 'Edit literature review', 'Prepare presentation slides'],
};

export function sampleData(now = new Date()) {
  const rand = rng(20261214);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const between = (a, b) => a + rand() * (b - a);
  const firstWeek = addDays(startOfWeek(now), -28);

  const subjects = SUBJECTS.map(({ id, name, color }) => ({ id, name, color }));
  const tasks = [];
  const sessions = [];
  let taskId = 1;
  let sessionId = 1;
  const used = {};

  const addTask = (subject, createdDay, estimate, status, dueDay, workDays, pct) => {
    const pool = TITLES[subject.id];
    used[subject.id] = (used[subject.id] || 0) + 1;
    const title = pool[(used[subject.id] - 1) % pool.length];
    const id = taskId++;
    const created = new Date(createdDay);
    created.setHours(9, 0, 0, 0);
    // actual effort follows the subject's bias with some noise
    const targetMin = Math.round(estimate * subject.bias * between(0.85, 1.15) * 60 * pct);
    let left = targetMin;
    let lastStart = null;
    for (let d = 0; left > 0 && d < workDays.length; d++) {
      const day = workDays[d];
      const chunk = d === workDays.length - 1 ? left : Math.min(left, Math.round(between(30, 95) / 5) * 5);
      const start = new Date(day);
      start.setHours(Math.floor(between(8, 21)), pick([0, 15, 30, 45]), 0, 0);
      if (start > now) break;
      sessions.push({ id: sessionId++, task_id: id, started_at: start.toISOString(), minutes: Math.max(5, chunk), note: '' });
      left -= chunk;
      lastStart = start;
    }
    const completedAt = status === 'done' && lastStart ? new Date(Math.min(lastStart.getTime() + 60 * 60 * 1000, now.getTime())) : null;
    tasks.push({
      id,
      title,
      subject_id: subject.id,
      estimate_hours: estimate,
      due_date: dueDay ? isoDate(dueDay) : null,
      status: status === 'done' && !completedAt ? 'doing' : status,
      created_at: created.toISOString(),
      completed_at: completedAt ? completedAt.toISOString() : null,
    });
  };

  // Finished work across the past weeks: each task spread over 2-4 nearby days.
  const today = new Date(now);
  for (let w = 0; w < 5; w++) {
    const weekStart = addDays(firstWeek, w * 7);
    const perWeek = w === 4 ? 2 : 4;
    for (let i = 0; i < perWeek; i++) {
      const subject = SUBJECTS[(w * 3 + i) % SUBJECTS.length];
      const startDay = addDays(weekStart, Math.floor(between(0, 3)));
      const span = 2 + Math.floor(rand() * 3);
      const days = Array.from({ length: span }, (_, k) => addDays(startDay, k + Math.floor(rand() * 2)));
      if (days[days.length - 1] > today) continue;
      addTask(subject, addDays(startDay, -1), pick([1.5, 2, 2.5, 3, 4]), 'done', addDays(startDay, span + 1), days, 1);
    }
  }

  // Work in progress and upcoming tasks.
  const recent = [addDays(today, -2), addDays(today, -1), today].filter((d) => d <= today);
  addTask(SUBJECTS[0], addDays(today, -3), 4, 'doing', addDays(today, 3), recent, 0.55);
  addTask(SUBJECTS[3], addDays(today, -2), 3, 'doing', addDays(today, 5), recent.slice(1), 0.4);
  addTask(SUBJECTS[1], addDays(today, -1), 2, 'todo', addDays(today, 2), [], 0);
  addTask(SUBJECTS[2], addDays(today, -1), 3, 'todo', addDays(today, 8), [], 0);
  addTask(SUBJECTS[4], addDays(today, -6), 1.5, 'todo', addDays(today, -1), [], 0);

  sessions.sort((a, b) => a.started_at.localeCompare(b.started_at));
  sessions.forEach((s, i) => { s.id = i + 1; });
  return { subjects, tasks, sessions };
}
