// Roster demo seed (workflow fix 2, 2026-12-05): one made-up restaurant
// roster for the looks pass in /naoki-qs and for ui-checks, so every
// click-through sees the same stations, rows, people, covers ("both"
// included), day offs, leave, an absent with a cover, a short row and one
// past week. All names are invented. Nothing here is restaurant data.
//
// It drives the real API as "Test Supervisor RA" (the way a supervisor
// would), so it seeds only what the app itself accepts.
//
// Use (a throwaway database only; the server must be running on it):
//   DB_PATH=server/db/preview.db npm run reseed
//   DB_PATH=server/db/preview.db npm run seed:test
//   DB_PATH=server/db/preview.db PORT=3100 node server/index.js
//   node scripts/seed-roster-demo.js --url http://localhost:3100 [--week 2026-12-07]
//
// --week is the Monday of the week to show (default: next Monday). The week
// before it is the past week. Refuses port 3000 (the live app) and a site that
// already has stations, so it never doubles up.

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE = opt('url', 'http://localhost:3100').replace(/\/$/, '');
const SITE = opt('site', 'RA');
if (/:3000$/.test(BASE)) {
  console.error('seed-roster-demo refused: port 3000 is the live app. Run it against a preview server.');
  process.exit(1);
}

const iso = d => d.toISOString().slice(0, 10);
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
function nextMonday() {
  const d = new Date();
  const today = iso(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 Sun
  return addDays(today, dow === 1 ? 7 : (8 - dow) % 7 || 7);
}
const WEEK = opt('week', nextMonday());
const PAST = addDays(WEEK, -7);
const day = (monday, i) => addDays(monday, i); // 0 Mon .. 6 Sun

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json.error || ''}`);
  return json;
}

// The layout, as on the paper roster: station, rows (name, kind, minimum).
const STATIONS = [
  { name: 'Cashier', kitchen: 0, rows: [['9AM', 'OPENER', 1]] },
  { name: 'Kitchen', kitchen: 1, rows: [['Opener 9AM-8PM', 'OPENER', 2], ['Closer 2PM-12MN', 'CLOSER', 3]] },
  { name: 'Commissary', kitchen: 1, min: 1, rows: [] },
  { name: 'Dining', kitchen: 0, rows: [['Opener 9AM-8PM', 'OPENER', 2], ['Closer 2PM-12MN', 'CLOSER', 2]] },
  { name: 'Bar', kitchen: 0, min: 1, rows: [] },
];

// 30 invented people: name, main station, usual break.
const PEOPLE = [
  ['Sam', 'Cashier', '1-2'], ['Tia', 'Cashier', '2-3'], ['Uma', 'Cashier', '2-3'],
  ['Ana', 'Kitchen', '1-2'], ['Ben', 'Kitchen', '1-2'], ['Bo', 'Kitchen', '1-2'], ['Carl', 'Kitchen', '2-3'],
  ['Cy', 'Kitchen', '2-3'], ['Dan', 'Kitchen', '5-6'], ['Eli', 'Kitchen', '5-6'], ['Ivy', 'Kitchen', '1-2'],
  ['Ken', 'Kitchen', '5-6'], ['Lea', 'Kitchen', '6-7'], ['Max', 'Kitchen', '6-7'], ['Oli', 'Kitchen', '1-2'],
  ['Yul', 'Commissary', '12-1'], ['Zed', 'Commissary', '12-1'],
  ['Gil', 'Dining', '2-3'], ['Hal', 'Dining', '2-3'], ['Joy', 'Dining', '2-3'], ['Pia', 'Dining', '2-3'],
  ['Quin', 'Dining', '3-4'], ['Rae', 'Dining', '3-4'], ['Ross', 'Dining', '4-5'], ['Sol', 'Dining', '4-5'],
  ['Val', 'Dining', '4-5'], ['Wes', 'Dining', '4-5'],
  ['Fe', 'Bar', '3-4'], ['Nia', 'Bar', '3-4'], ['Xia', 'Bar', '3-4'],
];

// Covers (ADR-131), in cover order per station; both = can also work it on top of their own.
const COVERS = [
  ['Dining', 'Xia', 0], ['Dining', 'Tia', 1],
  ['Kitchen', 'Zed', 1],
  ['Bar', 'Ross', 0],
];

// Day offs, the same weekday both weeks (Start the week copies them): 0 = Monday.
// Wednesday leaves the Kitchen one short with its cover off too (red);
// Thursday leaves Dining two short: Xia moves over from the Bar and Tia
// ("both") adds it on top of the Cashier (amber, made by Fill).
const DAY_OFFS = {
  Ivy: 0, Ken: 0, Lea: 0, Yul: 0, Nia: 0, Val: 0, Sol: 0, Rae: 0,
  Tia: 1, Ben: 1, Fe: 1, Gil: 1, Max: 1,
  Eli: 2, Dan: 2, Ana: 2, Bo: 2, Carl: 2, Oli: 2, Cy: 2, Zed: 2,
  Joy: 3, Sam: 3, Ross: 3, Quin: 3, Hal: 3, Wes: 3, Pia: 3, Uma: 3,
  Xia: 6,
};

async function main() {
  const users = await call('GET', '/auth/users');
  const sup = users.find(u => u.name === `Test Supervisor ${SITE}`);
  if (!sup) throw new Error(`No "Test Supervisor ${SITE}" login: run npm run seed:test on this database first`);
  await call('POST', '/auth/login', { user_id: sup.id });

  const existing = await call('GET', `/stations?site=${encodeURIComponent(SITE)}`).catch(() => ({ stations: [] }));
  if ((existing.stations || []).length) {
    console.error(`seed-roster-demo refused: ${SITE} already has stations. Reseed the throwaway database first.`);
    process.exit(1);
  }

  const station = {};
  const row = {};
  for (const s of STATIONS) {
    const made = (await call('POST', '/stations', { site_code: SITE, name: s.name, kitchen: s.kitchen, min_people: s.min || 1 })).station;
    station[s.name] = made.id;
    for (const [name, kind, min] of s.rows) {
      const r = (await call('POST', `/stations/${made.id}/shifts`, { name, kind, min_people: min })).shift;
      row[`${s.name}|${name}`] = r.id;
    }
  }

  const person = {};
  for (const [name, main, brk] of PEOPLE) {
    person[name] = (await call('POST', '/staff', { name, main_station_id: station[main], usual_break: brk })).staff.id;
  }
  // Step tonight-picks: the Kitchen opens the Landing sheet and the Bar opens
  // a commissary sheet (test data, so the Tonight panel has a kitchen counter
  // and a station that takes several picks); four people get a Test login.
  const sheets = (await call('GET', `/stations?site=${encodeURIComponent(SITE)}`)).sheet_choices || [];
  const sheetOf = (pick) => sheets.find(pick);
  const landing = sheetOf(c => c.site_code === SITE) || sheets[0];
  const commi = sheetOf(c => c.site_code !== SITE) || landing;
  if (landing) await call('POST', `/stations/${station.Kitchen}/sheets`, { sheet_definition_id: landing.id });
  if (commi) await call('POST', `/stations/${station.Bar}/sheets`, { sheet_definition_id: commi.id });
  const logins = { Ana: `Test Counter ${SITE}`, Bo: 'Test Floater', Fe: `Test Head Chef ${SITE}`, Nia: `Test Supervisor ${SITE}` };
  for (const [name, login] of Object.entries(logins)) {
    const found = users.find(u => u.name === login);
    if (found) await call('PUT', `/staff/${person[name]}/login`, { user_id: found.id });
  }
  // Eli also works the Commissary (no rows) every day ("also commi").
  await call('PUT', `/staff/${person.Eli}`, { also_station_id: station.Commissary });

  const subs = {};
  for (const [st, name] of COVERS) (subs[name] = subs[name] || []).push(station[st]);
  for (const [name, ids] of Object.entries(subs)) await call('PUT', `/staff/${person[name]}/stations`, { subs: ids, access: [] });
  for (const [st, name, both] of COVERS) if (both) await call('PUT', `/stations/${station[st]}/covers/${person[name]}`, { both: true });

  // The past week: day offs by hand, then Fill.
  for (const [name, d] of Object.entries(DAY_OFFS)) {
    await call('PUT', '/roster/entry', { staff_id: person[name], date: day(PAST, d), status: 'REST_DAY' });
  }
  await call('POST', '/roster/fill', { site: SITE, monday: PAST });

  // The week shown: Start the week, then the changes, then Fill.
  await call('POST', '/roster/start-week', { site: SITE, monday: WEEK });
  await call('POST', '/roster/leave', { staff_id: person.Max, from: day(WEEK, 0), to: day(WEEK, 2), type: 'LEAVE', reason: 'Family visit' });
  await call('POST', '/roster/leave', { staff_id: person.Rae, from: day(WEEK, 4), to: day(WEEK, 4), type: 'SICK_LEAVE', reason: 'Fever' });
  // Two Dining people on leave on Thursday: Fill has to bring covers.
  await call('POST', '/roster/leave', { staff_id: person.Val, from: day(WEEK, 3), to: day(WEEK, 3), type: 'LEAVE', reason: 'Enrolment' });
  await call('POST', '/roster/leave', { staff_id: person.Sol, from: day(WEEK, 3), to: day(WEEK, 3), type: 'LEAVE', reason: 'Wedding' });
  await call('PUT', '/roster/day-note', { site: SITE, date: day(WEEK, 0), note: 'Uniform: black' });
  await call('PUT', '/roster/day-note', { site: SITE, date: day(WEEK, 4), note: 'Uniform: white' });
  const fill = await call('POST', '/roster/fill', { site: SITE, monday: WEEK });

  // After Fill, as on the morning: Joy texts in sick-child, Gil covers her.
  await call('POST', '/roster/absent', { staff_id: person.Joy, date: day(WEEK, 0), reason: 'Texted, sick child', cover_staff_id: person.Gil });

  const week = await call('GET', `/roster/week?site=${encodeURIComponent(SITE)}&date=${WEEK}`);
  const coversByFill = week.entries.filter(e => e.covering_staff_id && e.filled).length;
  console.log(`Roster demo seeded on ${SITE}: ${STATIONS.length} stations, ${PEOPLE.length} people, past week ${PAST}, week ${WEEK}.`);
  console.log(`Fill placed ${fill.placed}; ${fill.shorts.length} short row-day(s); ${coversByFill} cover job(s) made by Fill.`);
}

main().catch(err => { console.error(err.message); process.exit(1); });
