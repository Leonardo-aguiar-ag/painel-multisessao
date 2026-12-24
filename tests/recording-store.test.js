'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRecordingStore, recordingFileName, sanitizeLabel, isSafeStoredName } = require('../src/recording-store');
const { formatDuration, pickMimeType, formatBytes } = require('../src/call-recorder');

function tempStore() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-gravacoes-'));
  return { folder, store: createRecordingStore(folder) };
}

test('nome do arquivo leva data/hora e sessão, sem inventar contato', () => {
  const name = recordingFileName(new Date(2026, 11, 23, 21, 14, 5), 'Vendas 2666', 'webm');
  assert.equal(name, 'chamada_2026-12-23_21h14m05s_Vendas-2666.webm');
  assert.equal(sanitizeLabel(''), 'sessao');
  assert.equal(sanitizeLabel('../../etc/passwd'), 'etc-passwd');
  assert.equal(recordingFileName(new Date(), 'x', 'exe').endsWith('.webm'), true);
});

test('salva, lista, lê e exclui gravação com metadados', () => {
  const { store } = tempStore();
  const saved = store.save({
    buffer: Buffer.from('audio-falso'),
    sessionLabel: 'Vendas 2666',
    startedAt: '2026-12-23T21:14:05.000Z',
    durationSec: 95.4,
    extension: 'webm',
    sources: ['sistema', 'microfone', 'invalida']
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.recording.durationSec, 95);
  assert.deepEqual(saved.recording.sources, ['sistema', 'microfone']);
  const listed = store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].storedName, saved.recording.storedName);
  const read = store.read(saved.recording.storedName);
  assert.equal(read.ok, true);
  assert.equal(read.buffer.toString(), 'audio-falso');
  assert.equal(store.remove(saved.recording.storedName).ok, true);
  assert.equal(store.list().length, 0);
});

test('recusa gravação vazia e nome com travessia de caminho', () => {
  const { store } = tempStore();
  assert.equal(store.save({ buffer: Buffer.alloc(0) }).ok, false);
  assert.equal(isSafeStoredName('../segredo.webm'), false);
  assert.equal(isSafeStoredName('chamada.webm'), true);
  assert.equal(isSafeStoredName('indice.json'), false);
  assert.equal(store.read('../../etc/passwd').ok, false);
  assert.equal(store.remove('../x.webm').ok, false);
});

test('arquivo sem índice continua listado, sem metadado inventado', () => {
  const { folder, store } = tempStore();
  fs.writeFileSync(path.join(folder, 'chamada_2026-12-23_20h00m00s_Painel.webm'), 'abc');
  const listed = store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].sessionLabel, '');
  assert.equal(listed[0].durationSec, null);
});

test('helpers do gravador: duração, mime e tamanho', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(95), '01:35');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.deepEqual(pickMimeType(() => true), { mime: 'audio/webm;codecs=opus', extension: 'webm' });
  assert.deepEqual(pickMimeType((mime) => mime === 'audio/mp4'), { mime: 'audio/mp4', extension: 'mp4' });
  assert.equal(formatBytes(2048), '2 KB');
});
