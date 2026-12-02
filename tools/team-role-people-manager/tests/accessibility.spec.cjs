const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

for (const relativePath of [
  '../../team-role-people-manager/src/TeamRolePeopleManager.html',
  '../../user-effective-security-roles/src/UserEffectiveSecurityRoles.html'
]) {
  test(relativePath + ' exposes searchable and grouped selection semantics', () => {
    const html = readFileSync(join(__dirname, relativePath), 'utf8');

    assert.match(html, /searchInput\.setAttribute\("aria-labelledby", labelId\)/);
    assert.match(html, /searchInput\.setAttribute\("aria-describedby", selectId \+ "Summary"\)/);
    assert.match(html, /summary\.setAttribute\("aria-live", "polite"\)/);
    assert.match(html, /options\.setAttribute\("role", "group"\)/);
    assert.match(html, /options\.setAttribute\("aria-labelledby", labelId\)/);
    assert.match(html, /checkbox\.setAttribute\("aria-describedby", selectId \+ "Summary"\)/);
  });
}
