import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mount, scenario, selectRoot, analyze } from "./fixture.mjs";

test("both deployment web resources are byte-identical to the tested self-contained application", async () => {
  const source = await readFile(new URL("../src/UnmanagedSolutionCleanup.html",import.meta.url));
  for (const path of [
    "../solution/src/WebResources/dht_/UnmanagedSolutionCleanup.html",
    "../../dataverse-html-tools-suite/solution/src/WebResources/dht_/UnmanagedSolutionCleanup.html"
  ]) expect(await readFile(new URL(path,import.meta.url))).toEqual(source);
  expect(source.toString()).not.toMatch(/<script[^>]+src=/);
  expect(source.toString()).not.toContain("\r");
});

test("managed and unmanaged standalone and Suite packages contain the tested application", async () => {
  const source = await readFile(new URL("../src/UnmanagedSolutionCleanup.html",import.meta.url));
  const hash = createHash("sha256").update(source).digest("hex");
  const packages = JSON.parse(execFileSync("powershell.exe",[
    "-NoProfile","-NonInteractive","-File",fileURLToPath(new URL("./package-evidence.ps1",import.meta.url))
  ],{encoding:"utf8"}));
  expect(packages).toHaveLength(4);
  for (const entry of packages) {
    expect(entry.resourceHash,entry.package).toBe(hash);
    expect(entry.version).toBe(entry.package.includes("dataverse-html-tools-suite") ? "1.0.59.0" : "2.0.0.0");
    expect(entry.managed).toBe(entry.package.includes("_managed") ? "1" : "0");
  }
});

test("review remains usable in both themes without browser errors", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror",error => errors.push(error.message));
  await mount(page,scenario());
  await selectRoot(page);
  await analyze(page);
  await expect(page.locator("#reviewPanel")).toBeVisible();
  await page.setViewportSize({width:1280,height:1000});
  await page.screenshot({path:testInfo.outputPath("review-light.png"),fullPage:true});
  await page.goto("/?data=themeOption%3Ddarkmode");
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator("#solutionSelect")).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("setup-dark-mobile.png"),fullPage:true});
  expect(errors).toEqual([]);
});

test("theme defaults to light even for a dark OS or an alternate theme parameter", async ({ page }) => {
  await page.emulateMedia({colorScheme:"dark"});
  await mount(page,scenario());
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await page.goto("/?clawpilotTheme=dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
});
