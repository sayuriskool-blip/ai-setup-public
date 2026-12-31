---
name: match-computers
description: Check that the owner's three computers have the same AI setup. Use only when the owner asks whether their computers match or are in sync, or after they ask you to install something on all of them.
---

1. On each computer you can reach (T3 Code can run work on linked computers), in `~/Developer/ai-setup`: `git pull`, then `python setup.py report` (`python3` on the Mac).
2. On one: `python setup.py compare`.
3. Tell the owner what differs, whether it matters and which computers you couldn't reach. Fix only after they agree, then repeat 1 and 2.

In `expected.json`, `tools` and `skills` list what every computer must have: add what was newly installed on all of them. Differences that are fine go in `allowed_differences`.
