// Finds saved chats of Claude Code and Codex on this computer.
import fs from 'node:fs'
import path from 'node:path'
import { loadClaudeChat } from './claude-chat.mjs'
import { loadCodexChat } from './codex-chat.mjs'
import { fail, home, jsonLines } from './util.mjs'

const walk = (dir, depth, out = []) => {
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory() && depth) walk(full, depth - 1, out)
    else if (e.name.endsWith('.jsonl')) { try { out.push({ file: full, time: fs.statSync(full).mtimeMs }) } catch { /* gone in the meantime */ } }
  }
  return out
}

/** Every folder in the home folder that looks like a Claude Code or Codex home, second accounts included. */
const homes = () => {
  const extra = [process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME].filter(Boolean)
  const found = fs.readdirSync(home).filter(n => /^\.(claude|codex)/.test(n)).map(n => path.join(home, n))
  return [...new Set([...found, ...extra].map(p => path.resolve(p)))]
}

/** All chat files, newest first: [{ file, time, kind }]. Helpers' own files are left out. */
export const chatFiles = () => homes().flatMap(dir => [
  ...walk(path.join(dir, 'projects'), 1).map(f => ({ ...f, kind: 'claude' })),
  ...['sessions', 'archived_sessions'].flatMap(s => walk(path.join(dir, s), 3)).map(f => ({ ...f, kind: 'codex' })),
]).filter((f, i, all) => all.findIndex(g => g.file === f.file) === i).sort((a, b) => b.time - a.time)

/** T3 Code chat titles: Map of chat id → title. Empty when T3 Code or a new enough Node isn't there. */
export const t3Titles = async () => {
  const titles = new Map(), file = path.join(home, '.t3', 'userdata', 'statev2.sqlite')
  if (!fs.existsSync(file)) return titles
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(file, { readOnly: true })
    const rows = db.prepare(`select t.title, t.thread_id, p.payload_json from orchestration_v2_projection_threads t
      join orchestration_v2_projection_provider_threads p on p.thread_id = t.thread_id`).all()
    for (const r of rows) {
      const id = JSON.parse(r.payload_json)?.nativeThreadRef?.nativeId
      if (id) titles.set(id, { title: r.title, thread: r.thread_id })
    }
    db.close()
  } catch { /* titles are a convenience: a search without them still works */ }
  return titles
}

export const chatId = file => path.basename(file).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0] ?? path.basename(file, '.jsonl')

export const openChat = ref => {
  if (fs.existsSync(ref) && fs.statSync(ref).isFile()) {
    const [first] = jsonLines(ref)
    return first?.row.type === 'session_meta' ? loadCodexChat(ref) : loadClaudeChat(ref)
  }
  const hits = chatFiles().filter(f => chatId(f.file).startsWith(ref))
  if (!hits.length) fail(`No saved chat on this computer has the id ${ref}. Use "find" to look for it.`)
  if (new Set(hits.map(h => chatId(h.file))).size > 1) fail(`Several chats start with ${ref}. Give more of the id.`)
  return hits[0].kind === 'codex' ? loadCodexChat(hits[0].file) : loadClaudeChat(hits[0].file)
}
