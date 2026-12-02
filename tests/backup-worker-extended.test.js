const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
function callWorker(operation, payload) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, '..', 'src', 'backup-worker.js'));
    worker.once('error', reject);
    worker.once('message', (message) => { worker.terminate(); message.ok ? resolve(message.value) : reject(new Error(message.error)); });
    worker.postMessage({ operation, ...payload });
  });
}
test('backup preserva snapshot de localStorage e bancos IndexedDB', async () => {
  const data = { sessionStorage: [{ accountId: 'a', localStorage: { token: 'opaque' }, indexedDb: [{ name: 'wa', version: 3 }] }] };
  const envelope = await callWorker('encrypt', { data, passphrase: 'frase-secreta-com-12' });
  assert.deepEqual(await callWorker('decrypt', { envelope, passphrase: 'frase-secreta-com-12' }), data);
});
test('backup rejeita frase secreta incorreta', async () => {
  const envelope = await callWorker('encrypt', { data: { ok: true }, passphrase: 'frase-secreta-com-12' });
  await assert.rejects(callWorker('decrypt', { envelope, passphrase: 'outra-frase-com-12' }), /wrong_passphrase/);
});
