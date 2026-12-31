// Loaded only by the auditor's own `claude -p --tools "" --plugin-dir ...` runs. Claude Code has no
// tools in those runs, so nothing real can happen. This hook hands each model request to the auditor's
// local server (lib/world.mjs), which puts the recorded request and the pretend tool results in it.
import type { Register } from 'claude-code'

export const register: Register = on => {
  on('http.fetch', async ($, e, next) => {
    const body = e.init?.body
    if (next.origin.plugin !== 'engine' || typeof body !== 'string' || !/\/v1\/messages(\?|$)/.test(e.url)) return next(e)
    const server = `http://127.0.0.1:${await $.env.get('MISTAKE_AUDITOR_PORT')}`
    const headersToServer = { 'content-type': 'application/json', 'x-key': String(await $.env.get('MISTAKE_AUDITOR_KEY')) }
    const reply = await $.http.fetch(`${server}/request`, { method: 'POST', headers: headersToServer, body, timeoutMs: 600000 })
    if (!reply.ok) return { deny: 'auditor server: ' + reply.text }
    // The answer comes in pieces: a chat with pictures is larger than one $.http.fetch may bring back.
    const { id, pieces } = JSON.parse(reply.text)
    let text = ''
    for (let i = 0; i < pieces; i++) {
      const piece = await $.http.fetch(`${server}/piece/${id}/${i}`, { headers: headersToServer })
      if (!piece.ok) return { deny: 'auditor server: a piece is missing' }
      text += JSON.parse(piece.text)
    }
    const answer = JSON.parse(text)
    if (answer.value) return { value: answer.value }
    const headers = { ...e.init!.headers }
    const name = Object.keys(headers).find(h => h.toLowerCase() === 'anthropic-beta') ?? 'anthropic-beta'
    headers[name] = [...new Set([...(headers[name] ?? '').split(',').filter(Boolean), ...answer.betas])].join(',')
    return next({ ...e, init: { ...e.init, headers, body: JSON.stringify(answer.body) } })
  }).catch(() => ({ deny: 'auditor server not reachable' }))
}
