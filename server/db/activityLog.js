// Shared helpers for step 6 (activity log wiring). Two small utilities:
//
// - withTransaction(db, fn): hand-rolled BEGIN/COMMIT/ROLLBACK, since
//   node:sqlite's DatabaseSync has no .transaction() wrapper (checked -
//   only .exec()/.prepare() exist). fn runs synchronously; any throw
//   inside it rolls back and rethrows.
// - logActivity(db, {...}): inserts one activity_log row. Meant to be
//   called INSIDE a withTransaction callback, alongside the real write,
//   so a write to stock_receipts/commissary_yield_log and its log entry
//   either both land or neither does (rules-for-claude-code.md rule 9).
//
// Deliberately NOT wrapping db.prepare/run generally - only the specific
// write paths that need create+log or edit/delete+log atomicity use this.

// Step save-safety-i (rule 5): BEGIN IMMEDIATE takes the write lock at the
// start, so a second Save waits for the first (the connection's 5-second
// busy_timeout) instead of failing part-way. And it nests: a call inside an
// open withTransaction on the same db runs fn directly. The depth is kept
// here per connection (db.isTransaction is missing on Node 22.13 to 22.15).
// A throw anywhere rolls back the outermost transaction - even an inner
// throw the outer fn caught.
const open = new WeakMap(); // db -> { depth, failed }

function withTransaction(db, fn) {
  const state = open.get(db);
  if (state) {
    state.depth++;
    try {
      return fn();
    } catch (err) {
      // A flag, not the thrown value: even `throw null` must roll back.
      if (!state.failed) state.failed = { error: err };
      throw err;
    } finally {
      state.depth--;
    }
  }

  db.exec('BEGIN IMMEDIATE');
  const outer = { depth: 1, failed: null };
  open.set(db, outer);
  try {
    const result = fn();
    if (outer.failed) throw outer.failed.error;
    db.exec('COMMIT');
    return result;
  } catch (err) {
    // A failed COMMIT may already have ended the transaction; the error
    // that matters is err, never "no transaction is active".
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  } finally {
    open.delete(db);
  }
}

/**
 * Insert one activity_log row. `before`/`after` should be plain objects
 * (or null) - they're JSON.stringify'd here, not by the caller, so every
 * call site serializes the same way.
 */
function logActivity(db, { actor, entityType, entityId, action, before, after, source }) {
  if (!['CREATE', 'UPDATE', 'DELETE'].includes(action)) {
    throw new Error(`logActivity: invalid action "${action}"`);
  }
  if (!['SYSTEM', 'MANUAL'].includes(source)) {
    throw new Error(`logActivity: invalid source "${source}"`);
  }
  db.prepare(`
    INSERT INTO activity_log (actor, entity_type, entity_id, action, before, after, source)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    actor || null,
    entityType,
    entityId,
    action,
    before === null || before === undefined ? null : JSON.stringify(before),
    after === null || after === undefined ? null : JSON.stringify(after),
    source
  );
}

module.exports = { withTransaction, logActivity };
