// Applies one version of the setup (an "arm") to a recorded request. Everything not named in the change stays
// word for word as it was, and every applied change is counted, so a change that hits nothing is an error.
import fs from 'node:fs'
import path from 'node:path'
import { auditsDir, canonical, expand, fail, holds, home, inside, readJson, sha } from './util.mjs'

const samePath = (a, b) => expand(a).toLowerCase() === expand(b).toLowerCase()
const SECTION = /Contents of ([^\n]+?)(?: \([^\n]*\))?:\n\n/g
const END = /\n*<\/(system-reminder|INSTRUCTIONS)>(?=\s*($|<system-reminder>))/ // a rules file may mention these tags itself
const PROJECT = '\n\n--- project-doc ---\n\n' // Codex: the person's own rules stand before this, the project's after it

/** The rules files inside one block of text: [{ path, from, to }] with the range of their contents. */
export const sectionsOf = text => {
  const codex = text.match(/^# AGENTS\.md instructions(?: for ([^\n]+))?\n+<INSTRUCTIONS>\n/)
  if (codex) { // Codex joins the project's rules files into one text, so they count as one here
    const from = codex[0].length, end = text.search(END), to = end < 0 ? text.length : end, split = text.slice(from, to).indexOf(PROJECT)
    const own = { path: '~/.codex/AGENTS.md', codex: 'own' }, project = { path: path.join(codex[1] ?? '', 'AGENTS.md'), codex: 'project', folder: codex[1] }
    return split < 0 ? [{ ...(codex[1] ? project : own), only: true, from, to }] : [{ ...own, from, to: from + split }, { ...project, from: from + split + PROJECT.length, to }]
  }
  const starts = [...text.matchAll(SECTION)].filter(m => /[\\/]/.test(m[1]))
  return starts.map((m, i) => {
    const from = m.index + m[0].length
    const stop = i + 1 < starts.length ? starts[i + 1].index : from + (text.slice(from).search(END) + 1 || text.length - from + 1) - 1
    return { path: m[1], from, to: from + text.slice(from, stop).trimEnd().length }
  })
}

const SUMMARY = /^This session is being continued from a previous conversation/ // written by the app when it shortens a chat
const RULES_START = /^(<system-reminder>|# AGENTS\.md instructions)/   // how Claude Code and Codex hand over rules files
const isSetup = (message, text) => ['system', 'developer'].includes(message.role) || RULES_START.test(text) || SUMMARY.test(text)

const isCodexOwn = file => /[\\/]\.codex[^\\/]*[\\/][^\\/]+$/i.test(file)
/** Whether a section holds the rules file with this name. */
const holdsFile = (section, file) => section.codex ? /AGENTS(\.override)?\.md$/i.test(file) && (section.only || isCodexOwn(file) === (section.codex === 'own')) : samePath(section.path, file)

/** What the files behind a section say today, or undefined when they are gone. `chatFile` tells which Codex home it was. */
export const today = (section, chatFile = '') => {
  const read = file => { try { return fs.readFileSync(expand(file), 'utf8').trim() } catch { return undefined } }
  // Claude Code leaves out comments that stand on their own lines, except inside code blocks.
  if (!section.codex) return read(section.path)?.split(/(^```[\s\S]*?^```)/m).map((part, i) => i % 2 ? part : part.replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*\n?/gm, '')).join('').trim()
  const rulesIn = dir => read(path.join(dir, 'AGENTS.override.md')) || read(path.join(dir, 'AGENTS.md'))
  const own = () => rulesIn(chatFile.match(/^(.*)[\\/](archived_)?sessions[\\/]/)?.[1] ?? path.join(home, '.codex'))
  if (section.codex === 'own') return own()
  const folders = [expand(section.folder)] // from the project's top folder down to the chat's folder
  while (!fs.existsSync(path.join(folders[0], '.git')) && path.dirname(folders[0]) !== folders[0]) folders.unshift(path.dirname(folders[0]))
  const project = (fs.existsSync(path.join(folders[0], '.git')) ? folders : folders.slice(-1)).map(rulesIn).filter(Boolean).join('\n\n')
  return project || (section.only ? own() : undefined)
}

/**
 * Calls edit(text, elsewhere) on every text of the request except what a person wrote. `elsewhere` is false for the
 * setup, true for tool results and the AI's own earlier answers.
 */
const eachText = (request, edit) => {
  const inside = value => typeof value === 'string' ? edit(value, true) : value?.map(c => typeof c.text === 'string' ? { ...c, text: edit(c.text, true) } : c)
  const item = m => {
    if (/_call_output$/.test(m.type ?? '')) return { ...m, output: inside(m.output) }                     // Codex: a tool result
    if (!m.content) return m
    if (m.role === 'assistant') return { ...m, content: inside(m.content) }
    if (typeof m.content === 'string') return isSetup(m, m.content) ? { ...m, content: edit(m.content, false) } : m
    return { ...m, content: m.content.map(b => b.type === 'tool_result' ? { ...b, content: inside(b.content) } : typeof b.text === 'string' && isSetup(m, b.text) ? { ...b, text: edit(b.text, false) } : b) }
  }
  request.system = request.system.map(s => ({ ...s, text: edit(s.text, false) }))
  request.messages = request.messages.map(item)
}

/** Edits the rules files themselves, wherever they stand in the request. */
const eachRules = (request, edit) => eachText(request, (text, fromTool) => !fromTool && RULES_START.test(text) && sectionsOf(text).length ? edit(text) : text)

/** A Claude Code rules file of today with everything it imports: [{ path, text }]. */
const importsOf = (file, seen = []) => {
  const text = seen.some(f => samePath(f.path, file)) ? undefined : today({ path: file })
  if (text === undefined) return seen
  seen.push({ path: file, text })
  for (const m of text.matchAll(/^@(\S+)\s*$/gm)) importsOf(/^(~|[a-z]:|\/)/i.test(m[1]) ? m[1] : `${file.replace(/[^\\/]+$/, '')}${m[1]}`, seen)
  return seen
}

/** Gives every rules file its text of today. Files that are gone lose their section; new imports get one. */
const useCurrentRules = (request, chatFile) => {
  const known = [], changed = new Set()
  eachRules(request, text => { known.push(...sectionsOf(text).filter(s => !s.codex).map(s => s.path)); return text })
  const now = known.reduce((seen, file) => importsOf(file, seen), [])
  let added = now.filter(f => !known.some(k => samePath(k, f.path)))
  const names = added.map(f => f.path)
  eachRules(request, text => {
    for (const s of sectionsOf(text).reverse()) {
      const present = today(s, chatFile) ?? '(this file no longer exists)'
      if (present !== text.slice(s.from, s.to).trim()) changed.add(s.path)
      text = text.slice(0, s.from) + present + text.slice(s.to)
    }
    const extra = added.map(f => `\n\nContents of ${f.path} (project instructions, checked into the codebase):\n\n${f.text}`).join('')
    added = []
    return extra ? text.replace(END, end => extra + end) : text
  })
  return [...changed, ...names]
}

/** The script a hook runs, by file name, so it is recognized after it moved to another folder. */
const ENDS = '\\.(?:mjs|cjs|js|ts|py|sh|ps1)', SCRIPT = new RegExp(`(?<=")[^"]+${ENDS}(?=")|(?<=')[^']+${ENDS}(?=')|[^"'\\s]+${ENDS}\\b`, 'gi'), WHOLE = new RegExp(`${ENDS}$`, 'i')
/** Edits every script path in a hook. An argument is a path as a whole; in a command line it can stand in quotes. */
const eachScript = (hook, edit) => ({
  ...hook, ...(hook.command && { command: hook.command.replace(SCRIPT, edit) }), ...(hook.args && { args: hook.args.map(a => WHOLE.test(a) ? edit(a) : a) }),
})
const scriptsIn = hook => { const found = []; eachScript(hook, file => { found.push(file); return file }); return found }
const scriptOf = hook => scriptsIn(hook)[0]?.split(/[\\/]/).at(-1) ?? canonical(hook)

const scriptText = file => { try { return fs.readFileSync(expand(file), 'utf8') } catch { return '' } }
/** The scripts the hooks of a change run: [{ file, text }]. */
export const scriptsOf = change => Object.values(change?.hooks ?? {}).flat().flatMap(g => g.hooks ?? []).flatMap(scriptsIn).map(file => ({ file, text: scriptText(file) }))

/**
 * The hooks with their scripts copied to `dir`, when they stand in the audits' folder: Claude Code shows the AI the command
 * of a hook that stops it, and that must not name the audit.
 */
export const movedHooks = (hooks, dir) => {
  let count = 0
  const move = file => {
    if (!inside(file, auditsDir()) || !fs.existsSync(expand(file))) return file
    const to = path.join(dir, String(++count), path.basename(file))
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(expand(file), to)
    return to.replace(/\\/g, '/')
  }
  return Object.fromEntries(Object.entries(hooks).map(([event, groups]) => [event, groups.map(g => ({ ...g, hooks: (g.hooks ?? []).map(h => eachScript(h, move)) }))]))
}

/** Short id of one version of the setup, to tell tested versions apart. A hook's script is part of it. */
export const idOf = change => {
  const scripts = scriptsOf(change).map(s => s.text)
  return sha(canonical(scripts.length ? [change, scripts] : change ?? {})).slice(0, 8)
}

/** Which of the tested hooks stand in the settings of the chat's Claude Code today: { found: hooks setting or null, missing: names }. */
export const installedHooks = (chatFile, tested = {}) => {
  const home = chatFile.split(/[\\/]projects[\\/]/)[0], file = path.join(home, 'settings.json'), found = {}, missing = []
  const now = fs.existsSync(file) ? readJson(file).hooks ?? {} : {}
  for (const [event, groups] of Object.entries(tested)) for (const hook of groups.flatMap(g => g.hooks ?? [])) {
    const group = (now[event] ?? []).find(g => g.hooks?.some(h => scriptOf(h) === scriptOf(hook)))
    if (group) (found[event] ??= []).push({ ...group, hooks: group.hooks.filter(h => scriptOf(h) === scriptOf(hook)) })
    else missing.push(scriptOf(hook))
  }
  return { found: Object.keys(found).length ? found : null, missing }
}

const KEYS = ['replace', 'add', 'near', 'message', 'current', 'model', 'effort', 'hooks', 'files']

/** Two changes as one, for a fix that is tried in a varied situation. */
export const together = (a = {}, b = {}) => {
  const both = { ...a, ...b }
  for (const k of ['replace', 'add']) if (a[k] && b[k]) both[k] = [...a[k], ...b[k]]
  if (a.near && b.near) both.near = `${a.near}\n${b.near}`
  if (a.files && b.files) both.files = { ...a.files, ...b.files }
  if (a.hooks && b.hooks) both.hooks = Object.fromEntries([...new Set([...Object.keys(a.hooks), ...Object.keys(b.hooks)])].map(e => [e, [...(a.hooks[e] ?? []), ...(b.hooks[e] ?? [])]]))
  return both
}

/** Whether the AI was already given these words, by the setup. */
export const wasGiven = (saved, words) => {
  let found = false
  eachText(structuredClone(saved.request), (text, fromTool) => { found ||= !fromTool && holds(text, words); return text })
  return found
}

/** saved: a case, or at least { request, kind, chat, before }. */
export const applyChange = ({ request: recorded, kind = 'claude', chat: chatFile, before = '' }, change = {}) => {
  const unknown = Object.keys(change).filter(k => !KEYS.includes(k))
  if (unknown.length) fail(`Unknown kind of change: ${unknown.join(', ')}`)
  if (change.hooks && kind === 'codex') fail('Hooks can only be tried in replays of Claude Code chats.')
  const request = structuredClone(recorded), notes = []

  // Saved thoughts are sealed to the exact text before them, so no version keeps them: a fair comparison
  // needs both sides to differ in the change alone.
  request.messages = request.messages.filter(m => m.type !== 'reasoning')
    .map(m => m.role === 'assistant' && !m.type ? { ...m, content: m.content.filter(b => !/thinking$/.test(b.type)) } : m)
    .filter(m => m.type || m.content.length)

  if (change.current) notes.push(`rules files as they are today; different from then: ${useCurrentRules(request, chatFile).join(', ') || 'none'}`)

  const replacements = change.replace ?? []
  const edit = text => replacements.reduce((t, r) => t.split(r.find).join(r.with), text)
  for (const r of replacements) {
    if (!r.find || r.with === undefined) fail('Each "replace" needs "find" and "with".')
    let hits = 0
    eachText(request, text => { hits += text.split(r.find).length - 1; return text.split(r.find).join(r.with) })
    if (!hits) fail(`This text is not in what the AI was given, so replacing it would change nothing:\n${r.find}`)
    notes.push(`replaced in ${hits} place${hits > 1 ? 's' : ''}`)
  }

  for (const a of change.add ?? []) {
    if (!a.file || !a.text) fail('Each "add" needs "file" and "text".')
    let copies = 0
    eachRules(request, text => {
      for (const s of sectionsOf(text).filter(s => holdsFile(s, a.file)).reverse()) { copies++; text = `${text.slice(0, s.to)}\n${a.text}${text.slice(s.to)}` }
      return text
    })
    if (!copies) {
      eachRules(request, text => {
        if (copies || !text.startsWith('<system-reminder>')) return text
        copies = 1
        return text.replace(END, end => `\n\nContents of ${expand(a.file)} (project instructions, checked into the codebase):\n\n${a.text}${end}`)
      })
      if (!copies) fail(`This chat was given no rules files, so nothing can be added to ${a.file}.`)
      notes.push(`added as a new file ${a.file}`)
    } else notes.push(`added to ${a.file} in ${copies} place${copies > 1 ? 's' : ''}`)
  }

  if (change.message) { // the same request in other words
    let hits = 0
    const swap = text => { if (!before || isSetup({}, text) || !text.includes(before)) return text; hits++; return text.replace(before, () => change.message) }
    for (const m of request.messages.filter(m => m.role === 'user').reverse()) if (!hits) m.content = typeof m.content === 'string' ? swap(m.content) : m.content?.map(b => typeof b.text === 'string' ? { ...b, text: swap(b.text) } : b)
    if (!hits) fail('The last message before the mistake could not be found, so "message" would change nothing.')
    notes.push('the last message in other words')
  }

  if (change.near) {
    const last = request.messages.at(-1)
    if (kind === 'codex') request.messages.push({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: change.near }] })
    else {
      if (typeof last.content === 'string') last.content = [{ type: 'text', text: last.content }]
      last.content.push({ type: 'text', text: `<system-reminder>\n${change.near}\n</system-reminder>` })
    }
    notes.push('repeated right before the answer')
  }
  if (change.effort) for (const m of request.messages) if (m.output_config) m.output_config = { ...m.output_config, effort: change.effort }
  for (const key of ['model', 'effort']) if (change[key]) notes.push(`${key} ${change[key]}`)
  if (change.hooks) notes.push(`hooks: ${Object.keys(change.hooks).join(', ')}`)
  if (change.files) notes.push(`files: ${Object.keys(change.files).join(', ')}`)
  return { request, edit, notes }
}
