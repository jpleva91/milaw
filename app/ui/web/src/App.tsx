import * as React from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Display } from "@/components/ui/display"
import { Hardware } from "@/components/ui/hardware"
import { Lcd, LcdDigits } from "@/components/ui/lcd"
import { RadioGroup } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Markdown } from "@/components/markdown"
import { setSoundEnabled, soundEnabled } from "@/lib/sound"
import {
  MAX_SESSIONS,
  createSession,
  formatToolInput,
  getState,
  removeSession,
  selectSession,
  send,
  stop,
  subscribe,
  type Row,
  type Session,
} from "@/lib/sessions"

const SAMPLE = "In one sentence, what is a Michigan land contract?"

function Module({ n, title, children, ...props }: { n: string; title: string; children: React.ReactNode } & React.ComponentProps<"section">) {
  return (
    <section data-kit="module" aria-label={title} {...props}>
      <h2 data-kit="caption">
        <span>{n}</span>
        {title}
      </h2>
      {children}
    </section>
  )
}

function TranscriptRow({ row }: { row: Row }) {
  if (row.kind === "think") {
    return (
      <li data-row="think" data-live={row.live || undefined}>
        <span data-lamp aria-hidden />
        <details>
          <summary>{row.live ? "Thinking…" : `Thought for ${row.secs ?? 1}s`}</summary>
          <pre>{row.text}</pre>
        </details>
      </li>
    )
  }
  if (row.kind === "tool") {
    return (
      <li data-row="tool" data-live={row.live || undefined}>
        <span data-lamp aria-hidden />
        <div>
          {row.name}
          <span data-args>({formatToolInput(row.text)})</span>
        </div>
      </li>
    )
  }
  if (row.kind === "tool-result") {
    return (
      <li data-row="tool-result" data-status={row.status}>
        <span data-mark aria-hidden>
          {row.status === "error" ? "!" : "="}
        </span>
        <div>
          <span data-args>{row.status === "error" ? "tool error: " : "tool result: "}</span>
          {row.text || "(empty)"}
        </div>
      </li>
    )
  }
  if (row.kind === "text") {
    return (
      <li data-row="text" data-live={row.live || undefined}>
        <span data-lamp aria-hidden />
        <Markdown source={row.text} />
      </li>
    )
  }
  return (
    <li data-row={row.kind}>
      <span data-mark aria-hidden>
        {row.kind === "user" ? ">" : row.kind === "error" ? "!" : "-"}
      </span>
      <div>{row.text}</div>
    </li>
  )
}

function Transcript({ session }: { session: Session }) {
  const scroller = React.useRef<HTMLDivElement>(null)
  const pinned = React.useRef(true)
  // Follow the stream unless the reader has scrolled up.
  React.useLayoutEffect(() => {
    const el = scroller.current!
    if (pinned.current) el.scrollTop = el.scrollHeight
  }, [session.rows])
  React.useLayoutEffect(() => {
    pinned.current = true
    const el = scroller.current!
    el.scrollTop = el.scrollHeight
  }, [session.id])
  return (
    <div
      data-transcript
      ref={scroller}
      tabIndex={0}
      role="log"
      aria-label={`Conversation ${session.label}`}
      onScroll={(event) => {
        const el = event.currentTarget
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
      }}
    >
      {session.restored ? (
        <p data-local-notice role="note">
          Local copy. This transcript was restored from this browser&apos;s storage. The agent keeps its memory of a session in its own
          process, so it may not remember these messages, for example after it restarts.
        </p>
      ) : null}
      {session.rows.length ? (
        <ol>
          {session.rows.map((row, i) => (
            <TranscriptRow key={i} row={row} />
          ))}
        </ol>
      ) : (
        <p data-empty>
          Michigan home-buying guide.
          <br />
          Session {session.label} is empty.
        </p>
      )}
    </div>
  )
}

function useElapsed(session: Session) {
  const [, tick] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    if (!session.busy) return
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [session.busy, session.id])
  return session.busy ? Math.round((Date.now() - session.startedAt) / 1000) : Math.round(session.lastSeconds)
}

function App() {
  const state = React.useSyncExternalStore(subscribe, getState)
  const session = state.sessions.find((s) => s.id === state.activeId)!
  const [drafts, setDrafts] = React.useState<Record<string, string>>({})
  // The sample prompt is offered once, in the first session before anything is sent.
  const draft = drafts[session.id] ?? (session.label === "S1" && !session.rows.length ? SAMPLE : "")
  const setDraft = (text: string) => setDrafts((all) => ({ ...all, [session.id]: text }))
  const elapsed = useElapsed(session)

  const submit = () => {
    const prompt = draft.trim()
    if (!prompt || session.busy) return
    setDraft("")
    void send(session.id, prompt)
  }

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") stop(getState().activeId)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  const status = session.busy
    ? session.streaming
      ? { tone: "info" as const, text: "Streaming" }
      : { tone: "warning" as const, text: "Waiting" }
    : session.failed
      ? { tone: "danger" as const, text: "Error" }
      : { tone: "success" as const, text: "Ready" }

  return (
    <Hardware keyColor={{ l: 0.64, c: 0.31, h: 48 }} data-app>
      <header data-app-plate>
        <span data-app-power data-on={session.busy || undefined} aria-hidden />
        <strong>MILAW-01</strong>
        <span>Michigan home-buying guide</span>
        <Switch label="Sound" defaultChecked={soundEnabled()} onCheckedChange={setSoundEnabled} />
      </header>

      <Module n="01" title="Session" data-app-sessions>
        <div data-app-session-row>
          <div data-app-session-keys>
            <RadioGroup
              label="Session"
              options={state.sessions.map((s) => ({ value: s.id, label: s.busy ? `${s.label} •` : s.label }))}
              value={session.id}
              onValueChange={selectSession}
            />
          </div>
          <Button onClick={() => createSession()} disabled={state.sessions.length >= MAX_SESSIONS}>
            New
          </Button>
          <Button
            onClick={() => {
              if (!session.rows.length || window.confirm(`Delete session ${session.label} and its transcript?`)) removeSession(session.id)
            }}
          >
            Del
          </Button>
        </div>
        <code data-app-session-id title="AgentCore runtime session id">
          {session.id}
        </code>
      </Module>

      <Module n="02" title="Conversation" data-app-screen>
        <Display aspect="auto">
          <Transcript session={session} />
        </Display>
        <div data-app-readouts>
          <Lcd tag="In" size="sm">
            <LcdDigits value={String(session.tokensIn).padStart(6, " ")} ghost="888888" />
          </Lcd>
          <Lcd tag="Out" size="sm">
            <LcdDigits value={String(session.tokensOut).padStart(6, " ")} ghost="888888" />
          </Lcd>
          <Lcd tag="Sec" size="sm">
            <LcdDigits value={String(elapsed).padStart(3, " ")} ghost="888" />
          </Lcd>
          {session.restored ? (
            <Badge tone="warning">
              <span title="Transcript restored from this browser's storage; the agent may not remember it">Local copy</span>
            </Badge>
          ) : null}
          <Badge tone={status.tone}>{status.text}</Badge>
        </div>
      </Module>

      <Module n="03" title="Prompt" data-app-prompt>
        <div data-app-prompt-row>
          <Textarea
          label="Ask the agent"
          placeholder="Ask about buying a home in Michigan"
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
        />
          <div data-app-keys>
            <Button onClick={() => stop(session.id)} disabled={!session.busy}>
              Stop
            </Button>
            <Button tone="primary" onClick={submit} disabled={session.busy || !draft.trim()}>
              Send
            </Button>
          </div>
        </div>
      </Module>
    </Hardware>
  )
}

export { App }
