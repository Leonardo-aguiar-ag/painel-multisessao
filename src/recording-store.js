'use strict';
// Armazenamento local das gravações de chamada (0.22.36): lógica pura de
// arquivo, sem Electron, testável. Os áudios ficam em userData/gravacoes,
// com índice JSON ao lado. Nenhum nome de contato é inventado: o rótulo é
// o da sessão selecionada no Painel no momento de gravar.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_RECORDING_BYTES = 200 * 1024 * 1024; // ~2h+ de opus; trava de sanidade
const ALLOWED_EXTENSIONS = new Set(['webm', 'ogg', 'mp4', 'm4a', 'wav']);
const INDEX_FILE = 'indice.json';

function sanitizeLabel(value) {
  const clean = String(value || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 _-]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return clean || 'sessao';
}

function pad(value) { return String(value).padStart(2, '0'); }

function recordingFileName(date, sessionLabel, extension = 'webm') {
  const ext = ALLOWED_EXTENSIONS.has(String(extension).toLowerCase()) ? String(extension).toLowerCase() : 'webm';
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}h${pad(d.getMinutes())}m${pad(d.getSeconds())}s`;
  return `chamada_${stamp}_${sanitizeLabel(sessionLabel)}.${ext}`;
}

function isSafeStoredName(name) {
  return typeof name === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(name)
    && !name.includes('..')
    && ALLOWED_EXTENSIONS.has(path.extname(name).slice(1).toLowerCase());
}

function createRecordingStore(folder) {
  const indexPath = path.join(folder, INDEX_FILE);

  function readIndex() {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      return Array.isArray(parsed) ? parsed.filter((item) => item && isSafeStoredName(item.storedName)) : [];
    } catch { return []; }
  }

  function writeIndex(items) {
    fs.mkdirSync(folder, { recursive: true });
    const tmp = `${indexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(items, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, indexPath);
  }

  function list() {
    const items = readIndex();
    const known = new Set(items.map((item) => item.storedName));
    let files = [];
    try { files = fs.readdirSync(folder); } catch { files = []; }
    // Arquivo sem índice (ex.: índice apagado) continua visível, sem inventar metadado.
    for (const name of files) {
      if (!isSafeStoredName(name) || known.has(name)) continue;
      try {
        const stat = fs.statSync(path.join(folder, name));
        items.push({ id: name, storedName: name, sessionLabel: '', startedAt: stat.mtime.toISOString(), durationSec: null, sizeBytes: stat.size, sources: [] });
      } catch { /* arquivo sumiu entre listar e medir */ }
    }
    return items
      .filter((item) => fs.existsSync(path.join(folder, item.storedName)))
      .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
  }

  function save({ buffer, sessionLabel = '', startedAt = '', durationSec = null, extension = 'webm', sources = [] } = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return { ok: false, reason: 'empty_recording' };
    if (buffer.length > MAX_RECORDING_BYTES) return { ok: false, reason: 'recording_too_large' };
    const started = startedAt && !Number.isNaN(Date.parse(startedAt)) ? new Date(startedAt) : new Date();
    let storedName = recordingFileName(started, sessionLabel, extension);
    fs.mkdirSync(folder, { recursive: true });
    if (fs.existsSync(path.join(folder, storedName))) {
      const ext = path.extname(storedName);
      storedName = `${storedName.slice(0, -ext.length)}_${crypto.randomUUID().slice(0, 6)}${ext}`;
    }
    fs.writeFileSync(path.join(folder, storedName), buffer, { mode: 0o600 });
    const record = {
      id: crypto.randomUUID(),
      storedName,
      sessionLabel: String(sessionLabel || '').slice(0, 80),
      startedAt: started.toISOString(),
      durationSec: Number.isFinite(durationSec) && durationSec >= 0 ? Math.round(durationSec) : null,
      sizeBytes: buffer.length,
      sources: Array.isArray(sources) ? sources.filter((s) => ['sistema', 'microfone'].includes(s)) : []
    };
    writeIndex([...readIndex(), record]);
    return { ok: true, recording: record };
  }

  function read(storedName) {
    if (!isSafeStoredName(storedName)) return { ok: false, reason: 'invalid_name' };
    try {
      const buffer = fs.readFileSync(path.join(folder, storedName));
      return { ok: true, buffer, extension: path.extname(storedName).slice(1).toLowerCase() };
    } catch { return { ok: false, reason: 'not_found' }; }
  }

  function remove(storedName) {
    if (!isSafeStoredName(storedName)) return { ok: false, reason: 'invalid_name' };
    try { fs.unlinkSync(path.join(folder, storedName)); } catch { return { ok: false, reason: 'not_found' }; }
    writeIndex(readIndex().filter((item) => item.storedName !== storedName));
    return { ok: true };
  }

  return { folder, list, save, read, remove };
}

module.exports = { createRecordingStore, recordingFileName, sanitizeLabel, isSafeStoredName, MAX_RECORDING_BYTES, ALLOWED_EXTENSIONS };
