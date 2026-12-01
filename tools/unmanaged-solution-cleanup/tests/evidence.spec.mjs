import { test, expect } from "@playwright/test";
import { mount, scenario, ids, selectRoot, analyze, authorize, customTable, tableWithSharedSystemLookup } from "./fixture.mjs";

test("custom table deletion retains a shared system lookup instead of treating it as implicit column loss", async ({ page }) => {
  const data = scenario();
  tableWithSharedSystemLookup(data);
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await expect(page.locator("#message")).toContainText("Plan ready");
  await expect(page.locator("#planList")).toContainText("new_retired_SyncErrors");
  await expect(page.locator("#planList")).toContainText("Shared system lookup syncerror.regardingobjectid is retained");
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

test("approved table cleanup sends no request to delete the shared system lookup or its relationship separately", async ({ page }) => {
  const data = scenario();
  tableWithSharedSystemLookup(data);
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await authorize(page);
  await expect(page.locator("#runAction")).toBeDisabled();
  await page.locator("#backupReference").fill("Disposable fixture backup");
  await page.locator("#runAction").click();
  await expect(page.locator("#message")).toContainText("Operation completed");
  expect(data.mutations.map(({ method, path }) => ({ method, path }))).toEqual([
    { method: "DELETE", path: `EntityDefinitions(${ids.table})` }
  ]);
});

test("an unfamiliar dependency response blocks deletion instead of declaring no dependents", async ({ page }) => {
  const data = scenario();
  data.dependencies[ids.flow] = { unexpectedCollection: [] };
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await expect(page.locator("#message")).toContainText(/blocked|unrecognized|unreadable|malformed/i);
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

test("the selected solution itself needs explicit deletion authorization", async ({ page }) => {
  const data = scenario();
  await mount(page,data);
  await selectRoot(page);
  await analyze(page);
  await page.locator("#recoveryAck").check();
  await page.locator("#deletePhrase").fill("DELETE");
  await page.locator("#hostnamePhrase").fill("127.0.0.1");
  await expect(page.locator("#runAction")).toBeDisabled();
  await page.getByRole("checkbox",{name:/Authorize deletion affecting Cleanup A/}).check();
  await expect(page.locator("#runAction")).toBeEnabled();
});

test("column review includes generated companion schema and its distinct solution boundary", async ({ page }) => {
  const data = scenario();
  data.components = [
    {componenttype:1,objectid:ids.table,solutioncomponentid:ids.table,_solutionid_value:ids.solution},
    {componenttype:2,objectid:ids.flow,solutioncomponentid:ids.flow,rootsolutioncomponentid:ids.table,_solutionid_value:ids.solution},
    {componenttype:2,objectid:ids.dependent,solutioncomponentid:ids.dependent,rootsolutioncomponentid:ids.table,_solutionid_value:ids.other}
  ];
  data.records[`EntityDefinitions(${ids.table})`] = {MetadataId:ids.table,LogicalName:"account",IsManaged:true,IsCustomEntity:false};
  data.records[`EntityDefinitions(${ids.table})/Attributes(${ids.flow})/Microsoft.Dynamics.CRM.AttributeMetadata`] = {
    MetadataId:ids.flow,LogicalName:"new_amount",IsManaged:false,IsCustomizable:{Value:true},
    IsCustomAttribute:true,IsPrimaryId:false,IsPrimaryName:false,AttributeOf:null
  };
  data.records[`EntityDefinitions(${ids.table})/Attributes`] = {value:[{
    MetadataId:ids.dependent,LogicalName:"new_amount_base",IsManaged:false,IsCustomizable:{Value:true},
    IsCustomAttribute:true,IsPrimaryId:false,IsPrimaryName:false,AttributeOf:"new_amount"
  }]};
  data.records[`EntityDefinitions(${ids.table})/ManyToOneRelationships`] = {value:[]};
  await mount(page,data);
  await selectRoot(page,"new_amount");
  await analyze(page);
  await expect(page.locator("#planList")).toContainText("new_amount_base");
  await expect(page.getByRole("checkbox",{name:/Authorize deletion affecting Shared B/})).toBeVisible();
});

test("relationship review includes the foreign lookup-column loss and its other-solution approval", async ({ page }) => {
  const data = scenario();
  data.components = [
    {componenttype:10,objectid:ids.flow,solutioncomponentid:ids.flow,_solutionid_value:ids.solution},
    {componenttype:2,objectid:ids.dependent,solutioncomponentid:ids.dependent,rootsolutioncomponentid:ids.view,_solutionid_value:ids.other}
  ];
  const relationship = {
    "@odata.type":"#Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata",
    MetadataId:ids.flow,SchemaName:"new_account_contact",IsManaged:false,IsCustomizable:{Value:true},
    IsCustomRelationship:true,ReferencedEntity:"account",ReferencingEntity:"contact",ReferencingAttribute:"new_accountid"
  };
  data.records[`RelationshipDefinitions(${ids.flow})`] = relationship;
  data.records[`RelationshipDefinitions(${ids.flow})/Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata`] = relationship;
  data.records["EntityDefinitions(LogicalName='account')"] = {MetadataId:ids.table,LogicalName:"account"};
  data.records["EntityDefinitions(LogicalName='contact')"] = {MetadataId:ids.view,LogicalName:"contact"};
  data.records[`EntityDefinitions(${ids.view})`] = {MetadataId:ids.view,LogicalName:"contact"};
  data.records[`EntityDefinitions(${ids.view})/Attributes(LogicalName='new_accountid')/Microsoft.Dynamics.CRM.AttributeMetadata`] = {
    MetadataId:ids.dependent,LogicalName:"new_accountid",IsManaged:false,IsCustomizable:{Value:true},
    IsCustomAttribute:true,IsPrimaryId:false,IsPrimaryName:false,AttributeOf:null
  };
  data.records[`EntityDefinitions(${ids.view})/Attributes`] = {value:[]};
  data.records[`EntityDefinitions(${ids.view})/ManyToOneRelationships`] = {value:[relationship]};
  await mount(page,data);
  await selectRoot(page,"new_account_contact");
  await analyze(page);
  await expect(page.locator("#planList")).toContainText("new_accountid");
  await expect(page.getByRole("checkbox",{name:/Authorize deletion affecting Shared B/})).toBeVisible();
  await expect(page.locator("#backupReference")).toBeVisible();
});

test("a cycle through implicitly removed schema blocks the container before execution", async ({ page }) => {
  const data = scenario(); customTable(data);
  data.components.push({componenttype:29,objectid:ids.flow,solutioncomponentid:ids.flow,_solutionid_value:ids.solution});
  data.dependencies[ids.column] = [{dependentcomponenttype:29,dependentcomponentobjectid:ids.flow}];
  data.dependencies[ids.flow] = [{dependentcomponenttype:2,dependentcomponentobjectid:ids.column}];
  await mount(page,data);
  await selectRoot(page,"new_retired");
  await analyze(page);
  await expect(page.locator("#message")).toContainText("cycle");
  await expect(page.locator("#runAction")).toBeDisabled();
});

test("an unsupported table-owned solution component blocks a supposedly complete container inventory", async ({ page }) => {
  const data = scenario(); customTable(data);
  data.components.push({
    componenttype:66,objectid:ids.view,solutioncomponentid:ids.view,
    rootsolutioncomponentid:ids.table,_solutionid_value:ids.solution
  });
  await mount(page,data);
  await selectRoot(page,"new_retired");
  await analyze(page);
  await expect(page.locator("#message")).toContainText(/unsupported|unaccounted/i);
  await expect(page.locator("#runAction")).toBeDisabled();
});

test("a refused required dependent is explained by its root path and can only be excluded with that root", async ({ page }) => {
  const data = scenario();
  data.components.push({ componenttype:29,objectid:ids.dependent,solutioncomponentid:ids.dependent,_solutionid_value:ids.other });
  data.records[`workflows(${ids.dependent})`] = {workflowid:ids.dependent,name:"Shared dependent",ismanaged:false};
  data.dependencies[ids.flow] = [{dependentcomponenttype:29,dependentcomponentobjectid:ids.dependent}];
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await expect(page.locator("#planList")).toContainText("Root flow -> Shared dependent");
  await page.getByRole("button", { name: "Exclude root Root flow and rebuild", exact: true }).click();
  await expect(page.locator("#message")).toContainText("No roots remain");
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

test("external dependents of implicitly removed schema are independently discovered and authorized", async ({ page }) => {
  const data = scenario();
  customTable(data);
  data.components.push({ componenttype:29,objectid:ids.flow,solutioncomponentid:ids.flow,_solutionid_value:ids.other });
  data.dependencies[ids.column] = [{ dependentcomponenttype:29,dependentcomponentobjectid:ids.flow }];
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await expect(page.locator("#planList")).toContainText("Root flow");
  await expect(page.getByRole("checkbox", { name: /Authorize deletion affecting Shared B/ })).toBeVisible();
  await expect(page.locator("#runAction")).toBeDisabled();
});

test("custom table review distinguishes implicit primary schema loss and requires an external recovery reference", async ({ page }) => {
  const data = scenario();
  customTable(data);
  await mount(page, data);
  await selectRoot(page, "new_retired");
  await analyze(page);
  await expect(page.locator("#planList")).toContainText("Implicit schema loss");
  await expect(page.locator("#planList")).toContainText("new_retiredid");
  await expect(page.locator("#planList")).toContainText("all table rows");
  await expect(page.locator("#backupReference")).toBeVisible();
  await expect(page.locator("#runAction")).toBeDisabled();
});

test("a system table only discovers selected-solution custom candidates and authorizes nothing", async ({ page }) => {
  const data = scenario();
  data.components = [
    { componenttype: 1, objectid: ids.table, solutioncomponentid: ids.table, _solutionid_value: ids.solution },
    { componenttype: 2, objectid: ids.column, solutioncomponentid: ids.column, rootsolutioncomponentid: ids.table, _solutionid_value: ids.solution }
  ];
  data.records[`EntityDefinitions(${ids.table})`] = {
    MetadataId: ids.table, LogicalName: "account", SchemaName: "Account", IsManaged: true,
    IsCustomEntity: false, IsCustomizable: { Value: true }, IsIntersect: false
  };
  data.records[`EntityDefinitions(${ids.table})/Attributes(${ids.column})/Microsoft.Dynamics.CRM.AttributeMetadata`] = {
    MetadataId: ids.column, LogicalName: "new_retired", IsManaged: false, IsCustomizable: { Value: true },
    IsCustomAttribute: true, IsPrimaryId: false, IsPrimaryName: false, AttributeOf: null
  };
  data.dependencies[ids.table] = [{ dependentcomponenttype: 2, dependentcomponentobjectid: ids.column }];
  await mount(page, data);
  await selectRoot(page, "account");
  await analyze(page);
  await expect(page.locator("#discovery")).toContainText("new_retired");
  await expect(page.locator("#message")).toContainText(/discovery only/i);
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toEqual([]);
});

test("a selected root shared with another solution requires explicit solution approval", async ({ page }) => {
  const data = scenario();
  data.components.push({ ...data.components[0], solutioncomponentid: ids.dependent, _solutionid_value: ids.other });
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await expect(page.getByRole("checkbox", { name: /Authorize deletion affecting Shared B/ })).toBeVisible();
  await expect(page.locator("#runAction")).toBeDisabled();
});
