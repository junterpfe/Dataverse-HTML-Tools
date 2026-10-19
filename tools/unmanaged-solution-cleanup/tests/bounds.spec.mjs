import { test, expect } from "@playwright/test";
import { mount, scenario, ids, selectRoot, analyze } from "./fixture.mjs";

function flowId(number) { return `60000000-0000-0000-0000-${String(number).padStart(12,"0")}`; }
function addFlow(data, number, solutionId) {
  const objectId = flowId(number);
  data.components.push({componenttype:29,objectid:objectId,solutioncomponentid:objectId,_solutionid_value:solutionId});
  data.records[`workflows(${objectId})`] = {workflowid:objectId,name:`Flow ${number}`,ismanaged:false};
  return objectId;
}
for (const count of [150,151]) test(`the selected-root boundary is measured at ${count} roots`, async ({ page }) => {
  test.setTimeout(120000);
  const data = scenario(); data.components = []; data.records = {};
  for (let number = 1; number <= count; number++) addFlow(data,number,ids.solution);
  await mount(page,data);
  await page.locator("#solutionSelect").selectOption(ids.solution);
  await page.locator("#loadComponents").click();
  await expect(page.locator("#componentRows tr")).toHaveCount(count,{timeout:60000});
  await page.locator('input[name="mode"][value="delete"]').check();
  await page.locator("#selectVisible").click();
  await analyze(page);
  if (count === 150) await expect(page.locator("#planList > li")).toHaveCount(150,{timeout:60000});
  else {
    await expect(page.locator("#message")).toContainText("150 individual roots");
    await expect(page.locator("#runAction")).toBeDisabled();
  }
  expect(data.mutations).toEqual([]);
});

for (const count of [200,201]) test(`the total discovered-component boundary is measured at ${count} components`, async ({ page }) => {
  test.setTimeout(120000);
  const data = scenario();
  data.dependencies[ids.flow] = [];
  for (let number = 1; number < count; number++) {
    const objectId = addFlow(data,number,ids.other);
    data.dependencies[ids.flow].push({dependentcomponenttype:29,dependentcomponentobjectid:objectId});
  }
  await mount(page,data);
  await selectRoot(page);
  await analyze(page);
  if (count === 200) await expect(page.locator("#planList > li")).toHaveCount(200,{timeout:60000});
  else {
    await expect(page.locator("#message")).toContainText("200 components",{timeout:60000});
    await expect(page.locator("#runAction")).toBeDisabled();
  }
  expect(data.mutations).toEqual([]);
});
