const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_RECOVERY_ATTEMPTS, recoveryDelay, canRecover } = require('../src/session-health');
test('reconexão automática usa backoff limitado e para após cinco tentativas', () => {
  assert.equal(canRecover(1), true);
  assert.equal(canRecover(MAX_RECOVERY_ATTEMPTS), true);
  assert.equal(canRecover(MAX_RECOVERY_ATTEMPTS + 1), false);
  assert.equal(recoveryDelay(1), 1500);
  assert.equal(recoveryDelay(5), 7500);
  assert.equal(recoveryDelay(50), 7500);
});
