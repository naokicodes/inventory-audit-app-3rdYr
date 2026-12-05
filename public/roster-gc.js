// Step roster-gc-copy (2026-12-05): the roster as text for the staff group
// chat, in the format the supervisor already posts (one restaurant, one GC).
// Pure: it reads the week the Roster page loaded (GET /api/roster/week) and
// returns text; the page puts it on the clipboard. Loaded by roster.html as a
// plain script (window.RosterGc) and by server/rosterGc.test.js through
// module.exports.
//
// For each day:
//   SITE NAME / the day's date
//   each station in the Staff page's order -
//     with two or more shift rows: a block, the station in capitals, each row
//       and one "• name (...)" line per person ("• —" for an empty row);
//     with one row or none: "Station: name (...), name"; "—" when empty.
//   the day's note ("Uniform: WHITE"), then Floater, Day off, Absent (who
//   covers) and Leave lines, then Present, Day off, Absent and Head count.
// Reasons for absences and leave stay off the GC. Several days are joined by
// a line of dashes.

(function (root) {
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const NONE = '—';
  const DOT = '•';

  function dateLine(d) {
    const t = new Date(`${d}T00:00:00Z`);
    return `${DAYS[(t.getUTCDay() + 6) % 7]}, ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}, ${t.getUTCFullYear()}`;
  }

  // "1-2PM" -> "brk 1-2PM"; a break already written with "brk" stays as typed.
  function breakText(t) {
    const s = String(t || '').trim();
    if (!s) return '';
    return /^(brk|break)\b/i.test(s) ? s : `brk ${s}`;
  }

  function dayText(data, d, siteName) {
    const people = new Map(data.people.map((p) => [p.id, p]));
    const nameOf = (id) => (people.get(id) || {}).name || 'someone';
    const first = (id) => data.entries.find((e) => e.staff_id === id && e.business_date === d && e.slot === 1) || null;
    const statusOf = (id) => (first(id) || {}).status || null;
    const home = data.people.filter((p) => !p.visitor && p.active);
    const onDuty = data.entries.filter((e) => e.business_date === d && e.status === 'ON_DUTY' && e.site_code === data.site_code)
      .sort((a, b) => a.slot - b.slot || a.staff_id - b.staff_id);

    // "Name (6-10pm; brk 2-3pm; covers Kim)".
    function person(e) {
      const p = people.get(e.staff_id) || { name: 'someone' };
      const bits = [];
      if (p.visitor && p.home_site) bits.push(`from ${p.home_site}`);
      if (e.note) bits.push(e.note);
      if (e.break_text) bits.push(breakText(e.break_text));
      if (e.covering_staff_id) bits.push(statusOf(e.covering_staff_id) === 'ABSENT' ? `covers ${nameOf(e.covering_staff_id)}` : `for ${nameOf(e.covering_staff_id)}`);
      return bits.length ? `${p.name} (${bits.join('; ')})` : p.name;
    }

    const lines = [String(siteName || data.site_code).toUpperCase(), dateLine(d), ''];
    let lastWasBlock = false;
    for (const s of data.stations.filter((x) => x.active)) {
      const here = onDuty.filter((e) => e.station_id === s.id);
      const rows = (s.rows || []).filter((r) => r.active !== 0);
      const rowIds = new Set(rows.map((r) => r.id));
      const loose = here.filter((e) => !rowIds.has(e.station_shift_id));
      if (rows.length >= 2) {
        if (!lastWasBlock && lines[lines.length - 1] !== '') lines.push('');
        lines.push(`${s.name.toUpperCase()}:`);
        for (const r of rows) {
          lines.push(r.name);
          const names = here.filter((e) => e.station_shift_id === r.id).map(person);
          lines.push(...(names.length ? names.map((n) => `${DOT} ${n}`) : [`${DOT} ${NONE}`]));
        }
        if (loose.length) { lines.push('Other'); lines.push(...loose.map((e) => `${DOT} ${person(e)}`)); }
        lines.push('');
        lastWasBlock = true;
      } else {
        const label = rows.length === 1 ? `${s.name} (${rows[0].name})` : s.name;
        const names = here.map(person);
        lines.push(`${label}: ${names.length ? names.join(', ') : NONE}`);
        lastWasBlock = false;
      }
    }
    if (lines[lines.length - 1] !== '') lines.push('');
    const note = (data.day_notes || {})[d];
    if (note) lines.push(note, '');

    const withStatus = (statuses) => home.filter((p) => statuses.includes(statusOf(p.id)));
    const list = (ps, suffix) => (ps.length ? ps.map((p) => p.name + (suffix ? suffix(p) : '')).join(', ') : NONE);
    const coverOf = (id) => onDuty.filter((e) => e.covering_staff_id === id)[0] || null;
    const floaters = withStatus(['FLOATER']);
    const absent = withStatus(['ABSENT']);
    const leave = withStatus(['LEAVE', 'SICK_LEAVE']);
    lines.push(`Floater: ${list(floaters)}`);
    lines.push(`Day off: ${list(withStatus(['REST_DAY']))}`);
    lines.push(`Absent: ${list(absent, (p) => { const c = coverOf(p.id); return c ? ` (${nameOf(c.staff_id)} covers)` : ' (no cover)'; })}`);
    lines.push(`Leave${leave.length ? ` (${leave.length})` : ''}: ${list(leave, (p) => (statusOf(p.id) === 'SICK_LEAVE' ? ' (sick)' : ''))}`);

    const t = (data.totals || {})[d] || {};
    lines.push('');
    lines.push(`Present: ${t.present || 0}`);
    lines.push(`Day off: ${t.day_off || 0}`);
    if (t.absent) lines.push(`Absent: ${t.absent}`);
    lines.push(`Head count: ${t.head_count || 0}`);
    return lines.join('\n');
  }

  /** The GC text for `dates` (one or more business dates of the loaded week). */
  function gcText(data, dates, siteName) {
    return dates.map((d) => dayText(data, d, siteName)).join('\n\n----------\n\n');
  }

  const api = { gcText, dayText, breakText, dateLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RosterGc = api;
})(typeof window !== 'undefined' ? window : this);
