import { test, expect } from "@playwright/test";
import { mount, scenario, ids, selectRoot, analyze, authorize } from "./fixture.mjs";

test("stop during pre-request validation does not start a new destructive request", async ({ page }) => {
  const data = scenario();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const waiting = new Promise(resolve => { reached = resolve; });
  data.beforeRead = async path => {
    if (path === `workflows(${ids.flow})` && await page.locator("#stopAction").isEnabled()) {
      reached();
      await gate;
    }
  };
  await mount(page,data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await waiting;
  await expect(page.locator("#solutionSelect")).toBeDisabled();
  await expect(page.locator('input[name="mode"][value="remove"]')).toBeDisabled();
  await page.locator("#stopAction").click();
  release();
  await expect(page.locator("#results")).toContainText("Stopped");
  expect(data.mutations).toEqual([]);
  await expect(page.locator("#journals")).toContainText("not-attempted");
});

test("a second tab cannot execute or reconcile while the environment/user lock is held", async ({ page, context }) => {
  const data = scenario();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const waiting = new Promise(resolve => { reached = resolve; });
  data.mutate = async route => { reached(); await gate; await route.fulfill({status:204}); };
  await mount(page,data);
  await selectRoot(page);
  await analyze(page);
  await authorize(page);
  await page.locator("#runAction").click();
  await waiting;
  const second = await context.newPage();
  try {
    await mount(second,data);
    await selectRoot(second);
    await analyze(second);
    await authorize(second);
    await second.locator("#runAction").click();
    await expect(second.locator("#message")).toContainText("Another cleanup");
    await second.getByRole("button",{name:"Reconcile outcomes",exact:true}).click();
    await expect(second.locator("#message")).toContainText("Another cleanup");
    expect(data.mutations).toHaveLength(1);
  } finally { release(); await second.close(); }
  await expect(page.locator("#results")).toContainText("Completed");
});
