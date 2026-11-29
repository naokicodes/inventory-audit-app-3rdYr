// Step save-safety-ii (save-safety rule 9): one error handler for /api.
//
// Mounted at the end of server/index.js, after the routers:
//   app.use('/api', apiNotFound);   // an unknown /api path: 404 { error: 'Not found' }
//   app.use(apiErrorHandler);       // everything a route throws
// express.json's parse error gives 400 "The request was not valid JSON."; a
// locked database (SQLITE_BUSY, after busy_timeout's 5 s) gives 503 with the
// busy message; anything else gives 500 with the plain message. The error and
// its stack go to the server window with the method and path, never into the
// answer.

const SERVER_TROUBLE = 'Something went wrong on the server. Nothing was saved. Try again; if it happens again, tell the admin.';
const BUSY = 'The app is busy. Wait a moment and save again.';
const NOT_JSON = 'The request was not valid JSON.';

// node:sqlite reports SQLITE_BUSY as errcode 5 (an extended code keeps 5 in
// its low byte); other drivers name it in `code`.
function isBusy(err) {
  if (!err) return false;
  if (typeof err.errcode === 'number' && (err.errcode & 0xff) === 5) return true;
  return typeof err.code === 'string' && err.code.startsWith('SQLITE_BUSY');
}

function apiNotFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}

// Four arguments: that is how Express knows an error handler.
function apiErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: NOT_JSON });
  }
  console.error(`${req.method} ${req.originalUrl} failed:`, (err && err.stack) || err);
  if (isBusy(err)) return res.status(503).json({ error: BUSY });
  res.status(500).json({ error: SERVER_TROUBLE });
}

module.exports = { apiNotFound, apiErrorHandler, isBusy, SERVER_TROUBLE, BUSY, NOT_JSON };
