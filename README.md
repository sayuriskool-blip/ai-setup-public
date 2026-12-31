> This is an automatic public copy. Changes made here are overwritten. Links marked (private) open only for the owner.

# ai-setup

The master copy of the AI setup shared by all three computers. Private. Never put passwords or keys here.

- `shared.md`: notes every agent reads, on every computer
- `RULE-HISTORY.md`: why each shared rule is worded that way, deleted ones too. No chat loads it
- `computers/`: extra notes for one computer
- `skills/`: skills installed for Claude and Codex by `apply`. We wrote `match-computers` and `move-chat`. `ketchup`, `reframe`, `sharpen` and `unslop` come from pstack (github.com/backnotprop/pstack, commit 8b6f0a1, MIT); only `ketchup` was changed, in two sentences
- `t3-theme/`: T3 Code theme that shows quotes in replies in light gray
- `expected.json`: tools and skills every computer should have
- `reports/`: the last report of each computer, written by `report`
- `setup.py`: Python 3, nothing to install

`python setup.py apply` writes shared notes + this computer's notes to `~/.claude/CLAUDE.md` (Claude) and `~/.codex/AGENTS.md` (Codex), and where they exist also to `~/.claude_local/CLAUDE.md` (Claude with local models), `~/.gemini/GEMINI.md` (Google Antigravity) and, on Windows, `~/.codex_university/AGENTS.md` (second Codex account). It copies `skills/` to `~/.claude/skills`, `~/.agents/skills` (Codex) and, with Antigravity, `~/.gemini/config/skills`. It backs up what was there first, in `~/ai-setup-backups`. It stops if the notes or skills have changes that are not committed, or if this copy is not the same as GitHub's.

`python setup.py update` gets the newest version from GitHub and applies it. Every computer runs it every 5 minutes, without AI, so **a push to main is installed everywhere within minutes: push only what is approved.** It replaces changes made directly in the installed files (backup kept). After an hour of failures it adds a warning to the installed notes, so the next chat tells the owner; the next good update removes it.

`python setup.py timer` switches that on: a scheduled task "ai-setup update" on Windows, `~/Library/LaunchAgents/com.local.ai-setup-update.plist` on the Mac. Off: disable or delete that one.

New computer: clone this project to `~/Developer/ai-setup`, add its name in `setup.py` and `computers/`, then run `apply`, `timer` and `report`.

`python setup.py check` changes nothing. It lists the differences it finds from this master copy and exits with 1 if there is one.

`python setup.py report` saves this computer's versions and simple settings to `reports/`. It leaves out anything that looks private.

`python setup.py compare` reads the three reports and lists the differences between them. Differences that are fine go in `allowed_differences` in `expected.json`.

If the computer's name is not recognized, add `--computer snowball`, `sayuriducktop` or `macbook`.
