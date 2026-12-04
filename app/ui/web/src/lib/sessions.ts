// Chat sessions. Each has its own AgentCore session id, so the agent keeps a
// separate conversation for each; transcripts are kept in localStorage. A
// run belongs to its session and keeps streaming while another is on screen.
//
// The agent's memory of a session lives in its own process (local dev) and is
// gone when it restarts, while the browser keeps the transcript. The page
// cannot ask the agent what it still remembers, so a session whose transcript
// came back from localStorage is marked `restored`, and the page says the
// agent may not remember it.
import { invokeAgent } from "@/lib/agent-stream"

type Row =
  | { kind: "user" | "text" | "error" | "note"; text: string; live?: boolean }
  | { kind: "think"; text: string; secs?: number; live?: boolean }
  | { kind: "tool"; name: string; text: string; live?: boolean }
  | { kind: "tool-result"; status: string; text: string; live?: boolean }

type Session = {
  id: string
  label: string
  rows: Row[]
  tokensIn: number
  tokensOut: number
  busy: boolean
  streaming: boolean
  failed: boolean
  startedAt: number
  lastSeconds: number
  // The transcript was loaded from localStorage, not built in this page load.
  restored: boolean
}

type State = { sessions: Session[]; activeId: string; next: number }

const STORE_KEY = "milaw.sessions.v1"
const MAX_SESSIONS = 8

// AgentCore wants session ids of 33+ characters. randomUUID is not available
// on plain http outside localhost, getRandomValues is.
function newSessionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(14))
  return "ui-session-" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
}

function blank(n: number, id = newSessionId()): Session {
  return { id, label: `S${n}`, rows: [], tokensIn: 0, tokensOut: 0, busy: false, streaming: false, failed: false, startedAt: 0, lastSeconds: 0, restored: false }
}

function load(): State {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null")
    if (saved && Array.isArray(saved.sessions) && saved.sessions.length) {
      const sessions: Session[] = saved.sessions.map((s: Session) => ({
        ...blank(0, s.id),
        label: s.label,
        rows: Array.isArray(s.rows) ? s.rows : [],
        restored: Array.isArray(s.rows) && s.rows.length > 0,
        tokensIn: s.tokensIn || 0,
        tokensOut: s.tokensOut || 0,
      }))
      const activeId = sessions.some((s) => s.id === saved.activeId) ? saved.activeId : sessions[0].id
      return { sessions, activeId, next: saved.next || sessions.length + 1 }
    }
  } catch {}
  const first = blank(1)
  return { sessions: [first], activeId: first.id, next: 2 }
}

let state = load()
const listeners = new Set<() => void>()
const controllers = new Map<string, AbortController>()

function save() {
  try {
    const sessions = state.sessions.map(({ id, label, rows, tokensIn, tokensOut }) => ({
      id,
      label,
      tokensIn,
      tokensOut,
      rows: rows.map(({ live, ...row }) => row),
    }))
    localStorage.setItem(STORE_KEY, JSON.stringify({ sessions, activeId: state.activeId, next: state.next }))
  } catch {}
}

function set(next: State, persist = true) {
  state = next
  if (persist) save()
  listeners.forEach((listener) => listener())
}

function patch(id: string, change: (session: Session) => Session, persist = true) {
  set({ ...state, sessions: state.sessions.map((s) => (s.id === id ? change(s) : s)) }, persist)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const getState = () => state

function selectSession(id: string) {
  if (state.sessions.some((s) => s.id === id)) set({ ...state, activeId: id })
}

function createSession() {
  if (state.sessions.length >= MAX_SESSIONS) return false
  const session = blank(state.next)
  set({ sessions: [...state.sessions, session], activeId: session.id, next: state.next + 1 })
  return true
}

// Removes the session on screen. The last one is replaced with a fresh one,
// so there is always a session to type into.
function removeSession(id: string) {
  controllers.get(id)?.abort()
  const rest = state.sessions.filter((s) => s.id !== id)
  if (!rest.length) {
    const session = blank(state.next)
    return set({ sessions: [session], activeId: session.id, next: state.next + 1 })
  }
  const at = state.sessions.findIndex((s) => s.id === id)
  const activeId = state.activeId === id ? rest[Math.min(at, rest.length - 1)].id : state.activeId
  set({ ...state, sessions: rest, activeId })
}

function stop(id: string) {
  controllers.get(id)?.abort()
}

function formatToolInput(raw: string) {
  try {
    return Object.entries(JSON.parse(raw))
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join(", ")
  } catch {
    return raw
  }
}

async function send(id: string, prompt: string) {
  const session = state.sessions.find((s) => s.id === id)
  if (!session || session.busy) return
  const controller = new AbortController()
  controllers.set(id, controller)
  const base: Row[] = [...session.rows, { kind: "user", text: prompt }]
  const turn: Row[] = []
  const startedAt = Date.now()
  let thinkStart = 0
  let tokensIn = 0
  let tokensOut = 0
  let failed = false
  let streaming = false
  let frame = 0

  const flush = (persist = false) => {
    frame = 0
    patch(
      id,
      (s) => ({
        ...s,
        rows: [...base, ...turn.map((row) => ({ ...row }))],
        tokensIn: session.tokensIn + tokensIn,
        tokensOut: session.tokensOut + tokensOut,
        streaming,
      }),
      persist,
    )
  }
  // Deltas arrive faster than frames; paint at most once per frame.
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => flush())
  }
  const last = () => turn[turn.length - 1]
  const close = () => {
    const row = last()
    if (!row?.live) return
    row.live = false
    if (row.kind === "think") row.secs = Math.max(1, Math.round((Date.now() - thinkStart) / 1000))
  }
  const open = (kind: "think" | "text") => {
    const row = last()
    if (row?.live && row.kind === kind) return row
    close()
    if (kind === "think") thinkStart = Date.now()
    turn.push({ kind, text: "", live: true })
    return last()
  }

  patch(id, (s) => ({ ...s, rows: base, busy: true, streaming: false, failed: false, startedAt }))
  try {
    await invokeAgent(id, prompt, controller.signal, (event) => {
      streaming = true
      if (event.type === "thinking") open("think").text += event.text
      else if (event.type === "text") open("text").text += event.text
      else if (event.type === "tool-start") {
        close()
        turn.push({ kind: "tool", name: event.name, text: "", live: true })
      } else if (event.type === "tool-input") {
        const row = last()
        if (row?.kind === "tool") row.text += event.text
      } else if (event.type === "tool-result") {
        close()
        turn.push({ kind: "tool-result", status: event.status, text: event.text })
      } else if (event.type === "block-stop") close()
      else if (event.type === "usage") {
        tokensIn += event.input
        tokensOut += event.output
      } else if (event.type === "error") {
        failed = true
        close()
        turn.push({ kind: "error", text: event.message })
      }
      schedule()
    })
  } catch (error) {
    close()
    if ((error as Error).name === "AbortError") turn.push({ kind: "note", text: "Interrupted" })
    else {
      failed = true
      turn.push({ kind: "error", text: "Request failed: " + (error as Error).message })
    }
  } finally {
    close()
    if (frame) cancelAnimationFrame(frame)
    controllers.delete(id)
    streaming = false
    flush()
    patch(id, (s) => ({ ...s, busy: false, streaming: false, failed, lastSeconds: (Date.now() - startedAt) / 1000 }))
  }
}

export { MAX_SESSIONS, createSession, formatToolInput, getState, removeSession, selectSession, send, stop, subscribe, type Row, type Session }
