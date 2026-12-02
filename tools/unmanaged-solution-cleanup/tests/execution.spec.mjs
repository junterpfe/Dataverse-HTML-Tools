import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { mount, scenario, ids, selectRoot, analyze, authorize, customTable } from "./fixture.mjs";

test("an approved flow deletion is journaled and remains visible after reopening", async ({ page }) => {
  const data = scenario();
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Completed");
  await expect(page.locator("#journals")).toContainText("succeeded");
  expect(data.mutations).toHaveLength(1);
  await page.reload();
  await expect(page.locator("#journals")).toContainText("succeeded");
  await expect(page.locator("#journals")).toContainText("resolved");
});

test("an archived unknown table deletion blocks later schema changes inside that container", async ({ page }) => {
  const data = scenario(); customTable(data);
  data.mutate = route => route.abort("failed");
  await mount(page,data);
  await selectRoot(page,"new_retired");
  await analyze(page);
  await authorize(page);
  await page.locator("#backupReference").fill("Disposable snapshot reference");
  await page.locator("#runAction").click();
  await expect(page.locator("#journals")).toContainText("unknown");
  await page.getByRole("textbox",{name:"Unresolved archival reason"}).fill("Original request remains under investigation");
  await page.getByRole("checkbox",{name:/Archive preserves uncertainty/}).check();
  await page.getByRole("button",{name:"Archive as unresolved",exact:true}).click();
  data.components.push({componenttype:2,objectid:ids.flow,solutioncomponentid:ids.flow,rootsolutioncomponentid:ids.table,_solutionid_value:ids.solution});
  data.records[`EntityDefinitions(${ids.table})/Attributes(${ids.flow})/Microsoft.Dynamics.CRM.AttributeMetadata`] = {
    MetadataId:ids.flow,LogicalName:"new_later",IsManaged:false,IsCustomizable:{Value:true},
    IsCustomAttribute:true,IsPrimaryId:false,IsPrimaryName:false,AttributeOf:null
  };
  await selectRoot(page,"new_later");
  await analyze(page);
  await authorize(page);
  await page.locator("#backupReference").fill("Another disposable snapshot reference");
  await page.locator("#runAction").click();
  await expect(page.locator("#message")).toContainText("overlaps");
  expect(data.mutations).toHaveLength(1);
});

test("custom public view eligibility survives execution-time refresh", async ({ page }) => {
  const data = scenario();
  data.components = [{componenttype:26,objectid:ids.view,solutioncomponentid:ids.view,_solutionid_value:ids.solution}];
  data.records[`savedqueries(${ids.view})`] = {
    savedqueryid:ids.view,name:"Retired public view",ismanaged:false,iscustom:true,isuserdefined:true,
    isprivate:false,isdefault:false,canbedeleted:{Value:true},iscustomizable:{Value:true},returnedtypecode:"account"
  };
  data.records["EntityDefinitions(LogicalName='account')"] = {MetadataId:ids.table};
  await mount(page,data);
  await selectRoot(page,"Retired public view");
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Completed: Retired public view");
  expect(data.mutations.map(item => item.path)).toEqual([`savedqueries(${ids.view})`]);
});

test("membership removal orders selected dependents without pretending their environment dependencies disappeared", async ({ page }) => {
  const data = scenario();
  data.components.push({componenttype:29,objectid:ids.dependent,solutioncomponentid:ids.dependent,_solutionid_value:ids.solution});
  data.records[`workflows(${ids.dependent})`] = {workflowid:ids.dependent,name:"Dependent flow",ismanaged:false};
  data.dependencies[ids.flow] = [{dependentcomponenttype:29,dependentcomponentobjectid:ids.dependent}];
  await mount(page,data);
  await page.locator("#solutionSelect").selectOption(ids.solution);
  await page.locator("#loadComponents").click();
  await expect(page.getByRole("checkbox",{name:"Select Root flow",exact:true})).toBeEnabled();
  await page.locator("#selectVisible").click();
  await analyze(page);
  await page.locator("#removeAck").check();
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Completed: Root flow");
  expect(data.mutations.map(item => [item.method,item.body.SolutionComponent.solutioncomponentid]))
    .toEqual([["POST",ids.dependent],["POST",ids.flow]]);
});

test("journal exports whitelist environment-variable metadata and never contain value contents", async ({ page }) => {
  const data = scenario();
  data.components = [{componenttype:381,objectid:ids.flow,solutioncomponentid:ids.flow,_solutionid_value:ids.solution}];
  data.records[`environmentvariablevalues(${ids.flow})`] = {
    environmentvariablevalueid:ids.flow,schemaname:"new_Setting",ismanaged:false,
    _environmentvariabledefinitionid_value:ids.dependent,value:"SECRET_SENTINEL"
  };
  const selectedFields = [];
  data.beforeRead = (path,url) => { if (path.startsWith("environmentvariablevalues(")) selectedFields.push(url.searchParams.get("$select").split(",")); };
  await mount(page,data);
  await selectRoot(page,"new_Setting");
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Completed");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button",{name:"Export journal",exact:true}).click();
  const download = await downloading;
  const exported = await readFile(await download.path(),"utf8");
  expect(exported).not.toContain("SECRET_SENTINEL");
  expect(selectedFields.every(fields => !fields.includes("value"))).toBe(true);
});

test("membership removal re-queries the live solution-component id immediately before removal", async ({ page }) => {
  const data = scenario();
  await mount(page, data);
  await page.getByRole("radio", { name: "Remove from selected solution", exact: true }).check();
  await page.locator("#solutionSelect").selectOption(ids.solution);
  await page.locator("#loadComponents").click();
  await page.getByRole("checkbox", { name: "Select Root flow", exact: true }).check();
  await analyze(page);
  await page.locator("#removeAck").check();
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Completed: Root flow");
  expect(data.mutations.map(item => [item.method, item.body.SolutionComponent.solutioncomponentid]))
    .toEqual([["POST", ids.flow]]);
});

test("membership removal remains available for types unsupported for environment deletion", async ({ page }) => {
  const data = scenario();
  data.components[0].componenttype = 90;
  await mount(page, data);
  await page.locator("#solutionSelect").selectOption(ids.solution);
  await page.locator("#loadComponents").click();
  await page.getByRole("checkbox", { name: "Select Component type 90", exact: true }).check();
  await analyze(page);
  await page.locator("#removeAck").check();
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Completed");
  expect(data.mutations.map(item => [item.method,item.path])).toEqual([["POST","RemoveSolutionComponent"]]);
  await expect(page.locator("#journals")).toContainText("succeeded");
});

test("guarded unresolved archival blocks overlapping work but permits a fresh disjoint plan", async ({ page }) => {
  const data = scenario();
  data.mutate = route => route.abort("failed");
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await page.getByRole("textbox", { name: "Unresolved archival reason" }).fill("Investigating the original request separately");
  await page.getByRole("checkbox", { name: /Archive preserves uncertainty/ }).check();
  await page.getByRole("button", { name: "Archive as unresolved", exact: true }).click();
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#message")).toContainText(/overlap/i);
  expect(data.mutations).toHaveLength(1);

  data.components.push({ componenttype:29,objectid:ids.dependent,solutioncomponentid:ids.dependent,_solutionid_value:ids.solution });
  data.records[`workflows(${ids.dependent})`] = { workflowid:ids.dependent,name:"Unrelated flow",ismanaged:false };
  data.mutate = undefined;
  await selectRoot(page, "Unrelated flow");
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#results")).toContainText("Completed: Unrelated flow");
  await expect(page.locator("#journals")).toContainText("archived unresolved");
  expect(data.mutations).toHaveLength(2);
});

test("reconciled targets that still exist require a new unapproved remaining-work plan", async ({ page }) => {
  const data = scenario();
  data.mutate = route => route.fulfill({status:403,json:{error:{code:"0x80040220",message:"Denied"}}});
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await page.getByRole("button", { name: "Reconcile outcomes", exact: true }).click();
  await expect(page.locator("#journals")).toContainText("confirmed-failed");
  await page.getByRole("button", { name: "Build remaining plan", exact: true }).click();
  await expect(page.locator("#planList")).toContainText("Root flow");
  await expect(page.locator("#deletePhrase")).toHaveValue("");
  await expect(page.locator("#runAction")).toBeDisabled();
  expect(data.mutations).toHaveLength(1);
});

test("observed presence cannot turn an ambiguous potentially pending request into confirmed failure", async ({ page }) => {
  const data = scenario(); data.mutate = route => route.abort("failed");
  await mount(page,data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#journals")).toContainText("unknown");
  await page.getByRole("button",{name:"Reconcile outcomes",exact:true}).click();
  await expect(page.locator("#journals")).toContainText("unresolved");
  await expect(page.locator("#journals")).toContainText("unknown");
  await expect(page.getByRole("button",{name:"Build remaining plan",exact:true})).toHaveCount(0);
  expect(data.mutations).toHaveLength(1);
});

test("timeout after server commit remains unknown until explicit reconciliation after reopening", async ({ page }) => {
  const data = scenario();
  data.mutate = async (route, path) => {
    delete data.records[path];
    data.components = [];
    await route.abort("failed");
  };
  await mount(page, data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await expect(page.locator("#journals")).toContainText("unknown");
  await page.reload();
  await expect(page.locator("#journals")).toContainText("unknown");
  await page.getByRole("button", { name: "Reconcile outcomes", exact: true }).click();
  await expect(page.locator("#journals")).toContainText("reconciled");
  await expect(page.locator("#journals")).toContainText("succeeded");
  expect(data.mutations).toHaveLength(1);
  expect(data.mutations[0].path).toBe(`workflows(${ids.flow})`);
});
