type Row = Record<string, unknown>;
type Mode = "remove" | "delete";
type Solution = { id: string; uniqueName: string; name: string; managed: boolean; default: boolean };
type Dependency = { type: number; id: string; key: string };
type Effect = {
  key: string; type: number; id: string; name: string; containers: string[];
  memberships: Solution[]; intrinsic: boolean; evidence: Row; dependencies: Dependency[];
};
type Component = {
  key: string; type: number; id: string; scid: string; rootScid: string;
  name: string; record: Row; memberships: Solution[]; dependencies: Dependency[];
  selected: boolean; root: boolean; error?: string; parentId?: string; parentName?: string;
  containers: string[]; effects: Effect[];
};
type Plan = {
  revision: string; mode: Mode; solution: Solution; items: Component[];
  roots: { type: number; id: string }[]; blockers: string[]; approvals: Solution[];
};
type StepStatus = "planned" | "in-flight" | "succeeded" | "confirmed-failed" | "unknown" | "not-attempted";
type Step = { key: string; status: StepStatus; note: string; attemptedAt?: string; finishedAt?: string; observed?: "present" | "absent" | "unknown" };
type Journal = {
  version: 2; id: string; environment: string; user: string; createdAt: string;
  phase: "running" | "unresolved" | "resolved" | "reconciled";
  plan: Plan; steps: Step[];
  approval: { solutionIds: string[]; hostname: string; recoveryAcknowledged: boolean; backupReference: string; confirmedAt: string };
  archived?: { reason: string; at: string };
};
type EntityConfig = { set: string; id: string; names: string[]; extras?: string[] };
type XrmContext = { getClientUrl(): string; userSettings?: { userId?: string }; getUserId?(): string };
type XrmWindow = Window & { Xrm?: { Utility?: { getGlobalContext(): XrmContext } } };

const configs = new Map<number, EntityConfig>([
  [20, { set: "roles", id: "roleid", names: ["name"], extras: ["canbedeleted"] }],
  [26, { set: "savedqueries", id: "savedqueryid", names: ["name"], extras: ["iscustom", "isuserdefined", "isdefault", "isprivate", "canbedeleted", "iscustomizable", "returnedtypecode"] }],
  [29, { set: "workflows", id: "workflowid", names: ["name"] }],
  [61, { set: "webresourceset", id: "webresourceid", names: ["displayname", "name"] }],
  [62, { set: "sitemaps", id: "sitemapid", names: ["sitemapname"] }],
  [80, { set: "appmodules", id: "appmoduleid", names: ["name", "uniquename"] }],
  [300, { set: "canvasapps", id: "canvasappid", names: ["displayname", "name"], extras: ["canvasapptype"] }],
  [380, { set: "environmentvariabledefinitions", id: "environmentvariabledefinitionid", names: ["displayname", "schemaname"], extras: ["isrequired"] }],
  [381, { set: "environmentvariablevalues", id: "environmentvariablevalueid", names: ["schemaname"], extras: ["_environmentvariabledefinitionid_value"] }],
  [10133, { set: "connectionreferences", id: "connectionreferenceid", names: ["connectionreferencedisplayname", "connectionreferencelogicalname"] }]
]);
const labels = new Map([[1,"Table"],[2,"Column"],[3,"Relationship"],[10,"Relationship"],[20,"Security role"],[26,"View"],[29,"Workflow / cloud flow"],[61,"Web resource"],[62,"Site map"],[80,"Model-driven app"],[300,"Canvas app"],[380,"Environment variable definition"],[381,"Environment variable value"],[10133,"Connection reference"]]);
const attributeFields = "MetadataId,LogicalName,SchemaName,IsManaged,IsCustomizable,IsCustomAttribute,IsPrimaryId,IsPrimaryName,AttributeOf";
const tableFields = "MetadataId,LogicalName,SchemaName,IsManaged,IsCustomizable,IsCustomEntity,IsIntersect,PrimaryIdAttribute";
const state: {
  base: string; user: string; host: string; solutions: Solution[]; solution?: Solution;
  components: Component[]; plan?: Plan; mode: Mode; busy: boolean; evidenceError?: string;
} = { base:"", user:"", host:"", solutions:[], components:[], mode:"remove", busy:false };
let stopRequested = false;

class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
function object(value: unknown, description: string): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Malformed ${description}.`);
  return value as Row;
}
function project(row: Row, fields: string[]): Row {
  return Object.fromEntries(fields.filter(field => Object.hasOwn(row,field)).map(field => [field,row[field]]));
}
function id(value: unknown): string {
  const result = String(value ?? "").replace(/[{}]/g, "").toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(result)) throw new Error("Missing or malformed component identity.");
  return result;
}
function key(type: number, value: string): string { return `${type === 10 ? 3 : type}:${value}`; }
function componentType(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw new Error("Malformed component type.");
  return value;
}
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function bool(value: unknown, description: string): boolean {
  if (typeof value !== "boolean") throw new Error(`Unknown ${description}.`);
  return value;
}
function property(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (value && typeof value === "object") return (value as Row).Value === true || (value as Row).value === true;
  return false;
}
function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function node<K extends keyof HTMLElementTagNameMap>(tag: K, content = ""): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag); result.textContent = content; return result;
}
function input(name: string): HTMLInputElement {
  const value = document.getElementById(name);
  if (!(value instanceof HTMLInputElement)) throw new Error(`Missing input ${name}.`);
  return value;
}
function element(name: string): HTMLElement {
  const value = document.getElementById(name);
  if (!value) throw new Error(`Missing element ${name}.`);
  return value;
}
function select(): HTMLSelectElement {
  const value = element("solutionSelect");
  if (!(value instanceof HTMLSelectElement)) throw new Error("Missing solution selection.");
  return value;
}
function message(value: string, failed = false): void {
  element("message").textContent = value; element("message").className = `message${failed ? " error" : ""}`;
}
function label(type: number): string { return labels.get(type) || `Component type ${type}`; }
function description(component: Component): string { return `${component.name} [${label(component.type)}] (${component.id})`; }
function reset(): void {
  state.plan = undefined;
  element("reviewPanel").classList.add("hidden");
  element("results").textContent = "";
  input("recoveryAck").checked = false; input("removeAck").checked = false;
  input("deletePhrase").value = ""; input("hostnamePhrase").value = ""; input("backupReference").value = "";
  controls();
}
function controls(): void {
  for (const target of document.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>("#setupHeading ~ .toolbar button, #solutionSelect, input[name=mode], #componentRows input, #filter, #selectVisible, #clearSelection, #wideDiscovery")) target.disabled = state.busy;
  (element("loadComponents") as HTMLButtonElement).disabled = state.busy || !select().value;
  (element("analyzeDependencies") as HTMLButtonElement).disabled = state.busy || !state.components.some(row => row.selected);
  (element("runAction") as HTMLButtonElement).disabled = state.busy || !authorized();
  for (const target of document.querySelectorAll<HTMLInputElement>("#reviewPanel input, #discovery input")) target.disabled = state.busy;
  for (const target of document.querySelectorAll<HTMLButtonElement | HTMLInputElement>("#journals button, #journals input")) target.disabled = state.busy;
  for (const target of document.querySelectorAll<HTMLButtonElement>("#planSummary button")) target.disabled = state.busy;
}
function authorized(): boolean {
  const plan = state.plan;
  if (!plan || plan.blockers.length || !plan.items.length || state.evidenceError) return false;
  if (plan.mode === "remove") return input("removeAck").checked;
  return input("recoveryAck").checked && input("deletePhrase").value === "DELETE" &&
    input("hostnamePhrase").value === state.host &&
    plan.approvals.every(solution => input(`approve-${solution.id}`).checked) &&
    (!hasDataLoss(plan) || !!input("backupReference").value.trim());
}
function hasDataLoss(plan: Plan): boolean {
  return plan.items.some(item => [1,2].includes(item.type) || item.effects.some(effect => [1,2].includes(effect.type)));
}
function endpoint(path: string): string {
  const result = new URL(path, `${state.base}/api/data/v9.2/`);
  if (result.origin !== new URL(state.base).origin || !result.pathname.startsWith(new URL(`${state.base}/api/data/v9.2/`).pathname)) throw new Error("Untrusted Dataverse pagination URL.");
  return result.href;
}
async function api(path: string, method = "GET", body?: Row): Promise<unknown> {
  const response = await fetch(endpoint(path), {
    method, credentials:"same-origin",
    headers:{ Accept:"application/json", "Content-Type":"application/json", "OData-Version":"4.0", "OData-MaxVersion":"4.0" },
    body:body ? JSON.stringify(body) : undefined
  });
  if (!response.ok) {
    let code = ""; let detail = `Dataverse request failed (${response.status}).`;
    try {
      const payload = object(await response.json(), "API error");
      const error = object(payload.error, "API error details");
      code = text(error.code); detail = text(error.message) || detail;
    } catch (error) { console.error("Cannot decode Dataverse error details.", error); }
    throw new ApiError(response.status, code, detail);
  }
  if (response.status === 204) return null;
  try { return await response.json() as unknown; }
  catch { throw new Error("Unreadable Dataverse response."); }
}
async function collection(path: string, limit = 10000): Promise<Row[]> {
  const rows: Row[] = []; const visited = new Set<string>(); let next: string | undefined = path;
  while (next) {
    const url = endpoint(next);
    if (visited.has(url)) throw new Error("Incomplete pagination: repeated next link.");
    visited.add(url);
    const payload = object(await api(url), "collection response");
    if (!Array.isArray(payload.value)) throw new Error("Malformed collection response: expected value array.");
    rows.push(...payload.value.map(value => object(value, "collection record")));
    if (rows.length > limit) throw new Error(`Discovery exceeds the safety limit of ${limit} components.`);
    const link = payload["@odata.nextLink"];
    if (link !== undefined && (typeof link !== "string" || !link)) throw new Error("Malformed pagination link.");
    next = typeof link === "string" ? link : undefined;
  }
  return rows;
}
function solution(row: Row): Solution {
  const uniqueName = text(row.uniquename); const name = text(row.friendlyname) || uniqueName;
  if (!uniqueName || !name) throw new Error("Unknown solution identity.");
  return { id:id(row.solutionid), uniqueName, name, managed:bool(row.ismanaged, "solution managed status"), default:uniqueName.toLowerCase() === "default" };
}
async function memberships(type: number, objectId: string): Promise<Solution[]> {
  const rows = await collection(`solutioncomponents?$select=componenttype,objectid,_solutionid_value&$filter=${typeFilter(type)} and objectid eq ${objectId}`);
  const result: Solution[] = [];
  for (const solutionId of [...new Set(rows.map(row => id(row._solutionid_value)))].sort()) {
    const solutions = await collection(`solutions?$select=solutionid,uniquename,friendlyname,ismanaged&$filter=solutionid eq ${solutionId}`);
    if (solutions.length !== 1) throw new Error("Incomplete solution membership evidence.");
    result.push(solution(object(solutions[0], "solution")));
  }
  return result;
}
function typeFilter(type: number): string { return [3,10].includes(type) ? "(componenttype eq 3 or componenttype eq 10)" : `componenttype eq ${type}`; }
async function dependencies(component: Pick<Component,"id" | "type">): Promise<Dependency[]> {
  const rows = await collection(`RetrieveDependenciesForDelete(ObjectId=${component.id},ComponentType=${component.type})`, 200);
  return rows.map(row => {
    const type = componentType(row.dependentcomponenttype); const objectId = id(row.dependentcomponentobjectid);
    return { type, id:objectId, key:key(type, objectId) };
  });
}
function fromRow(row: Row): Component {
  const type = componentType(row.componenttype); const objectId = id(row.objectid);
  return {
    type, id:objectId, key:key(type, objectId), scid:id(row.solutioncomponentid),
    rootScid:row.rootsolutioncomponentid ? id(row.rootsolutioncomponentid) : "",
    name:label(type), record:{}, memberships:[], dependencies:[], selected:false, root:false, containers:[], effects:[]
  };
}
async function hydrate(component: Component): Promise<Component> {
  if ([1,2,3,10].includes(component.type)) return hydrateMetadata(component);
  const config = configs.get(component.type);
  if (!config) throw new Error(`Unsupported ${label(component.type)}: eligibility cannot be verified.`);
  const fields = [config.id,"ismanaged",...config.names,...config.extras || []];
  component.record = project(object(await api(`${config.set}(${component.id})?$select=${fields.join(",")}`), "component record"),fields);
  if (id(component.record[config.id]) !== component.id) throw new Error("Component identity changed.");
  component.name = config.names.map(name => text(component.record[name])).find(Boolean) || label(component.type);
  component.memberships = await memberships(component.type, component.id);
  if (component.type === 26) {
    const name = logicalName(component.record.returnedtypecode);
    const table = object(await api(`EntityDefinitions(LogicalName='${name}')?$select=MetadataId`), "view parent table");
    component.containers = [id(table.MetadataId)];
    component.parentName = name;
  }
  return component;
}
function logicalName(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]*$/i.test(value)) throw new Error("Unknown or invalid parent table logical name.");
  return value;
}
async function hydrateMetadata(component: Component): Promise<Component> {
  if (component.type === 1) {
    component.record = project(object(await api(`EntityDefinitions(${component.id})?$select=${tableFields}`), "table metadata"),tableFields.split(","));
    component.name = logicalName(component.record.LogicalName);
  } else if (component.type === 2) {
    if (!component.rootScid) throw new Error("Parent table component is unresolved.");
    const roots = await collection(`solutioncomponents?$select=solutioncomponentid,componenttype,objectid&$filter=solutioncomponentid eq ${component.rootScid}`);
    const root = roots.find(row => id(row.solutioncomponentid) === component.rootScid && row.componenttype === 1);
    if (!root) throw new Error("Parent table component is unresolved.");
    component.parentId = id(root.objectid);
    const table = object(await api(`EntityDefinitions(${component.parentId})?$select=MetadataId,LogicalName`), "column parent table");
    component.parentName = logicalName(table.LogicalName);
    component.containers = [component.parentId];
    component.record = project(object(await api(`EntityDefinitions(${component.parentId})/Attributes(${component.id})/Microsoft.Dynamics.CRM.AttributeMetadata?$select=${attributeFields}`), "column metadata"),attributeFields.split(","));
    component.name = logicalName(component.record.LogicalName);
  } else {
    component.record = object(await api(`RelationshipDefinitions(${component.id})?$select=MetadataId,SchemaName,IsManaged,IsCustomizable,IsCustomRelationship`), "relationship metadata");
    if (!text(component.record.SchemaName)) throw new Error("Unknown relationship schema name.");
    component.name = text(component.record.SchemaName);
    const subtype = text(component.record["@odata.type"]);
    if (!["#Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata","#Microsoft.Dynamics.CRM.ManyToManyRelationshipMetadata"].includes(subtype)) throw new Error("Relationship subtype is unknown.");
    const manyToMany = subtype.endsWith(".ManyToManyRelationshipMetadata");
    const fields = manyToMany ? ["Entity1LogicalName","Entity2LogicalName"] : ["ReferencedEntity","ReferencingEntity"];
    const detailFields = [...fields,manyToMany ? "IntersectEntityName" : "ReferencingAttribute"];
    const relationship = object(await api(`RelationshipDefinitions(${component.id})/Microsoft.Dynamics.CRM.${manyToMany ? "ManyToMany" : "OneToMany"}RelationshipMetadata?$select=${detailFields.join(",")}`), "relationship tables");
    component.record = {...component.record,...project(relationship,detailFields)};
    for (const name of new Set(fields.map(field => logicalName(relationship[field])))) {
      const table = object(await api(`EntityDefinitions(LogicalName='${logicalName(name)}')?$select=MetadataId`), "relationship parent");
      component.containers.push(id(table.MetadataId));
    }
    if (!component.containers.length) throw new Error("Relationship containment is unknown.");
  }
  if (id(component.record.MetadataId) !== component.id) throw new Error("Metadata identity changed.");
  component.memberships = await memberships(component.type, component.id);
  return component;
}
function eligibility(component: Component): string | undefined {
  if (component.error) return component.error;
  if ([1,2,3,10].includes(component.type)) {
    if (component.type === 1 && component.record.IsCustomEntity === false) return "Protected system table: discovery only.";
    if (component.record.IsManaged !== false || !property(component.record.IsCustomizable)) return "Metadata is managed, non-customizable, or unknown.";
    if (component.memberships.some(item => item.managed)) return "Managed-solution membership blocks deletion.";
    if (component.type === 1 && (component.record.IsCustomEntity !== true || component.record.IsIntersect !== false)) return "Only verified custom, non-intersect tables are deletable.";
    if (component.type === 2 && (component.record.IsCustomAttribute !== true || component.record.IsPrimaryId !== false || component.record.IsPrimaryName !== false || component.record.AttributeOf !== null || !component.parentId)) return "Primary, system, derived, or unresolved columns are protected.";
    if ([3,10].includes(component.type) && component.record.IsCustomRelationship !== true) return "System relationships are protected.";
    return undefined;
  }
  if (component.record.ismanaged !== false) return "Managed or unknown component status.";
  if (component.memberships.some(item => item.managed)) return "Managed-solution membership blocks deletion.";
  if (component.type === 20 && !property(component.record.canbedeleted)) return "Security role is not marked deletable.";
  if (component.type === 26 && !(component.record.iscustom === true && component.record.isuserdefined === true && component.record.isprivate === false && component.record.isdefault === false && property(component.record.canbedeleted) && property(component.record.iscustomizable))) return "Only verified custom, public, non-default, deletable, customizable views are eligible.";
  if (component.type === 380 && component.record.isrequired !== false) return "Environment-variable required status is true or unknown.";
  return undefined;
}
async function resolve(type: number, objectId: string, mode: Mode = "delete"): Promise<Component> {
  const rows = await collection(`solutioncomponents?$select=solutioncomponentid,componenttype,objectid,rootsolutioncomponentid,_solutionid_value&$filter=${typeFilter(type)} and objectid eq ${objectId}`);
  const row = rows.find(item => item._solutionid_value === state.solution?.id) || rows[0];
  if (!row) {
    if (type !== 381) throw new Error(`No solution-component evidence for ${label(type)} ${objectId}.`);
    return hydrate({ type, id:objectId, key:key(type, objectId), scid:"", rootScid:"", name:label(type), record:{}, memberships:[], dependencies:[], selected:false, root:false, containers:[], effects:[] });
  }
  const component = fromRow(row);
  if (mode === "remove") {
    component.memberships = await memberships(type,objectId);
    component.name = state.components.find(item => item.key === component.key)?.name || label(type);
    return component;
  }
  return hydrate(component);
}
function order(items: Component[]): Component[] {
  const byKey = new Map(items.map(item => [item.key,item]));
  const containers = new Map(items.flatMap(item => item.effects.map(effect => [effect.key,item] as const)));
  const ordered: Component[] = []; const active = new Set<string>(); const visited = new Set<string>();
  function visit(item: Component): void {
    if (active.has(item.key)) throw new Error("A dependency cycle prevents a safe deletion order.");
    if (visited.has(item.key)) return;
    active.add(item.key);
    for (const dependent of item.dependencies) {
      const child = byKey.get(dependent.key) || containers.get(dependent.key);
      if (child && !(child.key === item.key && containers.has(dependent.key))) visit(child);
    }
    active.delete(item.key); visited.add(item.key); ordered.push(item);
  }
  [...items].sort((a,b) => a.key.localeCompare(b.key)).forEach(visit);
  return ordered;
}
async function tableInventory(table: Component): Promise<Effect[]> {
  const effects = new Map<string, Effect>();
  const metadataLists = [
    { path:"Attributes", type:2, fields:attributeFields },
    { path:"OneToManyRelationships", type:3, fields:"MetadataId,SchemaName,IsManaged,IsCustomizable,IsCustomRelationship,ReferencedEntity,ReferencingEntity,ReferencingAttribute" },
    { path:"ManyToOneRelationships", type:3, fields:"MetadataId,SchemaName,IsManaged,IsCustomizable,IsCustomRelationship,ReferencedEntity,ReferencingEntity,ReferencingAttribute" },
    { path:"ManyToManyRelationships", type:10, fields:"MetadataId,SchemaName,IsManaged,IsCustomizable,IsCustomRelationship,Entity1LogicalName,Entity2LogicalName,IntersectEntityName" },
    { path:"Keys", type:14, fields:"MetadataId,LogicalName,IsManaged,IsCustomizable" }
  ];
  for (const config of metadataLists) {
    const rows = await collection(`EntityDefinitions(${table.id})/${config.path}?$select=${config.fields}`, 200);
    for (const source of rows) {
      const row = project(source,config.fields.split(","));
      if ([3,10].includes(config.type)) row["@odata.type"] = `#Microsoft.Dynamics.CRM.${config.type === 10 ? "ManyToMany" : "OneToMany"}RelationshipMetadata`;
      const objectId = id(row.MetadataId); const effectKey = key(config.type, objectId);
      if (effects.has(effectKey)) continue;
      const intrinsic = config.type === 2 && bool(row.IsCustomAttribute, "column custom status") === false;
      if (row.IsManaged !== false || (!intrinsic && !property(row.IsCustomizable))) throw new Error("Implicit schema has managed, non-customizable, or unknown eligibility.");
      const membershipsForEffect = await memberships(config.type, objectId);
      if (membershipsForEffect.some(item => item.managed)) throw new Error("Implicit schema has managed-solution membership.");
      const name = text(row.LogicalName) || text(row.SchemaName);
      if (!name) throw new Error("Implicit schema identity is incomplete.");
      const containers = [table.id];
      if ([3,10].includes(config.type)) {
        const names = config.type === 10 ? [row.Entity1LogicalName,row.Entity2LogicalName] : [row.ReferencedEntity,row.ReferencingEntity];
        for (const value of names) {
          const parent = object(await api(`EntityDefinitions(LogicalName='${logicalName(value)}')?$select=MetadataId`), "relationship containment");
          const parentId = id(parent.MetadataId); if (!containers.includes(parentId)) containers.push(parentId);
        }
      }
      effects.set(effectKey, { key:effectKey,type:config.type,id:objectId,name,containers:containers.sort(),memberships:membershipsForEffect,intrinsic,evidence:row,dependencies:[] });
      if (effects.size >= 200) throw new Error("Implicit schema reaches the 200-component safety bound; the container itself must also fit.");
    }
  }
  for (const config of [
    {set:"savedqueries",id:"savedqueryid",type:26,filter:"returnedtypecode"},
    {set:"systemforms",id:"formid",type:60,filter:"objecttypecode"},
    {set:"savedqueryvisualizations",id:"savedqueryvisualizationid",type:59,filter:"primaryentitytypecode"}
  ]) {
    const name = logicalName(table.record.LogicalName);
    const rows = await collection(`${config.set}?$select=${config.id},name,ismanaged,iscustomizable&$filter=${config.filter} eq '${name}'`,200);
    for (const row of rows) {
      const objectId = id(row[config.id]);
      if (row.ismanaged !== false || !property(row.iscustomizable)) throw new Error("Contained view/form/chart has managed, non-customizable, or unknown eligibility.");
      const memberSolutions = await memberships(config.type,objectId);
      if (memberSolutions.some(item => item.managed)) throw new Error("Contained view/form/chart has managed-solution membership.");
      if (!text(row.name)) throw new Error("Contained component name is unknown.");
      effects.set(key(config.type,objectId), {
        key:key(config.type,objectId),type:config.type,id:objectId,name:text(row.name),containers:[table.id],
        memberships:memberSolutions,intrinsic:false,evidence:row,dependencies:[]
      });
      if (effects.size >= 200) throw new Error("Container impact exceeds the 200-component safety bound.");
    }
  }
  const primary = logicalName(table.record.PrimaryIdAttribute);
  if (![...effects.values()].some(effect => effect.type === 2 && effect.name === primary && effect.evidence.IsPrimaryId === true)) throw new Error("Incomplete table inventory: primary schema is unaccounted for.");
  const roots = await collection(`solutioncomponents?$select=solutioncomponentid&$filter=componenttype eq 1 and objectid eq ${table.id}`,200);
  for (const root of roots) {
    const children = await collection(`solutioncomponents?$select=componenttype,objectid&$filter=rootsolutioncomponentid eq ${id(root.solutioncomponentid)}`,200);
    for (const child of children) {
      const type = componentType(child.componenttype); const objectId = id(child.objectid);
      if (key(type,objectId) === table.key) continue;
      if (!effects.has(key(type,objectId))) throw new Error(`Unaccounted or unsupported table-owned schema: ${label(type)} ${objectId}. Container deletion is blocked.`);
    }
  }
  return [...effects.values()].sort((a,b) => a.key.localeCompare(b.key));
}
function effectComponent(effect: Effect): Component {
  return {key:effect.key,type:effect.type,id:effect.id,name:effect.name,scid:"",rootScid:"",
    record:effect.evidence,memberships:effect.memberships,containers:effect.containers,
    parentId:effect.type === 2 ? effect.containers[0] : undefined,
    selected:false,root:false,dependencies:[],effects:[]};
}
async function metadataEffect(type: number, source: Row, containers: string[], intrinsic = false): Promise<Effect> {
  const objectId = id(source.MetadataId);
  if (source.IsManaged !== false || (!intrinsic && !property(source.IsCustomizable))) throw new Error(`Implicit metadata eligibility is managed, non-customizable, or unknown. ${label(type)} ${text(source.LogicalName) || text(source.SchemaName)} (${objectId}); IsManaged=${String(source.IsManaged)}; IsCustomizable=${String(source.IsCustomizable === undefined ? "unknown" : property(source.IsCustomizable))}.`);
  const memberSolutions = await memberships(type,objectId);
  if (memberSolutions.some(item => item.managed)) throw new Error("Implicit schema has managed-solution membership.");
  const name = text(source.LogicalName) || text(source.SchemaName);
  if (!name) throw new Error("Implicit schema identity is unknown.");
  return {key:key(type,objectId),type,id:objectId,name,containers:[...new Set(containers)].sort(),
    memberships:memberSolutions,intrinsic,evidence:source,dependencies:[]};
}
async function columnInventory(column: Component): Promise<Effect[]> {
  const parentId = column.parentId;
  if (!parentId) throw new Error("Implicit column containment is unknown.");
  const name = logicalName(column.record.LogicalName);
  const table = object(await api(`EntityDefinitions(${parentId})?$select=MetadataId,LogicalName`),"column owner");
  if (id(table.MetadataId) !== parentId) throw new Error("Column owner identity changed.");
  const tableName = logicalName(table.LogicalName);
  const derived = await collection(`EntityDefinitions(${parentId})/Attributes?$select=${attributeFields}&$filter=AttributeOf eq '${name}'`,200);
  const effects: Effect[] = [];
  for (const source of derived) {
    const row = project(source,attributeFields.split(","));
    if (row.AttributeOf !== name) throw new Error("Companion-column ownership is unverified.");
    effects.push(await metadataEffect(2,row,[parentId]));
  }
  const relationFields = "MetadataId,SchemaName,IsManaged,IsCustomizable,IsCustomRelationship,ReferencedEntity,ReferencingEntity,ReferencingAttribute";
  const relationships = await collection(`EntityDefinitions(${parentId})/ManyToOneRelationships?$select=${relationFields}&$filter=ReferencingAttribute eq '${name}'`,200);
  for (const source of relationships) {
    const row = project(source,relationFields.split(","));
    if (row.ReferencingAttribute !== name || row.ReferencingEntity !== tableName) throw new Error("Lookup relationship ownership is unverified.");
    row["@odata.type"] = "#Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata";
    const referenced = object(await api(`EntityDefinitions(LogicalName='${logicalName(row.ReferencedEntity)}')?$select=MetadataId`),"lookup referenced table");
    effects.push(await metadataEffect(3,row,[parentId,id(referenced.MetadataId)]));
  }
  return effects;
}
async function relationshipInventory(relationship: Component, deletedTables: Set<string>): Promise<Effect[]> {
  const row = relationship.record;
  if (row["@odata.type"] === "#Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata") {
    const table = object(await api(`EntityDefinitions(LogicalName='${logicalName(row.ReferencingEntity)}')?$select=MetadataId`),"lookup owner");
    const parentId = id(table.MetadataId); const name = logicalName(row.ReferencingAttribute);
    const column = project(object(await api(`EntityDefinitions(${parentId})/Attributes(LogicalName='${name}')/Microsoft.Dynamics.CRM.AttributeMetadata?$select=${attributeFields}`),"implicit lookup"),attributeFields.split(","));
    if (column.LogicalName !== name) throw new Error("Implicit lookup identity is unverified.");
    if (row.IsCustomRelationship === false && row.IsManaged === false && !deletedTables.has(parentId) &&
        relationship.containers.some(tableId => deletedTables.has(tableId)) &&
        column.IsCustomAttribute === false && column.IsManaged === true) {
      const ownerFields = "MetadataId,LogicalName,IsCustomEntity";
      const owner = project(object(await api(`EntityDefinitions(${parentId})?$select=${ownerFields}`),"shared lookup owner"),ownerFields.split(","));
      const lookupFields = `${attributeFields},Targets`;
      const lookup = project(object(await api(`EntityDefinitions(${parentId})/Attributes(LogicalName='${name}')/Microsoft.Dynamics.CRM.LookupAttributeMetadata?$select=${lookupFields}`),"shared lookup"),lookupFields.split(","));
      if (id(owner.MetadataId) !== parentId || owner.LogicalName !== row.ReferencingEntity || owner.IsCustomEntity !== false ||
          id(lookup.MetadataId) !== id(column.MetadataId) || canonical(project(lookup,attributeFields.split(","))) !== canonical(column) ||
          !Array.isArray(lookup.Targets) || lookup.Targets.length < 2 ||
          !lookup.Targets.every(target => typeof target === "string" && /^[a-z][a-z0-9_]*$/.test(target)) ||
          !lookup.Targets.includes(logicalName(row.ReferencedEntity)) ||
          !lookup.Targets.some(target => target !== row.ReferencedEntity)) {
        throw new Error(`Shared system lookup ${text(row.ReferencingEntity)}.${name} (${id(column.MetadataId)}) has incomplete or inconsistent retention evidence.`);
      }
      lookup.Targets = [...new Set(lookup.Targets)].sort();
      row.retainedLookup = { owner, column:lookup };
      return [];
    }
    return [await metadataEffect(2,column,[parentId])];
  }
  if (row["@odata.type"] !== "#Microsoft.Dynamics.CRM.ManyToManyRelationshipMetadata") throw new Error("Implicit relationship subtype is unknown.");
  const name = logicalName(row.IntersectEntityName);
  const table = project(object(await api(`EntityDefinitions(LogicalName='${name}')?$select=${tableFields}`),"intersect table"),tableFields.split(","));
  if (table.IsIntersect !== true || table.IsCustomEntity !== true || table.LogicalName !== name) throw new Error("Intersect schema is not a verified custom table. System tables are protected.");
  return [await metadataEffect(1,table,[id(table.MetadataId)],true)];
}
async function inventory(root: Component): Promise<Effect[]> {
  const queue = [root]; const seen = new Set([root.key]); const effects = new Map<string,Effect>();
  const deletedTables = new Set(root.type === 1 ? [root.id] : []);
  for (let index = 0; index < queue.length; index++) {
    const component = queue[index]; if (!component) throw new Error("Incomplete implicit-impact queue.");
    const children = component.type === 1 ? await tableInventory(component) :
      component.type === 2 ? await columnInventory(component) :
      [3,10].includes(component.type) ? await relationshipInventory(component,deletedTables) : [];
    for (const child of children) {
      if (seen.has(child.key)) continue;
      seen.add(child.key);
      if (seen.size > 200) throw new Error("Implicit destructive scope exceeds the 200-component safety bound.");
      effects.set(child.key,child); queue.push(effectComponent(child));
      if (child.type === 1) deletedTables.add(child.id);
    }
  }
  for (const effect of effects.values()) {
    const row = effect.evidence;
    if (effect.type === 2) {
      const insideDeletedTable = effect.containers.some(tableId => deletedTables.has(tableId));
      if (!insideDeletedTable && (row.IsCustomAttribute !== true || row.IsPrimaryId !== false || row.IsPrimaryName !== false)) throw new Error("Implicit deletion would remove a protected system or primary column outside a deleted custom table.");
    }
    if ([3,10].includes(effect.type) && effect.evidence.IsCustomRelationship !== true && !effect.containers.some(tableId => deletedTables.has(tableId))) throw new Error("Implicit deletion would remove a protected system relationship.");
    effect.dependencies = await dependencies(effect);
  }
  return [...effects.values()].sort((a,b) => a.key.localeCompare(b.key));
}
async function analyzeDependencies(component: Component): Promise<void> {
  const direct = await dependencies(component);
  if (component.type === 380) {
    const values = await collection(`environmentvariablevalues?$select=environmentvariablevalueid&$filter=_environmentvariabledefinitionid_value eq ${component.id}`,200);
    for (const value of values) {
      const valueId = id(value.environmentvariablevalueid);
      direct.push({type:381,id:valueId,key:key(381,valueId)});
    }
  }
  component.dependencies = [...new Map([...direct,...component.effects.flatMap(effect => effect.dependencies)]
    .map(dependency => [dependency.key,dependency])).values()].sort((a,b) => a.key.localeCompare(b.key));
}
function impact(component: Component): string {
  const messages: Record<number,string> = {
    1:"Permanently loses all table rows and the listed implicit schema.",
    2:"Permanently loses all stored values in this column.",
    3:"Removes relationship behavior and can permanently lose the listed lookup or intersect data.",
    10:"Removes relationship behavior and can permanently lose the listed lookup or intersect data.",
    20:"Can remove user or team security access.",26:"Removes the public view from apps and subgrids.",
    29:"Removes automation and may affect active processes.",61:"Can break forms, scripts, and app customizations.",
    62:"Changes app navigation.",80:"Removes the app experience and associated role assignments.",
    300:"Removes the app; sharing and connections may be affected.",
    380:"Removes the configuration definition and its separately listed values.",
    381:"Removes an environment-specific setting.",10133:"Can break every consuming flow or app."
  };
  return messages[component.type] || "Permanently removes this component.";
}
async function planFor(roots: {type:number;id:string}[], mode: Mode, selectedSolution: Solution): Promise<Plan> {
  if (!roots.length || roots.length > 150) throw new Error("Select between 1 and 150 individual roots.");
  const solutionRows = await collection(`solutions?$select=solutionid,uniquename,friendlyname,ismanaged&$filter=solutionid eq ${selectedSolution.id}`);
  if (solutionRows.length !== 1) throw new Error("Selected solution identity is unavailable.");
  selectedSolution = solution(object(solutionRows[0],"selected solution"));
  if (selectedSolution.managed || selectedSolution.default) throw new Error("The selected solution is managed or Default.");
  const items = new Map<string, Component>(); const queue = roots.map(root => ({...root, root:true}));
  const seen = new Set<string>(); const implicit = new Map<string,Effect>(); const blockers: string[] = [];
  for (let index = 0; index < queue.length; index++) {
    const target = queue[index]; if (!target) throw new Error("Incomplete discovery queue.");
    const targetKey = key(target.type, target.id);
    if (seen.has(targetKey)) continue;
    seen.add(targetKey);
    if (seen.size > 200) throw new Error("Discovery exceeds the safety limit of 200 components. Partial plans cannot execute.");
    if (mode === "delete" && implicit.has(targetKey)) continue;
    const component = await resolve(target.type, target.id,mode);
    component.root = roots.some(root => key(root.type,root.id) === component.key);
    if (mode === "delete") {
      const reason = eligibility(component);
      if (reason) blockers.push(`${description(component)}: ${reason}`);
      if (!reason && [1,2,3,10].includes(component.type)) {
        component.effects = await inventory(component);
        for (const effect of component.effects) { implicit.set(effect.key,effect); seen.add(effect.key); }
        if (seen.size > 200) throw new Error("Direct and implicit effects exceed the safety limit of 200 components.");
      }
    } else if (!component.memberships.some(item => item.id === selectedSolution.id)) throw new Error("Selected solution membership changed.");
    await analyzeDependencies(component);
    items.set(component.key, component);
    if (mode === "delete") {
      for (const dependent of component.dependencies) if (!implicit.has(dependent.key)) queue.push({ ...dependent, root:false });
    }
  }
  const ordered = order([...items.values()].filter(item => !implicit.has(item.key)));
  const approvals = [...new Map(ordered.flatMap(item => [...item.memberships,...item.effects.flatMap(effect => effect.memberships)])
    .filter(item => !item.default && !item.managed)
    .map(item => [item.id,item])).values()].sort((a,b) => a.id.localeCompare(b.id));
  return { revision:crypto.randomUUID(), mode, solution:selectedSolution, roots, items:ordered, approvals, blockers };
}
function renderComponents(): void {
  const filter = input("filter").value.trim().toLowerCase();
  const body = element("componentRows"); body.replaceChildren();
  for (const component of state.components.filter(item => `${description(item)} ${item.memberships.map(solution => solution.name).join(" ")}`.toLowerCase().includes(filter))) {
    const row = node("tr"); const selection = node("td"); const checkbox = node("input");
    checkbox.type = "checkbox"; checkbox.checked = component.selected; checkbox.disabled = state.busy;
    checkbox.dataset.componentKey = component.key;
    checkbox.setAttribute("aria-label", `Select ${component.name}`);
    checkbox.addEventListener("change", () => { component.selected = checkbox.checked; reset(); renderComponents(); });
    selection.append(checkbox);
    row.append(selection, node("td", component.name), node("td", `${label(component.type)}\n${component.id}`),
      node("td", component.error || (state.mode === "delete" ? eligibility(component) || "Eligible" : "Membership removal only")),
      node("td", component.error ? "Evidence unavailable" : component.memberships.map(item => `${item.name} (${item.uniqueName}; ${item.id}; ${item.managed ? "managed" : "unmanaged"})`).join("\n") || "No memberships found"));
    body.append(row);
  }
  element("stats").textContent = `${state.components.length} components; ${state.components.filter(item => item.selected).length} selected`;
  for (const checkbox of document.querySelectorAll<HTMLInputElement>("#discovery input[data-component-key]")) checkbox.checked = state.components.some(item => item.key === checkbox.dataset.componentKey && item.selected);
  controls();
}
function requiredPaths(plan: Plan, target: Component): string[] {
  const byKey = new Map(plan.items.map(item => [item.key,item]));
  function find(current: Component, visited: Set<string>): string[] | undefined {
    if (current.key === target.key) return [current.name];
    if (visited.has(current.key)) return undefined;
    visited.add(current.key);
    for (const dependency of current.dependencies) {
      const next = byKey.get(dependency.key); if (!next) continue;
      const path = find(next,new Set(visited));
      if (path) {
        const implicit = current.effects.find(effect => effect.dependencies.some(item => item.key === dependency.key));
        return [current.name,...implicit ? [`implicit ${implicit.name}`] : [],...path];
      }
    }
    return undefined;
  }
  return plan.roots.map(root => byKey.get(key(root.type,root.id))).filter((root): root is Component => !!root)
    .map(root => find(root,new Set())).filter((path): path is string[] => !!path).map(path => path.join(" -> "));
}
async function excludeRoot(plan: Plan, rootKey: string): Promise<void> {
  const roots = plan.roots.filter(root => key(root.type,root.id) !== rootKey);
  const existing = state.components.find(item => item.key === rootKey); if (existing) existing.selected = false;
  reset(); renderComponents();
  if (!roots.length) { message("No roots remain. No deletion plan exists."); return; }
  state.plan = await planFor(roots,plan.mode,plan.solution);
  renderPlan(state.plan); message("Reduced plan rebuilt. Previous approvals were discarded; review and authorize the new plan.");
}
function renderPlan(plan: Plan): void {
  element("reviewPanel").classList.remove("hidden");
  element("planSummary").replaceChildren(
    node("p", `Environment: ${state.base}\nSolution: ${plan.solution.name} (${plan.solution.uniqueName}; ${plan.solution.id})\nPlan revision: ${plan.revision}\n${plan.items.length} direct ${plan.mode === "delete" ? "DELETE requests" : "membership removals"}.`),
    node("p", plan.blockers.length ? `Blocked:\n${plan.blockers.join("\n")}` : "Complete ordered plan. Discovery is not authorization.")
  );
  const list = element("planList"); list.replaceChildren();
  for (const component of plan.items) {
    const item = node("li", `${description(component)} - ${component.root ? "selected root" : "required dependent"}\nMemberships: ${component.memberships.map(item => `${item.uniqueName} (${item.id})`).join(", ")}`);
    if (plan.mode === "delete") {
      item.append(node("p",`Required by: ${requiredPaths(plan,component).join("; ")}`));
      item.append(node("p", impact(component)));
      if (component.effects.length) {
        item.append(node("strong", `Implicit schema loss (${component.effects.length}; not separate DELETE requests)`));
        const effects = node("ul");
        for (const effect of component.effects) {
          const entry = node("li", `${effect.name} [${label(effect.type)}] (${effect.id})${effect.intrinsic ? " - intrinsic schema removed only with its authorized owner" : ""}; memberships: ${effect.memberships.map(solution => `${solution.uniqueName} (${solution.id})`).join(", ") || "none found"}${[1,2].includes(effect.type) ? "; permanent loss of associated stored data" : ""}`);
          if (effect.evidence.retainedLookup) {
            const retained = object(effect.evidence.retainedLookup,"retained lookup evidence");
            const owner = object(retained.owner,"retained lookup owner");
            const column = object(retained.column,"retained lookup column");
            entry.append(node("p",`Shared system lookup ${text(owner.LogicalName)}.${text(column.LogicalName)} is retained; only this table's relationship is removed. Runtime references and existing lookup values are not guaranteed to remain valid.`));
          }
          effects.append(entry);
        }
        item.append(effects);
      }
    }
    list.append(item);
  }
  if (plan.mode === "delete") for (const root of plan.roots) {
    const component = plan.items.find(item => item.key === key(root.type,root.id)) ||
      plan.items.find(item => item.effects.some(effect => effect.key === key(root.type,root.id)));
    const name = component?.name || `${label(root.type)} ${root.id}`;
    const exclude = node("button",`Exclude root ${name} and rebuild`); exclude.className = "secondary";
    exclude.addEventListener("click", () => void busy(() => excludeRoot(plan,key(root.type,root.id))));
    element("planSummary").append(exclude);
  }
  const approvals = element("solutionApprovals"); approvals.replaceChildren();
  if (plan.mode === "delete") for (const solution of plan.approvals) {
    const wrapper = node("label"); wrapper.className = "approval";
    const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.id = `approve-${solution.id}`;
    checkbox.addEventListener("change", controls);
    wrapper.append(checkbox, document.createTextNode(`Authorize deletion affecting ${solution.name} (${solution.uniqueName}; ${solution.id})`));
    approvals.append(wrapper);
  }
  element("deleteConfirmation").classList.toggle("hidden", plan.mode !== "delete");
  element("removeConfirmation").classList.toggle("hidden", plan.mode !== "remove");
  input("recoveryAck").parentElement?.classList.toggle("hidden", plan.mode !== "delete");
  element("backupField").classList.toggle("hidden", plan.mode !== "delete" || !hasDataLoss(plan));
  controls();
}
async function busy(action: () => Promise<void>): Promise<void> {
  if (state.busy) return;
  state.busy = true; controls();
  try { await action(); }
  catch (error) { reset(); message(`Blocked: ${errorText(error)}`, true); }
  finally { state.busy = false; controls(); }
}
async function loadSolutions(): Promise<void> {
  reset(); state.solution = undefined; state.components = [];
  state.solutions = (await collection("solutions?$select=solutionid,uniquename,friendlyname,ismanaged&$orderby=friendlyname asc")).map(solution).filter(item => !item.managed && !item.default);
  select().replaceChildren(new Option("Select an unmanaged solution", ""));
  for (const item of state.solutions) select().add(new Option(`${item.name} (${item.uniqueName})`, item.id));
  element("componentsPanel").classList.add("hidden");
  message(`Loaded ${state.solutions.length} unmanaged solutions. Managed and Default Solutions are excluded.`);
}
async function loadComponents(): Promise<void> {
  reset(); state.solution = state.solutions.find(item => item.id === select().value);
  if (!state.solution) throw new Error("Select an unmanaged solution.");
  const rows = await collection(`solutioncomponents?$select=solutioncomponentid,componenttype,objectid,rootsolutioncomponentid&$filter=_solutionid_value eq ${state.solution.id}`);
  const components = new Map<string, Component>();
  for (const row of rows) {
    const component = fromRow(row);
    try { await hydrate(component); } catch (error) { component.error = errorText(error); }
    components.set(component.key, component);
  }
  state.components = [...components.values()];
  element("solutionSummary").textContent = `${state.solution.name} (${state.solution.uniqueName})`;
  element("componentsPanel").classList.remove("hidden");
  renderComponents(); message("Choose individual roots, then analyze the complete plan.");
}
async function analyzeSelected(): Promise<void> {
  reset();
  if (!state.solution) throw new Error("Load a solution first.");
  const selected = state.components.filter(item => item.selected);
  const anchors = selected.filter(item => item.type === 1 && item.record.IsCustomEntity === false);
  if (state.mode === "delete" && anchors.length) {
    const host = element("discovery"); host.replaceChildren(node("h3", "System-table discovery only"));
    const candidates = new Map<string, Component>();
    const discovered = new Set(anchors.map(item => item.key));
    for (const anchor of anchors) {
      for (const dependency of await dependencies(anchor)) {
        discovered.add(dependency.key);
        if (discovered.size > 200) throw new Error("System-table discovery exceeds the safety limit of 200 components.");
        if (![2,3,10,26].includes(dependency.type)) continue;
        const candidate = await resolve(dependency.type, dependency.id);
        if (eligibility(candidate)) continue;
        if (!input("wideDiscovery").checked && !candidate.memberships.some(item => item.id === state.solution?.id)) continue;
        candidates.set(candidate.key, candidate);
      }
    }
    for (const candidate of candidates.values()) {
      const wrapper = node("label"); wrapper.className = "approval";
      const checkbox = node("input"); checkbox.type = "checkbox";
      checkbox.setAttribute("aria-label", `Choose discovered ${candidate.name}`); checkbox.dataset.componentKey = candidate.key;
      checkbox.addEventListener("change", () => {
        if (!state.components.some(item => item.key === candidate.key)) state.components.push(candidate);
        const existing = state.components.find(item => item.key === candidate.key);
        if (existing) existing.selected = checkbox.checked;
        anchors.forEach(item => item.selected = false); reset(); renderComponents();
      });
      wrapper.append(checkbox, document.createTextNode(`${description(candidate)} - ${candidate.memberships.map(item => item.uniqueName).join(", ")}`));
      host.append(wrapper);
    }
    host.append(node("p", "Choose individual custom roots, then analyze again. Protected table selection grants no deletion authorization."));
    message("System-table discovery only. No deletion plan is authorized.");
    return;
  }
  element("discovery").replaceChildren();
  const roots = selected.map(item => ({type:item.type,id:item.id}));
  state.plan = await planFor(roots, state.mode, state.solution);
  renderPlan(state.plan);
  message(state.plan.blockers.length ? "Blocked: the complete plan contains ineligible components." : "Plan ready for explicit authorization.", !!state.plan.blockers.length);
}
function canonical(value: unknown): string {
  function stable(item: unknown): unknown {
    if (Array.isArray(item)) return item.map(stable);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item)
      .filter(([name]) => !["@odata.context","@odata.etag"].includes(name))
      .sort(([a],[b]) => a.localeCompare(b)).map(([name,content]) => [name,stable(content)]));
    return item;
  }
  return JSON.stringify(stable(value));
}
function evidence(component: Component, completed = new Set<string>()): unknown {
  return {
    key:component.key, type:component.type, id:component.id, scid:component.scid,
    record:component.record, containers:[...component.containers].sort(),
    memberships:component.memberships,
    dependencies:component.dependencies.filter(item => !completed.has(item.key)).sort((a,b) => a.key.localeCompare(b.key)),
    effects:component.effects.filter(effect => !completed.has(effect.key)).map(effect => ({...effect,dependencies:effect.dependencies.filter(item => !completed.has(item.key)).sort((a,b) => a.key.localeCompare(b.key))}))
  };
}
function fingerprint(plan: Plan): string {
  return canonical({ mode:plan.mode, solution:plan.solution, roots:plan.roots,
    items:plan.items.map(item => evidence(item)), blockers:plan.blockers, approvals:plan.approvals });
}
function journalKey(): string { return `dht.cleanup.v2.${encodeURIComponent(state.base)}.${state.user}`; }
function decodeComponent(value: unknown): Component {
  const row = object(value,"journal component"); const type = componentType(row.type); const objectId = id(row.id);
  if (row.key !== key(type,objectId) || !Array.isArray(row.memberships) || !Array.isArray(row.dependencies) ||
      !Array.isArray(row.containers) || !Array.isArray(row.effects) || typeof row.name !== "string" ||
      typeof row.selected !== "boolean" || typeof row.root !== "boolean" || typeof row.scid !== "string" ||
      typeof row.rootScid !== "string") throw new Error("Malformed journal component evidence.");
  const component: Component = {
    key:key(type,objectId),type,id:objectId,name:row.name,scid:row.scid ? id(row.scid) : "",rootScid:row.rootScid ? id(row.rootScid) : "",
    selected:row.selected,root:row.root,record:object(row.record,"journal eligibility evidence"),
    containers:row.containers.map(id),memberships:row.memberships.map(decodeSolution),
    dependencies:row.dependencies.map(value => {
      const dependency = object(value,"journal dependency"); const depType = componentType(dependency.type); const depId = id(dependency.id);
      if (dependency.key !== key(depType,depId)) throw new Error("Malformed journal dependency key.");
      return {type:depType,id:depId,key:key(depType,depId)};
    }),
    effects:row.effects.map(value => {
      const effect = object(value,"journal implicit effect"); const type = componentType(effect.type); const objectId = id(effect.id);
      if (effect.key !== key(type,objectId) || !Array.isArray(effect.containers) || !Array.isArray(effect.memberships) || !Array.isArray(effect.dependencies) ||
        typeof effect.name !== "string" || typeof effect.intrinsic !== "boolean") throw new Error("Incomplete journal implicit scope.");
      return {key:key(type,objectId),type,id:objectId,name:effect.name,intrinsic:effect.intrinsic,
        containers:effect.containers.map(id),memberships:effect.memberships.map(decodeSolution),evidence:object(effect.evidence,"implicit eligibility"),
        dependencies:effect.dependencies.map(value => {
          const dependency = object(value,"implicit dependency"); const type = componentType(dependency.type); const objectId = id(dependency.id);
          if (dependency.key !== key(type,objectId)) throw new Error("Malformed implicit dependency identity.");
          return {type,id:objectId,key:key(type,objectId)};
        })};
    })
  };
  if (row.parentId !== undefined) component.parentId = id(row.parentId);
  if (row.parentName !== undefined) component.parentName = logicalName(row.parentName);
  return component;
}
function decodeSolution(value: unknown): Solution {
  const row = object(value,"journal solution");
  if (typeof row.name !== "string" || !row.name || typeof row.uniqueName !== "string" || !row.uniqueName) throw new Error("Incomplete journal solution identity.");
  return {id:id(row.id),name:row.name,uniqueName:row.uniqueName,managed:bool(row.managed,"journal managed status"),default:bool(row.default,"journal Default status")};
}
function decodePlan(value: unknown): Plan {
  const row = object(value,"journal plan");
  if ((row.mode !== "delete" && row.mode !== "remove") || !Array.isArray(row.items) || !row.items.length ||
    !Array.isArray(row.roots) || !row.roots.length || !Array.isArray(row.blockers) || row.blockers.length ||
    !Array.isArray(row.approvals)) throw new Error("Incomplete authorized journal plan.");
  return {revision:id(row.revision),mode:row.mode,solution:decodeSolution(row.solution),
    items:row.items.map(decodeComponent),roots:row.roots.map(value => {
      const root = object(value,"journal root"); return {type:componentType(root.type),id:id(root.id)};
    }),blockers:[],approvals:row.approvals.map(decodeSolution)};
}
function readJournals(): Journal[] {
  const raw = localStorage.getItem(journalKey());
  if (raw === null) return [];
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data)) throw new Error("Malformed local operation journal. Execution is blocked.");
  return data.map(value => {
    const row = object(value,"journal");
    if (row.version !== 2 || row.environment !== state.base || row.user !== state.user ||
      !["running","unresolved","resolved","reconciled"].includes(text(row.phase)) ||
      typeof row.createdAt !== "string" || !Array.isArray(row.steps)) throw new Error("Invalid or foreign operation journal.");
    const plan = decodePlan(row.plan);
    const steps = row.steps.map(value => {
      const step = object(value,"journal step");
      if (!plan.items.some(item => item.key === step.key) ||
        !["planned","in-flight","succeeded","confirmed-failed","unknown","not-attempted"].includes(text(step.status)) ||
        typeof step.note !== "string") throw new Error("Invalid operation outcome.");
      const result: Step = { key:text(step.key),status:step.status as StepStatus,note:step.note };
      if (typeof step.attemptedAt === "string") result.attemptedAt = step.attemptedAt;
      if (typeof step.finishedAt === "string") result.finishedAt = step.finishedAt;
      if (step.observed !== undefined) {
        if (!["present","absent","unknown"].includes(text(step.observed))) throw new Error("Malformed reconciliation evidence.");
        result.observed = step.observed as Step["observed"];
      }
      return result;
    });
    if (new Set(steps.map(step => step.key)).size !== plan.items.length || steps.length !== plan.items.length) throw new Error("Incomplete journal outcomes.");
    const approval = object(row.approval,"journal approval");
    if (!Array.isArray(approval.solutionIds) || typeof approval.hostname !== "string" ||
      typeof approval.recoveryAcknowledged !== "boolean" || typeof approval.backupReference !== "string" ||
      typeof approval.confirmedAt !== "string") throw new Error("Invalid journal approval.");
    const journal: Journal = {
      version:2,id:id(row.id),environment:state.base,user:state.user,createdAt:row.createdAt,
      phase:row.phase as Journal["phase"],plan,steps,approval:{
        solutionIds:approval.solutionIds.map(id),hostname:approval.hostname,
        recoveryAcknowledged:approval.recoveryAcknowledged,backupReference:approval.backupReference,confirmedAt:approval.confirmedAt
      }
    };
    if (row.archived !== undefined) {
      const archive = object(row.archived,"journal archival");
      if (!text(archive.reason).trim() || !text(archive.at)) throw new Error("Incomplete unresolved archival.");
      journal.archived = {reason:text(archive.reason),at:text(archive.at)};
    }
    if (["resolved","reconciled"].includes(journal.phase) && steps.some(step => ["in-flight","unknown","planned"].includes(step.status))) throw new Error("Journal claims resolution with uncertain outcomes.");
    return journal;
  });
}
function persist(journal: Journal): void {
  const journals = readJournals(); const index = journals.findIndex(item => item.id === journal.id);
  if (index < 0) journals.push(journal); else journals[index] = journal;
  localStorage.setItem(journalKey(),JSON.stringify(journals));
}
function renderJournals(): void {
  const host = element("journals"); host.replaceChildren();
  try {
    const journals = readJournals();
    if (!journals.length) host.append(node("p","No local operation journals."));
    for (const journal of [...journals].reverse()) {
      const panel = node("div"); panel.className = "journal";
      panel.append(node("h3",`${journal.createdAt} - ${journal.plan.mode} - ${journal.phase}${journal.archived ? " (archived unresolved)" : ""}`),
        node("p",`Run ${journal.id}; solution ${journal.plan.solution.uniqueName}; environment ${journal.environment}`));
      const list = node("ul");
      for (const step of journal.steps) {
        const component = journal.plan.items.find(item => item.key === step.key);
        list.append(node("li",`${component ? description(component) : step.key}: ${step.status === "in-flight" ? "unknown (interrupted or in-flight)" : step.status}${step.note ? ` - ${step.note}` : ""}`));
      }
      panel.append(list);
      if (journal.phase !== "resolved") {
        const reconcile = node("button","Reconcile outcomes"); reconcile.className = "secondary";
        reconcile.disabled = state.busy;
        reconcile.addEventListener("click", () => void busy(() => reconcileJournal(journal.id)));
        panel.append(reconcile);
      }
      if (journal.phase === "reconciled" && journal.steps.some(step => step.observed === "present")) {
        const remaining = node("button","Build remaining plan");
        remaining.addEventListener("click", () => void busy(() => remainingPlan(journal.id)));
        panel.append(remaining);
      }
      if ((journal.phase === "running" || journal.phase === "unresolved") && !journal.archived) {
        const reasonLabel = node("label","Unresolved archival reason"); reasonLabel.className = "field";
        const reason = node("input"); reason.maxLength = 500;
        reason.placeholder = "Reason only. Do not enter credentials or secrets."; reasonLabel.append(reason);
        const acknowledgement = node("label"); acknowledgement.className = "approval";
        const checkbox = node("input"); checkbox.type = "checkbox";
        acknowledgement.append(checkbox,document.createTextNode("Archive preserves uncertainty. New work requires verified non-overlap; this is not resolution."));
        const archive = node("button","Archive as unresolved"); archive.className = "secondary";
        archive.addEventListener("click", () => void busy(async () => {
          if (!reason.value.trim() || !checkbox.checked) throw new Error("Provide an archival reason and acknowledge that the outcome remains unresolved.");
          await archiveJournal(journal.id,reason.value.trim());
        }));
        panel.append(reasonLabel,acknowledgement,archive);
      }
      const download = node("button","Export journal"); download.className = "secondary";
      download.addEventListener("click", () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(journal,null,2)],{type:"application/json"}));
        const anchor = node("a"); anchor.href = url; anchor.download = `cleanup-${journal.id}.json`; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url),1000);
      });
      panel.append(download);
      if (journal.phase === "resolved" || journal.phase === "reconciled") {
        const remove = node("button","Delete resolved local history"); remove.className = "secondary";
        remove.addEventListener("click", () => void busy(async () => {
          if (!window.confirm("Permanently delete this resolved/reconciled local journal? Export it first if you need its history.")) return;
          await locked(async () => {
            const current = readJournals();
            const target = current.find(item => item.id === journal.id);
            if (!target || !["resolved","reconciled"].includes(target.phase)) throw new Error("Unresolved recovery history cannot be deleted.");
            localStorage.setItem(journalKey(),JSON.stringify(current.filter(item => item.id !== journal.id)));
            renderJournals();
          });
        }));
        panel.append(remove);
      }
      host.append(panel);
    }
  } catch (error) {
    state.evidenceError = `Journal storage unavailable or invalid: ${errorText(error)}`;
    host.append(node("p",state.evidenceError));
    message(state.evidenceError,true);
  }
}
function readPath(component: Component): string {
  if (component.type === 1) return `EntityDefinitions(${component.id})?$select=MetadataId`;
  if (component.type === 2) {
    if (!component.parentId) throw new Error("Journal lacks column containment evidence.");
    return `EntityDefinitions(${component.parentId})/Attributes(${component.id})?$select=MetadataId`;
  }
  if ([3,10].includes(component.type)) return `RelationshipDefinitions(${component.id})?$select=MetadataId`;
  const config = configs.get(component.type);
  if (!config) throw new Error("Cannot establish authoritative existence for this component type.");
  return `${config.set}(${component.id})?$select=${config.id}`;
}
async function observedState(component: Component, plan: Plan): Promise<"present" | "absent"> {
  if (plan.mode === "remove") {
    const rows = await collection(`solutioncomponents?$select=solutioncomponentid,componenttype,objectid&$filter=_solutionid_value eq ${plan.solution.id} and componenttype eq ${component.type} and objectid eq ${component.id}`);
    return rows.length ? "present" : "absent";
  }
  try {
    const row = object(await api(readPath(component)),"existence evidence");
    const expectedId = [1,2,3,10].includes(component.type) ? row.MetadataId : row[configs.get(component.type)?.id || ""];
    if (id(expectedId) !== component.id) throw new Error("Existence response identity does not match the journal.");
    return "present";
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && error.code.toLowerCase() === "0x80040217") return "absent";
    throw error;
  }
}
async function locked(action: () => Promise<void>): Promise<void> {
  if (!navigator.locks) throw new Error("This browser cannot provide same-profile run exclusion.");
  await navigator.locks.request(journalKey(),{ifAvailable:true},async lock => {
    if (!lock) throw new Error("Another cleanup or recovery operation is active for this environment/user.");
    await action();
  });
}
async function reconcileJournal(journalId: string): Promise<void> {
  await locked(async () => {
    const journal = readJournals().find(item => item.id === journalId);
    if (!journal) throw new Error("Journal no longer exists.");
    for (const step of journal.steps) {
      const component = journal.plan.items.find(item => item.key === step.key);
      if (!component) throw new Error("Incomplete journal identity evidence.");
      try {
        const observed = await observedState(component,journal.plan);
        step.observed = observed;
        if (observed === "absent") {
          if (step.attemptedAt) step.status = "succeeded";
          else step.status = "not-attempted";
          step.note = "Authoritatively observed absent; observation alone does not establish who caused the change.";
        } else if (step.status === "succeeded") {
          step.status = "unknown"; step.observed = "unknown"; step.note = "Previously completed target is present again. Outcome requires investigation.";
        } else if (step.attemptedAt && step.status !== "confirmed-failed") {
          step.status = "unknown";
          step.note = "Observed present, but the original request has no terminal failure evidence and may still commit. Presence does not authorize retry.";
        } else {
          step.status = step.attemptedAt ? "confirmed-failed" : "not-attempted";
          step.note = "Observed present with no pending ambiguous request. Rebuild and reconfirm remaining work.";
        }
      } catch (error) {
        step.status = "unknown"; step.observed = "unknown"; step.note = durableFailure(error);
        message(`Reconciliation could not establish ${description(component)}: ${errorText(error)}`,true);
      }
    }
    journal.phase = journal.steps.some(step => step.status === "unknown") ? "unresolved" : "reconciled";
    persist(journal); reset(); renderJournals();
    message(journal.phase === "reconciled" ? "Outcomes reconciled. No request was replayed. Any remaining work requires a new plan and approval." : "Reconciliation remains unresolved. Unreadable is not absent.",journal.phase !== "reconciled");
  });
}
async function remainingPlan(journalId: string): Promise<void> {
  const journal = readJournals().find(item => item.id === journalId);
  if (!journal || journal.phase !== "reconciled") throw new Error("Reconcile every uncertain outcome before rebuilding remaining work.");
  const roots = journal.steps.filter(step => step.observed === "present").map(step => {
    const item = journal.plan.items.find(item => item.key === step.key);
    if (!item) throw new Error("Incomplete journal target identity.");
    return {type:item.type,id:item.id};
  });
  reset();
  state.mode = journal.plan.mode; state.solution = journal.plan.solution;
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) radio.checked = radio.value === state.mode;
  if ([...select().options].some(option => option.value === journal.plan.solution.id)) select().value = journal.plan.solution.id;
  state.plan = await planFor(roots,state.mode,state.solution);
  renderPlan(state.plan);
  message("Remaining work has a new plan revision. Review every effect and obtain fresh approval; no request was replayed.");
}
async function archiveJournal(journalId: string, reason: string): Promise<void> {
  await locked(async () => {
    const journal = readJournals().find(item => item.id === journalId);
    if (!journal || !["running","unresolved"].includes(journal.phase)) throw new Error("Only an unresolved operation can be archived.");
    journal.phase = "unresolved"; journal.archived = {reason,at:new Date().toISOString()};
    for (const step of journal.steps) {
      if (step.status === "in-flight") step.status = "unknown";
      if (step.status === "planned") step.status = "not-attempted";
    }
    persist(journal); reset(); renderJournals();
    message("Archived as unresolved. New work must have no overlap within verified Dataverse scope; runtime/external shared impact is not ruled out.");
  });
}
function scope(plan: Plan): { keys: Set<string>; containers: Set<string>; tables: Set<string> } {
  const keys = new Set<string>(); const containers = new Set<string>(); const tables = new Set<string>();
  for (const component of plan.items) {
    keys.add(component.key);
    if (plan.mode === "delete" && component.type === 1) {
      if (!component.effects.length) throw new Error("Cannot prove separation: archived container inventory is incomplete.");
      tables.add(component.id);
    }
    if (plan.mode === "delete" && (component.type === 2 || [3,10,26].includes(component.type)) && !component.containers.length) throw new Error("Cannot prove separation: component containment is unknown.");
    if (plan.mode === "delete") component.containers.forEach(value => containers.add(value));
    if (plan.mode === "delete") for (const effect of component.effects) {
      if (!effect.containers.length) throw new Error("Cannot prove separation: implicit containment is incomplete.");
      if (effect.type === 1) tables.add(effect.id);
      keys.add(effect.key); effect.containers.forEach(value => containers.add(value));
    }
  }
  if (keys.size > 200) throw new Error("Archived evidence exceeds the verified discovery boundary.");
  return {keys,containers,tables};
}
function checkHistory(plan: Plan): void {
  for (const journal of readJournals()) {
    if (journal.phase === "running" || journal.phase === "unresolved") {
      if (!journal.archived) throw new Error(`Run ${journal.id} requires reconciliation or explicit unresolved archival before new execution.`);
      const previous = scope(journal.plan); const next = scope(plan);
      if ([...next.keys].some(value => previous.keys.has(value)) ||
        [...next.tables].some(value => previous.tables.has(value) || previous.containers.has(value)) ||
        [...previous.tables].some(value => next.containers.has(value))) throw new Error(`Destructive scope overlaps archived unresolved run ${journal.id}. Reconcile it before proceeding.`);
    }
  }
}
async function deleteComponent(component: Component): Promise<void> {
  if (component.type === 1) { await api(`EntityDefinitions(${component.id})`,"DELETE"); return; }
  if (component.type === 2) {
    if (!component.parentId) throw new Error("Column containment is unknown.");
    await api(`EntityDefinitions(${component.parentId})/Attributes(${component.id})`,"DELETE"); return;
  }
  if ([3,10].includes(component.type)) { await api(`RelationshipDefinitions(${component.id})`,"DELETE"); return; }
  const config = configs.get(component.type);
  if (!config) throw new Error("Unsupported environment deletion.");
  await api(`${config.set}(${component.id})`,"DELETE");
}
async function removeComponent(component: Component, solution: Solution): Promise<void> {
  const rows = await collection(`solutioncomponents?$select=solutioncomponentid,componenttype,objectid&$filter=_solutionid_value eq ${solution.id} and componenttype eq ${component.type} and objectid eq ${component.id}`);
  if (rows.length !== 1) throw new Error(`Live membership identity is missing or ambiguous for ${description(component)}. Reanalyze before retrying.`);
  const row = rows[0];
  if (!row) throw new Error("Live solution membership identity is unknown.");
  const liveScid = id(row.solutioncomponentid);
  if (!liveScid) throw new Error("Live solution membership identity is unknown.");
  await api("RemoveSolutionComponent","POST",{
    SolutionComponent:{"@odata.type":"Microsoft.Dynamics.CRM.solutioncomponent",solutioncomponentid:liveScid},
    ComponentType:component.type,SolutionUniqueName:solution.uniqueName
  });
}
function durableFailure(error: unknown): string {
  if (error instanceof ApiError) return `Dataverse HTTP ${error.status}${/^0x[0-9a-f]+$/i.test(error.code) ? ` (${error.code})` : ""}.`;
  return "Request or local persistence failed. Reconciliation is required; no automatic retry.";
}
async function executePlan(): Promise<void> {
  const approved = state.plan;
  if (!approved || !authorized()) throw new Error("The exact plan and environment must be authorized first.");
  if (!navigator.locks) throw new Error("This browser cannot provide same-profile run exclusion. Execution is blocked.");
  const approval = {
    solutionIds:approved.approvals.map(item => item.id),hostname:state.host,
    recoveryAcknowledged:input("recoveryAck").checked,backupReference:input("backupReference").value.trim(),confirmedAt:new Date().toISOString()
  };
  await navigator.locks.request(journalKey(),{ifAvailable:true},async lock => {
    if (!lock) throw new Error("Another cleanup or recovery operation is active for this environment/user in this browser.");
    checkHistory(approved);
    const fresh = await planFor(approved.roots,approved.mode,approved.solution);
    if (fingerprint(fresh) !== fingerprint(approved)) throw new Error("Plan drift detected. Reanalyze and obtain fresh approval; no mutation started.");
    const journal: Journal = {
      version:2,id:crypto.randomUUID(),environment:state.base,user:state.user,createdAt:new Date().toISOString(),
      phase:"running",plan:structuredClone(approved),approval,
      steps:approved.items.map(item => ({key:item.key,status:"planned",note:""}))
    };
    persist(journal);
    stopRequested = false; (element("stopAction") as HTMLButtonElement).disabled = false;
    const completed = new Set<string>(); const results: string[] = [];
    try {
      for (let index = 0; index < approved.items.length; index++) {
        const component = approved.items[index]; const step = journal.steps[index];
        if (!component || !step) throw new Error("Incomplete operation journal.");
        if (stopRequested) { results.push("Stopped at operator request after the current request."); break; }
        const current = await resolve(component.type,component.id,approved.mode);
        if (approved.mode === "delete") {
          const reason = eligibility(current); if (reason) throw new Error(reason);
          if ([1,2,3,10].includes(current.type)) current.effects = await inventory(current);
        }
        await analyzeDependencies(current);
        if (canonical(evidence(current)) !== canonical(evidence(component,approved.mode === "delete" ? completed : new Set()))) throw new Error(`Plan drift before ${description(component)}. Stop and rebuild the remaining plan.`);
        if (approved.mode === "delete" && current.dependencies.some(dependency => !current.effects.some(effect => effect.key === dependency.key))) throw new Error("Dependency blockers remain immediately before deletion.");
        if (stopRequested) { results.push("Stopped at operator request before starting another destructive request."); break; }
        step.status = "in-flight"; step.attemptedAt = new Date().toISOString(); persist(journal);
        try {
          if (approved.mode === "delete") await deleteComponent(component);
          else await removeComponent(component,approved.solution);
          step.status = "succeeded"; step.finishedAt = new Date().toISOString(); persist(journal);
          completed.add(component.key); component.effects.forEach(effect => completed.add(effect.key));
          results.push(`Completed: ${description(component)}`);
        } catch (error) {
          step.status = error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408,429].includes(error.status) ? "confirmed-failed" : "unknown";
          step.note = durableFailure(error); journal.phase = "unresolved";
          throw error;
        }
      }
      journal.phase = completed.size >= approved.items.length && journal.steps.every(step => step.status === "succeeded") ? "resolved" : "unresolved";
    } catch (error) {
      journal.phase = "unresolved"; results.push(`Stopped: ${errorText(error)}. Reconcile before retrying.`);
    } finally {
      for (const step of journal.steps) if (step.status === "planned") step.status = "not-attempted";
      try { persist(journal); }
      catch (error) {
        state.evidenceError = `Journal write failed. Durable in-flight records require reconciliation: ${errorText(error)}`;
        results.push(state.evidenceError);
      }
      element("results").textContent = results.join("\n");
      (element("stopAction") as HTMLButtonElement).disabled = true;
      state.plan = undefined; renderJournals();
      message(journal.phase === "resolved" ? "Operation completed. The local journal is preserved." : "Operation stopped. Reconciliation and fresh approval are required.",journal.phase !== "resolved");
    }
  });
}
async function init(): Promise<void> {
  try {
    const local = window as XrmWindow;
    const xrm = local.Xrm || (window.parent as XrmWindow).Xrm || (window.top as XrmWindow | null)?.Xrm;
    const context = xrm?.Utility?.getGlobalContext();
    if (!context) throw new Error("Open this page inside a Dataverse model-driven app.");
    state.base = context.getClientUrl().replace(/\/$/, "");
    if (new URL(state.base).origin !== location.origin) throw new Error("Dataverse must be same-origin.");
    state.host = new URL(state.base).hostname;
    state.user = id(context.userSettings?.userId || context.getUserId?.());
    element("identity").textContent = `Environment: ${state.base}\nUser: ${state.user}`;
    element("reloadSolutions").addEventListener("click", () => void busy(loadSolutions));
    element("loadComponents").addEventListener("click", () => void busy(loadComponents));
    select().addEventListener("change", () => { reset(); state.solution = undefined; state.components = []; element("componentsPanel").classList.add("hidden"); });
    for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) radio.addEventListener("change", () => { state.mode = radio.value === "delete" ? "delete" : "remove"; reset(); renderComponents(); });
    element("filter").addEventListener("input", renderComponents);
    input("wideDiscovery").addEventListener("change", () => { element("discovery").replaceChildren(); reset(); });
    element("clearSelection").addEventListener("click", () => { state.components.forEach(item => item.selected = false); reset(); renderComponents(); });
    element("selectVisible").addEventListener("click", () => {
      const visible = new Set([...document.querySelectorAll<HTMLInputElement>("#componentRows input")].map(checkbox => checkbox.dataset.componentKey));
      state.components.forEach(item => { if (visible.has(item.key)) item.selected = true; });
      reset(); renderComponents();
    });
    element("analyzeDependencies").addEventListener("click", () => void busy(analyzeSelected));
    element("runAction").addEventListener("click", () => void busy(executePlan));
    element("stopAction").addEventListener("click", () => { stopRequested = true; (element("stopAction") as HTMLButtonElement).disabled = true; });
    for (const name of ["recoveryAck","removeAck","deletePhrase","hostnamePhrase","backupReference"]) input(name).addEventListener("input", controls);
    renderJournals();
    await busy(loadSolutions);
    window.addEventListener("storage", event => { if (event.key === journalKey()) { renderJournals(); controls(); } });
    window.addEventListener("beforeunload", event => { if (state.busy) event.preventDefault(); });
  } catch (error) { state.evidenceError = errorText(error); message(state.evidenceError, true); controls(); }
}
void init();
