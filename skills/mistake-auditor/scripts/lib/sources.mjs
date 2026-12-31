// Today's official guidance and research for a cause, fetched live, never from memory.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clip, fail, holds, readJson, sha } from './util.mjs'

const LIST = fileURLToPath(new URL('./causes.json', import.meta.url))
export const sourceList = () => readJson(LIST)

const get = async url => {
  const reply = await fetch(url, { signal: AbortSignal.timeout(45000), headers: { 'user-agent': 'mistake-auditor' } })
  if (!reply.ok) throw new Error(`answered ${reply.status}`)
  return reply.text()
}

const readable = text => /<html|<body/i.test(text.slice(0, 2000))
  ? text.replace(/<(script|style|nav|footer|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|li|h\d|div|tr|section)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n')
  : text

/** Fetches a page once per audit and keeps the copy, so quotes can be checked against what was really read. */
const pageFile = (url, dir) => path.join(dir, 'sources', `${sha(url).slice(0, 16)}.txt`)
export const fetchPage = async (url, dir) => {
  const file = pageFile(url, dir)
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').split('\n').slice(2).join('\n')
  const text = readable(await get(url))
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${url}\nread ${new Date().toISOString()}\n${text}`)
  return text
}

/** The passages of a page that say most about the words, each with its heading. A word that is rare on the page counts more. */
const passages = (page, terms, count = 4) => {
  const blocks = []
  let heading = ''
  for (const b of page.replace(/^ *```[\s\S]*?^ *```.*$/gm, '').split(/\n{2,}|\n(?=#+ )/).map(b => b.trim())) {
    if (/^#+ [^\n]+$/.test(b)) heading = b.replace(/^#+ /, '')
    else if (b.length > 80) blocks.push({ heading, text: b, low: b.toLowerCase() })
  }
  const known = terms.map(t => t.toLowerCase()), rare = known.map(t => Math.log(1 + blocks.length / (1 + blocks.filter(b => b.low.includes(t)).length)))
  const score = b => known.reduce((n, t, i) => n + (b.low.includes(t) ? rare[i] : 0), 0) / Math.log(300 + b.text.length) * (b.text.startsWith('|') ? 0.6 : 1)
  return blocks.map(b => [score(b), b]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, count).map(([, b]) => `[${b.heading}] ${clip(b.text, 500)}`)
}

/** Papers of the last year that fit the question best. Hugging Face searches arXiv papers by meaning. */
const newPapers = async (question, days = 365, count = 5) => {
  const found = JSON.parse(await get(`https://huggingface.co/api/papers/search?q=${encodeURIComponent(question)}&limit=100`)).map(f => f.paper)
  return found.filter(p => Date.now() - new Date(p.publishedAt) < days * 24 * 3600 * 1000).slice(0, count)
    .map(p => ({ title: p.title, link: `https://arxiv.org/abs/${p.id}`, day: p.publishedAt.slice(0, 10), text: (p.summary ?? '').replace(/\s+/g, ' ') }))
}

export const lookUp = async (cause, kind, dir) => {
  const list = sourceList(), entry = list.causes[cause]
  if (!entry) fail(`Unknown cause "${cause}". Known: ${Object.keys(list.causes).join(', ')}`)
  const out = [`# ${entry.name}`, '', `Measured so far: ${entry.known}`], urls = [...(entry.pages[kind] ?? []), ...(entry.pages.both ?? [])]
  for (const url of urls) {
    out.push('', `## ${url}`)
    try {
      const found = passages(await fetchPage(url, dir), entry.terms)
      out.push(`(best matches; the whole page: ${pageFile(url, dir)})`, ...(found.length ? found.flatMap(p => ['', p]) : ['', 'Nothing on this cause.']))
    } catch (e) { out.push('', `(could not be read: ${e.message})`) }
  }
  out.push('', '## Papers of the last year (best matches, summaries only: open one before you rely on it)')
  try { for (const p of await newPapers(entry.papers)) out.push('', `${p.day} ${p.title} ${p.link}`, clip(p.text, 500)) } catch (e) { out.push('', `(the paper search could not be read: ${e.message})`) }
  return out.join('\n')
}

/** → null when the quote stands on the page, else what is wrong. */
export const checkQuote = async ({ url, quote }, dir) => {
  if (!url || !quote) return 'needs "url" and "quote"'
  try { return holds(await fetchPage(url, dir), quote) ? null : `these words are not on ${url}: "${clip(quote, 120)}"` }
  catch (e) { return `${url} could not be read: ${e.message}` }
}
