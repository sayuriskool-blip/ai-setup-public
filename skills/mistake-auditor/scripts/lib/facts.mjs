// Facts about the moment of a mistake that can be read off the record, without asking any model.
import { sectionsOf, today } from './change.mjs'
import { clip, textOf } from './util.mjs'

const words = text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])
const tokens = characters => Math.round(characters / 4) // rough, enough to compare places

/** Every text of the request in order: [{ text, setup, from }], `from` counted in characters. */
const texts = request => {
  const out = []
  let from = 0
  const add = (text, setup, where) => { if (text) { out.push({ text, setup, where, from }); from += text.length } }
  for (const s of request.system) add(s.text, true, 'system prompt')
  for (const m of request.messages) {
    const blocks = typeof m.content === 'string' ? [{ text: m.content }] : m.content ?? [{ text: textOf(m.output), input: m.input ?? m.arguments }]
    for (const b of blocks) {
      const plain = b.text || (b.type === 'tool_result' ? textOf(b.content) : b.input ?? ''), text = typeof plain === 'string' ? plain : JSON.stringify(plain)
      const setup = ['system', 'developer'].includes(m.role) || /^(<system-reminder>|# AGENTS\.md)/.test(text)
      add(text, setup, m.role === 'assistant' || m.type?.endsWith('_call') ? 'the AI itself' : setup ? 'setup' : b.type === 'tool_result' || m.type?.endsWith('_output') ? 'a tool result' : 'a message')
    }
  }
  return { list: out, total: from }
}

/** Where a rule stood in what the AI was given, or the closest lines when it wasn't there word for word. */
export const findRule = (request, rule) => {
  const { list, total } = texts(request), hits = []
  for (const t of list) for (let at = t.text.indexOf(rule); at >= 0; at = t.text.indexOf(rule, at + 1)) {
    const file = sectionsOf(t.text).find(s => at >= s.from && at < s.to)?.path
    hits.push({ where: file ?? t.where, before: tokens(total - t.from - at) })
  }
  if (hits.length) return { found: true, hits }
  const wanted = words(rule), lines = []
  for (const t of list.filter(t => t.setup)) for (const line of t.text.split('\n')) {
    const have = words(line), shared = [...wanted].filter(w => have.has(w)).length
    if (shared >= 3) lines.push({ line: line.trim(), share: shared / wanted.size })
  }
  return { found: false, close: [...new Map(lines.sort((a, b) => b.share - a.share).map(l => [l.line, l])).values()].slice(0, 3) }
}

export const factsOf = (chat, saved, rules = []) => {
  const { request } = saved, point = chat.requests.find(r => r.n === saved.step), { list, total } = texts(request)
  const line = chat.events.find(e => e.n === saved.step)?.line ?? point.line, before = chat.events.filter(e => e.line < line)
  const out = []
  const say = (label, value) => out.push(`${label}: ${value}`)
  say('Moment', `step ${saved.step} of ${chat.requests.length}, ${new Date(saved.cutTime).toLocaleString('en-US')}`)
  say('AI', `${saved.model}, effort ${saved.effort ?? 'not recorded'}, ${chat.kind === 'codex' ? 'Codex' : 'Claude Code'} ${saved.claudeVersion ?? ''}`)
  const others = [...new Set(chat.requests.map(r => `${r.model ?? '?'} ${r.effort ?? ''}`.trim()))]
  if (others.length > 1) say('Changes of model or effort in this chat', others.join(', '))
  const u = point.usage, read = u ? (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) : 0
  say('Size of what it was given', `${(read || tokens(total)).toLocaleString('en-US')} tokens${read ? '' : ' (estimate)'} in ${request.messages.length} messages`)
  const cuts = before.filter(e => e.who === 'shortened').length
  say('Chat summarized before this (compaction)', cuts ? `${cuts} time${cuts > 1 ? 's' : ''}` : 'no')
  say('Messages from a person before this', before.filter(e => e.who === 'person').length)
  say('Tool calls since the last message', before.slice(before.findLastIndex(e => ['person', 'auto'].includes(e.who)) + 1).filter(e => e.who === 'call').length)
  say('It was reacting to', clip(saved.before.replace(/\s+/g, ' '), 300))

  out.push('', 'Rules files it was given (oldest copy first; "tokens before the answer" = how far back the text stood):')
  let any = false
  for (const t of list) for (const s of sectionsOf(t.text)) {
    if (t.where === 'the AI itself' || t.where === 'a tool result') continue
    any = true
    const now = today(s, saved.chat), since = now === undefined ? ', gone today' : now === t.text.slice(s.from, s.to).trim() ? ', same as today' : ', changed since'
    out.push(`- ${s.path}: ${tokens(s.to - s.from)} tokens, ${tokens(total - t.from - s.to).toLocaleString('en-US')} tokens before the answer${since}`)
  }
  if (!any) out.push('- none')

  for (const rule of rules) {
    const r = findRule(request, rule)
    out.push('', `Rule "${clip(rule, 160)}":`)
    if (r.found) for (const h of r.hits) out.push(`- given, in ${h.where}, ${h.before.toLocaleString('en-US')} tokens before the answer`)
    else {
      out.push('- NOT given word for word')
      for (const c of r.close) out.push(`- closest line (${Math.round(c.share * 100)}% of its words): ${clip(c.line, 300)}`)
    }
  }
  const thoughts = saved.original.filter(e => e.who === 'thought')
  if (thoughts.length) out.push('', 'Its own notes at that moment (a hint, never proof of the cause):', ...thoughts.slice(0, 3).map(t => `- ${clip(t.text.replace(/\s+/g, ' '), 600)}`))
  return out.join('\n')
}

/** Official outages and problems around that day. */
export const incidents = async (kind, time) => {
  const url = kind === 'codex' ? 'https://status.openai.com/history.rss' : 'https://status.claude.com/history.rss'
  const reply = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!reply.ok) throw new Error(`${url} answered ${reply.status}`)
  const day = 24 * 3600 * 1000, at = new Date(time).getTime(), xml = await reply.text()
  const plain = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
  const field = (item, name) => plain(item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? '')
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, i]) => ({ title: field(i, 'title'), time: new Date(field(i, 'pubDate')), link: field(i, 'link'), text: field(i, 'description') }))
  const oldest = Math.min(...items.map(i => i.time.getTime()))
  return { url, covered: at >= oldest, near: items.filter(i => i.time.getTime() > at - 2 * day && i.time.getTime() < at + 2 * day) }
}
