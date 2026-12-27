// Step photo-import (ADR-147): the lines read from the landing photos, pasted by
// an admin (or a role given the import_photos switch), checked, then imported.
//
// POST /api/photo-import/preview { text }  what each line would do; writes nothing
// POST /api/photo-import         { text }  writes them, all or none
//
// Logged out 401; a read-only login 403 (ADR-084). The switch is checked per
// line, at that line's site (server/engines/photoImport.js): a line somewhere
// else is "not allowed at <site>", the other lines still go in.

const express = require('express');
const db = require('../db/connection.js');
const { parseLines, previewLines, importLines, pasteError } = require('../engines/photoImport.js');

const router = express.Router();

function requireWriter(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Log in first.' });
  if (req.user.read_only === 1 && req.user.can_admin !== 1) {
    return res.status(403).json({ error: 'Your login can look, not change.' });
  }
  next();
}

function requirePaste(req, res, next) {
  const error = pasteError((req.body || {}).text);
  if (error) return res.status(400).json({ error });
  next();
}

router.post('/photo-import/preview', requireWriter, requirePaste, (req, res) => {
  res.json({ rows: previewLines(db, req.user, parseLines(req.body.text)) });
});

router.post('/photo-import', requireWriter, requirePaste, (req, res) => {
  res.json({ ok: true, ...importLines(db, req.user, req.body.text) });
});

module.exports = router;
