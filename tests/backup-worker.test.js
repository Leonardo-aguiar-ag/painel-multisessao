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
test('worker cifra e decifra backups sem perder dados', async () => {
  const original = { accounts: [{ id: '1', label: 'Vendas' }], reminders: [{ title: 'Retorno' }] };
  const envelope = await callWorker('encrypt', { data: original, passphrase: 'frase-secreta-com-12' });
  assert.equal(envelope.format, 'painel-multisessao-backup-encrypted');
  assert.deepEqual(await callWorker('decrypt', { envelope, passphrase: 'frase-secreta-com-12' }), original);
});
