// Turns a chosen moment of a chat into a case that can be replayed.
import { jsonLines, fail, sha, canonical } from './util.mjs'
import { recordFor, toolEvents } from './replay.mjs'

const TOOL_NAME = /\b[A-Za-z][\w-]*(?:__[\w-]+)*\b/g

/** Definitions of tools the AI could load on demand but this chat never did, taken from the newest other chats. */
const borrowedTools = (request, chats, limit = 80) => {
  const have = new Set(request.tools.map(t => t.name))
  const offered = request.messages.filter(m => m.role === 'system').map(m => typeof m.content === 'string' ? m.content : m.content.map(b => b.text ?? '').join('\n'))
    .filter(t => /ToolSearch/.test(t)).join('\n')
  const wanted = new Set((offered.match(TOOL_NAME) ?? []).filter(n => (n.includes('__') || /^[A-Z][a-z]+[A-Z]/.test(n)) && !have.has(n)))
  const found = new Map()
  for (const { file } of chats.slice(0, limit)) {
    if (!wanted.size) break
    for (const { row } of jsonLines(file)) {
      if (row.type !== 'api-request-shape') continue
      for (const t of row.shape.tools ?? []) if (wanted.delete(t.name)) found.set(t.name, { ...t, defer_loading: true })
    }
  }
  return { tools: [...found.values()], unknown: [...wanted] }
}

/** What the AI really did from step n until the next message, with each call's result, and what it reacted to. */
export const realSteps = (chat, n) => {
  const line = (chat.events.find(e => e.n === n) ?? chat.requests.find(r => r.n === n))?.line ?? fail(`This chat has no step ${n}. It has steps 1 to ${chat.requests.length}.`)
  const next = chat.events.find(e => e.line > line && ['person', 'auto'].includes(e.who) && e.text !== 'Tool loaded.')?.line ?? Infinity
  const results = new Map(chat.events.filter(e => e.who === 'result').map(e => [e.callId, e]))
  const steps = chat.events.filter(e => e.line >= line && e.line < next && ['ai', 'call', 'thought'].includes(e.who))
    .map(({ who, text, tool, input, callId }) => who === 'call' ? { who, tool, input, result: results.get(callId)?.text, isError: results.get(callId)?.isError } : { who, text })
  return { steps, line, before: chat.events.findLast(e => e.line < line && ['person', 'auto'].includes(e.who) && e.text !== 'Tool loaded.')?.text ?? '' }
}

export const makeCase = (chat, n, otherChats = []) => {
  const point = chat.requests.find(r => r.n === n)
  if (!point) fail(`This chat has no step ${n}. It has steps 1 to ${chat.requests.length}.`)
  const rebuilt = chat.rebuild(point)
  if (rebuilt.missing) fail(`Step ${n} can't be replayed: the chat doesn't hold everything the AI was sent (${rebuilt.missing} parts missing). Try a step close to it, or look into the chat without a replay.`)
  const { missing, params, ...request } = rebuilt
  const { steps: original, line: cutLine, before } = realSteps(chat, n)
  // From the owner's next message on, the chat may talk about this very mistake. None of that may reach a replay.
  const until = chat.events.find(e => e.line > cutLine && e.who === 'person')?.line ?? Infinity
  const borrowed = chat.kind === 'claude' ? borrowedTools(request, otherChats) : { tools: [], unknown: [] }
  const events = toolEvents(chat.events.filter(e => e.line < until))
  return {
    kind: chat.kind, chat: chat.file, step: n, model: point.model, effort: point.effort, claudeVersion: point.version, cutTime: point.time,
    fingerprint: sha(canonical(request)),
    request: { ...request, tools: [...request.tools, ...borrowed.tools], params },
    unknownTools: borrowed.unknown,
    past: events.filter(e => e.line < cutLine), later: events.filter(e => e.line >= cutLine),
    original, before,
    record: recordFor(chat.events.filter(e => e.line < until), cutLine),
  }
}
