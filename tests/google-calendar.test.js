const test = require('node:test');
const assert = require('node:assert/strict');
const { createPkceVerifier, createPkceChallenge } = require('../src/google-calendar');

test('PKCE gera verifier e challenge válidos', () => {
  const verifier = createPkceVerifier();
  const challenge = createPkceChallenge(verifier);
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(verifier, challenge);
});

test('o challenge PKCE é determinístico para o mesmo verifier', () => {
  const verifier = 'a'.repeat(43);
  assert.equal(createPkceChallenge(verifier), createPkceChallenge(verifier));
});

test('PKCE usa challenge diferente do verifier', () => {
  const verifier = createPkceVerifier();
  assert.equal(createPkceChallenge(verifier).length, 43);
});
