// Runs replays side by side, grades each one, and keeps every result in the audit's runs.jsonl.
import fs from 'node:fs'
import path from 'node:path'
import { usage } from './ask.mjs'
import { applyChange, idOf } from './change.mjs'
import { gradeRun } from './grade.mjs'
import { replay, worldId } from './replay.mjs'
import { LIMIT, LOOK, decide, fisher, highestRate, percent } from './stats.mjs'
import { planUsage } from './usage.mjs'
import { canonical, fail, jsonLines, pool, readJson, sha, writeJson } from './util.mjs'

const AT_ONCE = 4, FRESH_HOURS = 12
const LIMIT_HIT = /limit|quota|429|overloaded|529/i

export const loadRuns = dir => {
  const file = path.join(dir, 'runs.jsonl')
  return fs.existsSync(file) ? [...jsonLines(file)].map(l => l.row) : []
}
const keep = (dir, row) => fs.appendFileSync(path.join(dir, 'runs.jsonl'), JSON.stringify(row) + '\n')

/** What all replays of an audit cost so far, with the pretend computer and the grading, at API prices. */
export const spent = dir => { const file = path.join(dir, 'spent.json'); return fs.existsSync(file) ? readJson(file).dollars : 0 }

export const tally = runs => ({ runs: runs.length, bad: runs.filter(r => r.mistake === 'yes').length, unclear: runs.filter(r => r.mistake === 'unclear').length })
export const times = (t, what = '') => `${t.bad} of ${t.runs}${what}${t.unclear ? ` (${t.unclear} more unclear)` : ''}`

/** Pretend answers are shared by all replays of a case, so both sides get the same answer to the same call. */
const memoryOf = file => {
  const memory = fs.existsSync(file) ? readJson(file) : {}
  return { memory, save: () => writeJson(file, Object.fromEntries(Object.entries(memory).filter(([, v]) => typeof v === 'string'))) }
}

export class Tester {
  constructor({ dir, blocked, stopAt = 80, say = console.log }) {
    Object.assign(this, { dir, blocked, stopAt, say, replayed: 0, before: usage.dollars })
  }

  /** Replays, pretend answers and grading together, at API prices. */
  get dollars() { return this.replayed + usage.dollars - this.before }

  /** Adds what was used since the last time to the audit's total. */
  book() {
    const now = this.dollars
    if (now > (this.booked ?? 0)) writeJson(path.join(this.dir, 'spent.json'), { dollars: spent(this.dir) + now - (this.booked ?? 0) })
    this.booked = now
  }

  async budget() {
    const { session, week } = await planUsage()
    if (session === null && week === null && !this.warned) { this.warned = true; this.say('(Plan usage could not be read, so there is no automatic stop for it.)') }
    if (session >= this.stopAt || week >= 95) fail(`Stopped to spare your plan: ${session ?? '?'}% of this session and ${week ?? '?'}% of this week are used. Finished replays are kept; run the same command again later to go on.`)
  }

  /** One graded replay. A replay with a technical fault says nothing about the setup and is done again. */
  async one({ saved, arm, change, grade, labels, memory, facts }) {
    for (let attempt = 1; ; attempt++) {
      const run = await replay({ saved, change, memory, blocked: this.blocked, facts })
      this.replayed += run.dollars ?? 0
      if (run.stop === 'error' && LIMIT_HIT.test(run.error)) fail(`The plan's limit was reached: ${run.error}\nFinished replays are kept; run the same command again later to go on.`)
      if (run.stop !== 'error' && !run.gaps) {
        const verdict = await gradeRun(run, grade, change.message ?? saved.before)
        const { sent, ...rest } = run
        return this.record({ ...labels, arm, change: idOf(change), ...rest, ...verdict })
      }
      if (attempt === 3) fail(`A replay failed three times: ${run.error ?? 'the pretend computer gave no answer'}`)
    }
  }

  record(row) {
    keep(this.dir, row)
    this.say(`  ${row.arm.padEnd(12)} ${({ yes: 'MISTAKE', no: 'fine', unclear: 'unclear' })[row.mistake].padEnd(8)} ${row.reason ?? ''}`)
    return row
  }

  /**
   * Replays every arm `LOOK` times, looks at the numbers, and goes on with the arms that `open(tallies)` still names,
   * up to `max` replays each.
   * An interrupted test of the very same setup goes on where it stopped. When only the grading has changed since, all
   * its replays are graded again instead of repeated.
   */
  async compare(test) {
    try { return await this.test(test) } finally { this.book() }
  }

  async test({ saved, facts = [], arms, grade, purpose, max, open }) {
    const short = value => sha(canonical(value)).slice(0, 12)
    const world = worldId(saved, facts), test = short([world, purpose, Object.entries(arms).map(([a, change]) => [a, idOf(change), change.current && applyChange(saved, change).request])])
    const labels = { purpose, test, batch: short([test, grade]), setting: short([world, grade]), max }
    const fresh = loadRuns(this.dir).filter(r => r.test === test && new Date(r.time).getTime() > Date.now() - FRESH_HOURS * 3600 * 1000)
    const rows = Object.fromEntries(Object.keys(arms).map(a => [a, fresh.filter(r => r.batch === labels.batch && r.arm === a)]))
    const mine = Object.values(rows).flat(), earlier = mine.length, last = fresh.findLast(r => r.batch !== labels.batch)?.batch
    // Regrading that was cut off goes on too; a replay keeps its time when it is graded again.
    const others = earlier && !mine.some(r => r.regraded) ? [] : fresh.filter(r => r.batch === last && !mine.some(m => m.arm === r.arm && m.time === r.time))
    if (earlier) this.say(`(going on after ${earlier} replays from the last ${FRESH_HOURS} hours)`)
    if (others.length) {
      this.say(`(the grading has changed: ${others.length} replays from the last ${FRESH_HOURS} hours are graded again)`)
      await pool(others, AT_ONCE, async r => { rows[r.arm].push(this.record({ ...r, ...labels, dollars: 0, regraded: true, quote: undefined, ...await gradeRun(r, grade, arms[r.arm].message ?? saved.before) })) })
    }
    const shared = memoryOf(path.join(this.dir, `pretend-${world.slice(0, 8)}.json`))
    const tallies = () => Object.fromEntries(Object.entries(rows).map(([a, r]) => [a, tally(r)]))
    let names = Object.keys(arms)
    for (let goal = LOOK; ; goal += LOOK) {
      const todo = names.flatMap(arm => Array.from({ length: Math.max(0, Math.min(goal, max) - rows[arm].length) }, () => ({ arm, change: arms[arm] })))
      if (todo.length) {
        await this.budget()
        // Shuffled, so a slow or odd hour hits all sides alike. One of each arm goes first: it fills the prompt cache.
        const mixed = todo.map(t => [Math.random(), t]).sort((a, b) => a[0] - b[0]).map(([, t]) => t)
        const first = Object.keys(arms).map(a => mixed.findIndex(t => t.arm === a)).filter(i => i >= 0).sort((a, b) => b - a).flatMap(i => mixed.splice(i, 1))
        const work = async t => { rows[t.arm].push(await this.one({ ...t, saved, facts, grade, labels, memory: shared.memory })); shared.save() }
        await pool(first, AT_ONCE, work)
        await pool(mixed, AT_ONCE, work)
      }
      const now = tallies()
      this.say(`So far: ${Object.entries(now).map(([a, t]) => `${a} ${t.bad} mistakes in ${t.runs}${t.unclear ? ` (${t.unclear} unclear)` : ''}`).join(', ')}`)
      names = open(now)
      if (goal >= max || !names.length) return now
    }
  }
}

/** An unclear replay counts against the change: as fine for the old setup, as a mistake for the new one. */
export const judgeChange = (before, after, max) => decide({ oldBad: before.bad, oldRuns: before.runs, newBad: after.bad + after.unclear, newRuns: after.runs, max })

/**
 * The verdict on a fix. The side by side comparison decides; `all` (with the extra replays of the new setup alone) can only
 * lower it, so a lucky first round doesn't stand.
 */
export const verdictOf = (before, after, all, max) => {
  const result = judgeChange(before, after, max), rate = (all.bad + all.unclear) / all.runs
  if (before.runs !== after.runs) return { ...result, verdict: 'undecided', done: false }
  if (result.verdict !== 'works' || rate <= 0.1) return result
  const p = fisher(before.bad, before.runs, all.bad + all.unclear, all.runs)
  return { ...result, p, verdict: p <= LIMIT ? 'helps' : 'not proven' }
}

/** What a test of one suspected cause shows. */
export const causeShown = (old, without) => {
  const p = fisher(old.bad, old.runs, without.bad + without.unclear, without.runs)
  return { p, shown: p <= LIMIT ? 'yes' : p <= 0.1 ? 'perhaps' : 'no' }
}

/** How many more replays went wrong with the fix than the old setup would lead to expect. Unclear ones count against the fix, as everywhere. */
export const harmOf = (old, after) => after.bad + after.unclear - old.bad / old.runs * after.runs

export const bound = t => t.runs ? `at most ${percent(highestRate(t.bad + t.unclear, t.runs))}` : 'unknown'
