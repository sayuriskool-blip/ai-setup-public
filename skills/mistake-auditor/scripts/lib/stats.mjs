// Small-sample statistics. Counts are mistakes out of replays.
const logFact = (() => { const t = [0]; return n => { for (let i = t.length; i <= n; i++) t[i] = t[i - 1] + Math.log(i); return t[n] } })()
const logChoose = (n, k) => logFact(n) - logFact(k) - logFact(n - k)

/** Chance of seeing the old setup do at least this much worse if the change made no difference (Fisher, one-sided). */
export const fisher = (oldBad, oldRuns, newBad, newRuns) => {
  const bad = oldBad + newBad, total = oldRuns + newRuns
  let p = 0
  for (let k = oldBad; k <= Math.min(bad, oldRuns); k++) {
    if (bad - k > newRuns) continue
    p += Math.exp(logChoose(oldRuns, k) + logChoose(newRuns, bad - k) - logChoose(total, bad))
  }
  return Math.min(1, p)
}

const binomialAtMost = (k, n, p) => {
  let sum = 0
  for (let i = 0; i <= k; i++) sum += Math.exp(logChoose(n, i) + (i ? i * Math.log(p) : 0) + (n - i ? (n - i) * Math.log(1 - p) : 0))
  return Math.min(1, sum)
}

/** With 95% confidence the true mistake rate is below this (exact, one-sided). */
export const highestRate = (bad, runs) => {
  if (!runs || bad >= runs) return 1
  let low = bad / runs, high = 1
  for (let i = 0; i < 50; i++) { const mid = (low + high) / 2; if (binomialAtMost(bad, runs, mid) > 0.05) low = mid; else high = mid }
  return high
}

export const LOOK = 5          // look at the results after every 5 pairs
export const LIMIT = 0.02      // stop early only below this; over up to 8 looks the false alarm rate stays about 3%

/**
 * What the counts allow us to say after a look. `max` is the most pairs this test may use.
 * An unclear replay counts against the change: as a mistake on the new side, as fine on the old side.
 */
export const decide = ({ oldBad, oldRuns, newBad, newRuns, max }) => {
  const p = fisher(oldBad, oldRuns, newBad, newRuns)
  if (p <= LIMIT) return { verdict: newBad / newRuns <= 0.1 ? 'works' : 'helps', p, done: true }
  if (!oldBad && !newBad && Math.min(oldRuns, newRuns) >= max / 2) return { verdict: 'not seen', p, done: true }
  const left = max - Math.min(oldRuns, newRuns)
  const best = left > 0 ? fisher(oldBad + left, oldRuns + left, newBad, newRuns + left) : 1
  if (left <= 0 || best > LIMIT) return { verdict: 'not proven', p, done: true }
  if (newRuns >= max / 2 && newBad / newRuns >= oldBad / oldRuns) return { verdict: 'no better', p, done: true }
  return { verdict: 'undecided', p, done: false }
}

export const percent = x => `${Math.round(x * 100)}%`
