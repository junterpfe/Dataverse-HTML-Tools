const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const html = readFileSync(join(__dirname, '../src/UserEffectiveSecurityRoles.html'), 'utf8');

test('effective role rows expose copyable root business-unit values', () => {
  assert.match(html, /rootBusinessUnitId/);
  assert.match(html, /rootBusinessUnitName/);
  assert.match(html, /root business unit GUID/);
  assert.match(html, /createCopyValue/);
});

test('root role metadata is queried by parentrootroleid', () => {
  assert.match(html, /getRootRolesFetchXml/);
  assert.match(html, /parentrootroleid/);
  assert.match(html, /rootBusinessUnitName/);
});

test('user-created access teams use principalobjectaccess shares', () => {
  assert.match(html, /principalobjectaccess/);
  assert.match(html, /getAccessTeamSharesFetchXml/);
  assert.match(html, /User-created access team/);
});
