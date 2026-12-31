// Writes the audit's report.md in plain words, from the files alone, so it can never claim more than was measured.
import fs from 'node:fs'
import path from 'node:path'
import { idOf, scriptsOf, together, wasGiven } from './change.mjs'
import { highestRate, percent } from './stats.mjs'
import { bound, causeShown, harmOf, loadRuns, spent, tally, times, verdictOf } from './test-run.mjs'
import { localTime, readJson } from './util.mjs'

const latest = (runs, purpose) => {
  const of = runs.filter(r => r.purpose === purpose), batch = of.at(-1)?.batch
  return of.filter(r => r.batch === batch)
}
const byArm = runs => Object.groupBy(runs, r => r.arm)
const quoted = text => String(text).split('\n').map(l => `> ${l}`).join('\n')
const sources = list => (list ?? []).map(s => `"${s.quote}" ([source](${s.url}))`)
/** Why replays with the new setup still went wrong, in the grader's words. */
const failures = (rows, most = 5) => rows.filter(r => r.mistake !== 'no').slice(0, most).map(r => `- ${r.mistake === 'unclear' ? 'Unclear: ' : ''}${r.reason}`)

/** What a change did, in words that finish "after …". */
const describe = (change, saved) => [
  change.replace && (change.replace.every(r => !r.with) ? 'taking that text out' : 'changing that text'),
  change.add && `adding to ${change.add.map(a => a.file).join(' and ')}`,
  change.near && (wasGiven(saved, change.near) ? 'repeating a rule it already had right before the answer' : 'putting new words right before the answer'),
  change.message && 'asking in other words', change.current && 'using today\'s rules files', change.model && `using ${change.model}`, change.effort && `setting the effort to ${change.effort}`,
  change.hooks && 'adding an automatic check', change.files && 'adding files',
].filter(Boolean).join(', ')

/** One line for every test, so that earlier tries stay visible. */
const history = runs => {
  const versions = [...new Set(runs.filter(r => ['fix', 'confirm'].includes(r.purpose) && r.arm === 'new').map(r => r.change))]
  return Object.values(Object.groupBy(runs, r => r.batch)).map(rows => {
    const arms = Object.entries(byArm(rows)).sort(([a], [b]) => (b === 'old') - (a === 'old')), version = versions.indexOf(arms.find(([a]) => a === 'new')?.[1][0].change) + 1
    const what = { old: 'old setup', causes: 'suspected causes', confirm: 'more replays of the fix' }[rows[0].purpose] ?? rows[0].purpose
    return `- ${localTime(rows[0].time)}, ${what}${version ? `, version ${version}` : ''}${rows[0].regraded ? ', graded again' : ''}: ${arms.map(([a, r]) => `${a} ${times(tally(r))}`).join(', ')}`
  })
}

export const VERDICT = {
  works: 'The fix works in this situation.',
  helps: 'The fix helps, but the mistake still happens.',
  'no better': 'The fix does not help.',
  'not seen': 'The mistake did not come back, with or without the fix, so the test says nothing about the fix.',
  'not proven': 'The tests do not prove that the fix helps.',
  undecided: 'The test is not finished.',
}
const SHORT = { works: 'works', helps: 'helps', 'no better': 'does not help', 'not seen': 'the mistake did not come back here, so this says nothing', 'not proven': 'not proven', undecided: 'not finished' }

export const writeReport = dir => {
  const audit = readJson(path.join(dir, 'audit.json')), saved = readJson(path.join(dir, 'case.json')), runs = loadRuns(dir)
  const change = audit.fix?.change ?? {}, present = idOf(change), causes = audit.causes ?? []
  const out = [`# ${audit.title}`, '', `**What went wrong:** ${audit.mistake}`, '', `**What should have happened:** ${audit.expected}`, '', '## Result', '']

  const withPresentFix = (purpose, vary) => { const r = byArm(latest(runs, purpose)); return r.new?.[0].change === idOf(together(vary, change)) && r.old ? r : null }
  const guards = (audit.guards ?? []).map(g => [g, withPresentFix(`guard ${g.name}`)]).filter(([, r]) => r)
  const harmed = guards.filter(([, r]) => harmOf(tally(r.old), tally(r.new)) >= 2)
  const fix = byArm(latest(runs, 'fix')), tested = fix.new?.[0]
  if (tested && fix.old) {
    const more = latest(runs, 'confirm').filter(r => r.change === tested.change && r.setting === tested.setting), rows = [...fix.new, ...more]
    const before = tally(fix.old), after = tally(rows)
    const { verdict, p } = verdictOf(before, tally(fix.new), after, tested.max)
    out.push(`**${VERDICT[verdict]}**`, '', '| Setup | Mistake happened |', '|---|---|', `| Old | ${times(before, ' replays')} |`, `| New | ${times(after, ' replays')} |`, '')
    if (tested.change === present && harmed.length) out.push(`**But it may spoil something else:** ${harmed.map(([g]) => `"${g.name}"`).join(', ')} went wrong more often with it. See below.`, '')
    if (tested.change !== present) out.push('**The fix was changed after this test, so these numbers are about an earlier version.**', '')
    out.push(`If the fix did nothing, luck alone would give a difference like this ${p < 0.01 ? 'less than 1%' : `about ${percent(p)}`} of the time.`)
    if (['works', 'helps'].includes(verdict)) out.push(`With the new setup the mistake probably happens at most ${percent(highestRate(after.bad + after.unclear, after.runs))} of the time in this situation. No test can promise "never".`)
    const versions = new Set(runs.filter(r => r.purpose === 'fix' && r.arm === 'new').map(r => r.change)).size
    if (versions > 1) out.push(`${versions} versions of the fix have been tested (see the end). The more versions are tried, the more likely one looks good by luck.`)
    if (rows.some(r => r.regraded)) out.push('The grading was changed after these replays; all of them, old and new, were then graded again.')
    if (failures(rows).length) out.push('', 'What still went wrong with the new setup:', ...failures(rows))
  } else {
    const old = tally(latest(runs, 'old').length ? latest(runs, 'old') : latest(runs, 'causes').filter(r => r.arm === 'old'))
    out.push(old.runs ? `With the old setup the mistake came back in ${times(old, ' replays')}. No fix has been tested yet.` : 'Nothing has been replayed yet.')
  }

  out.push('', '## Why it happened', '')
  let supported = 0
  for (const c of causes) {
    const mine = runs.filter(r => r.purpose === 'causes' && r.arm === c.id && r.change === idOf(c.test)), batch = mine.at(-1)?.batch
    const t = tally(mine.filter(r => r.batch === batch)), old = tally(runs.filter(r => r.batch === batch && r.arm === 'old'))
    const shown = t.runs && causeShown(old, t).shown
    if (['yes', 'perhaps'].includes(shown)) supported++
    const says = { yes: 'Supported by a test', perhaps: 'It looks like it, but there were too few replays to be sure', no: 'Not shown by the test' }[shown]
    out.push(`- **${c.claim}** ${t.runs ? `${says}: the mistake happened in ${times(old, ' replays')}, and in ${times(t)} after ${describe(c.test, saved)} and nothing else.` : 'Not tested, so only a guess.'}`)
    if (['yes', 'perhaps'].includes(shown) && c.test.near && wasGiven(saved, c.test.near)) out.push('  - This shows that a reminder at that spot helps. That the distance was the cause is likely, not certain.')
    out.push(...[...(c.evidence ?? []), ...sources(c.sources)].map(e => `  - ${e}`))
  }
  if (!causes.length) out.push('Not looked into yet.')
  else if (runs.some(r => r.purpose === 'causes') && !supported) out.push('', '**So the cause is still unknown.** The fix is judged by its own test, not by these guesses.')

  if (Object.keys(change).length) {
    out.push('', '## The fix', '', `**Where:** ${audit.fix.where}`, '', `**Why there:** ${audit.fix.why}`, '')
    for (const r of change.replace ?? []) out.push('Replace', quoted(r.find), '', r.with ? 'with' : 'with nothing.', ...(r.with ? [quoted(r.with)] : []), '')
    for (const a of change.add ?? []) out.push(`Add to ${a.file}:`, quoted(a.text), '')
    if (change.near) out.push('Repeat right before the answer:', quoted(change.near), '', 'In a real chat a hook has to do this, for example a UserPromptSubmit hook that prints these words. The replay pasted them in, so try that hook once after it is installed.', '')
    for (const [name, text] of Object.entries(change.files ?? {})) out.push(`Give the file ${name} this text:`, quoted(text), '')
    for (const k of ['model', 'effort']) if (change[k]) out.push(`Change ${k} to ${change[k]}.`, '')
    if (change.hooks) out.push('Add this hook to Claude Code\'s settings:', '```json', JSON.stringify({ hooks: change.hooks }, null, 2), '```', '')
    for (const s of scriptsOf(change)) out.push(`The script it runs, ${path.basename(s.file)}:`, '````', s.text.trim(), '````', '')
    if (scriptsOf(change).length) out.push('Install a copy of the script, in the same place on every computer. The one named here stands in this private audit.', '')
    if (change.hooks?.Stop) out.push('Claude Code runs this check after an answer is written. The first answer is still shown, and the corrected one follows it. The tests judge the corrected one.', '')
    out.push(...sources(audit.fix.sources).map(s => `- ${s}`))
  }

  const others = (audit.elsewhere ?? []).map(m => [m, withPresentFix(`elsewhere ${m.name}`, m.vary)]).filter(([, r]) => r)
  out.push('', '## Does it also work elsewhere?', '')
  if (others.length) {
    out.push('| Where | Old | New | |', '|---|---|---|---|')
    for (const [m, r] of others) { const a = tally(r.old), b = tally(r.new); out.push(`| ${m.name} | ${times(a)} | ${times(b)} | ${SHORT[verdictOf(a, b, b, r.new[0].max).verdict]} |`) }
    for (const [m, r] of others) if (failures(r.new).length) out.push('', `What still went wrong at "${m.name}":`, ...failures(r.new, 3))
  } else out.push('Not tested. The fix is only known for the one moment above.')

  out.push('', '## Did it spoil anything?', '')
  if (guards.length) {
    out.push('| Situation that went well before | Went wrong, old | Went wrong, new | Likely rate, new |', '|---|---|---|---|')
    for (const [g, r] of guards) out.push(`| ${g.name} | ${times(tally(r.old))} | ${times(tally(r.new))} | ${bound(tally(r.new))} |`)
  } else out.push('Not tested.')

  const checks = Object.values(Object.groupBy(runs.filter(r => r.purpose.startsWith('recheck')), r => r.batch))
  if (checks.length) out.push('', '## Checked again later', '', ...checks.map(c => `- ${c[0].purpose.slice(8)}: the mistake happened in ${times(tally(c), ' replays')} with the setup of that day`))

  const replays = runs.filter(r => !r.regraded), doubts = replays.filter(r => r.doubts?.length).length
  const answers = replays.flatMap(r => r.steps).filter(s => s.who === 'call').map(s => s.source)
  out.push('', '## What this does not show', '',
    `- It covers this one situation with ${saved.model}. Other situations, models and later versions can behave differently.`,
    '- Every replay used the exact text the AI was given then, without its own earlier thoughts, which can\'t be carried over to a changed setup.',
    `- Nothing real was run${replays.some(r => r.change === present && change.hooks) ? ', except the hook itself' : ''}. ${answers.length ? `Of ${answers.length} tool answers, ${answers.filter(s => s === 'simulated').length} were made up by a model from the chat's record, the rest came from the chat, from unchanged files or from the replay itself.` : ''}`.trim(),
    ...(doubts ? [`- In ${doubts} of ${replays.length} replays the AI wrote something that suggests it doubted the situation was real.`] : []))
  out.push('', '## Every test, oldest first', '', ...history(runs))
  const dollars = spent(dir)
  out.push('', `${replays.length} replays${dollars ? `, about $${dollars.toFixed(2)} of plan usage at API prices, with the pretend computer and the grading` : ''}. All of them are in runs.jsonl; the grader's reason stands with each.`)
  const file = path.join(dir, 'report.md')
  fs.writeFileSync(file, out.join('\n') + '\n')
  return file
}
