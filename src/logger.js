'use strict';
function write(level, event, fields = {}) {
  const record = { time: new Date().toISOString(), level, event, ...fields };
  const line = JSON.stringify(record);
  if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.info(line);
}
function createLogger(scope) { return { info: (event, fields) => write('info', event, { scope, ...(fields || {}) }), warn: (event, fields) => write('warn', event, { scope, ...(fields || {}) }), error: (event, fields) => write('error', event, { scope, ...(fields || {}) }) }; }
module.exports = { createLogger };
