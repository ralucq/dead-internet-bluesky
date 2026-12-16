// serve.mjs: a tiny local web server for the app (the page cannot be opened as a plain file).
// Usage: node app/serve.mjs     then open http://localhost:8080
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));

// Read ANTHROPIC_API_KEY from .env at startup (key never written to disk or committed)
let anthropicKey = "";
try {
  const env = await readFile(join(root, "../.env"), "utf8");
  const m = env.match(/^ANTHROPIC_API_KEY\s*=\s*(.+)$/m);
  if (m) anthropicKey = m[1].trim().replace(/^["']|["']$/g, "");
} catch {}

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };
createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (p === "/" || p === "\\") p = "/index.html";
  // Serve config.js with the API key read from .env — not a file on disk
  if (p === "/config.js" || p === "\\config.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end(`export const ANTHROPIC_KEY = ${JSON.stringify(anthropicKey)};`);
    return;
  }
  try {
    const body = await readFile(join(root, p));
    res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(8080, () => console.log("Open http://localhost:8080 (Ctrl+C to stop)"));
