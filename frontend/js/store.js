// Data access. ServerStore talks to the Flask API; LocalStore keeps everything in
// the browser (used by the hosted demo, or when no server is running).
// Both expose the same methods and return the same shapes.
import { sampleData } from './seed.js';

class ApiError extends Error {}

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(json.error || `Request failed (${res.status})`);
  return json;
}

export class ServerStore {
  mode = 'server';
  async load() { return call('GET', 'api/export'); }
  addSubject(name, color) { return call('POST', 'api/subjects', { name, color }); }
  deleteSubject(id) { return call('DELETE', `api/subjects/${id}`); }
  addTask(task) { return call('POST', 'api/tasks', task); }
  updateTask(id, changes) { return call('PATCH', `api/tasks/${id}`, changes); }
  deleteTask(id) { return call('DELETE', `api/tasks/${id}`); }
  addSession(session) { return call('POST', 'api/sessions', session); }
  deleteSession(id) { return call('DELETE', `api/sessions/${id}`); }
  importData(data) { return call('POST', 'api/import', data); }
}

const KEY = 'studytracker:data:v1';
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export class LocalStore {
  mode = 'local';
  constructor() {
    try {
      this.data = JSON.parse(localStorage.getItem(KEY));
    } catch (e) {
      this.data = null;
    }
    if (!this.data || !Array.isArray(this.data.tasks)) this.data = sampleData();
    this.save();
  }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* storage may be unavailable */ }
  }
  nextId(list) { return list.reduce((m, x) => Math.max(m, x.id), 0) + 1; }
  async load() { return structuredClone(this.data); }
  async addSubject(name, color) {
    name = (name || '').trim();
    if (!name) throw new ApiError("'name' is required.");
    const existing = this.data.subjects.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (existing) throw new ApiError(`You already have a subject called '${existing.name}'.`);
    const s = { id: this.nextId(this.data.subjects), name, color };
    this.data.subjects.push(s); this.save(); return s;
  }
  async deleteSubject(id) {
    const taskIds = new Set(this.data.tasks.filter((t) => t.subject_id === id).map((t) => t.id));
    this.data.subjects = this.data.subjects.filter((s) => s.id !== id);
    this.data.tasks = this.data.tasks.filter((t) => !taskIds.has(t.id));
    this.data.sessions = this.data.sessions.filter((s) => !taskIds.has(s.task_id));
    this.save();
  }
  async addTask({ title, subject_id, estimate_hours, due_date }) {
    if (!title || !title.trim()) throw new ApiError("'title' is required.");
    if (!(estimate_hours > 0)) throw new ApiError("'estimate_hours' must be a number greater than 0.");
    const t = { id: this.nextId(this.data.tasks), title: title.trim(), subject_id, estimate_hours, due_date: due_date || null, status: 'todo', created_at: nowIso(), completed_at: null };
    this.data.tasks.push(t); this.save(); return t;
  }
  async updateTask(id, changes) {
    const t = this.data.tasks.find((x) => x.id === id);
    if (!t) throw new ApiError(`Task ${id} not found.`);
    Object.assign(t, changes);
    if ('status' in changes) t.completed_at = changes.status === 'done' ? nowIso() : null;
    this.save(); return { ...t };
  }
  async deleteTask(id) {
    this.data.tasks = this.data.tasks.filter((t) => t.id !== id);
    this.data.sessions = this.data.sessions.filter((s) => s.task_id !== id);
    this.save();
  }
  async addSession({ task_id, minutes, started_at, note }) {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new ApiError("'minutes' must be a whole number between 1 and 1440.");
    const s = { id: this.nextId(this.data.sessions), task_id, started_at: started_at || nowIso(), minutes, note: note || '' };
    this.data.sessions.push(s);
    const t = this.data.tasks.find((x) => x.id === task_id);
    if (t && t.status === 'todo') t.status = 'doing';
    this.save(); return s;
  }
  async deleteSession(id) {
    this.data.sessions = this.data.sessions.filter((s) => s.id !== id);
    this.save();
  }
  async importData(data) { this.data = structuredClone(data); this.save(); }
  reset() { this.data = sampleData(); this.save(); }
}

/** Use the server when one answers at api/health, otherwise run fully in the browser. */
export async function connect() {
  // Static hosting (the GitHub Pages demo) has no API: skip the probe.
  if (location.hostname.endsWith('github.io')) return new LocalStore();
  try {
    const res = await fetch('api/health', { cache: 'no-store' });
    if (res.ok && (await res.json()).status === 'ok') return new ServerStore();
  } catch (e) { /* no server */ }
  return new LocalStore();
}
