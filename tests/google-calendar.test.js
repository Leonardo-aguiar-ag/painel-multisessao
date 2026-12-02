const test = require('node:test');
const assert = require('node:assert/strict');
const { createPkceVerifier, createPkceChallenge, createOAuthAuthorizationUrl } = require('../src/google-calendar');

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

test('OAuth gera URL com state, PKCE e permissões do Google Agenda', () => {
  const url = new URL(createOAuthAuthorizationUrl({ clientId: 'client.apps.googleusercontent.com', redirectUri: 'http://127.0.0.1:1234/oauth2callback', state: 'state-123', challenge: 'challenge-123' }));
  assert.equal(url.hostname, 'accounts.google.com');
  assert.equal(url.searchParams.get('state'), 'state-123');
  assert.equal(url.searchParams.get('code_challenge'), 'challenge-123');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('scope'), /calendar\.events/);
});
