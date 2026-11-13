const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function createAppLock({ app, safeStorage }) {
  const file = () => path.join(app.getPath('userData'), 'app-lock.bin');
  function available() { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } }
  function read() { try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(file()))); } catch { return null; } }
  function status() { return { available: available(), configured: Boolean(read()) }; }
  function configure(password) {
    if (!available()) return { ok: false, reason: 'secure_storage_unavailable' };
    const value = String(password || ''); if (value && value.length < 6) return { ok: false, reason: 'password_too_short' };
    if (!value) { try { fs.rmSync(file(), { force: true }); } catch {} return { ok: true, configured: false }; }
    const salt = crypto.randomBytes(16), hash = crypto.scryptSync(value, salt, 32);
    fs.mkdirSync(app.getPath('userData'), { recursive: true }); const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify({ salt: salt.toString('base64'), hash: hash.toString('base64') })), { mode: 0o600 }); fs.renameSync(tmp, file()); return { ok: true, configured: true };
  }
  function verify(password) {
    const saved = read(); if (!saved) return { ok: true, configured: false };
    try { const actual = crypto.scryptSync(String(password || ''), Buffer.from(saved.salt, 'base64'), 32); return { ok: crypto.timingSafeEqual(actual, Buffer.from(saved.hash, 'base64')) }; } catch { return { ok: false }; }
  }
  return { status, configure, verify };
}
module.exports = { createAppLock };
