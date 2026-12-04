import { test } from "node:test"
import assert from "node:assert/strict"
import { frame, installFetch, text, tick } from "./helpers.ts"

type Store = typeof import("@/lib/sessions")

let fresh = 0
// Each test gets its own copy of the module-level session store.
async function loadStore(saved?: unknown): Promise<Store> {
  localStorage.clear()
  if (saved) localStorage.setItem("milaw.sessions.v1", JSON.stringify(saved))
  return import(`@/lib/sessions?case=${++fresh}`)
}

test("each session sends its own session id and keeps its own transcript", async () => {
  const { nextCall } = installFetch()
  const store = await loadStore()
  const first = store.getState().activeId
  assert.ok(store.createSession())
  const second = store.getState().activeId
  assert.notEqual(first, second)
  assert.ok(first.length >= 33 && second.length >= 33, "AgentCore wants 33+ character session ids")

  const runA = store.send(first, "remember Ann Arbor")
  const callA = await nextCall()
  const runB = store.send(second, "which city?")
  const callB = await nextCall()
  assert.equal(callA.sessionId, first)
  assert.equal(callB.sessionId, second)

  // Both runs stream at once; the answers land in their own sessions.
  callB.push(text("No city yet."))
  callA.push(text("Noted: Ann Arbor."))
  callA.end()
  callB.end()
  await Promise.all([runA, runB])

  const rows = (id: string) => store.getState().sessions.find((s) => s.id === id)!.rows
  assert.deepEqual(rows(first), [
    { kind: "user", text: "remember Ann Arbor" },
    { kind: "text", text: "Noted: Ann Arbor.", live: false },
  ])
  assert.deepEqual(rows(second), [
    { kind: "user", text: "which city?" },
    { kind: "text", text: "No city yet.", live: false },
  ])

  const saved = JSON.parse(localStorage.getItem("milaw.sessions.v1")!)
  assert.deepEqual(
    saved.sessions.map((s: { id: string }) => s.id),
    [first, second],
  )
})

test("the transcript updates while the answer streams", async () => {
  const { nextCall } = installFetch()
  const store = await loadStore()
  const id = store.getState().activeId
  const session = () => store.getState().sessions.find((s) => s.id === id)!

  const run = store.send(id, "hello")
  const call = await nextCall()
  assert.equal(session().busy, true)
  assert.equal(session().streaming, false)

  call.push(text("Hel"))
  await tick()
  assert.equal(session().streaming, true)
  assert.deepEqual(session().rows.at(-1), { kind: "text", text: "Hel", live: true })

  call.push(text("lo"))
  call.push(frame({ event: { metadata: { usage: { inputTokens: 10, outputTokens: 2 } } } }))
  call.end()
  await run
  assert.equal(session().busy, false)
  assert.deepEqual(session().rows.at(-1), { kind: "text", text: "Hello", live: false })
  assert.equal(session().tokensIn, 10)
  assert.equal(session().tokensOut, 2)
})

test("stop aborts only the session it belongs to", async () => {
  const { nextCall } = installFetch()
  const store = await loadStore()
  const first = store.getState().activeId
  store.createSession()
  const second = store.getState().activeId

  const runA = store.send(first, "long answer")
  const callA = await nextCall()
  const runB = store.send(second, "other")
  const callB = await nextCall()
  callA.push(text("partial"))
  await tick()
  store.stop(first)
  await runA
  callB.push(text("still going"))
  callB.end()
  await runB

  const rows = (id: string) => store.getState().sessions.find((s) => s.id === id)!.rows
  assert.deepEqual(rows(first).at(-1), { kind: "note", text: "Interrupted" })
  assert.deepEqual(rows(second).at(-1), { kind: "text", text: "still going", live: false })
})

test("tool calls, tool results, errors and an empty stream become rows", async () => {
  const { nextCall } = installFetch()
  const store = await loadStore()
  const id = store.getState().activeId
  const session = () => store.getState().sessions.find((s) => s.id === id)!

  const run = store.send(id, "add 17 and 25")
  const call = await nextCall()
  call.push(frame({ event: { contentBlockStart: { start: { toolUse: { name: "add_numbers", toolUseId: "t1" } } } } }))
  call.push(frame({ event: { contentBlockDelta: { delta: { toolUse: { input: '{"a":17,"b":25}' } } } } }))
  call.push(frame({ event: { contentBlockStop: {} } }))
  call.push(frame({ message: { role: "user", content: [{ toolResult: { toolUseId: "t1", status: "success", content: [{ text: "42" }] } }] } }))
  call.push(text("It is 42."))
  call.push(frame({ error: "model went away", error_type: "RuntimeError" }))
  call.end()
  await run
  assert.deepEqual(session().rows, [
    { kind: "user", text: "add 17 and 25" },
    { kind: "tool", name: "add_numbers", text: '{"a":17,"b":25}', live: false },
    { kind: "tool-result", status: "success", text: "42" },
    { kind: "text", text: "It is 42.", live: false },
    { kind: "error", text: "RuntimeError: model went away" },
  ])
  assert.equal(session().failed, true)
  assert.equal(store.formatToolInput('{"a":17,"b":25}'), "a: 17, b: 25")

  const empty = store.send(id, "again")
  ;(await nextCall()).end()
  await empty
  assert.deepEqual(session().rows.at(-1), { kind: "error", text: "The agent closed the stream without sending anything." })
})

test("a transcript restored from localStorage is marked as a local copy", async () => {
  const store = await loadStore({
    sessions: [
      { id: "ui-session-restored-000000000000000000", label: "S1", tokensIn: 5, tokensOut: 6, rows: [{ kind: "user", text: "hi" }] },
      { id: "ui-session-emptysaved-0000000000000000", label: "S2", tokensIn: 0, tokensOut: 0, rows: [] },
    ],
    activeId: "ui-session-restored-000000000000000000",
    next: 3,
  })
  const [restored, empty] = store.getState().sessions
  assert.equal(restored.restored, true)
  assert.deepEqual(restored.rows, [{ kind: "user", text: "hi" }])
  assert.equal(empty.restored, false)

  store.createSession()
  const created = store.getState().sessions.at(-1)!
  assert.equal(created.restored, false, "a session started in this page load is not a local copy")
  // The flag is worked out on load, not saved.
  const saved = JSON.parse(localStorage.getItem("milaw.sessions.v1")!)
  assert.ok(saved.sessions.every((s: object) => !("restored" in s)))
})
