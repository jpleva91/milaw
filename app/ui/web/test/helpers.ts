// A stand-in for fetch("/invocations"): records each request and answers with
// an SSE body the test feeds frame by frame.

type Call = { sessionId: string; prompt: string; push: (frame: string) => void; end: () => void }

const SESSION_HEADER = "X-Amzn-Bedrock-AgentCore-Runtime-Session-Id"

function frame(data: unknown) {
  return `data: ${JSON.stringify(data)}\n\n`
}

function installFetch() {
  const calls: Call[] = []
  const unclaimed: Call[] = []
  const waiting: ((call: Call) => void)[] = []
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const encoder = new TextEncoder()
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
    const headers = init.headers as Record<string, string>
    const call: Call = {
      sessionId: headers[SESSION_HEADER],
      prompt: JSON.parse(String(init.body)).prompt,
      push: (text) => controller.enqueue(encoder.encode(text)),
      end: () => controller.close(),
    }
    init.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")))
    calls.push(call)
    const waiter = waiting.shift()
    if (waiter) waiter(call)
    else unclaimed.push(call)
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
  }) as typeof fetch
  // Resolves with the next request the page makes.
  const nextCall = () => {
    const call = unclaimed.shift()
    return call ? Promise.resolve(call) : new Promise<Call>((resolve) => waiting.push(resolve))
  }
  return { calls, nextCall }
}

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))

const text = (t: string) => frame({ event: { contentBlockDelta: { delta: { text: t } } } })

export { frame, installFetch, text, tick }
