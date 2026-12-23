const assert = require('node:assert/strict');
const { extractFile } = require('@electron/asar');
const pkg = require('./package.json');
const installed = JSON.parse(extractFile('dist/win-unpacked/resources/app.asar', 'package.json'));
assert.equal(installed.version, pkg.version);
assert.ok(installed.nwahOwner);
assert.equal(installed.nwahOwner, pkg.build.publish[0].owner);
assert.equal(installed.nwahOwner, process.env.GITHUB_REPOSITORY_OWNER || pkg.nwahOwner);

assert.ok(extractFile('dist/win-unpacked/resources/app.asar', 'artwork.cjs').length);
assert.ok(extractFile('dist/win-unpacked/resources/app.asar', require('node:path').join('node_modules','image-size','package.json')).length);
