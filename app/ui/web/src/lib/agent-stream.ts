// Reads the AgentCore runtime's SSE response: `data: {"event": {...}}` frames
// carrying Bedrock Converse stream events, `data: {"error": ...}`, and
// Strands tool results, `data: {"message": {"role": "user", "content":
// [{"toolResult": {...}}]}}`. app/agent/main.py currently forwards only the
// `event` frames, so the agent does not send tool results yet; they are read
// here so they show when it does.

const SESSION_HEADER = "X-Amzn-Bedrock-AgentCore-Runtime-Session-Id"

type AgentEvent =
  | { type: "thinking"; text: string }
  | { type: "text"; text: string }
  | { type: "tool-start"; name: string }
  | { type: "tool-input"; text: string }
  | { type: "tool-result"; status: string; text: string }
  | { type: "block-stop" }
  | { type: "usage"; input: number; output: number }
  | { type: "error"; message: string }

function toolResultText(content: unknown) {
  if (!Array.isArray(content)) return ""
  return content
    .map((block: any) => (typeof block?.text === "string" ? block.text : block?.json !== undefined ? JSON.stringify(block.json) : ""))
    .filter(Boolean)
    .join("\n")
}

function parseFrame(data: string): AgentEvent[] {
  let msg: any
  try {
    msg = JSON.parse(data)
  } catch {
    return []
  }
  if (!msg || typeof msg !== "object") return []
  if (msg.error) return [{ type: "error", message: `${msg.error_type || "Error"}: ${msg.error}` }]
  if (msg.message && Array.isArray(msg.message.content)) {
    return msg.message.content
      .filter((block: any) => block?.toolResult)
      .map((block: any) => ({
        type: "tool-result" as const,
        status: String(block.toolResult.status || "success"),
        text: toolResultText(block.toolResult.content),
      }))
  }
  const ev = msg.event
  if (!ev) return []
  if (ev.contentBlockStart) {
    const tool = ev.contentBlockStart.start?.toolUse
    return tool ? [{ type: "tool-start", name: String(tool.name) }] : []
  }
  if (ev.contentBlockDelta) {
    const d = ev.contentBlockDelta.delta || {}
    if (d.reasoningContent?.text) return [{ type: "thinking", text: d.reasoningContent.text }]
    if (typeof d.text === "string") return [{ type: "text", text: d.text }]
    if (d.toolUse) return [{ type: "tool-input", text: d.toolUse.input || "" }]
    return []
  }
  if (ev.contentBlockStop) return [{ type: "block-stop" }]
  if (ev.metadata?.usage) {
    return [{ type: "usage", input: ev.metadata.usage.inputTokens || 0, output: ev.metadata.usage.outputTokens || 0 }]
  }
  return []
}

// Sends one prompt and calls onEvent for each event until the stream closes.
// Rejects with an AbortError when the signal aborts.
async function invokeAgent(sessionId: string, prompt: string, signal: AbortSignal, onEvent: (event: AgentEvent) => void) {
  const res = await fetch("/invocations", {
    method: "POST",
    headers: { "Content-Type": "application/json", [SESSION_HEADER]: sessionId },
    body: JSON.stringify({ prompt }),
    signal,
  })
  if (!res.ok || !res.body) {
    let detail = ""
    try {
      const text = await res.text()
      try {
        detail = JSON.parse(text).error || text
      } catch {
        detail = text
      }
    } catch {}
    onEvent({ type: "error", message: `HTTP ${res.status}${detail ? ": " + String(detail).slice(0, 300) : ""}` })
    return
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let received = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    // Normalise the whole buffer, not the chunk: a CRLF can be split across two chunks.
    buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n")
    let cut
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n")
      if (!data) continue
      received++
      for (const event of parseFrame(data)) onEvent(event)
    }
  }
  if (!received) onEvent({ type: "error", message: "The agent closed the stream without sending anything." })
}

export { invokeAgent, parseFrame, type AgentEvent }
