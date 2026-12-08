'use strict';
const { parentPort } = require('node:worker_threads');
const crypto = require('node:crypto');
function derive(passphrase, salt) {
  return new Promise((resolve, reject) => crypto.scrypt(passphrase, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}
async function handle(message) {
  if (message.operation === 'readText') return require('node:fs').promises.readFile(message.filePath, 'utf8');
  if (message.operation === 'encrypt') {
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = await derive(message.passphrase, salt);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(message.data), 'utf8'), cipher.final()]);
    return { format: 'painel-multisessao-backup-encrypted', version: 2, kdf: 'scrypt-16384', cipher: 'aes-256-gcm', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
  }
  if (message.operation === 'decrypt') {
    const envelope = message.envelope;
    // Fase 4: o envelope v2 cifra o dado v2; a leitura continua aceitando
    // envelopes v1 (mesmo formato, kdf e cifra — só muda a versão).
    if (envelope?.format !== 'painel-multisessao-backup-encrypted' || ![1, 2].includes(envelope.version) || envelope.kdf !== 'scrypt-16384' || envelope.cipher !== 'aes-256-gcm') throw new Error('invalid_backup');
    const salt = Buffer.from(String(envelope.salt || ''), 'base64'), iv = Buffer.from(String(envelope.iv || ''), 'base64'), tag = Buffer.from(String(envelope.tag || ''), 'base64'), ciphertext = Buffer.from(String(envelope.ciphertext || ''), 'base64');
    if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || ciphertext.length > 5 * 1024 * 1024) throw new Error('invalid_backup');
    const key = await derive(message.passphrase, salt), decipher = crypto.createDecipheriv('aes-256-gcm', key, iv); decipher.setAuthTag(tag);
    let clear; try { clear = Buffer.concat([decipher.update(ciphertext), decipher.final()]); } catch { throw new Error('wrong_passphrase'); }
    return JSON.parse(clear.toString('utf8'));
  }
  throw new Error('unsupported_worker_operation');
}
parentPort.on('message', async (message) => { try { parentPort.postMessage({ ok: true, value: await handle(message) }); } catch (error) { parentPort.postMessage({ ok: false, error: error.message }); } });
