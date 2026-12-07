// Lets `node --test tests/js/` work on Node >= 21, which resolves a directory argument as a module (this file):
// it loads every *.test.mjs here. `node --test tests/js/*.test.mjs` runs the same tests directly.
'use strict';
const { readdirSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

for (const name of readdirSync(__dirname).filter((n) => n.endsWith('.test.mjs')).sort()) {
  import(pathToFileURL(path.join(__dirname, name)).href);
}
