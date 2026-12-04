import { test } from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { invokeAgent, parseFrame, type AgentEvent } from "@/lib/agent-stream"
import { installFetch, text, tick } from "./helpers.ts"

test("parses each frame the runtime sends", () => {
  assert.deepEqual(parseFrame('{"event": {"contentBlockDelta": {"delta": {"text": "Hi"}}}}'), [{ type: "text", text: "Hi" }])
  assert.deepEqual(parseFrame('{"event": {"contentBlockDelta": {"delta": {"reasoningContent": {"text": "hmm"}}}}}'), [
    { type: "thinking", text: "hmm" },
  ])
  assert.deepEqual(parseFrame('{"event": {"contentBlockStart": {"start": {"toolUse": {"name": "add_numbers", "toolUseId": "t1"}}}}}'), [
    { type: "tool-start", name: "add_numbers" },
  ])
  assert.deepEqual(parseFrame('{"event": {"contentBlockDelta": {"delta": {"toolUse": {"input": "{\\"a\\":1}"}}}}}'), [
    { type: "tool-input", text: '{"a":1}' },
  ])
  assert.deepEqual(parseFrame('{"event": {"contentBlockStop": {"contentBlockIndex": 0}}}'), [{ type: "block-stop" }])
  assert.deepEqual(parseFrame('{"event": {"metadata": {"usage": {"inputTokens": 3, "outputTokens": 4}}}}'), [
    { type: "usage", input: 3, output: 4 },
  ])
  assert.deepEqual(parseFrame('{"error": "boom", "error_type": "ValueError"}'), [{ type: "error", message: "ValueError: boom" }])
  assert.deepEqual(parseFrame("not json"), [])
  assert.deepEqual(parseFrame('{"event": {"messageStart": {"role": "assistant"}}}'), [])
})

test("parses Strands tool-result messages", () => {
  const data = JSON.stringify({
    message: {
      role: "user",
      content: [
        { toolResult: { toolUseId: "t1", status: "success", content: [{ text: "42" }] } },
        { toolResult: { toolUseId: "t2", status: "error", content: [{ json: { reason: "bad input" } }] } },
      ],
    },
  })
  assert.deepEqual(parseFrame(data), [
    { type: "tool-result", status: "success", text: "42" },
    { type: "tool-result", status: "error", text: '{"reason":"bad input"}' },
  ])
  // The assistant's own message (no toolResult blocks) adds nothing.
  assert.deepEqual(parseFrame(JSON.stringify({ message: { role: "assistant", content: [{ text: "x" }] } })), [])
})

test("streams events as frames arrive, including frames split across chunks", async () => {
  const { nextCall } = installFetch()
  const events: AgentEvent[] = []
  const run = invokeAgent("session-a-0000000000000000000000000000", "hello", new AbortController().signal, (e) => events.push(e))
  const call = await nextCall()
  assert.equal(call.sessionId, "session-a-0000000000000000000000000000")
  assert.equal(call.prompt, "hello")

  call.push(text("Hel"))
  await tick()
  assert.deepEqual(events, [{ type: "text", text: "Hel" }], "the first delta is delivered before the stream ends")

  const second = text("lo").replace(/\n\n$/, "\r\n\r\n")
  call.push(second.slice(0, second.length - 3))
  await tick()
  assert.equal(events.length, 1, "half a frame is held back")
  call.push(second.slice(second.length - 3))
  call.end()
  await run
  assert.deepEqual(events, [
    { type: "text", text: "Hel" },
    { type: "text", text: "lo" },
  ])
})

test("an empty stream is reported as an error", async () => {
  const { nextCall } = installFetch()
  const events: AgentEvent[] = []
  const run = invokeAgent("session-b-0000000000000000000000000000", "hi", new AbortController().signal, (e) => events.push(e))
  ;(await nextCall()).end()
  await run
  assert.deepEqual(events, [{ type: "error", message: "The agent closed the stream without sending anything." }])
})

test("reads a recorded live stream with a tool call", async () => {
  const recorded = await readFile(new URL("./fixtures/add-numbers.sse", import.meta.url), "utf8")
  const { nextCall } = installFetch()
  const events: AgentEvent[] = []
  const run = invokeAgent("session-c-0000000000000000000000000000", "add", new AbortController().signal, (e) => events.push(e))
  const call = await nextCall()
  call.push(recorded)
  call.end()
  await run
  assert.ok(events.some((e) => e.type === "tool-start" && e.name === "add_numbers"))
  const answer = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("")
  assert.match(answer, /42/)
  assert.ok(!events.some((e) => e.type === "error"))
})
