const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
function callWorker(operation, payload) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, '..', 'src', 'backup-worker.js'));
    worker.once('error', reject);
    worker.once('message', (message) => { worker.terminate(); message.ok ? resolve(message.value) : reject(new Error(message.error)); });
    worker.postMessage({ operation, ...payload });
  });
}
// Envelope v1 construído à mão (mesma criptografia, versão 1), como os
// backups exportados antes da Fase 4. Não usa dados reais: só fictícios.
function buildV1Envelope(data, passphrase) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return { format: 'painel-multisessao-backup-encrypted', version: 1, kdf: 'scrypt-16384', cipher: 'aes-256-gcm', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}
test('worker cifra envelopes v2 e decifra sem perder dados', async () => {
  const original = { format: 'painel-multisessao-backup-data', version: 2, accounts: [{ id: '1', label: 'Vendas' }] };
  const envelope = await callWorker('encrypt', { data: original, passphrase: 'frase-secreta-com-12' });
  assert.equal(envelope.format, 'painel-multisessao-backup-encrypted');
  assert.equal(envelope.version, 2);
  assert.equal(envelope.kdf, 'scrypt-16384');
  assert.equal(envelope.cipher, 'aes-256-gcm');
  assert.deepEqual(await callWorker('decrypt', { envelope, passphrase: 'frase-secreta-com-12' }), original);
});
test('worker continua decifrando envelopes v1 (compatibilidade)', async () => {
  const original = { format: 'painel-multisessao-backup-data', version: 1, accounts: [{ id: '1', label: 'Vendas' }] };
  const envelope = buildV1Envelope(original, 'frase-secreta-com-12');
  assert.deepEqual(await callWorker('decrypt', { envelope, passphrase: 'frase-secreta-com-12' }), original);
});
test('worker rejeita envelope de versão desconhecida e frase errada (v2)', async () => {
  const envelope = await callWorker('encrypt', { data: { ok: true }, passphrase: 'frase-secreta-com-12' });
  await assert.rejects(callWorker('decrypt', { envelope: { ...envelope, version: 3 }, passphrase: 'frase-secreta-com-12' }), /invalid_backup/);
  await assert.rejects(callWorker('decrypt', { envelope: { ...envelope, format: 'outro-formato' }, passphrase: 'frase-secreta-com-12' }), /invalid_backup/);
  await assert.rejects(callWorker('decrypt', { envelope, passphrase: 'outra-frase-com-12' }), /wrong_passphrase/);
});
