// One question to a Claude model through the normal `claude` login, with no tools and none of the owner's rules loaded.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { UserError } from './util.mjs'

// Set by a surrounding Claude Code session; a run started from inside a chat must not inherit them.
const SESSION_VARS = ['CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PID',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_EFFORT', 'CLAUDE_CODE_EFFORT_LEVEL', 'CLAUDE_CODE_PLUGIN_DIRS']

export const cleanEnv = extra => {
  const env = { ...process.env, CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1', ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ...extra }
  for (const name of SESSION_VARS) delete env[name]
  return env
}

/** An empty folder outside every project, so no rules file is picked up. */
export const emptyDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'work-'))
/** Removes it; on Windows a program that just ended can hold it for a moment, and a leftover empty folder is no reason to stop. */
export const remove = dir => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* the system clears its temporary folder */ } }

export const isolation = ['--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-chrome', '--no-session-persistence', '--disable-slash-commands']

const NPM_START = { claude: '@anthropic-ai/claude-code/cli.js', codex: '@openai/codex/bin/codex.js' }

/** How to start claude or codex, as [program, ...first arguments]. Windows can't start npm's .cmd files directly. */
export const findCommand = name => {
  const own = process.env[`MISTAKE_AUDITOR_${name.toUpperCase()}`] // a JSON list, for tests and unusual installations
  if (own) return JSON.parse(own)
  if (process.platform !== 'win32') return [name]
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean)) {
    if (fs.existsSync(path.join(dir, `${name}.exe`))) return [path.join(dir, `${name}.exe`)]
    const script = path.join(dir, 'node_modules', NPM_START[name])
    if (fs.existsSync(path.join(dir, `${name}.cmd`)) && fs.existsSync(script)) return [process.execPath, script]
  }
  return [name]
}

/** Runs a command, calls onEvent for each JSON line it prints (without one, keeps what it prints), resolves with { code, stdout, stderr, timedOut }. */
export const run = ({ command: [program, ...first], args, input, cwd, env, timeoutMs = 600000, onEvent }) => new Promise((resolve, reject) => {
  const child = spawn(program, [...first, ...args], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let rest = '', stdout = '', stderr = '', timedOut = false
  const stop = () => process.platform === 'win32' ? spawnSync('taskkill', ['/pid', child.pid, '/t', '/f'], { windowsHide: true }) : child.kill()
  const timer = setTimeout(() => { timedOut = true; stop() }, timeoutMs)
  const hear = line => { let event; try { event = JSON.parse(line) } catch { return } onEvent(event) }
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    if (!onEvent) { stdout += chunk; return }
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    lines.forEach(hear)
  })
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000) })
  child.on('error', e => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new UserError(`"${program}" can't be started from here. Is it installed? If it is, set MISTAKE_AUDITOR_CLAUDE or MISTAKE_AUDITOR_CODEX to how it is started, as a JSON list like ["C:/tools/claude.exe"].`) : e) })
  child.on('close', code => { clearTimeout(timer); if (onEvent) hear(rest); resolve({ code, stdout, stderr, timedOut }) })
  child.stdin.on('error', () => {}) // the process may stop before it has read everything
  child.stdin.end(input)
})
export const runClaude = options => run({ command: findCommand('claude'), ...options })

export const usage = { calls: 0, dollars: 0 }

export const ask = async ({ system, prompt, model = 'sonnet', effort = 'medium', timeoutMs = 240000 }) => {
  const cwd = emptyDir()
  try {
    const systemFile = path.join(cwd, 'system.txt')
    fs.writeFileSync(systemFile, system)
    let result
    const { code, stderr, timedOut } = await runClaude({
      args: ['-p', '--model', model, '--effort', effort, '--system-prompt-file', systemFile, ...isolation, '--output-format', 'stream-json', '--verbose'],
      input: prompt, cwd, env: cleanEnv(), timeoutMs, onEvent: e => { if (e.type === 'result') result = e },
    })
    usage.calls++; usage.dollars += result?.total_cost_usd ?? 0
    if (!result || result.is_error) throw new Error(timedOut ? 'no answer in time' : result?.result || stderr || `claude stopped with code ${code}`)
    return result.result
  } finally { remove(cwd) }
}

/** ask(), for answers that must be a JSON object. Asks once more if the first answer can't be read. */
export const askJson = async (options, isValid = () => true) => {
  let last
  for (let attempt = 0; attempt < 2; attempt++) {
    last = await ask({ ...options, prompt: attempt ? `${options.prompt}\n\nAnswer with the JSON object only.` : options.prompt })
    const found = last.match(/\{[\s\S]*\}/)
    if (found) { try { const value = JSON.parse(found[0]); if (isValid(value)) return value } catch { /* asked again */ } }
  }
  throw new Error(`Unreadable answer: ${last.slice(0, 200)}`)
}
