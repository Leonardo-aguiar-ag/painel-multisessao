const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Limites de tentativas (Fase 3, M-04): após MAX_FAILED_ATTEMPTS falhas
// consecutivas o verify() passa a recusar tentativas por um período crescente
// (30 s, dobrando até LOCKOUT_MAX_MS). O contador vive só em memória: um
// reinício do app zera o bloqueio, mas a senha continua exigida — o objetivo
// é frear adivinhação interativa, não substituir o hash scrypt.
const MIN_PASSWORD_LENGTH = 8;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_BASE_MS = 30000;
const LOCKOUT_MAX_MS = 5 * 60 * 1000;

function createAppLock({ app, safeStorage }) {
  const file = () => path.join(app.getPath('userData'), 'app-lock.bin');
  let failedAttempts = 0;
  let lockedUntil = 0;
  function available() { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } }
  function read() { try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(file()))); } catch { return null; } }
  function status() {
    const remainingMs = Math.max(0, lockedUntil - Date.now());
    return { available: available(), configured: Boolean(read()), lockedOut: remainingMs > 0, retryAfterMs: remainingMs };
  }
  function configure(password) {
    if (!available()) return { ok: false, reason: 'secure_storage_unavailable' };
    const value = String(password || ''); if (value && value.length < MIN_PASSWORD_LENGTH) return { ok: false, reason: 'password_too_short' };
    if (!value) { try { fs.rmSync(file(), { force: true }); } catch {} failedAttempts = 0; lockedUntil = 0; return { ok: true, configured: false }; }
    const salt = crypto.randomBytes(16), hash = crypto.scryptSync(value, salt, 32);
    fs.mkdirSync(app.getPath('userData'), { recursive: true }); const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify({ salt: salt.toString('base64'), hash: hash.toString('base64') })), { mode: 0o600 }); fs.renameSync(tmp, file()); failedAttempts = 0; lockedUntil = 0; return { ok: true, configured: true };
  }
  function verify(password) {
    const saved = read(); if (!saved) return { ok: true, configured: false };
    const remainingMs = Math.max(0, lockedUntil - Date.now());
    if (remainingMs > 0) return { ok: false, reason: 'locked_out', retryAfterMs: remainingMs };
    let ok = false;
    try { const actual = crypto.scryptSync(String(password || ''), Buffer.from(saved.salt, 'base64'), 32); ok = crypto.timingSafeEqual(actual, Buffer.from(saved.hash, 'base64')); } catch { ok = false; }
    if (ok) { failedAttempts = 0; lockedUntil = 0; return { ok: true }; }
    failedAttempts += 1;
    if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
      const exponent = Math.min(failedAttempts - MAX_FAILED_ATTEMPTS, 4);
      const lockoutMs = Math.min(LOCKOUT_BASE_MS * (2 ** exponent), LOCKOUT_MAX_MS);
      lockedUntil = Date.now() + lockoutMs;
      return { ok: false, reason: 'locked_out', retryAfterMs: lockoutMs };
    }
    return { ok: false, reason: 'wrong_password', attemptsLeft: MAX_FAILED_ATTEMPTS - failedAttempts };
  }
  return { status, configure, verify, MIN_PASSWORD_LENGTH, MAX_FAILED_ATTEMPTS };
}
module.exports = { createAppLock, MIN_PASSWORD_LENGTH, MAX_FAILED_ATTEMPTS };
