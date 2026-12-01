export const ids = {
  solution: "10000000-0000-0000-0000-000000000001",
  other: "10000000-0000-0000-0000-000000000002",
  default: "10000000-0000-0000-0000-000000000003",
  flow: "20000000-0000-0000-0000-000000000001",
  dependent: "20000000-0000-0000-0000-000000000002",
  table: "30000000-0000-0000-0000-000000000001",
  column: "30000000-0000-0000-0000-000000000002",
  view: "40000000-0000-0000-0000-000000000001"
};

export function scenario() {
  return {
    solutions: [
      { solutionid: ids.solution, uniquename: "cleanup_a", friendlyname: "Cleanup A", ismanaged: false },
      { solutionid: ids.other, uniquename: "shared_b", friendlyname: "Shared B", ismanaged: false },
      { solutionid: ids.default, uniquename: "Default", friendlyname: "Default Solution", ismanaged: false }
    ],
    components: [
      { componenttype: 29, objectid: ids.flow, solutioncomponentid: ids.flow, _solutionid_value: ids.solution }
    ],
    records: {
      [`workflows(${ids.flow})`]: { workflowid: ids.flow, name: "Root flow", ismanaged: false }
    },
    dependencies: {},
    failures: {},
    mutations: [],
    mutate: undefined
  };
}

export async function mount(page, data, options = {}) {
  await page.addInitScript(({ storageFailure, outcomeWriteFailure }) => {
    const context = {
      getClientUrl: () => location.origin,
      getUserId: () => "{90000000-0000-0000-0000-000000000001}",
      userSettings: { userId: "90000000-0000-0000-0000-000000000001" }
    };
    window.Xrm = {
      Utility: { getGlobalContext: () => context },
      WebApi: {
        retrieveMultipleRecords: async (entity, query) => {
          const sets = { solution: "solutions", solutioncomponent: "solutioncomponents", workflow: "workflows" };
          const response = await fetch(`/api/data/v9.2/${sets[entity] || entity}${query}`);
          if (!response.ok) throw new Error("Fixture API request failed");
          const body = await response.json();
          return { entities: body.value, nextLink: body["@odata.nextLink"] };
        }
      }
    };
    if (storageFailure || outcomeWriteFailure) {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("dht.cleanup.") &&
          (storageFailure || (outcomeWriteFailure && value.includes('"status":"succeeded"')))) {
          throw new DOMException("Storage quota exceeded", "QuotaExceededError");
        }
        return set.call(this, key, value);
      };
    }
  }, options);

  await page.route("**/api/data/v9.2/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname.split("/api/data/v9.2/")[1]);
    const fail = Object.entries(data.failures).find(([prefix]) => path.startsWith(prefix));
    if (fail) return route.fulfill({ status: fail[1], json: { error: { message: "Fixture denied request" } } });
    if (request.method() !== "GET") {
      data.mutations.push({ path, method: request.method(), body: request.postDataJSON() });
      if (data.mutate) return data.mutate(route, path, request);
      if (request.method() === "DELETE") {
        delete data.records[path];
        const objectId = path.match(/\(([0-9a-f-]{36})\)$/)?.[1];
        data.components = data.components.filter(component => component.objectid !== objectId);
        Object.values(data.dependencies).forEach(rows => {
          if (Array.isArray(rows)) {
            for (let index = rows.length - 1; index >= 0; index--) {
              if (rows[index].dependentcomponentobjectid === objectId) rows.splice(index, 1);
            }
          }
        });
      } else if (path === "RemoveSolutionComponent") {
        const body = request.postDataJSON();
        data.components = data.components.filter(component =>
          !(component.solutioncomponentid === body.SolutionComponent.solutioncomponentid &&
            component._solutionid_value === ids.solution));
      }
      return route.fulfill({ status: 204 });
    }
    if (data.beforeRead) await data.beforeRead(path, url);
    if (path.startsWith("RetrieveDependenciesForDelete")) {
      const id = path.match(/ObjectId=([0-9a-f-]+)/)?.[1];
      const result = data.dependencies[id] ?? [];
      return route.fulfill({ json: Array.isArray(result) ? { value: result } : result });
    }
    if (path === "solutions") {
      const filter = url.searchParams.get("$filter") || "";
      return route.fulfill({ json: { value: data.solutions.filter(row => !filter || filter.includes(row.solutionid)) } });
    }
    if (path === "solutioncomponents") {
      const filter = url.searchParams.get("$filter") || "";
      let rows = data.components;
      const solution = filter.match(/_solutionid_value eq ([0-9a-f-]+)/)?.[1];
      const objectId = filter.match(/objectid eq ([0-9a-f-]+)/)?.[1];
      const types = [...filter.matchAll(/componenttype eq (\d+)/g)].map(match => Number(match[1]));
      const root = filter.match(/rootsolutioncomponentid eq ([0-9a-f-]+)/)?.[1];
      const scid = filter.match(/(?:^| )solutioncomponentid eq ([0-9a-f-]+)/)?.[1];
      if (solution) rows = rows.filter(row => row._solutionid_value === solution);
      if (objectId) rows = rows.filter(row => row.objectid === objectId);
      if (types.length) rows = rows.filter(row => types.includes(row.componenttype));
      if (root) rows = rows.filter(row => row.rootsolutioncomponentid === root);
      if (scid) rows = rows.filter(row => row.solutioncomponentid === scid);
      return route.fulfill({ json: { value: rows } });
    }
    if (Object.hasOwn(data.records, path)) {
      const filter = url.searchParams.get("$filter") || "";
      const attributeOf = filter.match(/AttributeOf eq '([^']+)'/)?.[1];
      const referencing = filter.match(/ReferencingAttribute eq '([^']+)'/)?.[1];
      let record = data.records[path];
      if (attributeOf && Array.isArray(record.value)) record = {...record,value:record.value.filter(row => row.AttributeOf === attributeOf)};
      if (referencing && Array.isArray(record.value)) record = {...record,value:record.value.filter(row => row.ReferencingAttribute === referencing)};
      return route.fulfill({ json: record });
    }
    if (path === "workflows") {
      const filter = url.searchParams.get("$filter") || "";
      return route.fulfill({ json: { value: Object.entries(data.records)
        .filter(([key, value]) => key.startsWith("workflows(") && filter.includes(value.workflowid))
        .map(([, value]) => value) } });
    }
    if (path === "environmentvariablevalues") return route.fulfill({ json: { value: [] } });
    return route.fulfill({ status: 404, json: { error: { code: "0x80040217", message: "Record not found" } } });
  });
  await page.goto("/");
}

export async function selectRoot(page, name = "Root flow") {
  await page.locator("#solutionSelect").selectOption(ids.solution);
  await page.locator("#loadComponents").click();
  await page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).check();
  await page.locator('input[name="mode"][value="delete"]').check();
}

export async function analyze(page) {
  await page.locator("#analyzeDependencies").click();
  await page.locator("#analyzeDependencies:enabled").waitFor({ state: "visible" });
}

export async function authorize(page) {
  for (const checkbox of await page.locator("#solutionApprovals input").all()) await checkbox.check();
  await page.locator("#recoveryAck").check();
  await page.locator("#deletePhrase").fill("DELETE");
  await page.locator("#hostnamePhrase").fill("127.0.0.1");
}

export function customTable(data) {
  data.components = [{ componenttype: 1, objectid: ids.table, solutioncomponentid: ids.table, _solutionid_value: ids.solution }];
  data.records[`EntityDefinitions(${ids.table})`] = {
    MetadataId: ids.table, LogicalName: "new_retired", SchemaName: "new_Retired",
    IsManaged: false, IsCustomEntity: true, IsCustomizable: { Value: true }, IsIntersect: false,
    PrimaryIdAttribute: "new_retiredid"
  };
  data.records[`EntityDefinitions(${ids.table})/Attributes`] = { value: [{
    MetadataId: ids.column, LogicalName: "new_retiredid", IsManaged: false,
    IsCustomizable: { Value: true }, IsCustomAttribute: false,
    IsPrimaryId: true, IsPrimaryName: false, AttributeOf: null
  }] };
  for (const relation of ["OneToManyRelationships", "ManyToOneRelationships", "ManyToManyRelationships", "Keys"]) {
    data.records[`EntityDefinitions(${ids.table})/${relation}`] = { value: [] };
  }
  for (const set of ["savedqueries", "systemforms", "savedqueryvisualizations"]) data.records[set] = { value: [] };
}

export function tableWithSharedSystemLookup(data) {
  customTable(data);
  const relationship = {
    MetadataId: ids.dependent, SchemaName: "new_retired_SyncErrors",
    IsManaged: false, IsCustomizable: { Value: true }, IsCustomRelationship: false,
    ReferencedEntity: "new_retired", ReferencingEntity: "syncerror", ReferencingAttribute: "regardingobjectid"
  };
  data.records[`EntityDefinitions(${ids.table})/OneToManyRelationships`] = { value: [relationship] };
  data.records["EntityDefinitions(LogicalName='new_retired')"] = { MetadataId: ids.table };
  data.records["EntityDefinitions(LogicalName='syncerror')"] = { MetadataId: ids.view };
  data.records[`EntityDefinitions(${ids.view})`] = { MetadataId: ids.view, LogicalName: "syncerror", IsCustomEntity: false };
  const lookup = {
    MetadataId: ids.flow, LogicalName: "regardingobjectid", IsManaged: true,
    IsCustomizable: { Value: true }, IsCustomAttribute: false,
    IsPrimaryId: false, IsPrimaryName: false, AttributeOf: null
  };
  data.records[`EntityDefinitions(${ids.view})/Attributes(LogicalName='regardingobjectid')/Microsoft.Dynamics.CRM.AttributeMetadata`] = lookup;
  data.records[`EntityDefinitions(${ids.view})/Attributes(LogicalName='regardingobjectid')/Microsoft.Dynamics.CRM.LookupAttributeMetadata`] = {
    ...lookup, Targets: ["new_retired", "account"]
  };
}

export function manyToMany(data) {
  const intersect = "50000000-0000-0000-0000-000000000001";
  const primary = "50000000-0000-0000-0000-000000000002";
  data.components = [{componenttype:10,objectid:ids.column,solutioncomponentid:ids.column,_solutionid_value:ids.solution}];
  data.records[`RelationshipDefinitions(${ids.column})`] = {
    "@odata.type":"#Microsoft.Dynamics.CRM.ManyToManyRelationshipMetadata",
    MetadataId:ids.column,SchemaName:"new_account_contact",IsManaged:false,
    IsCustomizable:{Value:true},IsCustomRelationship:true
  };
  data.records[`RelationshipDefinitions(${ids.column})/Microsoft.Dynamics.CRM.ManyToManyRelationshipMetadata`] = {
    "@odata.type":"#Microsoft.Dynamics.CRM.ManyToManyRelationshipMetadata",
    Entity1LogicalName:"account",Entity2LogicalName:"contact",IntersectEntityName:"new_account_contact_intersect"
  };
  data.records["EntityDefinitions(LogicalName='account')"] = {MetadataId:ids.table};
  data.records["EntityDefinitions(LogicalName='contact')"] = {MetadataId:ids.view};
  const table = {MetadataId:intersect,LogicalName:"new_account_contact_intersect",SchemaName:"new_account_contact_intersect",
    IsCustomEntity:true,IsIntersect:true,IsManaged:false,IsCustomizable:{Value:true},PrimaryIdAttribute:"new_intersectid"};
  data.records["EntityDefinitions(LogicalName='new_account_contact_intersect')"] = table;
  data.records[`EntityDefinitions(${intersect})`] = table;
  data.records[`EntityDefinitions(${intersect})/Attributes`] = {value:[{
    MetadataId:primary,LogicalName:"new_intersectid",IsManaged:false,IsCustomizable:{Value:true},
    IsCustomAttribute:false,IsPrimaryId:true,IsPrimaryName:false,AttributeOf:null
  }]};
  for (const path of ["OneToManyRelationships","ManyToOneRelationships","ManyToManyRelationships","Keys"]) data.records[`EntityDefinitions(${intersect})/${path}`] = {value:[]};
  for (const set of ["savedqueries","systemforms","savedqueryvisualizations"]) data.records[set] = {value:[]};
}
