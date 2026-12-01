const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const ids = {
  businessUnit: '10000000-0000-0000-0000-000000000001',
  otherUnit: '10000000-0000-0000-0000-000000000002',
  sourceTeam: '20000000-0000-0000-0000-000000000003',
  firstTeam: '20000000-0000-0000-0000-000000000001',
  secondTeam: '20000000-0000-0000-0000-000000000002',
  firstRole: '30000000-0000-0000-0000-000000000001',
  secondRole: '30000000-0000-0000-0000-000000000002',
  extraRole: '30000000-0000-0000-0000-000000000003'
};

function fixture(options = {}) {
  const html = readFileSync(join(__dirname, '../src/TeamRolePeopleManager.html'), 'utf8');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
  const source = scripts.at(-1)[1].replace(/\}\)\(\);\s*$/, `
    window.testApi = {
      state,
      assignBulkRoles,
      getBulkTeamsFetchXml,
      getMultiSelectMatches,
      setMultiSelectMatches,
      configure: function (overrides) {
        retrieveAll = overrides.retrieveAll;
        associateRecords = overrides.associateRecords;
        disassociateRecords = overrides.disassociateRecords;
        setLoading = overrides.setLoading;
        setMessage = overrides.setMessage;
        renderStats = function () {};
        renderRoleControls = function () {};
      }
    };
  })();`);
  const elements = { bulkResults: { textContent: '' } };
  const messages = [];
  const writes = [];
  const removals = [];
  const window = { confirm: () => options.confirm !== false };
  const document = {
    addEventListener() {},
    getElementById(id) { return elements[id]; }
  };
  vm.runInNewContext(source, { window, document, URLSearchParams });
  const api = window.testApi;
  api.state.teamId = ids.sourceTeam;
  api.state.teamBusinessUnitId = ids.businessUnit;
  api.state.bulkTeams = [
    { teamid: ids.firstTeam, name: 'First' },
    { teamid: ids.secondTeam, name: 'Second' }
  ];
  api.state.assignableRoles = [
    { roleid: ids.firstRole, name: 'Reader' },
    { roleid: ids.secondRole, name: 'Writer' }
  ];
  api.state.currentRoles = options.sourceRoles || api.state.assignableRoles;
  api.state.multiSelects.bulkTeamSelect.selected = new Set([ids.firstTeam, ids.secondTeam]);
  api.state.xrm = { WebApi: { retrieveRecord: async (_, id) => ({
    teamid: id,
    teamtype: 0,
    _businessunitid_value: options.movedTeam === id ? ids.otherUnit : ids.businessUnit
  }) } };
  api.configure({
    retrieveAll: async (_, fetchXml) => {
      if (fetchXml.includes(ids.sourceTeam)) {
        if (options.sourceReadFailure) throw new Error('Source read denied');
        return api.state.currentRoles;
      }
      if (fetchXml.includes(ids.firstTeam)) return [{ roleid: ids.firstRole }];
      return options.extraRole ? [{ roleid: ids.extraRole, name: 'Extra' }] : [];
    },
    associateRecords: async (_, teamId, __, ___, roleId) => {
      writes.push({ teamId, roleId });
      if (options.failTeam === teamId && roleId === ids.firstRole) throw new Error('Denied');
    },
    disassociateRecords: async (_, teamId, __, roleId) => { removals.push({ teamId, roleId }); },
    setLoading() {},
    setMessage(text, type) { messages.push({ text, type }); }
  });
  return { api, elements, messages, writes, removals };
}

test('cancelling confirmation makes no assignments', async () => {
  const { api, writes } = fixture({ confirm: false });
  await api.assignBulkRoles();
  assert.equal(writes.length, 0);
});

test('clones roles assigned to the open team without selecting roles', async () => {
  const { api, writes } = fixture({ sourceRoles: [{ roleid: ids.firstRole, name: 'Reader' }] });
  api.state.multiSelects.bulkTeamSelect.selected = new Set([ids.secondTeam]);

  await api.assignBulkRoles();

  assert.deepEqual(writes, [{ teamId: ids.secondTeam, roleId: ids.firstRole }]);
});

test('does not write when the source has no roles', async () => {
  const { api, writes, messages } = fixture({ sourceRoles: [] });
  await api.assignBulkRoles();
  assert.equal(writes.length, 0);
  assert.match(messages.at(-1).text, /no roles to clone/);
});

test('does not write when source roles cannot be read', async () => {
  const { api, writes, messages } = fixture({ sourceReadFailure: true });
  await api.assignBulkRoles();
  assert.equal(writes.length, 0);
  assert.match(messages.at(-1).text, /Source read denied/);
});

test('skips existing roles and continues after an individual failure', async () => {
  const { api, elements, messages, writes } = fixture({ failTeam: ids.secondTeam });
  await api.assignBulkRoles();
  assert.deepEqual(writes, [
    { teamId: ids.firstTeam, roleId: ids.secondRole },
    { teamId: ids.secondTeam, roleId: ids.firstRole },
    { teamId: ids.secondTeam, roleId: ids.secondRole }
  ]);
  assert.match(elements.bulkResults.textContent, /First: 1 added, 1 already assigned/);
  assert.match(elements.bulkResults.textContent, /Second: 1 added, 0 already assigned; Reader: Denied/);
  assert.equal(messages.at(-1).type, 'warning');
});

test('rejects a team moved to another business unit without blocking other teams', async () => {
  const { api, elements, writes } = fixture({ movedTeam: ids.secondTeam });
  await api.assignBulkRoles();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].teamId, ids.firstTeam);
  assert.match(elements.bulkResults.textContent, /business unit or type changed/);
});

test('team query is scoped to the loaded business unit and eligible team types', () => {
  const { api } = fixture();
  const query = api.getBulkTeamsFetchXml(ids.businessUnit);
  assert.match(query, new RegExp(ids.businessUnit));
  assert.match(query, /<value>0<\/value><value>2<\/value><value>3<\/value>/);
});

test('select all affects matching items and preserves hidden selections', () => {
  const { api } = fixture();
  const control = {
    items: [
      { value: 'alpha', searchText: 'alpha team' },
      { value: 'alpine', searchText: 'alpine team' },
      { value: 'beta', searchText: 'beta team' }
    ],
    selected: new Set(['beta']),
    searchText: ' AL '
  };
  api.setMultiSelectMatches(control, true);
  assert.deepEqual([...control.selected].sort(), ['alpha', 'alpine', 'beta']);
  api.setMultiSelectMatches(control, false);
  assert.deepEqual([...control.selected], ['beta']);
  control.searchText = 'no match';
  assert.equal(api.getMultiSelectMatches(control).length, 0);
  api.setMultiSelectMatches(control, true);
  assert.deepEqual([...control.selected], ['beta']);
});

test('replace adds missing source roles and removes roles absent from the source', async () => {
  const { api, writes, removals } = fixture({ extraRole: true });
  api.state.multiSelects.bulkTeamSelect.selected = new Set([ids.secondTeam]);
  await api.assignBulkRoles('replace');
  assert.equal(writes.length, 2);
  assert.deepEqual(removals, [{ teamId: ids.secondTeam, roleId: ids.extraRole }]);
});

test('replace keeps destination roles when any required addition fails', async () => {
  const { api, removals, messages } = fixture({ extraRole: true, failTeam: ids.secondTeam });
  api.state.multiSelects.bulkTeamSelect.selected = new Set([ids.secondTeam]);
  await api.assignBulkRoles('replace');
  assert.equal(removals.length, 0);
  assert.equal(messages.at(-1).type, 'warning');
});