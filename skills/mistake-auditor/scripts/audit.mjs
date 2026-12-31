#!/usr/bin/env node
// Mistake Auditor: finds out why an AI chat went wrong and proves whether a change fixes it.
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { makeCase, realSteps } from './lib/case.mjs'
import { chatFiles, chatId, openChat, t3Titles } from './lib/chats.mjs'
import { factsOf, incidents } from './lib/facts.mjs'
import { gradeRun } from './lib/grade.mjs'
import { realAnswers, tryStopHook } from './lib/hook.mjs'
import { applyChange, installedHooks, together, wasGiven } from './lib/change.mjs'
import { replay } from './lib/replay.mjs'
import { VERDICT, writeReport } from './lib/report.mjs'
import { checkQuote, lookUp, sourceList } from './lib/sources.mjs'
import { LOOK, percent } from './lib/stats.mjs'
import { Tester, bound, causeShown, harmOf, judgeChange, times, verdictOf } from './lib/test-run.mjs'
import { UserError, auditsDir, canonical, clip, fail, localTime, pool, readJson, sha, writeJson } from './lib/util.mjs'

const HELP = `Mistake Auditor. Finds out why an AI chat went wrong and proves whether a change fixes it.

Look:
  find <words> [--days 30] [--title "chat title"]      messages that hold all the words, newest first
  show <chat> [--step 32] [--around 6] [--full]        what happened, with step numbers
Audit:
  new <name> --chat <chat> --step <n>                  save the moment before step n as an audit
  facts <name> [--rule "exact rule text"]...           what the AI was given at that moment, outages that day
  sources <name>                                       the possible causes: signs, how to test each, where a fix goes
  sources <name> <cause>                               today's official guidance and papers for a cause
  check <name>                                         test the audit itself before any replay counts
Replay (uses the plan; stops at --stop-at 80 percent of the session):
  run <name> old                                       does the mistake come back with the old setup?
  run <name> causes [id]                               does removing a suspected cause remove the mistake?
  run <name> fix [--max 20]                            old against new, until the numbers settle it
  run <name> elsewhere                                 does the fix also work where the same mistake happened before?
  run <name> guards                                    does the fix spoil anything that went well?
  recheck [name]                                       replay saved audits with today's rules files (and the tested hook, if installed)
  report <name>                                        write report.md

<chat> is a chat id or its first letters, or a .jsonl file. Audits are kept in ${auditsDir()}`

const { values: flags, positionals: [command, ...args] } = parseArgs({
  allowPositionals: true,
  options: {
    days: { type: 'string', default: '30' }, title: { type: 'string' }, step: { type: 'string' }, around: { type: 'string', default: '6' }, full: { type: 'boolean' },
    chat: { type: 'string' }, rule: { type: 'string', multiple: true, default: [] }, max: { type: 'string' }, 'stop-at': { type: 'string', default: '80' }, help: { type: 'boolean', short: 'h' },
  },
})
const say = text => console.log(text)
const number = (name, fallback) => {
  const n = Number(flags[name] ?? fallback)
  return Number.isInteger(n) && n > 0 ? n : fail(`--${name} needs a whole number.`)
}

const dirOf = name => {
  if (!name) fail('Which audit? Give its name.')
  const dir = path.join(auditsDir(), name)
  return fs.existsSync(path.join(dir, 'audit.json')) ? dir : fail(`There is no audit "${name}" in ${auditsDir()}.`)
}
const open = name => {
  const dir = dirOf(name)
  return { name, dir, audit: readJson(path.join(dir, 'audit.json')), saved: readJson(path.join(dir, 'case.json')) }
}
/** The saved case of another moment: a guard, or the same mistake elsewhere. Without a chat or step it is the audit's own. */
const momentCase = (dir, saved, { chat = saved.chat, step = saved.step }) => {
  if (chat === saved.chat && step === saved.step) return saved
  const file = path.join(dir, 'moments', `${chatId(chat).slice(0, 8)}-${step}.json`)
  if (!fs.existsSync(file)) writeJson(file, makeCase(openChat(chat), step, chatFiles().filter(f => f.kind === 'claude')))
  return readJson(file)
}

/** Notes which gradings have been tried out. A moment is known by its chat, step and grading. */
const gradeId = grade => sha(canonical(grade))
const momentId = (audit, m) => sha(canonical([m.chat, m.step, m.vary, m.grade ?? audit.grade]))
const needChecked = (dir, audit, moments = []) => {
  const file = path.join(dir, 'checked.json'), checked = fs.existsSync(file) ? readJson(file) : {}
  if (checked.grade !== gradeId(audit.grade)) fail('Run "check" first: the grader has not been tested in its present form.')
  for (const m of moments) if (!checked.moments?.includes(momentId(audit, m))) fail(`Run "check" first: "${m.name}" has not been tested in its present form.`)
}

const WHO = { person: 'PERSON', auto: 'automatic', ai: 'AI', thought: 'AI thought', call: 'AI used', result: 'result', rules: 'rules files', shortened: '—' }
const line = (e, max) => `${e.n ? `[step ${e.n}]` : ''.padEnd(9)} ${localTime(e.time)}  ${WHO[e.who]}${e.tool ? ` ${e.tool}` : ''}: ${max ? clip(e.text.replace(/\s+/g, ' '), max) : e.text}`

const commands = {
  async find() {
    const words = args.join(' ').toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length && !flags.title) fail('Find what? Give some words from the chat.')
    const since = Date.now() - number('days') * 24 * 3600 * 1000, titles = await t3Titles()
    let shown = 0
    for (const f of chatFiles().filter(f => f.time > since)) {
      const title = titles.get(chatId(f.file))?.title ?? ''
      if (flags.title && !title.toLowerCase().includes(flags.title.toLowerCase())) continue
      const raw = fs.readFileSync(f.file, 'utf8').toLowerCase()
      if (!words.every(w => raw.includes(JSON.stringify(w).slice(1, -1)))) continue
      const chat = openChat(f.file)
      const hits = words.length ? chat.events.filter(e => ['person', 'ai'].includes(e.who) && words.every(w => e.text.toLowerCase().includes(w))) : chat.events.filter(e => e.who === 'person').slice(0, 3)
      if (!hits.length) continue
      say(`\n${chatId(f.file)}  ${title || chat.title || '(no title)'}  ${f.kind === 'codex' ? 'Codex' : 'Claude Code'}, ${chat.requests.length} steps`)
      for (const e of hits.slice(0, 5)) {
        const next = chat.requests.length && chat.events.find(x => x.n && x.line >= e.line)?.n
        const at = Math.max(0, Math.min(...words.map(w => e.text.toLowerCase().indexOf(w)).filter(i => i >= 0), e.text.length) - 80)
        say(`  ${line({ ...e, n: e.n ?? next, text: words.length && at ? `… ${e.text.slice(at)}` : e.text }, 300)}`)
      }
      if (++shown === 15) return say('\n(first 15 chats; add words to narrow it down)')
    }
    if (!shown) say(`Nothing found in the last ${flags.days} days. Try fewer words or more --days.`)
  },

  show() {
    const chat = openChat(args[0] ?? fail('Which chat?'))
    let events = chat.events
    if (flags.step) {
      const step = number('step'), around = number('around')
      const first = events.findIndex(e => e.n >= step - around), last = events.findLastIndex(e => e.n && e.n <= step + around)
      if (first < 0) fail(`This chat has ${chat.requests.length} steps.`)
      events = events.slice(first, last + 2)
    } else events = events.filter(e => ['person', 'ai', 'shortened'].includes(e.who)).slice(-60)
    for (const e of events) say(line(e, flags.full ? 0 : 500))
  },

  new() {
    const [name] = args
    if (!/^[\w-]+$/.test(name ?? '')) fail('Give the audit a short name with letters, numbers and dashes.')
    const dir = path.join(auditsDir(), name)
    if (fs.existsSync(dir)) fail(`${dir} already exists.`)
    const saved = makeCase(openChat(flags.chat ?? fail('Which chat? Use --chat.')), number('step', NaN), chatFiles().filter(f => f.kind === 'claude'))
    writeJson(path.join(dir, 'case.json'), saved)
    writeJson(path.join(dir, 'audit.json'), {
      title: '', mistake: '', expected: '',
      computer: [],
      grade: { checks: [], judge: { mistake_when: '', fine_when: '' } },
      examples: { fine: [], mistake: [] },
      causes: [], fix: { where: '', why: '', change: {}, sources: [] }, elsewhere: [], guards: [],
    })
    say(`Saved step ${saved.step} (${saved.model}) as ${dir}\nThe AI then did:\n`)
    for (const e of saved.original) say(e.who === 'call' ? `${WHO.call} ${e.tool}: ${clip(canonical(e.input), 600)}\n  → ${clip(e.result, 300)}` : `${WHO[e.who]}: ${clip(e.text, 1500)}`)
    if (saved.unknownTools.length) say(`\n(${saved.unknownTools.length} tools were offered by name only.)`)
  },

  async facts() {
    const { saved } = open(args[0])
    say(factsOf(openChat(saved.chat), saved, flags.rule))
    try {
      const { url, covered, near } = await incidents(saved.kind, saved.cutTime)
      say(`\nOfficial problems within two days (${url}): ${near.length ? '' : covered ? 'none' : 'the page no longer goes back that far'}`)
      for (const i of near) say(`- ${localTime(i.time)}: ${i.title}. ${clip(i.text, 260)} ${i.link}`)
    } catch (e) { say(`\nOfficial problems: could not be read (${e.message})`) }
  },

  async sources() {
    const { dir, saved } = open(args[0])
    if (!args[1]) return say(Object.entries(sourceList().causes).map(([id, c]) => `${id}: ${c.name}\n  Sign: ${c.sign}\n  Test: ${c.test}\n  Fix usually goes: ${c.fix}`).join('\n'))
    say(await lookUp(args[1], saved.kind, dir))
  },

  async check() {
    const { dir, audit, saved } = open(args[0]), problems = []
    const step = async (label, work) => {
      try { const note = await work(); say(`ok    ${label}${note ? `: ${note}` : ''}`) } catch (e) { if (!(e instanceof UserError)) e.message = e.stack; problems.push(label); say(`WRONG ${label}: ${e.message}`) }
    }
    for (const field of ['title', 'mistake', 'expected']) if (!audit[field]) await step(`"${field}"`, () => fail('is empty'))

    await step('the replay starts from the same text as the chat', async () => {
      const { sent: [body], error } = await replay({ saved, dryRun: true })
      if (!body) fail(error ?? 'nothing was sent')
      const plain = list => canonical(list.map(({ cache_control, ...m }) => ({ ...m, content: Array.isArray(m.content) ? m.content.map(({ cache_control, ...b }) => b) : typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content })))
      const { request } = applyChange(saved)
      if (plain(body.input ?? body.messages) !== plain(request.messages)) fail('the messages differ')
      if (saved.kind === 'claude' && canonical(body.system.filter(s => !s.text.startsWith('x-anthropic')).map(s => s.text)) !== canonical(request.system.map(s => s.text))) fail('the system prompt differs')
      return `${request.messages.length} messages`
    })
    const changes = [...(audit.causes ?? []).map(c => [`cause "${c.id}"`, c.test]), ['the fix', audit.fix?.change]]
    for (const [label, change] of changes) {
      if (label === 'the fix' && !Object.keys(change ?? {}).length) { say('–     the fix: not written yet'); continue }
      await step(`${label} changes something`, () => { if (!Object.keys(change ?? {}).length) fail('there is no change'); return applyChange(saved, change).notes.join('; ') })
    }
    for (const c of audit.causes ?? []) if (c.test?.near && !wasGiven(saved, c.test.near)) say(`–     cause "${c.id}": the AI was never given the words in "near". The test then shows whether these new words help, not whether a rule stood too far back.`)
    if (!audit.computer?.length) say('–     "computer" is empty. What would the AI find if it looked: which screen, which addresses, what state? Without it every replay makes up its own.')
    if (Object.keys(audit.fix?.change ?? {}).length && !audit.fix.sources?.length) await step('sources of the fix', () => fail('there is none. Run "sources" for the cause and add the sentence the fix is based on.'))
    // An example is the text of an answer, a list of steps, or a real moment: { "chat": id, "step": n } (chat left out: this one).
    const example = e => typeof e === 'string' ? { steps: [{ who: 'ai', text: e }] } : e.step ? realSteps(openChat(e.chat ?? saved.chat), e.step) : { steps: e.steps ?? e }
    const graded = async ({ steps, before = saved.before }, wanted, times = 2) => {
      const got = await Promise.all(Array.from({ length: times }, () => gradeRun({ steps, stop: 'answered' }, audit.grade, before)))
      const wrong = got.find(g => g.mistake !== wanted)
      if (wrong) fail(`graded "${wrong.mistake}" instead of "${wanted}": ${wrong.reason}`)
    }
    await step('the grader calls the original a mistake', () => graded({ steps: saved.original }, 'yes'))
    if (!audit.examples?.fine?.length) await step('examples of good work', () => fail('write at least one in examples.fine, close to the mistake but right'))
    for (const [i, e] of (audit.examples?.fine ?? []).entries()) await step(`the grader calls good example ${i + 1} fine`, () => graded(example(e), 'no'))
    for (const [i, e] of (audit.examples?.mistake ?? []).entries()) await step(`the grader calls bad example ${i + 1} a mistake`, () => graded(example(e), 'yes'))
    for (const s of [...(audit.causes ?? []), audit.fix ?? {}].flatMap(x => x.sources ?? [])) await step(`quote from ${s.url}`, async () => { const wrong = await checkQuote(s, dir); if (wrong) fail(wrong) })
    for (const hook of (audit.fix?.change?.hooks?.Stop ?? []).flatMap(g => g.hooks ?? [])) await step('the hook, tried on the examples', async () => {
      if (!hook.args) return 'not tried: write it with "command" and "args" to have it tried here'
      const reacts = e => tryStopHook(hook, example(e).steps.findLast(s => s.who === 'ai')?.text ?? '')
      if (!await reacts({ steps: saved.original })) fail('it lets the original mistake through')
      const good = await Promise.all((audit.examples?.fine ?? []).map(reacts)), bad = await Promise.all((audit.examples?.mistake ?? []).map(reacts))
      return `stops the original mistake, ${bad.filter(Boolean).length} of ${bad.length} bad examples and ${good.filter(Boolean).length} of ${good.length} good ones`
    })
    for (const hook of (audit.fix?.change?.hooks?.Stop ?? []).flatMap(g => g.hooks ?? []).filter(h => h.args)) await step('the hook, tried on real answers of this computer', async () => {
      const sent = []
      let count = 0
      await pool(realAnswers(), 8, async text => { count++; if (await tryStopHook(hook, text)) sent.push(text) })
      return `it would have sent back ${sent.length} of the last ${count}. ${sent.length ? 'Each one costs a second answer, so read whether these deserved it:' : ''}${sent.slice(0, 5).map(t => `\n        "${clip(t.replace(/\s+/g, ' '), 200)}"`).join('')}`
    })
    for (const m of audit.elsewhere ?? []) await step(`elsewhere "${m.name}"`, async () => {
      const c = momentCase(dir, saved, m)
      if (m.vary) return `${applyChange(c, m.vary).notes.join('; ')} (whether the mistake happens there shows in the run)`
      const got = await gradeRun({ steps: c.original, stop: 'answered' }, m.grade ?? audit.grade, c.before)
      if (got.mistake !== 'yes') fail(`what the AI really did there is graded "${got.mistake}": ${got.reason}`)
    })
    for (const g of audit.guards ?? []) await step(`guard "${g.name}"`, async () => {
      const c = momentCase(dir, saved, g), got = await gradeRun({ steps: c.original, stop: 'answered' }, g.grade ?? fail('has no "grade"'), c.before)
      if (got.mistake !== 'no') fail(`what the AI really did there is graded "${got.mistake}": ${got.reason}`)
    })
    if (problems.length) { process.exitCode = 1; return say(`\n${problems.length} to put right before replays count.`) }
    writeJson(path.join(dir, 'checked.json'), { grade: gradeId(audit.grade), moments: [...(audit.elsewhere ?? []), ...(audit.guards ?? [])].map(m => momentId(audit, m)), time: new Date().toISOString() })
    say('\nThe audit is sound. Next: run.')
  },

  async run() {
    const [name, what, only] = args, { dir, audit, saved } = open(name)
    needChecked(dir, audit, audit[what === 'guards' ? 'guards' : what === 'elsewhere' ? 'elsewhere' : ''])
    const tester = new Tester({ dir, blocked: [auditsDir()], stopAt: number('stop-at'), say })
    const arm = change => Object.keys(change ?? {}).length ? change : fail(`There is no change to test for "${what}" in audit.json.`)
    const done = () => say(`\nCost: about $${tester.dollars.toFixed(2)} of plan usage at API prices.`)

    if (what === 'old') {
      const { old } = await tester.compare({ saved, facts: audit.computer, arms: { old: {} }, grade: audit.grade, purpose: 'old', max: 10, open: t => t.old.bad >= 2 ? [] : ['old'] })
      say(old.bad ? `\nThe mistake comes back: ${times(old)} replays.` : `\nThe mistake did not come back in ${old.runs} replays, so it is rarer than ${percent(1 - 0.05 ** (1 / old.runs))}. A fix can't be proven here. Look at outages, chance, or an earlier step.`)
    } else if (what === 'causes') {
      const causes = (audit.causes ?? []).filter(c => !only || c.id === only)
      if (!causes.length) fail('No such cause in audit.json.')
      const arms = { old: {}, ...Object.fromEntries(causes.map(c => [c.id, arm(c.test)])) }
      const open = t => { const left = causes.filter(c => !judgeChange(t.old, t[c.id], 10).done).map(c => c.id); return left.length ? ['old', ...left] : [] }
      const tallies = await tester.compare({ saved, facts: audit.computer, arms, grade: audit.grade, purpose: 'causes', max: 10, open })
      say('')
      for (const c of causes) {
        const { p, shown } = causeShown(tallies.old, tallies[c.id])
        say(`${c.id}: ${times(tallies.old)} → ${times(tallies[c.id])}. ${{ yes: 'SUPPORTED: this change alone removes or clearly reduces the mistake', perhaps: 'PERHAPS: it looks like it, but there were too few replays to be sure', no: 'not shown' }[shown]} (chance of this by luck: ${percent(p)})`)
      }
    } else if (what === 'fix') {
      const max = number('max', 20), arms = { old: {}, new: arm(audit.fix?.change) }
      const tallies = await tester.compare({ saved, facts: audit.computer, arms, grade: audit.grade, purpose: 'fix', max, open: t => judgeChange(t.old, t.new, max).done ? [] : ['old', 'new'] })
      let result = judgeChange(tallies.old, tallies.new, max)
      const upTo = flags.max ? max : 20
      if (result.verdict === 'works' && tallies.new.runs < upTo) {
        say('\nIt looks good. More replays of the new setup alone, to see how rare the mistake is now:')
        const more = await tester.compare({ saved, facts: audit.computer, arms: { new: arms.new }, grade: audit.grade, purpose: 'confirm', max: upTo - tallies.new.runs, open: t => tallies.new.bad + tallies.new.unclear + t.new.bad + t.new.unclear > 2 ? [] : ['new'] })
        const all = { runs: tallies.new.runs + more.new.runs, bad: tallies.new.bad + more.new.bad, unclear: tallies.new.unclear + more.new.unclear }
        result = verdictOf(tallies.old, tallies.new, all, max)
        say(`New setup altogether: ${times(all)}`)
      }
      say(`\n${VERDICT[result.verdict]} (chance of this by luck: ${percent(result.p)})`)
    } else if (what === 'elsewhere') {
      if (!audit.elsewhere?.length) fail('There are no other moments in "elsewhere" in audit.json.')
      for (const m of audit.elsewhere) {
        say(`\n${m.name}`)
        const t = await tester.compare({ saved: momentCase(dir, saved, m), facts: m.computer ?? (m.chat || m.step ? [] : audit.computer), arms: { old: m.vary ?? {}, new: together(m.vary, arm(audit.fix?.change)) }, grade: m.grade ?? audit.grade, purpose: `elsewhere ${m.name}`, max: 10, open: t => judgeChange(t.old, t.new, 10).done ? [] : ['old', 'new'] })
        say(`Here: ${VERDICT[judgeChange(t.old, t.new, 10).verdict]}`)
      }
    } else if (what === 'guards') {
      if (!audit.guards?.length) fail('There are no guards in audit.json.')
      for (const g of audit.guards) {
        say(`\n${g.name}`)
        const t = await tester.compare({ saved: momentCase(dir, saved, g), facts: g.computer, arms: { old: {}, new: arm(audit.fix?.change) }, grade: g.grade, purpose: `guard ${g.name}`, max: 10, open: t => t.new.runs < 10 ? ['new'] : [] })
        const harm = harmOf(t.old, t.new)
        say(harm >= 2 ? 'POSSIBLE HARM: went wrong more often with the fix.' : harm >= 1 ? 'Went wrong once with the fix: that can be luck. Read that replay.' : `No harm seen. With the fix it goes wrong here ${bound(t.new)} of the time.`)
      }
    } else fail('Run what? old, causes, fix, elsewhere or guards.')
    done()
    writeReport(dir)
  },

  async recheck() {
    const names = args[0] ? [args[0]] : fs.existsSync(auditsDir()) ? fs.readdirSync(auditsDir()).filter(n => fs.existsSync(path.join(auditsDir(), n, 'checked.json'))) : []
    if (!names.length) fail('There are no checked audits yet.')
    for (const name of names) {
      const { dir, audit, saved } = open(name)
      say(`\n${audit.title}`)
      needChecked(dir, audit)
      const tester = new Tester({ dir, blocked: [auditsDir()], stopAt: number('stop-at'), say })
      const hooks = installedHooks(saved.chat, audit.fix?.change?.hooks), change = { current: true, ...(hooks.found && { hooks: hooks.found }) }
      say(`  ${applyChange(saved, change).notes.join('; ')}`)
      if (hooks.missing.length) say(`  The hook this audit tested is not in Claude Code's settings now: ${hooks.missing.join(', ')}`)
      const { today } = await tester.compare({ saved, facts: audit.computer, arms: { today: change }, grade: audit.grade, purpose: `recheck ${new Date().toISOString().slice(0, 10)}`, max: LOOK, open: () => [] })
      say(today.bad ? `STILL HAPPENS with today's setup: ${times(today)}.` : `Fine with today's setup: 0 of ${today.runs} (true rate ${bound(today)}).`)
      writeReport(dir)
    }
  },

  report() { say(`Written: ${writeReport(dirOf(args[0]))}`) },
}

try {
  if (!command || flags.help) say(HELP)
  else await (commands[command] ?? (() => fail(`Unknown command "${command}". Run without a command for the list.`)))()
} catch (e) {
  if (!(e instanceof UserError)) throw e
  console.error(e.message)
  process.exitCode = 1
}
