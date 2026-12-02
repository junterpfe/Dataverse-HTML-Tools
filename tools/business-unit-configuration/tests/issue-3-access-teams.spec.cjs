const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const html = readFileSync(join(__dirname, '../src/BusinessUnitConfiguration.html'), 'utf8');

test('access-team cloning is not exposed as a false permission guarantee', () => {
  assert.doesNotMatch(html, /<input id="cloneAccess"/);
  assert.match(html, /Access-team memberships and record-specific grants are not copied/);
});

test('service accounts and disabled users are handled explicitly', () => {
  assert.match(html, /function isServiceAccount/);
  assert.match(html, /startswith\(fullname,%27%23%27\)/);
  assert.match(html, /u\.isdisabled/);
});

test('batch move reports per-user success or failure', () => {
  assert.match(html, /results\.push\("OK:/);
  assert.match(html, /results\.push\("FAILED:/);
});

test('batch move requires preview and reassignment option', () => {
  assert.match(html, /document\.getElementById\("preview"\)/);
  assert.match(html, /Select users, a destination business unit, and a record reassignment option/);
});
