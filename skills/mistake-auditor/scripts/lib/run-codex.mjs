// Runs one replay of a Codex chat. `codex exec` signs in as usual but talks to the small server here
// (requires_openai_auth: "useful when you access OpenAI models through an LLM proxy server",
// https://developers.openai.com/codex/auth). The server sends the recorded chat to the model and answers its tool
// calls from the pretend world. Codex itself only ever sees the final answer, so it never runs a command.
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import zlib from 'node:zlib'
import { cleanEnv, emptyDir, findCommand, remove, run } from './ask.mjs'
import { textOf } from './util.mjs'

const CHATGPT = 'https://chatgpt.com/backend-api/codex/responses', API = 'https://api.openai.com/v1/responses'
const NOT_FORWARDED = new Set(['host', 'connection', 'content-length', 'content-encoding', 'accept-encoding', 'transfer-encoding'])
const NEEDS_OUTPUT = { custom_tool_call: 'custom_tool_call_output', function_call: 'function_call_output' }

const read = async req => {
  const parts = []
  for await (const part of req) parts.push(part)
  const raw = Buffer.concat(parts)
  if (req.headers['content-encoding'] === 'zstd' && !zlib.zstdDecompressSync) throw new Error('Codex compressed its request, which needs Node 22.15 or newer to read')
  return req.headers['content-encoding'] === 'zstd' ? zlib.zstdDecompressSync(raw).toString() : raw.toString()
}

/** A streamed answer: its finished items, or why it has none. */
export const readStream = stream => {
  const events = stream.split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('\n').trim())
    .filter(data => data.startsWith('{')).map(data => JSON.parse(data))
  const end = events.findLast(e => ['response.completed', 'response.failed', 'response.incomplete', 'error'].includes(e.type))
  const error = end?.type === 'response.completed' ? undefined : end ? JSON.stringify(end.response?.error ?? end.response?.incomplete_details ?? end.error ?? end) : 'the answer broke off'
  return { items: events.filter(e => e.type === 'response.output_item.done').map(e => e.item), error, tokens: end?.response?.usage?.total_tokens ?? 0 }
}

export const runCodexReplay = async ({ request, world, model, effort, maxSteps, timeoutMs, dryRun }) => {
  const steps = [], sent = [], key = randomUUID()
  const over = new AbortController() // ends the model's answer too when Codex stops early
  let stop = 'error', error, tokens = 0

  const converse = async (body, headers) => {
    let input = [...request.messages]
    world.tools = [...world.tools, ...(body.tools ?? [])] // so the pretend computer knows what the built-in tools do
    for (let round = 0; ; round++) {
      const next = { ...body, instructions: request.instructions ?? body.instructions, input, prompt_cache_key: world.cacheKey ?? body.prompt_cache_key }
      sent.push(next)
      if (dryRun) { stop = 'dry run'; return null }
      const url = process.env.MISTAKE_AUDITOR_CODEX_UPSTREAM ?? (headers['chatgpt-account-id'] ? CHATGPT : API)
      const reply = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(next), signal: AbortSignal.any([over.signal, AbortSignal.timeout(timeoutMs)]) })
      const stream = await reply.text()
      if (!reply.ok) { error = `the model answered ${reply.status}: ${stream.slice(0, 400)}`; return null }
      const { items, error: broken, tokens: used } = readStream(stream)
      tokens += used
      if (broken) { error = `the model's answer failed: ${broken.slice(0, 400)}`; return null }
      const open = []
      for (const item of items) {
        if (item.type === 'reasoning' && textOf(item.summary)) steps.push({ who: 'thought', text: textOf(item.summary) })
        if (item.type === 'message') steps.push({ who: 'ai', text: textOf(item.content) })
        if (!/_call$/.test(item.type)) continue
        let args = item.input === undefined ? item.arguments ?? item.action : { input: item.input }
        if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = { arguments: args } } }
        const step = { who: 'call', id: item.call_id ?? item.id, tool: item.name ?? item.type, input: args ?? {} }
        steps.push(step)
        if (NEEDS_OUTPUT[item.type]) open.push({ item, step })
      }
      if (!open.length) { stop = 'answered'; return stream }
      if (round + 1 >= maxSteps) { stop = 'too many steps'; return null }
      const outputs = await Promise.all(open.map(async ({ item, step }) => {
        const { content, isError, source } = await world.answer(step.tool, step.input)
        Object.assign(step, { result: textOf(content), isError, source })
        return { type: NEEDS_OUTPUT[item.type], call_id: item.call_id, output: content }
      }))
      input = [...input, ...items, ...outputs]
    }
  }

  let answered
  const server = http.createServer(async (req, res) => {
    const refuse = (status, message) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { type: 'invalid_request_error', message } })) }
    if (!req.url.startsWith(`/${key}/`)) return refuse(403, 'wrong address')
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"models":[]}') }
    try {
      const text = await read(req)
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !NOT_FORWARDED.has(k)))
      answered ??= converse(JSON.parse(text), headers)
      const stream = await answered
      if (!stream) return refuse(400, 'the replay stopped here')
      res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(stream)
    } catch (e) { error = e.message; refuse(400, e.message) }
  })
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))

  const cwd = emptyDir()
  try {
    const provider = { name: 'replay', base_url: `http://127.0.0.1:${server.address().port}/${key}`, wire_api: 'responses', requires_openai_auth: true }
    const ended = await run({
      command: findCommand('codex'), cwd, timeoutMs, env: cleanEnv(), input: 'continue', onEvent: () => {},
      args: ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only', '-C', cwd, '-m', model, ...(effort ? ['--effort', effort] : []),
        '-c', 'model_provider="replay"', ...Object.entries(provider).flatMap(([k, v]) => ['-c', `model_providers.replay.${k}=${JSON.stringify(v)}`]), '--disable', 'enable_request_compression', '--disable', 'plugins', '--disable', 'apps', '-'],
    })
    if (stop === 'error') error ??= ended.timedOut ? 'took too long' : ended.stderr || `codex stopped with code ${ended.code}`
    return { steps, stop, error: stop === 'error' ? error : undefined, dollars: 0, tokens, sent }
  } finally {
    over.abort(); server.close(); server.closeAllConnections()
    remove(cwd)
  }
}
