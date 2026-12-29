import fs from 'node:fs';
import webpush from 'web-push';

const path = process.argv[2] || 'push-state.json';
const state = JSON.parse(fs.readFileSync(path, 'utf8'));
let changed = false;
function save() { fs.writeFileSync(path, JSON.stringify(state, null, 2) + '\n'); }

if (!state.subscription || !state.subscription.endpoint) {
  console.log('No subscription yet; nothing to send.');
  process.exit(0);
}

const TZ = state.timezone || 'Europe/Warsaw';
function partsInTz(date) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  const o = {};
  for (const p of fmt.formatToParts(date)) o[p.type] = p.value;
  return o;
}
function addDaysStr(s, n) { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

const now = new Date();
const p = partsInTz(now);
const today = p.year + '-' + p.month + '-' + p.day;
const nowMin = (+p.hour) * 60 + (+p.minute);
const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const dow = dowMap[p.weekday];

function toMin(t) { if (!t || !/^\d{2}:\d{2}$/.test(t)) return null; const a = t.split(':'); return (+a[0]) * 60 + (+a[1]); }
function due(t, win) { const m = toMin(t); if (m === null) return false; const diff = nowMin - m; return diff >= 0 && diff <= (win || 120); }
function inQuiet(q) {
  if (!q || !q.on) return false;
  const cur = p.hour + ':' + p.minute, f = q.from || '23:00', t = q.to || '08:00';
  return f <= t ? (cur >= f && cur < t) : (cur >= f || cur < t);
}

const rem = state.rem || {};
state.lastSent = state.lastSent || {};
const cutoff = addDaysStr(today, -2);
for (const k of Object.keys(state.lastSent)) { const m = k.match(/\d{4}-\d{2}-\d{2}/); if (m && m[0] < cutoff) { delete state.lastSent[k]; changed = true; } }

async function send(title, body, key) {
  if (!state.subscription || !state.subscription.endpoint) return;
  if (state.lastSent[key]) return;
  if (Array.isArray(state.firedToday) && state.firedToday.includes(key)) { state.lastSent[key] = Date.now(); changed = true; return; }
  try {
    const resp = await webpush.sendNotification(state.subscription, JSON.stringify({ title, body, key }), {
      vapidDetails: {
        subject: process.env.VAPID_SUBJECT || 'https://paczarja.github.io/Moonlit/',
        publicKey: process.env.VAPID_PUBLIC_KEY,
        privateKey: process.env.VAPID_PRIVATE_KEY
      },
      TTL: 3600,
      urgency: 'high'
    });
    state.lastSent[key] = Date.now();
    changed = true;
    console.log('sent', key, 'status=' + (resp && resp.statusCode));
  } catch (e) {
    const code = e.statusCode;
    console.log('send failed', key, code, e.message);
    changed = true;
    if (code === 410 || code === 404) {
      state.subDead = state.subscription.endpoint;
      state.subscription = null;
      console.log('subscription gone; cleared');
    }
  }
}

if (!inQuiet(rem.quiet)) {
  const habits = state.habits || [];
  let snapToday = true;
  try { const sp = partsInTz(new Date(state.updatedAt)); snapToday = (sp.year + '-' + sp.month + '-' + sp.day) === today; } catch (e) {}
  const done = new Set(snapToday ? (state.doneToday || []) : []);

  if (rem.morning && rem.morning.on && due(rem.morning.t)) {
    const t = habits.find(h => !done.has(h.id));
    await send('Moonlit morning', t ? ('Your tiny first step: ' + t.low) : 'Every star is lit today. Rest easy.', 'morning-' + today);
  }
  if (rem.habits && rem.habits.on && due(rem.habits.t)) {
    const left = habits.filter(h => !done.has(h.id));
    if (left.length) await send('Still shining', left.length + ' habit' + (left.length > 1 ? 's' : '') + ' left: ' + left.map(h => h.t).join(', ') + '. The tiny version counts.', 'habits-' + today);
  }
  for (const h of habits) {
    if (h.rem && due(h.rem) && !done.has(h.id)) await send('Gentle nudge', h.t + ' - tiny version: ' + h.low, 'habit-' + h.id + '-' + today + '-' + h.rem);
  }
  if (rem.evening && rem.evening.on && due(rem.evening.t) && (!snapToday || !state.moodToday)) {
    await send('Evening log', 'How was today? Log your mood, sleep and steps whenever you are ready.', 'evening-' + today);
  }
  if (rem.bed && rem.bed.on && due(rem.bed.t)) {
    await send('Wind down', 'Time to dim the lights and put the phone across the room.', 'bed-' + today);
  }
  if (rem.sunday && rem.sunday.on && dow === 0 && due(rem.sunday.t)) {
    await send('Sunday review', 'What went well, what felt heavy, one gentle change for next week? It is waiting in Reflect.', 'sunday-' + today);
  }
  if (rem.exams && rem.exams.on && due('08:00')) {
    for (const e of (state.exams || [])) {
      if (e.d === today) await send('Exam day', 'Today: ' + (e.t || 'exam') + '. One step at a time.', 'exam-' + e.d + '-' + (e.t || ''));
      else if (e.d === addDaysStr(today, 2)) await send('Exam in 2 days', (e.t || 'Exam') + ' is in 2 days. A calm study block counts.', 'exam2-' + e.d + '-' + (e.t || ''));
    }
  }
  const suppDone = new Set(snapToday ? (state.suppDoneToday || []) : []);
  for (const sp of (state.supp || [])) {
    if (sp.on === false || suppDone.has(sp.id) || !sp.time) continue;
    if (due(sp.time)) await send(sp.name || 'Supplement', 'Medicine: ' + (sp.name || ''), 'supp-' + sp.id + '-' + today + '-' + sp.time);
  }

  const events = state.events || [];
  function evOccursOn(e, ymd) {
    if (!e.d) return false;
    if (e.rep === 'Yearly') {
      const pp = String(e.d).split('-'); if (pp.length < 3) return false;
      const yy = +ymd.slice(0, 4), leap = (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
      let dd = +pp[2]; if (+pp[1] === 2 && dd === 29 && !leap) dd = 28;
      return ymd.slice(5) === String(pp[1]).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    }
    if (e.rep === 'Weekly' || e.rep === true) {
      if (ymd < e.d) return false;
      if (e.until && ymd > e.until) return false;
      return ((Date.parse(ymd + 'T12:00:00Z') - Date.parse(e.d + 'T12:00:00Z')) / 86400000) % 7 === 0;
    }
    return e.d === ymd;
  }
  for (let ei = 0; ei < events.length; ei++) {
    const e = events[ei], leadMap = { '1 day before': 1, '2 days before': 2, '7 days before': 7 };
    const lead = leadMap[String(e.remind || 'No reminder')];
    if (!lead) continue;
    const target = addDaysStr(today, lead);
    if (!evOccursOn(e, target)) continue;
    if (nowMin < 480) continue;
    const id = e.id || ('ev' + ei);
    await send(e.t || 'Plan reminder', (lead === 1 ? 'Tomorrow: ' : 'In ' + lead + ' days: ') + (e.t || 'your plan') + (e.time ? ' at ' + e.time + (e.end ? '-' + e.end : '') : ''), 'ev-' + id + '-' + target + '-lead' + lead);
  }

  const custom = rem.custom || [];
  for (let i = 0; i < custom.length; i++) {
    const c = custom[i];
    if (!c.on || !due(c.time)) continue;
    let ok = false;
    if (c.rep === 'daily') ok = true;
    else if (c.rep === 'weekdays') ok = dow >= 1 && dow <= 5;
    else if (c.rep === 'once') ok = (c.date === today);
    else if (c.rep === 'weekly' && c.date) ok = new Date(c.date + 'T12:00:00Z').getUTCDay() === dow;
    if (ok) await send(c.t || 'Reminder', c.rep === 'once' ? 'One-time reminder' : 'Your reminder.', 'custom-' + i + '-' + today + '-' + c.time + (c.rep === 'once' ? '-' + (c.date || '') : ''));
  }
}

if (changed) save();
console.log('done', now.toISOString(), today, p.hour + ':' + p.minute, 'changed=' + changed);
