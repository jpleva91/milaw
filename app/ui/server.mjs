// Chat UI server for the local AgentCore runtime. No dependencies.
// Serves the built page from ./dist and stream-proxies POST /invocations to
// the agent, so the page is same-origin with it (the runtime sends no CORS
// headers). Build the page first: (cd app/ui/web && npm install && npm run build)
//
//   node app/ui/server.mjs
//   PORT=8090 HOST=127.0.0.1 UPSTREAM=http://127.0.0.1:8081 node app/ui/server.mjs
//
// The defaults are shown above: the page on 127.0.0.1:8090, and the agent at
// `agentcore dev` on 127.0.0.1:8081.

import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT || 8090);
const HOST = process.env.HOST || "127.0.0.1";
const UPSTREAM = new URL(process.env.UPSTREAM || "http://127.0.0.1:8081");
const SESSION_HEADER = "x-amzn-bedrock-agentcore-runtime-session-id";
const MAX_BODY = 1024 * 1024;
const DIST = fileURLToPath(new URL("./dist", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, body) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function proxyInvocation(req, res) {
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      sendJson(res, 413, { error: "request body too large" });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => {
    if (size > MAX_BODY) return;
    const body = Buffer.concat(chunks);
    const headers = {
      "content-type": "application/json",
      "content-length": body.length,
      accept: "text/event-stream",
    };
    if (req.headers[SESSION_HEADER]) headers[SESSION_HEADER] = req.headers[SESSION_HEADER];

    const upstream = http.request(
      {
        hostname: UPSTREAM.hostname,
        port: UPSTREAM.port || 80,
        path: "/invocations",
        method: "POST",
        headers,
      },
      (up) => {
        res.writeHead(up.statusCode || 502, {
          "content-type": up.headers["content-type"] || "text/event-stream",
          "cache-control": "no-cache, no-transform",
          "x-accel-buffering": "no",
        });
        res.flushHeaders();
        up.pipe(res);
        // The agent dying mid-stream must end the page's request too, or the
        // run would look busy forever.
        up.on("error", () => res.destroy());
        up.on("close", () => {
          if (!up.complete) res.destroy();
        });
      },
    );
    upstream.on("error", (err) => {
      sendJson(res, 502, {
        error: `cannot reach the agent at ${UPSTREAM.origin} (${err.code || err.message})`,
      });
    });
    // Stop pressed or tab closed: stop the model run too.
    res.on("close", () => upstream.destroy());
    upstream.end(body);
  });
}

async function serveFile(req, res, path) {
  let rel;
  try {
    rel = decodeURIComponent(path === "/" ? "/index.html" : path);
  } catch {
    return sendJson(res, 400, { error: "bad path" });
  }
  // Only files inside dist are served, whatever the path asks for.
  const file = normalize(join(DIST, rel));
  const type = TYPES[extname(file)];
  if (!file.startsWith(DIST + sep) || !type) return sendJson(res, 404, { error: "not found" });
  try {
    const body = await readFile(file);
    // Vite's asset names carry a content hash, so they can be cached for good.
    const cache = rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store";
    res.writeHead(200, { "content-type": type, "content-length": body.length, "cache-control": cache });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    if (rel === "/index.html") return sendJson(res, 500, { error: "the page is not built; run npm run build in app/ui/web" });
    sendJson(res, 404, { error: "not found" });
  }
}

const server = http.createServer(async (req, res) => {
  const path = (req.url || "/").split("?")[0];
  if (req.method === "POST" && path === "/invocations") return proxyInvocation(req, res);
  if (req.method === "GET" || req.method === "HEAD") return serveFile(req, res, path);
  sendJson(res, 404, { error: "not found" });
});

server.requestTimeout = 0;
server.timeout = 0;
server.listen(PORT, HOST, () => {
  console.log(`milaw chat UI on http://${HOST}:${PORT} -> ${UPSTREAM.origin}/invocations`);
});
