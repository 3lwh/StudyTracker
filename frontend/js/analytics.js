// Pure analytics over { subjects, tasks, sessions }. No DOM, no network:
// the same functions power the dashboard, the weekly report and the tests.

const DAY = 24 * 60 * 60 * 1000;
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Weeks run Sunday to Saturday (the Saudi work/study week).
export function startOfWeek(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

export function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

export function isoDate(date) {
  const d = new Date(date);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const hours = (minutes) => Math.round((minutes / 60) * 10) / 10;

/** Minutes logged per task id. */
export function minutesByTask(sessions) {
  const map = new Map();
  for (const s of sessions) map.set(s.task_id, (map.get(s.task_id) || 0) + s.minutes);
  return map;
}

export function actualHours(taskId, sessions) {
  return hours(sessions.filter((s) => s.task_id === taskId).reduce((a, s) => a + s.minutes, 0));
}

function inRange(iso, from, to) {
  const t = new Date(iso).getTime();
  return t >= from.getTime() && t < to.getTime();
}

/**
 * How actual time compares with the estimate, per subject, over completed tasks.
 * ratio 1.4 means "takes 40% longer than you estimate". Needs >= 2 completed tasks.
 */
export function estimationBySubject({ subjects, tasks, sessions }) {
  const spent = minutesByTask(sessions);
  return subjects
    .map((subject) => {
      const done = tasks.filter((t) => t.subject_id === subject.id && t.status === 'done');
      const est = done.reduce((a, t) => a + t.estimate_hours, 0);
      const act = done.reduce((a, t) => a + (spent.get(t.id) || 0) / 60, 0);
      return {
        subject,
        completed: done.length,
        estimated: Math.round(est * 10) / 10,
        actual: Math.round(act * 10) / 10,
        ratio: done.length >= 2 && est > 0 ? act / est : null,
      };
    })
    .sort((a, b) => b.actual - a.actual);
}

/** Calibrate a raw estimate with the subject's history ("smart estimate"). */
export function smartEstimate(data, subjectId, rawHours) {
  const row = estimationBySubject(data).find((r) => r.subject.id === subjectId);
  if (!row || row.ratio === null || !(rawHours > 0)) return null;
  const suggested = Math.round(rawHours * row.ratio * 2) / 2; // nearest half hour
  return { ratio: row.ratio, suggested: Math.max(0.5, suggested), basedOn: row.completed };
}

/** Human description of a ratio, e.g. 1.38 -> "38% longer than estimated". */
export function describeRatio(ratio) {
  const pct = Math.round(Math.abs(ratio - 1) * 100);
  if (pct < 8) return 'right on your estimates';
  return ratio > 1 ? `${pct}% longer than estimated` : `${pct}% faster than estimated`;
}

/** Consecutive days with any logged time, ending on `day` (or the day before if `day` has none yet). */
export function streak(sessions, day = new Date()) {
  const days = new Set(sessions.map((s) => isoDate(s.started_at)));
  let cursor = new Date(day);
  if (!days.has(isoDate(cursor))) cursor = addDays(cursor, -1);
  let count = 0;
  while (days.has(isoDate(cursor))) {
    count += 1;
    cursor = addDays(cursor, -1);
  }
  return count;
}

/** Everything the weekly report shows, for the week containing `anyDayInWeek`. */
export function weeklyReport(data, anyDayInWeek, now = new Date()) {
  const { subjects, tasks, sessions } = data;
  const start = startOfWeek(anyDayInWeek);
  const end = addDays(start, 7);
  const prevStart = addDays(start, -7);
  const subjectOf = new Map(tasks.map((t) => [t.id, t.subject_id]));
  const subjectById = new Map(subjects.map((s) => [s.id, s]));

  // A week still in progress is compared with the same point of the week before.
  const partial = now >= start && now < end;
  const prevEnd = partial ? new Date(prevStart.getTime() + (now - start)) : start;
  const week = sessions.filter((s) => inRange(s.started_at, start, end));
  const prev = sessions.filter((s) => inRange(s.started_at, prevStart, prevEnd));
  const totalMin = week.reduce((a, s) => a + s.minutes, 0);
  const prevMin = prev.reduce((a, s) => a + s.minutes, 0);

  // minutes per day, split by subject (for the stacked chart)
  const byDay = DAYS.map((label, i) => {
    const dayStart = addDays(start, i);
    const daySessions = week.filter((s) => inRange(s.started_at, dayStart, addDays(dayStart, 1)));
    const parts = new Map();
    for (const s of daySessions) {
      const sid = subjectOf.get(s.task_id);
      parts.set(sid, (parts.get(sid) || 0) + s.minutes);
    }
    return {
      label,
      date: isoDate(dayStart),
      minutes: daySessions.reduce((a, s) => a + s.minutes, 0),
      parts: [...parts].map(([sid, minutes]) => ({ subject: subjectById.get(sid), minutes })),
    };
  });

  const bySubject = subjects
    .map((subject) => ({
      subject,
      minutes: week.filter((s) => subjectOf.get(s.task_id) === subject.id).reduce((a, s) => a + s.minutes, 0),
    }))
    .filter((r) => r.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);

  const spent = minutesByTask(sessions);
  const completed = tasks
    .filter((t) => t.completed_at && inRange(t.completed_at, start, end))
    .map((t) => ({
      task: t,
      subject: subjectById.get(t.subject_id),
      estimated: t.estimate_hours,
      actual: hours(spent.get(t.id) || 0),
    }));
  const estSum = completed.reduce((a, c) => a + c.estimated, 0);
  const actSum = completed.reduce((a, c) => a + c.actual, 0);
  const accuracy = estSum > 0 ? actSum / estSum : null;

  const activeDays = byDay.filter((d) => d.minutes > 0).length;
  const daysElapsed = partial ? Math.min(7, Math.floor((now - start) / DAY) + 1) : 7;
  const best = byDay.reduce((a, d) => (d.minutes > a.minutes ? d : a), byDay[0]);
  const change = prevMin > 0 ? (totalMin - prevMin) / prevMin : null;

  const report = {
    start: isoDate(start),
    end: isoDate(addDays(end, -1)),
    totalHours: hours(totalMin),
    prevHours: hours(prevMin),
    change,
    partial,
    activeDays,
    daysElapsed,
    bestDay: best.minutes > 0 ? best : null,
    byDay,
    bySubject,
    completed,
    accuracy,
    sessions: week.length,
  };
  report.insights = insights(report, estimationBySubject(data));
  return report;
}

function insights(r, estimation) {
  const out = [];
  if (r.totalHours === 0) {
    out.push('No study time logged this week yet.');
    return out;
  }
  if (r.change !== null) {
    const pct = Math.round(Math.abs(r.change) * 100);
    const when = r.partial ? 'at this point last week' : 'the week before';
    if (pct >= 5) out.push(`You studied ${pct}% ${r.change > 0 ? 'more' : 'less'} than ${when} (${r.totalHours}h vs ${r.prevHours}h).`);
    else out.push(`You're keeping the same pace as ${when} (${r.totalHours}h).`);
  }
  if (r.bySubject.length) {
    const top = r.bySubject[0];
    const share = Math.round((top.minutes / (r.totalHours * 60)) * 100);
    out.push(`${top.subject.name} took ${share}% of your time.`);
  }
  if (r.bestDay) out.push(`${fullDay(r.bestDay.label)} was your most productive day (${hours(r.bestDay.minutes)}h).`);
  if (r.accuracy !== null) {
    const words = describeRatio(r.accuracy);
    out.push(words.startsWith('right') ? 'Tasks you finished landed right on your estimates.' : `Tasks you finished took ${words} overall.`);
  }
  const worst = estimation.filter((e) => e.ratio !== null).sort((a, b) => b.ratio - a.ratio)[0];
  if (worst && worst.ratio > 1.15) {
    out.push(`Plan extra time for ${worst.subject.name}: it usually takes ${describeRatio(worst.ratio)}.`);
  }
  if (r.daysElapsed >= 3 && r.activeDays <= r.daysElapsed / 2) {
    out.push(`You studied on ${r.activeDays} of ${r.daysElapsed} days${r.partial ? ' so far' : ''}. Shorter, more frequent sessions are easier to keep up.`);
  }
  return out;
}

const fullDay = (d) => ({ Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' })[d];

/** Plain-text/Markdown version of a weekly report, for copying into notes or chat. */
export function reportMarkdown(r) {
  const lines = [
    `# Study report: ${r.start} to ${r.end}`,
    '',
    `- Total: **${r.totalHours}h** across ${r.sessions} sessions on ${r.activeDays} days`,
    r.change !== null ? `- Change vs ${r.partial ? 'the same point last week' : 'last week'}: ${r.change >= 0 ? '+' : ''}${Math.round(r.change * 100)}%` : '- Change vs last week: no data',
    r.accuracy !== null ? `- Estimation: finished tasks took ${describeRatio(r.accuracy)}` : '- Estimation: no tasks finished',
    '',
    '## By subject',
    ...r.bySubject.map((s) => `- ${s.subject.name}: ${hours(s.minutes)}h`),
    '',
    '## Finished',
    ...(r.completed.length ? r.completed.map((c) => `- ${c.task.title} (${c.subject ? c.subject.name : ''}): ${c.actual}h of ${c.estimated}h estimated`) : ['- Nothing finished this week']),
    '',
    '## Insights',
    ...r.insights.map((i) => `- ${i}`),
  ];
  return lines.join('\n');
}

/** Numbers for the dashboard header. */
export function dashboard(data, now = new Date(), weeklyGoalHours = 15) {
  const today = isoDate(now);
  const todayMin = data.sessions.filter((s) => isoDate(s.started_at) === today).reduce((a, s) => a + s.minutes, 0);
  const report = weeklyReport(data, now, now);
  const open = data.tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.id - b.id);
  const overdue = open.filter((t) => t.due_date && t.due_date < today);
  return {
    todayHours: hours(todayMin),
    week: report,
    goal: weeklyGoalHours,
    goalProgress: weeklyGoalHours > 0 ? Math.min(report.totalHours / weeklyGoalHours, 1) : 0,
    streak: streak(data.sessions, now),
    open,
    overdue,
    estimation: estimationBySubject(data),
  };
}

export { DAY };
