// How much of the Claude plan is used, read from Claude Code's own /usage answer. Costs nothing.
import { cleanEnv, findCommand } from './ask.mjs'
import { execFile } from 'node:child_process'

export const planUsage = () => new Promise(resolve => {
  const [command, ...first] = findCommand('claude')
  execFile(command, [...first, '-p', '/usage', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config'], { env: cleanEnv(), timeout: 60000, windowsHide: true }, (error, out = '') => {
    const at = label => { const m = out.match(new RegExp(`${label}[^\\n]*?(\\d+)%`, 'i')); return m ? Number(m[1]) : null }
    resolve({ session: at('session'), week: at('week'), text: out.trim() })
  }).stdin?.end()
})
