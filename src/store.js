'use strict';
// In-memory reminder store. No database yet on purpose: the hackathon demo
// runs with a handful of elders, and a store that survives a restart is a
// later step (SQLite file is the obvious next move). Nothing here leaves
// the process; phone numbers are only ever dialled through Twilio.

let nextId = 1;

class ReminderStore {
  constructor() { this.reminders = new Map(); }

  // reminder: { elderName, phone, medicine, dose, doseTimes: ['08:00','20:00'], language }
  // doseTimes are "HH:MM" in Africa/Lagos.
  add(data) {
    const r = validate(data);
    r.id = String(nextId++);
    r.createdAt = new Date().toISOString();
    r.lastTakenAt = null;
    r.lastStatus = null; // 'taken' | 'missed' | 'snoozed' | null
    this.reminders.set(r.id, r);
    return { ...r };
  }

  get(id) { const r = this.reminders.get(String(id)); return r ? { ...r } : null; }

  list() { return [...this.reminders.values()].map(r => ({ ...r })); }

  update(id, patch) {
    const cur = this.reminders.get(String(id));
    if (!cur) return null;
    const merged = validate({ ...cur, ...patch, id: cur.id });
    merged.createdAt = cur.createdAt;
    merged.lastTakenAt = cur.lastTakenAt;
    merged.lastStatus = cur.lastStatus;
    this.reminders.set(merged.id, merged);
    return { ...merged };
  }

  remove(id) { return this.reminders.delete(String(id)); }

  markTaken(id, status = 'taken') {
    const r = this.reminders.get(String(id));
    if (!r) return null;
    r.lastTakenAt = new Date().toISOString();
    r.lastStatus = status;
    return { ...r };
  }

  // Reminders whose dose time matches this minute (Africa/Lagos).
  // date defaults to now; pass a Date in tests.
  dueNow(date = new Date()) {
    const hhmm = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lagos'
    }).format(date);
    return this.list().filter(r => r.doseTimes.includes(hhmm));
  }
}

function validate(data) {
  const s = v => (typeof v === 'string' ? v.trim() : '');
  const elderName = s(data.elderName);
  const phone = s(data.phone);
  const medicine = s(data.medicine);
  const dose = s(data.dose);
  if (!elderName) throw Object.assign(new Error('elderName is required'), { code: 'VALIDATION' });
  if (!phone) throw Object.assign(new Error('phone is required'), { code: 'VALIDATION' });
  if (!medicine) throw Object.assign(new Error('medicine is required'), { code: 'VALIDATION' });
  if (!dose) throw Object.assign(new Error('dose is required'), { code: 'VALIDATION' });
  const doseTimes = Array.isArray(data.doseTimes) ? data.doseTimes : [];
  if (!doseTimes.length) throw Object.assign(new Error('doseTimes needs at least one HH:MM time'), { code: 'VALIDATION' });
  for (const t of doseTimes) {
    if (!/^\d{2}:\d{2}$/.test(t)) throw Object.assign(new Error(`bad dose time: ${t}`), { code: 'VALIDATION' });
  }
  const { pickLanguage } = require('./languages');
  return { elderName, phone, medicine, dose, doseTimes, language: pickLanguage(data.language) };
}

module.exports = { ReminderStore };
