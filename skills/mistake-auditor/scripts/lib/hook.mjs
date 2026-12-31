// Tries a Stop hook on an answer, the way Claude Code calls it, without any model.
import { cleanEnv, emptyDir, remove, run } from './ask.mjs'
import { movedHooks } from './change.mjs'
import { chatFiles, openChat } from './chats.mjs'
import { fail } from './util.mjs'

/** → whether the hook sends the answer back. */
export const tryStopHook = async (original, answer) => {
  const cwd = emptyDir()
  try {
    const hook = movedHooks({ Stop: [{ hooks: [original] }] }, cwd).Stop[0].hooks[0]
    const input = JSON.stringify({ hook_event_name: 'Stop', session_id: 'try', transcript_path: '', cwd, permission_mode: 'default', stop_hook_active: false, last_assistant_message: answer })
    const { code, stdout, stderr, timedOut } = await run({ command: [hook.command], args: hook.args ?? [], input, cwd, env: cleanEnv(), timeoutMs: (hook.timeout ?? 60) * 1000 })
    if (timedOut || ![0, 2].includes(code)) fail(`the hook broke: ${timedOut ? 'it took too long' : stderr.trim() || `code ${code}`}`)
    if (code === 2) return true
    try { return JSON.parse(stdout).decision === 'block' } catch { return false }
  } finally { remove(cwd) }
}

/** The newest last answers of real Claude Code chats on this computer, a few from each. A forked chat repeats its parent's. */
export const realAnswers = (count = 100, perChat = 5) => {
  const out = new Set()
  for (const { file } of chatFiles().filter(f => f.kind === 'claude')) {
    if (out.size >= count) break
    const events = openChat(file).events.filter(e => ['person', 'auto', 'ai', 'call'].includes(e.who))
    for (const e of events.filter((e, i) => e.who === 'ai' && !['ai', 'call'].includes(events[i + 1]?.who)).slice(-perChat)) out.add(e.text)
  }
  return [...out].slice(0, count)
}
