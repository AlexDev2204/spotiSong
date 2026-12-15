const ErrorLog = require('../models/ErrorLog');
exports.logError = async (err, { source = 'server', path = '', user } = {}) => {
  try {
    await ErrorLog.create({
      source, path, user,
      message: String(err?.message || err).slice(0, 500),
      stack: String(err?.stack || '').slice(0, 4000)
    });
  } catch {}
};
// Captura global de errores del servidor para el panel
if (!global.__spotisongErrorHooks) {
  global.__spotisongErrorHooks = true;
  process.on('unhandledRejection', err => exports.logError(err, { path: 'unhandledRejection' }));
  process.on('uncaughtException', err => {
    exports.logError(err, { path: 'uncaughtException' });
    console.error(err);
  });
}
