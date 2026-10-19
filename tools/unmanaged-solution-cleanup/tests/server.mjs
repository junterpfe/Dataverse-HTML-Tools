import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

createServer(async (_request, response) => {
  try {
    const html = await readFile(new URL("../src/UnmanagedSolutionCleanup.html", import.meta.url));
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end("Cannot load cleanup application.");
  }
}).listen(47831, "127.0.0.1");
