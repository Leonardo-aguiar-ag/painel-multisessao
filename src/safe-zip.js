'use strict';

const fs = require('node:fs');
const path = require('node:path');
const yauzl = require('yauzl');

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function isSymlink(entry) {
  const mode = (entry.externalFileAttributes >>> 16) & 0xffff;
  return (mode & 0xf000) === 0xa000;
}

function safeEntryPath(root, fileName) {
  const normalized = String(fileName || '').replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) throw new Error('archive_path_invalid');
  const destination = path.resolve(root, normalized);
  if (!isInside(path.resolve(root), destination)) throw new Error('archive_path_traversal');
  return destination;
}

function openZip(filePath) {
  return new Promise((resolve, reject) => yauzl.open(filePath, { lazyEntries: true, decodeStrings: true }, (error, zip) => error ? reject(error) : resolve(zip)));
}
function nextEntry(zip) {
  return new Promise((resolve, reject) => {
    const onEntry = (entry) => { cleanup(); resolve(entry); };
    const onEnd = () => { cleanup(); resolve(null); };
    const onError = (error) => { cleanup(); reject(error); };
    const cleanup = () => { zip.removeListener('entry', onEntry); zip.removeListener('end', onEnd); zip.removeListener('error', onError); };
    zip.once('entry', onEntry); zip.once('end', onEnd); zip.once('error', onError); zip.readEntry();
  });
}
function readEntry(zip, entry) {
  return new Promise((resolve, reject) => zip.openReadStream(entry, (error, stream) => {
    if (error) return reject(error);
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolve(Buffer.concat(chunks)));
  }));
}

async function extractZipSafe(filePath, destination, { maxBytes = 150 * 1024 * 1024, maxFiles = 25000 } = {}) {
  const root = path.resolve(destination);
  await fs.promises.mkdir(root, { recursive: true });
  const zip = await openZip(filePath);
  let files = 0;
  let bytes = 0;
  try {
    while (true) {
      const entry = await nextEntry(zip);
      if (!entry) break;
      const target = safeEntryPath(root, entry.fileName);
      if (isSymlink(entry)) throw new Error('archive_symlink_not_allowed');
      const directory = /\/$/.test(entry.fileName);
      if (directory) { await fs.promises.mkdir(target, { recursive: true }); continue; }
      files += 1;
      if (files > maxFiles) throw new Error('too_many_extension_files');
      const size = Number(entry.uncompressedSize) || 0;
      bytes += size;
      if (bytes > maxBytes) throw new Error('extension_too_large');
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const content = await readEntry(zip, entry);
      if (content.length > size || content.length + (bytes - size) > maxBytes) throw new Error('extension_too_large');
      await fs.promises.writeFile(target, content, { mode: 0o600, flag: 'wx' }).catch(async (error) => {
        if (error.code !== 'EEXIST') throw error;
        await fs.promises.writeFile(target, content, { mode: 0o600 });
      });
    }
  } finally {
    zip.close();
  }
  return { files, bytes };
}

module.exports = { extractZipSafe, safeEntryPath, isSymlink };
