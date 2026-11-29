// Step save-safety-i (rule 1): one validator for the numbers a Save writes,
// and the date check the routes share.
//
// quantity(value, { negative = false, max = 100000 }) gives { value } (a
// number) or { reason } (a phrase that reads after the field's name:
// "quantity must be a number, 0 or more"). It accepts numbers and plain
// decimal strings ("12", "1.5", ".5"); it refuses other text, a blank or
// whitespace-only string, "1,5", "1e5", Infinity and NaN, anything below 0
// unless `negative`, and anything beyond `max` either way.

const MAX_QUANTITY = 100000;
const PLAIN_DECIMAL = /^-?(\d+(\.\d*)?|\.\d+)$/;

function quantity(value, { negative = false, max = MAX_QUANTITY } = {}) {
  const notANumber = { reason: negative ? 'must be a number' : 'must be a number, 0 or more' };
  let n;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && PLAIN_DECIMAL.test(value)) n = Number(value);
  else return notANumber;
  if (!Number.isFinite(n)) return notANumber;
  if (!negative && n < 0) return notANumber;
  if (Math.abs(n) > max) return { reason: 'is too large - check it' };
  return { value: n };
}

// A real calendar date written YYYY-MM-DD (moved here from monthOpening.js,
// which re-exports it).
function isIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
}

// The value a Save left blank: not sent, null or ''. Such a field is not
// written, so it is not checked.
function isBlank(value) {
  return value === undefined || value === null || value === '';
}

// Step save-safety-i (rule 2): the count Saves (landing meats, landing dish
// rows, commissary) check every row before writing any. Returns the 400 body
// for the first bad number - { error, row }, row being that item's id and
// the error naming it: "Ground Beef: the count must be a number, 0 or more.
// Nothing was saved." - or null when every row is fine.
//   fields: [[bodyField, wording, writes], ...], e.g. [['ending_actual', 'the count']]
//     writes(row), optional: false when the Save will not write this field
//     for this row, which is then not checked (decision (b), issue #103: an
//     old number the person did not type never blocks their Save)
//   nameOf(id): the item's name for the message
function firstBadCount(rows, idField, fields, nameOf) {
  for (const row of rows) {
    for (const [field, wording, writes] of fields) {
      if (isBlank(row[field])) continue;
      if (writes && !writes(row)) continue;
      const checked = quantity(row[field]);
      if (checked.reason) {
        return { error: `${nameOf(row[idField])}: ${wording} ${checked.reason}. Nothing was saved.`, row: row[idField] };
      }
    }
  }
  return null;
}

// For the other Saves: the 400 message for one named field, or null.
function fieldError(field, value, options) {
  const checked = quantity(value, options);
  return checked.reason ? `${field} ${checked.reason}` : null;
}

module.exports = { quantity, isIsoDate, isBlank, firstBadCount, fieldError, MAX_QUANTITY };
