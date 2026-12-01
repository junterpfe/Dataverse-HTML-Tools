import { test, expect } from "@playwright/test";
import { mount, scenario, ids, selectRoot, analyze, authorize, customTable, manyToMany, tableWithSharedSystemLookup } from "./fixture.mjs";

for (const invalid of [
  { name: "missing targets", targets: undefined },
  { name: "single target", targets: ["new_retired"] },
  { name: "wrong targets", targets: ["account", "contact"] },
  { name: "malformed targets", targets: ["new_retired", null] },
  { name: "duplicated target", targets: ["new_retired", "new_retired"] }
]) test(`shared system lookup retention fails closed for ${invalid.name}`, async ({ page }) => {
  const data = scenario();
  tableWithSharedSystemLookup(data);
  data.records[`EntityDefinitions(${ids.view})/Attributes(LogicalName='regardingobjectid')/Microsoft.Dynamics.CRM.LookupAttributeMetadata`].Targets = invalid.targets;
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await expect(page.locator("#message")).toContainText("syncerror.regardingobjectid");
  await expect(page.locator("#message")).toContainText("retention evidence");
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

test("a custom relationship cannot use shared system lookup retention to bypass managed-column protection", async ({ page }) => {
  const data = scenario();
  tableWithSharedSystemLookup(data);
  data.records[`EntityDefinitions(${ids.table})/OneToManyRelationships`].value[0].IsCustomRelationship = true;
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await expect(page.locator("#message")).toContainText("Implicit metadata eligibility");
  await expect(page.locator("#message")).toContainText(`regardingobjectid (${ids.flow})`);
  await expect(page.locator("#message")).toContainText("IsManaged=true");
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

test("a failed shared lookup read cannot authorize table deletion", async ({ page }) => {
  const data = scenario();
  tableWithSharedSystemLookup(data);
  data.failures[`EntityDefinitions(${ids.view})/Attributes(LogicalName='regardingobjectid')/Microsoft.Dynamics.CRM.LookupAttributeMetadata`] = 403;
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await expect(page.locator("#message")).toContainText("Blocked");
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

for (const invalid of ["unknown system owner", "different column identity", "different managed status"]) {
  test(`shared system lookup retention rejects ${invalid}`, async ({ page }) => {
    const data = scenario();
    tableWithSharedSystemLookup(data);
    const lookup = data.records[`EntityDefinitions(${ids.view})/Attributes(LogicalName='regardingobjectid')/Microsoft.Dynamics.CRM.LookupAttributeMetadata`];
    if (invalid === "unknown system owner") delete data.records[`EntityDefinitions(${ids.view})`].IsCustomEntity;
    if (invalid === "different column identity") lookup.MetadataId = ids.column;
    if (invalid === "different managed status") lookup.IsManaged = false;
    await mount(page, data);
    await selectRoot(page, "new_retired");
    await analyze(page);
    await expect(page.locator("#message")).toContainText("retention evidence");
    await expect(page.locator("#runAction")).toBeDisabled();
    expect(data.mutations).toEqual([]);
  });
}

test("shared lookup target drift invalidates approval before any mutation", async ({ page }) => {
  const data = scenario();
  tableWithSharedSystemLookup(data);
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await authorize(page);
  await page.locator("#backupReference").fill("Disposable fixture backup");
  data.records[`EntityDefinitions(${ids.view})/Attributes(LogicalName='regardingobjectid')/Microsoft.Dynamics.CRM.LookupAttributeMetadata`].Targets.push("contact");
  await page.locator("#runAction").click();
  await expect(page.locator("#message")).toContainText("Plan drift");
  expect(data.mutations).toEqual([]);
});

test("missing membership evidence blocks deletion", async ({ page }) => {
  const data = scenario();
  await mount(page, data);
  await selectRoot(page);
  data.failures.solutioncomponents = 403;
  await analyze(page);
  await expect(page.locator("#message")).toContainText("Blocked");
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

test("a new environment-variable value appearing mid-run is not silently deleted with its definition", async ({ page }) => {
  const data = scenario();
  data.components = [{componenttype:380,objectid:ids.flow,solutioncomponentid:ids.flow,_solutionid_value:ids.solution}];
  data.records[`environmentvariabledefinitions(${ids.flow})`] = {
    environmentvariabledefinitionid:ids.flow,displayname:"Config definition",schemaname:"new_Config",ismanaged:false,isrequired:false
  };
  data.records[`environmentvariablevalues(${ids.dependent})`] = {
    environmentvariablevalueid:ids.dependent,schemaname:"new_Config",ismanaged:false,_environmentvariabledefinitionid_value:ids.flow
  };
  data.records.environmentvariablevalues = {value:[{environmentvariablevalueid:ids.dependent}]};
  data.mutate = async (route,path) => {
    if (path === `environmentvariablevalues(${ids.dependent})`) {
      delete data.records[path];
      data.records.environmentvariablevalues = {value:[{environmentvariablevalueid:ids.view}]};
    }
    await route.fulfill({status:204});
  };
  await mount(page,data);
  await selectRoot(page,"Config definition");
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Plan drift");
  expect(data.mutations.map(item => item.path)).toEqual([`environmentvariablevalues(${ids.dependent})`]);
});

test("managed memberships block even a record marked unmanaged", async ({ page }) => {
  const data = scenario();
  data.solutions[1].ismanaged = true;
  data.components.push({ ...data.components[0],solutioncomponentid:ids.dependent,_solutionid_value:ids.other });
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await expect(page.locator("#planSummary")).toContainText("Managed-solution membership");
  await expect(page.locator("#runAction")).toBeDisabled();
});

test("dependency cycles are rejected before any request can mutate the environment", async ({ page }) => {
  const data = scenario();
  data.components.push({componenttype:29,objectid:ids.dependent,solutioncomponentid:ids.dependent,_solutionid_value:ids.solution});
  data.records[`workflows(${ids.dependent})`] = {workflowid:ids.dependent,name:"Dependent flow",ismanaged:false};
  data.dependencies[ids.flow] = [{dependentcomponenttype:29,dependentcomponentobjectid:ids.dependent}];
  data.dependencies[ids.dependent] = [{dependentcomponenttype:29,dependentcomponentobjectid:ids.flow}];
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await expect(page.locator("#message")).toContainText("cycle");
  await expect(page.locator("#runAction")).toBeDisabled();
});

for (const result of [
  { value:[{dependentcomponenttype:29}] },
  { value:[], "@odata.nextLink":"https://untrusted.invalid/api/data/v9.2/dependencies" }
]) test(`malformed or untrusted dependency evidence fails closed: ${JSON.stringify(result)}`, async ({ page }) => {
  const data = scenario(); data.dependencies[ids.flow] = result;
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await expect(page.locator("#message")).toContainText("Blocked");
  await expect(page.locator("#runAction")).toBeDisabled();
});

test("an incomplete implicit schema inventory cannot authorize table deletion", async ({ page }) => {
  const data = scenario(); customTable(data);
  data.failures[`EntityDefinitions(${ids.table})/Keys`] = 403;
  await mount(page, data);
  await selectRoot(page,"new_retired");
  await analyze(page);
  await expect(page.locator("#message")).toContainText("Blocked");
  await expect(page.locator("#runAction")).toBeDisabled();
});

test("whole-plan drift invalidates approval before any mutation", async ({ page }) => {
  const data = scenario();
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  data.components.push({...data.components[0],solutioncomponentid:ids.dependent,_solutionid_value:ids.other});
  await page.locator("#runAction").click();
  await expect(page.locator("#message")).toContainText("Plan drift");
  expect(data.mutations).toEqual([]);
});

test("inability to persist the authorized plan prevents the first mutation", async ({ page }) => {
  const data = scenario();
  await mount(page, data, {storageFailure:true});
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#message")).toContainText("Storage quota exceeded");
  expect(data.mutations).toEqual([]);
});

test("an outcome persistence failure becomes unknown instead of a false success", async ({ page }) => {
  const data = scenario();
  await mount(page, data, {outcomeWriteFailure:true});
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#journals")).toContainText("unknown");
  await page.reload();
  await expect(page.locator("#journals")).toContainText("unknown");
  expect(data.mutations).toHaveLength(1);
});

test("permission failures during reconciliation do not establish absence", async ({ page }) => {
  const data = scenario(); data.mutate = route => route.abort("failed");
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#journals")).toContainText("unknown");
  data.failures.workflows = 403;
  await page.getByRole("button",{name:"Reconcile outcomes",exact:true}).click();
  await expect(page.locator("#journals")).toContainText("unresolved");
  await expect(page.locator("#journals")).toContainText("unknown");
  await expect(page.getByRole("button",{name:"Build remaining plan",exact:true})).toHaveCount(0);
});

test("a server rejection stops dependent-first execution and preserves not-attempted work", async ({ page }) => {
  const data = scenario();
  data.components.push({componenttype:29,objectid:ids.dependent,solutioncomponentid:ids.dependent,_solutionid_value:ids.solution});
  data.records[`workflows(${ids.dependent})`] = {workflowid:ids.dependent,name:"Dependent flow",ismanaged:false};
  data.dependencies[ids.flow] = [{dependentcomponenttype:29,dependentcomponentobjectid:ids.dependent}];
  data.mutate = route => route.fulfill({status:403,json:{error:{code:"0x80040220",message:"Denied"}}});
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#journals")).toContainText("confirmed-failed");
  await expect(page.locator("#journals")).toContainText("not-attempted");
  expect(data.mutations.map(item => item.path)).toEqual([`workflows(${ids.dependent})`]);
});

test("custom many-to-many relationships use verified subtype and containment evidence", async ({ page }) => {
  const data = scenario();
  manyToMany(data);
  await mount(page, data);
  await selectRoot(page,"new_account_contact");
  await analyze(page);
  await expect(page.locator("#message")).toContainText("Plan ready");
  await expect(page.locator("#planList")).toContainText("new_account_contact");
  await expect(page.locator("#planList")).toContainText("new_account_contact_intersect");
  await expect(page.locator("#backupReference")).toBeVisible();
});

test("managed membership under the other relationship component-type alias still blocks deletion", async ({ page }) => {
  const data = scenario(); manyToMany(data);
  data.solutions[1].ismanaged = true;
  data.components.push({componenttype:3,objectid:ids.column,solutioncomponentid:ids.view,_solutionid_value:ids.other});
  await mount(page,data);
  await selectRoot(page,"new_account_contact");
  await analyze(page);
  await expect(page.locator("#planSummary")).toContainText("Managed-solution membership");
  await expect(page.locator("#runAction")).toBeDisabled();
});
