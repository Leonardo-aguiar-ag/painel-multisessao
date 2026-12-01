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
