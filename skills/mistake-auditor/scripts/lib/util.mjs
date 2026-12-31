import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export class UserError extends Error {}
export const fail = message => { throw new UserError(message) }

export const home = os.homedir()
export const expand = p => path.resolve(String(p).replace(/^~(?=[\\/]|$)/, home))
export const auditsDir = () => expand(process.env.MISTAKE_AUDITS_DIR || '~/mistake-audits')

/** Whether a file stands in a folder, or is that folder. */
export const inside = (file, dir) => { const plain = p => `${expand(p).replace(/\\/g, '/').toLowerCase()}/`; return plain(file).startsWith(plain(dir)) }

export const sha = text => createHash('sha256').update(text).digest('hex')

/** Key-sorted JSON, the form Claude Code hashes its saved messages in. */
export const canonical = x =>
  Array.isArray(x) ? `[${x.map(canonical).join(',')}]`
    : x && typeof x === 'object'
      ? `{${Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`
      : JSON.stringify(x)

export const readJson = file => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) }
  catch (e) { return fail(`Can't read ${file}: ${e.message}`) }
}

export const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n')
  for (let attempt = 1; ; attempt++) { // on Windows a virus scanner or an open editor can hold the old file for a moment
    try { return fs.renameSync(temp, file) } catch (e) { if (attempt === 10) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * attempt) }
  }
}

export function* jsonLines(file) {
  let line = 0
  for (const text of fs.readFileSync(file, 'utf8').split('\n')) {
    if (text.trim()) {
      let row
      try { row = JSON.parse(text) } catch { row = null } // a chat that is still running can end in half a line
      if (row) yield { row, line }
    }
    line++
  }
}

export const clip = (text, max) => {
  text = String(text ?? '')
  return text.length <= max ? text : `${text.slice(0, max)}… (${text.length} characters)`
}

/** Text of a content value: a string, or a list of blocks. */
export const textOf = content =>
  typeof content === 'string' ? content
    : (content ?? []).map(b => b.text ?? b.tool_name ?? (typeof b.content === 'string' || Array.isArray(b.content) ? textOf(b.content) : '')).filter(Boolean).join('\n')

const bare = text => text.toLowerCase().replace(/\\[nrt]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const unlinked = text => text.replace(/\]\([^)\s]*\)/g, '] ')

/** Whether a quote stands in a text. Only its words count, not formatting; "…" may stand for left out words. */
export const holds = (text, quote) => {
  const parts = String(quote ?? '').split(/\.{3}|…/).filter(p => bare(p))
  return bare(parts.join(' ')).length > 3 && [t => bare(t), t => bare(unlinked(t))].some(form => parts.every(p => ` ${form(text)} `.includes(` ${form(p)} `)))
}

export const localTime = iso => {
  const d = new Date(iso)
  return isNaN(d) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })
}

/** Works through a list, `size` at a time. After a failure nothing new is started, and what runs is awaited first. */
export const pool = async (items, size, work) => {
  const queue = [...items], errors = []
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length && !errors.length) { try { await work(queue.shift()) } catch (e) { errors.push(e) } }
  }))
  if (errors.length) throw errors[0]
}
