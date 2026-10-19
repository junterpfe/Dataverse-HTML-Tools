import { build } from "esbuild";
import { readFile, writeFile, mkdir, rename, rm, open } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
async function retryLockedFile(operation) {
  const deadline = Date.now() + 30000;
  for (;;) {
    try { return await operation(); }
    catch (error) {
      if (!["EBUSY", "EPERM"].includes(error.code) || Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
}
const output = await build({
  absWorkingDir: root,
  entryPoints: [path.join(root, "src", "cleanup.ts")],
  bundle: true,
  write: false,
  format: "iife",
  target: "es2022",
  charset: "ascii",
  legalComments: "none"
});
const script = output.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const template = (await readFile(path.join(root, "src", "template.html"), "utf8")).replace(/\r\n/g, "\n");
if (template.split("<!-- APPLICATION -->").length !== 2) throw new Error("Missing unique application marker.");
const html = template.replace("<!-- APPLICATION -->", `<script>\n${script}</script>`);
const lockPath = path.join(root, ".build.lock.tmp");
let lock;
const deadline = Date.now() + 30000;
while (!lock) {
  try { lock = await open(lockPath, "wx"); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (Date.now() >= deadline) throw new Error("Another cleanup build holds .build.lock.tmp. Verify that build has exited before removing a stale lock.");
    await delay(100);
  }
}
try {
  for (const destination of [
  path.join(root, "src", "UnmanagedSolutionCleanup.html"),
  path.join(root, "solution", "src", "WebResources", "dht_", "UnmanagedSolutionCleanup.html"),
  path.join(root, "..", "dataverse-html-tools-suite", "solution", "src", "WebResources", "dht_", "UnmanagedSolutionCleanup.html")
  ]) {
    await mkdir(path.dirname(destination), { recursive: true });
    let existing;
    try { existing = await retryLockedFile(() => readFile(destination, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (existing === html) continue;
    const temporary = `${destination}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, html);
      await retryLockedFile(() => rename(temporary, destination));
    } finally {
      await rm(temporary, { force: true });
    }
  }
} finally {
  await lock.close();
  await rm(lockPath, { force: true });
}
