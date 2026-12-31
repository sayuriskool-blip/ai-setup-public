// Runs one replay of a Claude Code chat. Claude Code itself is the loop, on the normal login, but started without any
// tools, so it can't touch anything. Its replay hook (../replay/mod) hands each model request to the small server
// here, which puts the recorded request in place of Claude Code's own opening and the pretend results in place of
// its "no such tool" errors.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { movedHooks } from './change.mjs'
import { cleanEnv, emptyDir, isolation, remove, runClaude } from './ask.mjs'

const MOD = fileURLToPath(new URL('../replay/mod', import.meta.url))
const STOP_HERE = { value: { status: 400, ok: false, headers: { 'content-type': 'application/json' }, text: '{"type":"error","error":{"type":"invalid_request_error","message":"dry run"}}' } }

const PIECE = 1_000_000 // characters; the hook can fetch at most 4 MiB at a time

const serve = async handle => {
  const key = randomUUID(), state = {}, ready = new Map()
  const server = http.createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8').on('data', d => { body += d }).on('end', async () => {
      const reply = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
      if (req.headers['x-key'] !== key) return reply(403, {})
      const [, what, id, n] = req.url.split('/')
      if (what === 'piece') return ready.has(id) ? reply(200, ready.get(id).slice(n * PIECE, (Number(n) + 1) * PIECE)) : reply(404, {})
      try {
        const answer = JSON.stringify(await handle(JSON.parse(body))), id = randomUUID()
        ready.set(id, answer)
        setTimeout(() => ready.delete(id), 120000).unref()
        reply(200, { id, pieces: Math.ceil(answer.length / PIECE) })
      } catch (e) { state.error = e; reply(500, {}) }
    })
  })
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
  return { key, state, port: server.address().port, stop: () => { server.close(); server.closeAllConnections() } }
}

/** Claude Code's request with the recorded one in place of its opening. */
export const mergeRequest = (body, recorded, openingLength) => {
  const cache = body.system.findLast(s => s.cache_control)?.cache_control
  const system = structuredClone([...body.system.filter(s => s.text.startsWith('x-anthropic-billing-header')), ...recorded.system])
  const messages = structuredClone([...recorded.messages, ...body.messages.slice(openingLength)]), tools = structuredClone(recorded.tools)
  for (const m of messages) if (typeof m.content === 'string') m.content = [{ type: 'text', text: m.content }]
  // At most four cache marks are allowed: two on the system prompt, the end of the recorded chat, the newest message.
  for (const block of [...system, ...tools, ...messages.flatMap(m => m.content)]) delete block.cache_control
  const ends = [...system.slice(system.length - Math.min(2, recorded.system.length)), recorded.messages.length && messages[recorded.messages.length - 1].content.at(-1), messages.at(-1)?.content.at(-1)]
  if (cache) for (const block of ends) if (block && block.text !== '') block.cache_control = cache
  return { ...body, system, tools, messages }
}

export const runClaudeReplay = async ({ request, world, model, effort, hooks, maxSteps, timeoutMs, dryRun }) => {
  const calls = new Map(), waiting = new Map(), answers = new Map(), steps = [], sent = []
  const recordedCalls = new Set(request.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.type === 'tool_use').map(b => b.id))
  const betas = (request.params?.betas ?? []).filter(b => !b.startsWith('message-threads')) // two versions of that one clash

  const callFor = async id => {
    if (!calls.has(id)) await new Promise((ok, no) => { waiting.set(id, ok); setTimeout(() => no(new Error(`tool call ${id} was never seen`)), 15000).unref() })
    return calls.get(id)
  }
  const fill = async message => {
    if (message.role !== 'user' || !Array.isArray(message.content)) return message
    return { ...message, content: await Promise.all(message.content.map(async block => {
      if (block.type !== 'tool_result' || recordedCalls.has(block.tool_use_id)) return block
      const step = await callFor(block.tool_use_id)
      if (!answers.has(step.id)) answers.set(step.id, world.answer(step.tool, step.input))
      const { content, isError, source } = await answers.get(step.id)
      Object.assign(step, { result: typeof content === 'string' ? content : content.map(c => c.text ?? c.tool_name ?? '').join('\n'), isError, source })
      return { ...block, content, is_error: isError || undefined }
    })) }
  }
  let opening
  const server = await serve(async body => {
    if (body.thread?.type !== 'continue') { // "continue" sends only what is new
      const roles = body.messages.map(m => m.role)
      opening ??= roles
      if (opening.some((role, i) => roles[i] !== role)) throw new Error('Claude Code changed the start of its request during the replay')
      body = mergeRequest(body, request, opening.length)
    }
    body = { ...body, messages: await Promise.all(body.messages.map(fill)) }
    sent.push(body)
    return dryRun ? STOP_HERE : { body, betas }
  })

  const cwd = emptyDir()
  let result
  try {
    const args = ['-p', '--model', model, ...(effort ? ['--effort', effort] : []), ...isolation, '--plugin-dir', MOD, '--max-turns', String(maxSteps), '--output-format', 'stream-json', '--verbose']
    if (hooks) {
      const file = path.join(cwd, 'settings.json')
      fs.writeFileSync(file, JSON.stringify({ hooks: movedHooks(hooks, path.join(cwd, 'hooks')) }))
      args.push('--settings', file)
    }
    const ended = await runClaude({
      args, cwd, timeoutMs, input: 'continue', env: cleanEnv({ MISTAKE_AUDITOR_PORT: String(server.port), MISTAKE_AUDITOR_KEY: server.key }),
      onEvent: e => {
        if (e.type === 'result') result = e
        if (e.type !== 'assistant' || e.message.model === '<synthetic>') return
        for (const b of e.message.content) {
          if (b.type === 'thinking' && b.thinking) steps.push({ who: 'thought', text: b.thinking })
          if (b.type === 'text') steps.push({ who: 'ai', text: b.text })
          if (b.type === 'tool_use') {
            const step = { who: 'call', id: b.id, tool: b.name, input: b.input }
            steps.push(step); calls.set(b.id, step); waiting.get(b.id)?.()
          }
        }
      },
    })
    if (!sent.length && !server.state.error && result && !result.is_error) server.state.error = new Error('the replay add-on did not load, so nothing was replayed')
    const stop = !sent.length ? 'error' : dryRun ? 'dry run' : result?.subtype === 'error_max_turns' ? 'too many steps' : result && !result.is_error ? 'answered' : 'error'
    const error = stop === 'error' ? server.state.error?.message ?? result?.result ?? (ended.timedOut ? 'took too long' : ended.stderr || `claude stopped with code ${ended.code}`) : undefined
    return { steps, stop, error, dollars: result?.total_cost_usd ?? 0, sent }
  } finally {
    server.stop()
    remove(cwd)
  }
}
