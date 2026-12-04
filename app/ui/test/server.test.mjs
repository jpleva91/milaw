// Runs server.mjs as a child process against a fake agent and checks the
// /invocations proxy: session ids pass through per request, and the SSE body
// is streamed rather than buffered. Run with: node --test app/ui/test
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import http from "node:http"
import { once } from "node:events"
import { fileURLToPath } from "node:url"

const SERVER = fileURLToPath(new URL("../server.mjs", import.meta.url))
const SESSION_HEADER = "x-amzn-bedrock-agentcore-runtime-session-id"

async function freePort() {
  const probe = http.createServer()
  probe.listen(0, "127.0.0.1")
  await once(probe, "listening")
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  return port
}

// Starts server.mjs and resolves with its startup line once it is listening.
async function startUi(t, env) {
  const port = await freePort()
  const childEnv = { ...process.env, PORT: String(port), ...env }
  for (const key of ["HOST", "UPSTREAM"]) if (!(key in env)) delete childEnv[key]
  const child = spawn(process.execPath, [SERVER], { env: childEnv, stdio: ["ignore", "pipe", "pipe"] })
  t.after(() => child.kill())
  let out = ""
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (chunk) => {
      out += chunk
      if (out.includes("\n")) resolve()
    })
    child.on("exit", (code) => reject(new Error(`server.mjs exited with ${code}`)))
  })
  return { port, line: out.trim() }
}

// A stand-in agent: hands each request to the test, which writes the reply.
async function startAgent(t) {
  const requests = []
  const unclaimed = []
  const waiting = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", () => {
      const entry = { req, res, body: JSON.parse(Buffer.concat(chunks).toString()), sessionId: req.headers[SESSION_HEADER] }
      requests.push(entry)
      const waiter = waiting.shift()
      if (waiter) waiter(entry)
      else unclaimed.push(entry)
    })
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())
  t.after(() => server.closeAllConnections())
  // Resolves with the next request the proxy forwards.
  const next = () => (unclaimed.length ? Promise.resolve(unclaimed.shift()) : new Promise((resolve) => waiting.push(resolve)))
  return { url: `http://127.0.0.1:${server.address().port}`, requests, next }
}

function invoke(port, sessionId, prompt) {
  return new Promise((resolve, reject) => {
    const headers = { "content-type": "application/json" }
    if (sessionId) headers[SESSION_HEADER] = sessionId
    const req = http.request({ host: "127.0.0.1", port, path: "/invocations", method: "POST", headers }, resolve)
    req.on("error", reject)
    req.end(JSON.stringify({ prompt }))
  })
}

const sse = (text) => `data: ${JSON.stringify({ event: { contentBlockDelta: { delta: { text } } } })}\n\n`

test("defaults: binds 127.0.0.1 and proxies to the agentcore dev server on 8081", async (t) => {
  const { port, line } = await startUi(t, {})
  assert.equal(line, `milaw chat UI on http://127.0.0.1:${port} -> http://127.0.0.1:8081/invocations`)
})

test("each request carries its own session id to the agent", async (t) => {
  const agent = await startAgent(t)
  const { port } = await startUi(t, { UPSTREAM: agent.url })

  const ids = ["ui-session-aaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ui-session-bbbbbbbbbbbbbbbbbbbbbbbbbbbb"]
  const pending = ids.map((id, i) => invoke(port, id, `prompt ${i}`))
  const seen = [await agent.next(), await agent.next()]
  for (const entry of seen) {
    entry.res.writeHead(200, { "content-type": "text/event-stream" })
    entry.res.end(sse(`reply for ${entry.sessionId}`))
  }
  const replies = await Promise.all(
    pending.map(async (p) => {
      const res = await p
      let body = ""
      for await (const chunk of res) body += chunk
      return body
    }),
  )
  assert.deepEqual(seen.map((e) => e.sessionId).sort(), [...ids].sort())
  for (const entry of seen) assert.equal(entry.body.prompt, `prompt ${ids.indexOf(entry.sessionId)}`)
  ids.forEach((id, i) => assert.ok(replies[i].includes(`reply for ${id}`), `session ${i} got its own reply`))

  // No header in, no header out: the proxy never invents or reuses one.
  const res = invoke(port, undefined, "anonymous")
  const bare = await agent.next()
  assert.equal(bare.sessionId, undefined)
  bare.res.end()
  ;(await res).resume()
})

test("streams the agent's SSE body as it is written", async (t) => {
  const agent = await startAgent(t)
  const { port } = await startUi(t, { UPSTREAM: agent.url })

  const pending = invoke(port, "ui-session-stream-000000000000000000000", "hello")
  const upstream = await agent.next()
  upstream.res.writeHead(200, { "content-type": "text/event-stream" })
  upstream.res.write(sse("first"))

  const res = await pending
  assert.equal(res.statusCode, 200)
  assert.match(res.headers["content-type"], /text\/event-stream/)
  assert.equal(res.headers["cache-control"], "no-cache, no-transform")
  const reader = res[Symbol.asyncIterator]()
  const first = await reader.next()
  assert.ok(String(first.value).includes("first"), "the first frame arrives while the agent is still writing")

  upstream.res.end(sse("second"))
  let rest = ""
  for (let r = await reader.next(); !r.done; r = await reader.next()) rest += r.value
  assert.ok(rest.includes("second"))
})

test("closing the page's request stops the agent's request", async (t) => {
  const agent = await startAgent(t)
  const { port } = await startUi(t, { UPSTREAM: agent.url })

  const pending = invoke(port, "ui-session-stop-00000000000000000000000", "long")
  const upstream = await agent.next()
  upstream.res.writeHead(200, { "content-type": "text/event-stream" })
  upstream.res.write(sse("partial"))
  const res = await pending
  await once(res, "data")
  const closed = once(upstream.req.socket, "close")
  res.destroy()
  await closed
})

test("an unreachable agent is a 502 naming the upstream", async (t) => {
  const deadPort = await freePort()
  const { port } = await startUi(t, { UPSTREAM: `http://127.0.0.1:${deadPort}` })
  const res = await invoke(port, "ui-session-dead-00000000000000000000000", "hi")
  let body = ""
  for await (const chunk of res) body += chunk
  assert.equal(res.statusCode, 502)
  assert.match(JSON.parse(body).error, new RegExp(`cannot reach the agent at http://127.0.0.1:${deadPort}`))
})
