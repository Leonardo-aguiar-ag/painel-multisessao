const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_RECOVERY_ATTEMPTS, recoveryDelay, canRecover, isTransientNavigationError } = require('../src/session-health');
test('reconexão automática usa backoff limitado e para após cinco tentativas', () => {
  assert.equal(canRecover(1), true);
  assert.equal(canRecover(MAX_RECOVERY_ATTEMPTS), true);
  assert.equal(canRecover(MAX_RECOVERY_ATTEMPTS + 1), false);
  assert.equal(recoveryDelay(1), 1500);
  assert.equal(recoveryDelay(5), 7500);
  assert.equal(recoveryDelay(50), 7500);
});

test('ERR_FAILED (-2) é tratado como falha transitória de navegação', () => {
  assert.equal(isTransientNavigationError(-2), true);
  assert.equal(isTransientNavigationError(-3), false);
  assert.equal(isTransientNavigationError(-105), false);
});
