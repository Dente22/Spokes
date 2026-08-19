'use strict';

const path = require('path');
const { createRequire } = require('module');

const root = path.join(__dirname, '..');
const requireFromRoot = createRequire(path.join(root, 'package.json'));

try {
  const Database = requireFromRoot('better-sqlite3');
  const db = new Database(':memory:');
  const row = db.prepare('select 1 as x').get();
  db.close();
  if (!row || row.x !== 1) {
    throw new Error('better-sqlite3 loaded but returned an unexpected result');
  }
  process.stdout.write('better-sqlite3 prebuild OK\n');
} catch (err) {
  console.error('better-sqlite3 failed to load from the bundled prebuild.');
  console.error('Spokes does not need Visual Studio. Re-run the installer, or:');
  console.error('  npm install --ignore-scripts');
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
}
