import * as React from "react"

// A markdown subset rendered as React elements: paragraphs, headings, lists,
// fenced code, bold, italic and inline code. Model output is never set as HTML.
function inline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = []
  const pattern = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\s][^*\n]*\*)/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index))
    const token = match[0]
    const key = match.index
    if (token.startsWith("**")) out.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    else if (token.startsWith("`")) out.push(<code key={key}>{token.slice(1, -1)}</code>)
    else out.push(<em key={key}>{token.slice(1, -1)}</em>)
    last = match.index + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type Block =
  | { type: "p"; text: string }
  | { type: "h"; level: number; text: string }
  | { type: "list"; ordered: boolean; start: number; items: string[] }
  | { type: "code"; text: string }

function parse(source: string): Block[] {
  const blocks: Block[] = []
  let para: string[] = []
  let list: Extract<Block, { type: "list" }> | null = null
  let code: Extract<Block, { type: "code" }> | null = null
  const flush = () => {
    if (para.length) blocks.push({ type: "p", text: para.join(" ") })
    para = []
  }
  for (const line of source.split("\n")) {
    if (code) {
      if (/^\s*```/.test(line)) code = null
      else code.text += line + "\n"
      continue
    }
    if (/^\s*```/.test(line)) {
      flush()
      list = null
      code = { type: "code", text: "" }
      blocks.push(code)
      continue
    }
    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/)
    const item = line.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/)
    if (heading) {
      flush()
      list = null
      blocks.push({ type: "h", level: Math.min(3, heading[1].length), text: heading[2] })
    } else if (item) {
      flush()
      const ordered = !item[1]
      if (!list || list.ordered !== ordered) {
        list = { type: "list", ordered, start: ordered ? Number(item[2]) : 1, items: [] }
        blocks.push(list)
      }
      list.items.push(item[3])
    } else if (!line.trim()) {
      flush()
      list = null
    } else {
      list = null
      para.push(line.trim())
    }
  }
  flush()
  return blocks
}

const Markdown = React.memo(function Markdown({ source }: { source: string }) {
  return (
    <div data-md>
      {parse(source).map((block, i) => {
        if (block.type === "p") return <p key={i}>{inline(block.text)}</p>
        if (block.type === "h") return React.createElement("h" + (block.level + 2), { key: i }, inline(block.text))
        if (block.type === "code")
          return (
            <pre key={i}>
              <code>{block.text}</code>
            </pre>
          )
        const items = block.items.map((item, j) => <li key={j}>{inline(item)}</li>)
        return block.ordered ? (
          <ol key={i} start={block.start}>
            {items}
          </ol>
        ) : (
          <ul key={i}>{items}</ul>
        )
      })}
    </div>
  )
})

export { Markdown }
