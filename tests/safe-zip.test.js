const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { safeEntryPath } = require('../src/safe-zip');
test('ZIP bloqueia traversal e caminhos absolutos', () => {
  const root = path.join(os.tmpdir(), 'safe-zip-test');
  assert.throws(() => safeEntryPath(root, '../escape.txt'), /archive_path_traversal/);
  assert.throws(() => safeEntryPath(root, '/etc/passwd'), /archive_path_invalid/);
  assert.throws(() => safeEntryPath(root, 'C:\\\\Windows\\\\system.ini'), /archive_path_invalid|archive_path_traversal/);
  assert.equal(safeEntryPath(root, 'icons/app.png').startsWith(path.resolve(root)), true);
});
