const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createAppLock } = require('../src/app-lock');

test('bloqueio configura, verifica e remove senha', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-lock-'));
  const app = { getPath: () => dir };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value, 'utf8'),
    decryptString: value => Buffer.from(value).toString('utf8')
  };
  const lock = createAppLock({ app, safeStorage });
  assert.equal(lock.configure('senha-segura').ok, true);
  assert.equal(lock.verify('errada').ok, false);
  assert.equal(lock.verify('senha-segura').ok, true);
  assert.equal(lock.configure('').configured, false);
  assert.equal(lock.status().configured, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

function makeLock() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-lock-'));
  const app = { getPath: () => dir };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value, 'utf8'),
    decryptString: value => Buffer.from(value).toString('utf8')
  };
  return { dir, lock: createAppLock({ app, safeStorage }) };
}

test('senha mínima é de 8 caracteres', () => {
  const { dir, lock } = makeLock();
  assert.equal(lock.configure('curta7').ok, false);
  assert.equal(lock.configure('curta7').reason, 'password_too_short');
  assert.equal(lock.configure('oito1234').ok, true);
  assert.equal(lock.status().configured, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cinco falhas seguidas bloqueiam novas tentativas, inclusive com a senha certa', () => {
  const { dir, lock } = makeLock();
  assert.equal(lock.configure('senha-segura').ok, true);
  for (let attempt = 1; attempt <= 4; attempt++) {
    const result = lock.verify('errada');
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'wrong_password');
    assert.equal(result.attemptsLeft, 5 - attempt);
  }
  const fifth = lock.verify('errada');
  assert.equal(fifth.ok, false);
  assert.equal(fifth.reason, 'locked_out');
  assert.ok(fifth.retryAfterMs > 0);
  // Mesmo a senha certa é recusada durante o bloqueio temporário.
  assert.equal(lock.verify('senha-segura').ok, false);
  assert.equal(lock.verify('senha-segura').reason, 'locked_out');
  assert.equal(lock.status().lockedOut, true);
  assert.ok(lock.status().retryAfterMs > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('acerto zera o contador de falhas', () => {
  const { dir, lock } = makeLock();
  assert.equal(lock.configure('senha-segura').ok, true);
  lock.verify('errada');
  lock.verify('errada');
  assert.equal(lock.verify('senha-segura').ok, true);
  const after = lock.verify('errada');
  assert.equal(after.reason, 'wrong_password');
  assert.equal(after.attemptsLeft, 4);
  fs.rmSync(dir, { recursive: true, force: true });
});
