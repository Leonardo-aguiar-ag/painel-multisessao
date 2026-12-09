const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogger, MAX_LOG_FILE_BYTES } = require('../src/logger');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'painel-log-test-'));
}
function readLines(file) {
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('logger grava as mesmas linhas JSON no arquivo injetado e mantém a saída no console', () => {
  const dir = tempDir();
  const file = path.join(dir, 'logs', 'painel.log');
  const logger = createLogger('main', { filePath: file });
  logger.info('evento_teste', { accountId: 'conta-1', trigger: 'paste' });
  logger.warn('aviso_teste', { reason: 'x' });
  logger.error('erro_teste', { message: 'falhou' });
  const records = readLines(file);
  assert.equal(records.length, 3);
  assert.equal(records[0].event, 'evento_teste');
  assert.equal(records[0].level, 'info');
  assert.equal(records[0].scope, 'main');
  assert.equal(records[0].accountId, 'conta-1');
  assert.equal(records[0].trigger, 'paste');
  assert.ok(records[0].time);
  assert.equal(records[1].event, 'aviso_teste');
  assert.equal(records[1].level, 'warn');
  assert.equal(records[2].event, 'erro_teste');
  assert.equal(records[2].level, 'error');
});

test('logger aceita o caminho como função (resolução tardia, como dataPath no main)', () => {
  const dir = tempDir();
  const file = path.join(dir, 'painel.log');
  const logger = createLogger('main', { filePath: () => file });
  assert.equal(logger.filePath, file);
  logger.info('evento_teste');
  assert.equal(readLines(file).length, 1);
  assert.equal(readLines(file)[0].event, 'evento_teste');
});

test('logger rotaciona ao passar de ~1 MB: renomeia para .1 e recomeça', () => {
  const dir = tempDir();
  const file = path.join(dir, 'painel.log');
  fs.writeFileSync(file, 'x'.repeat(MAX_LOG_FILE_BYTES));
  const logger = createLogger('main', { filePath: file });
  logger.info('depois_da_rotacao');
  assert.ok(fs.existsSync(`${file}.1`), 'o backup painel.log.1 deve existir');
  assert.equal(fs.statSync(`${file}.1`).size, MAX_LOG_FILE_BYTES);
  const records = readLines(file);
  assert.equal(records.length, 1);
  assert.equal(records[0].event, 'depois_da_rotacao');
  // Segunda rotação reutiliza o mesmo backup (no máximo 1).
  fs.writeFileSync(file, 'y'.repeat(MAX_LOG_FILE_BYTES));
  logger.info('segunda_rotacao');
  assert.equal(readLines(file)[0].event, 'segunda_rotacao');
  assert.ok(fs.existsSync(`${file}.1`));
});

test('logger sem caminho de arquivo e com caminho inválido não quebra o app', () => {
  const plain = createLogger('main');
  assert.doesNotThrow(() => plain.info('sem_arquivo'));
  const dir = tempDir();
  const blocker = path.join(dir, 'bloqueador');
  fs.writeFileSync(blocker, 'sou um arquivo, não um diretório');
  const broken = createLogger('main', { filePath: path.join(blocker, 'logs', 'painel.log') });
  assert.doesNotThrow(() => broken.warn('caminho_invalido', { x: 1 }));
  assert.doesNotThrow(() => broken.error('caminho_invalido_erro'));
});
