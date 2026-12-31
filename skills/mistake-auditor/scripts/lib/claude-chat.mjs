// Reads a saved Claude Code chat (~/.claude*/projects/*/*.jsonl) and rebuilds the exact requests it sent.
// Claude Code saves each request as a list of message hashes. A message that isn't saved as such is
// rebuilt from the chat rows and accepted only if its SHA-256 matches, so a rebuilt request is proven identical.
import { canonical, jsonLines, sha, textOf } from './util.mjs'

const AUTOMATIC = /^(\[T3 Code: |Context handoff \(|Delegated task |<task-notification>|<command-name>|<local-command|<bash-|\[Request interrupted|Tool loaded\.$|This session is being continued from|Caveat: The messages below|Note: Stop on this thread)/

const whoWrote = row => {
  if (row.isMeta || row.isCompactSummary || row.origin?.kind && row.origin.kind !== 'human') return 'auto'
  if (AUTOMATIC.test(textOf(row.message.content).trimStart())) return 'auto'
  return 'person'
}

export const loadClaudeChat = file => {
  const events = [], requests = [], byRequest = new Map(), shapes = new Map(), messages = new Map()
  const answers = new Map(), userRuns = [], toolNames = new Map()
  const remember = message => {
    const hash = sha(canonical(message))
    if (!messages.has(hash)) messages.set(hash, message)
  }
  let meta = {}

  for (const { row, line } of jsonLines(file)) {
    if (row.cwd && !meta.cwd) meta = { cwd: row.cwd, id: row.sessionId }
    if (row.type === 'custom-title') meta.title = row.customTitle ?? row.title ?? meta.title
    const time = row.timestamp
    if (row.type === 'api-request-shape') shapes.set(row.shapeHash, row.shape)
    if (row.type === 'api-request-blob') messages.set(row.hash, row.message)
    if (row.type === 'api-request' && row.params) {
      const request = { n: requests.length + 1, id: row.id, line, time, version: row.version, row }
      requests.push(request); byRequest.set(row.id, request)
    }
    if (row.isSidechain) continue // a helper's own messages have their own file

    if (row.type === 'assistant' && row.message) {
      const { id, content = [], model, usage } = row.message
      const all = [...(answers.get(id) ?? []), ...content]
      answers.set(id, all)
      remember({ role: 'assistant', content: all })
      const request = byRequest.get(row.requestRef) ?? requests.at(-1)
      if (request && model !== '<synthetic>') {
        request.model ??= model
        request.effort ??= row.effort
        request.usage = usage
      }
      for (const b of content) {
        const base = { line, time, n: request?.n, id: row.uuid }
        if (b.type === 'text') events.push({ ...base, who: 'ai', text: b.text })
        if (b.type === 'thinking' && b.thinking) events.push({ ...base, who: 'thought', text: b.thinking })
        if (b.type === 'tool_use' || b.type === 'server_tool_use') {
          toolNames.set(b.id, b.name)
          events.push({ ...base, who: 'call', tool: b.name, input: b.input, callId: b.id, text: JSON.stringify(b.input) })
        }
      }
      userRuns.push(null)
    }
    if (row.type === 'user' && row.message) {
      const content = row.message.content
      const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []
      remember({ role: 'user', content }); remember({ role: 'user', content: blocks })
      userRuns.push(blocks)
      const results = blocks.filter(b => b.type === 'tool_result')
      for (const b of results) {
        events.push({
          line, time, id: row.uuid, who: 'result', tool: toolNames.get(b.tool_use_id), callId: b.tool_use_id,
          text: textOf(b.content), content: b.content, isError: Boolean(b.is_error),
        })
      }
      if (!results.length && textOf(blocks).trim()) events.push({ line, time, id: row.uuid, who: whoWrote(row), text: textOf(blocks) })
    }
    if (row.type === 'attachment') {
      const a = row.attachment ?? {}
      if (a.type === 'instructions') events.push({ line, time, who: 'rules', files: a.files ?? [], text: (a.files ?? []).map(f => f.path).join(', ') })
      if (a.type === 'queued_command' && textOf(a.prompt).trim()) events.push({ line, time, id: row.uuid, who: AUTOMATIC.test(textOf(a.prompt)) ? 'auto' : 'person', text: textOf(a.prompt) })
    }
    if (row.type === 'system' && /compact/.test(row.subtype ?? '')) events.push({ line, time, who: 'shortened', text: 'The chat was summarized here (compaction).' })
  }

  // One saved request message can hold several user rows in a row.
  let run = []
  for (const blocks of userRuns) {
    if (!blocks) { run = []; continue }
    run.push(blocks)
    for (let from = 0; from < run.length - 1; from++) remember({ role: 'user', content: run.slice(from).flat() })
  }

  const hashesOf = (request, seen = new Set()) => {
    const { base, keep, tail } = request.row
    const before = base ? byRequest.get(base) : null
    if (base && !before || seen.has(request) || !Array.isArray(tail)) return null // damaged chat
    const head = before ? hashesOf(before, seen.add(request)) : []
    return head && [...head.slice(0, base ? keep : 0), ...tail]
  }
  const rebuild = request => {
    const hashes = hashesOf(request), shape = shapes.get(request.row.shapeHash)
    if (!hashes || !shape) return { missing: Infinity }
    const list = hashes.map(h => messages.get(h))
    const missing = list.filter(m => !m).length
    return missing ? { missing } : { missing: 0, system: shape.system, tools: shape.tools ?? [], messages: list, params: request.row.params }
  }
  return { kind: 'claude', file, ...meta, events, requests, rebuild }
}
