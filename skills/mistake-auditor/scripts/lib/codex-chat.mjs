// Reads a saved Codex chat (~/.codex*/sessions/**/rollout-*.jsonl). Codex saves every item it sends to the
// model word for word, so the request behind an answer is the list of items before it.
import { jsonLines, textOf } from './util.mjs'

const RULES = /^# AGENTS\.md instructions/
const AUTOMATIC = /^(<|\[T3 Code: |\[Historical |Context handoff \(|Delegated task |The next image is untrusted|You are in a side chat|You are now a newly spawned)/
const isCall = item => /_call$/.test(item.type)
const isAnswer = item => isCall(item) || item.type === 'reasoning' || item.type === 'message' && item.role === 'assistant'

const callInput = item => {
  if (item.type === 'custom_tool_call') return { input: item.input }
  try { const input = JSON.parse(item.arguments); if (input && typeof input === 'object') return input } catch { /* kept as it is */ }
  return { arguments: item.arguments ?? item.action }
}

export const loadCodexChat = file => {
  const events = [], requests = [], toolNames = new Map()
  let history = [], context = {}, meta = {}, effort, open = null

  for (const { row, line } of jsonLines(file)) {
    const { type, payload: p = {}, timestamp: time } = row
    if (type === 'session_meta' && !meta.id) meta = { id: p.id, cwd: p.cwd, version: p.cli_version, base: p.base_instructions?.text }
    if (type === 'turn_context') { context = p; effort = p.effort ?? effort }
    if (type === 'token_usage_record') { if (requests.length) requests.at(-1).usage = p.usage; open = null }
    if (type === 'compacted') {
      if (p.replacement_history) history = [...p.replacement_history]
      events.push({ line, time, who: 'shortened', text: 'The chat was summarized here (compaction).' })
    }
    if (type !== 'response_item') continue

    if (isAnswer(p) && !open) {
      open = { n: requests.length + 1, line, time, version: meta.version, model: context.model, effort, items: [...history] }
      requests.push(open)
    }
    if (!isAnswer(p)) open = null
    history.push(p)
    if (p.type === 'configuration_update') effort = p.reasoning?.effort ?? effort

    const base = { line, time, n: isAnswer(p) ? open.n : undefined, id: p.id }
    const text = textOf(p.content)
    if (p.type === 'message' && p.role === 'assistant') events.push({ ...base, who: 'ai', text })
    if (p.type === 'reasoning' && textOf(p.summary)) events.push({ ...base, who: 'thought', text: textOf(p.summary) })
    if (isCall(p)) {
      const input = callInput(p)
      toolNames.set(p.call_id, p.name ?? p.type)
      events.push({ ...base, who: 'call', tool: p.name ?? p.type, input, callId: p.call_id, text: typeof input.input === 'string' ? input.input : JSON.stringify(input) })
    }
    if (/_call_output$/.test(p.type)) {
      const output = p.output ?? ''
      if (toolNames.has(p.call_id)) events.push({ ...base, who: 'result', tool: toolNames.get(p.call_id), callId: p.call_id, text: textOf(output), content: output, isError: false })
      else events.push({ ...base, who: 'auto', text: textOf(output) })
    }
    if (p.type === 'message' && p.role === 'user') {
      if (RULES.test(text)) events.push({ ...base, who: 'rules', files: [{ path: text.split('\n')[0].replace(/^# /, ''), content: text }], text: text.split('\n')[0] })
      else if (text.trim()) events.push({ ...base, who: AUTOMATIC.test(text) ? 'auto' : 'person', text })
    }
  }
  const clean = ({ internal_chat_message_metadata_passthrough, ...item }) => item
  return {
    kind: 'codex', file, ...meta, events, requests,
    rebuild: r => ({ missing: 0, messages: r.items.map(clean), system: [], tools: [], params: {}, instructions: meta.base }),
  }
}
