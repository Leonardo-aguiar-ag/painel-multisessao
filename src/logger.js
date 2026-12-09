'use strict';
const fs = require('node:fs');
const path = require('node:path');
// Rotação simples do arquivo de log: ~1 MB por arquivo, no máximo 1 backup
// (`painel.log.1`). Tudo best-effort: se a escrita falhar, o app continua
// só com a saída no console.
const MAX_LOG_FILE_BYTES = 1024 * 1024;
function appendToFile(filePath, line) {
  if (!filePath) return;
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    let size = 0;
    try { size = fs.statSync(filePath).size; } catch {}
    if (size + Buffer.byteLength(line, 'utf8') + 1 > MAX_LOG_FILE_BYTES) {
      try { fs.renameSync(filePath, `${filePath}.1`); } catch {}
    }
    fs.appendFileSync(filePath, `${line}\n`, 'utf8');
  } catch {}
}
function resolveFilePath(filePathOption) {
  try {
    if (typeof filePathOption === 'function') {
      const resolved = filePathOption();
      return typeof resolved === 'string' && resolved ? resolved : null;
    }
    if (typeof filePathOption === 'string' && filePathOption) return filePathOption;
  } catch {}
  return null;
}
function write(filePathOption, level, event, fields = {}) {
  const record = { time: new Date().toISOString(), level, event, ...fields };
  const line = JSON.stringify(record);
  if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.info(line);
  appendToFile(resolveFilePath(filePathOption), line);
}
// `options.filePath` pode ser uma string ou uma função que devolve a string
// (útil quando o caminho depende de `app.getPath`, só disponível depois do
// início do processo). Nos testes, injete um diretório temporário.
function createLogger(scope, options = {}) {
  const filePathOption = options.filePath || null;
  const api = {
    info: (event, fields) => write(filePathOption, 'info', event, { scope, ...(fields || {}) }),
    warn: (event, fields) => write(filePathOption, 'warn', event, { scope, ...(fields || {}) }),
    error: (event, fields) => write(filePathOption, 'error', event, { scope, ...(fields || {}) }),
  };
  Object.defineProperty(api, 'filePath', { enumerable: true, get: () => resolveFilePath(filePathOption) });
  return api;
}
module.exports = { createLogger, MAX_LOG_FILE_BYTES };
