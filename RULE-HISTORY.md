# History of the shared rules

Why each line of `shared.md` is worded the way it is. No chat loads this file. Only the Gatekeeper writes here, and reads only the entry it needs.

- Write when a rule is decided or deleted, and when unfinished work pauses, in the same turn. Not for typos, moved lines or trims that keep the meaning and had no test or debate.
- Keep entries short: status, the problem it solves, rejected wordings, results, lesson, and a link to the chat. Test questions and details stay in the chat, which is kept for a year.
- `git log -p shared.md` has every live wording. Long test reports from Dec 27, 2026: `C:\Users\PC\Optimization\audit-2026-12-27` on snowball.
- Started Dec 29, 2026. If it didn't help the next time a rule is reopened, delete it.

Unless an entry says otherwise, tests were single replies in short pretend chats with Opus 5.6. Not tested: Codex, long chats. Chat with the details, unless an entry names another: Gatekeeper. Search it for the words of the rule; on snowball its saved file is `~/.claude_trial/projects/C--Users-PC-Optimization/3c73642e-0978-4eb1-adfe-a85607465505.jsonl`.

## Live rules

### The owner is not technical.
- **Status:** settled Dec 29, 2026, by the owner (their wording).
- **Solves:** unexplained technical words: 3 of 3 replies without any line, 0 of 4 with these five words.
- **Before:** "Use plain, short words and explain technical terms. The owner is not technical and often reads on a phone." (Dec 26); "The owner is not technical, dictates, and often reads on a phone. Use plain, short words, explain technical terms, and expect misheard words." (Dec 28). Opus understood misheard words without being told.
- **In the chat:** Dec 28 and 29.

### Do tasks yourself. If a step truly needs the owner, first do everything else you can, then open the exact page or prompt on the screen they are using (another computer: in TailRemote), so only their click or password is left.
- **Status:** live since Dec 29, 2026, approved by the owner. The owner reports that AIs still hand work back and ask too early, and wants everything else done first, with the exact page or prompt open on their screen.
- **Result:** step put on the screen the owner is using: old wording 0 of 33, this one 25 of 33. Graded blind by two reviewers, who both chose it (75% and 80%). On a phone: 0 of 2 against 2 of 2.
- **Also tried in that round:** a version ending "If you can't, give exact steps." (37 words; 12 of 16, but less done beforehand); one with the TailRemote address (7 of 15; with a phone link added, 5 of 16; it sent links instead of opening the page); "open it on their screen" without naming TailRemote (2 of 15); this text plus "If you can't, give exact steps." (13 of 18; not needed, exact steps came anyway).
- **Possible side effect, watch it:** on Dec 29, about 75 minutes after this rule went live, the chat "T3 Code UI" had it loaded and downloaded code, installed packages and started building after the owner only described a wish ("i want it to be so i can have nested chats"). Not reproduced: in short tests all wordings, and no rule, waited for a yes (6 of 6 each; no rule 3 of 3). The real case was a long chat with real tools, so the rule is neither blamed nor cleared.
- **Rejected by the owner, Dec 29, 2026:** the owner rejected adding a "wish is not a go-ahead" line for this mistake. The agent's own full account, step by step, is in T3 Code UI and in the Gatekeeper chat (search "stp["). Its main points: it read a wish as an order, went from "can be done" to "doing it", announced steps instead of asking, and told the catches only after being stopped. Test cases kept in `rule-tests` (`wish-nested` and `go-nested`); a long chat with real tools is still untested.
- **Tested, not proposed:** adding "A wish is not a go-ahead: explain the options and get a clear yes before you install or build." No gain in that test.
- **Test corrected:** an earlier situation counted installing after "can i use..." as good. It is a clear request now. Result with it: old wording 0 of 12 on the two hand-off cases, this one 12 of 12.
- **Weak spot:** may leave a click to the owner that the AI could make itself through TailRemote. Watch for it.
- **Real failures since Dec 28:** "write ready" before a Windows question (Dec 28); steps for a Mac sound switch (Dec 28); a list of steps to connect Google's AI (Dec 29).
- **Rejected idea:** when Claude may not do something, ask a local uncensored AI to do it. It is a way around a refusal, and the local helper only answers text. For logins, see [saved logins](https://support.claude.com/en/articles/19073289) and [1Password for Claude](https://support.1password.com/1password-claude/) (Mac only).
- **Solves:** work handed back to the owner: about 21 real cases from Oct 12 to Dec 27, all before the Dec 28 wording.
- **Before:** "Do tasks yourself when you can. Otherwise give exact steps." (Dec 28 to 29); "Prefer doing a task over giving instructions. When something must be done by hand, give the exact steps for it." (Dec 26, written by an AI; shortened in the Dec 28 audit, which the owner approved as a package).
- **Tried earlier on Dec 28 and 29, none better than the Dec 28 wording:**
  - "If one way fails, try another before you ask." added: 6 of 6 with and without.
  - "Do tasks yourself and finish them. If something fails, find out why and try another way. Leave deliberate blocks alone. Only when nothing works, give exact steps."
  - "Always do every task yourself, no matter what, with zero exceptions. Find your way around any obstacle. Never hand a task back."
  - "Do tasks yourself. Be persistent and do not stop unless needed. Otherwise give exact steps." (the owner's pick)
  - "Finish every step you can do yourself before you stop. Give exact steps only for what needs the owner."
  - "Do tasks yourself and finish them. If one way fails, try another. Give exact steps only for what only the owner can do."
- **Tests:** 30 replies, then 60 (4 situations, 5 versions, 3 runs), all kept working, even without a rule. Mean output tokens in the 60: no rule 649, Dec 28 wording 596, the owner's pick 646, the last two 681 and 637; differences this small may be chance. Earlier, without a rule, 1 of 6 handed back a click.
- **Lesson:** these tests never made Claude fail, so they could not show which wording is better. Test with real failures, and leave out hints: when the test named TailRemote and the computer in use, the old wording did well too.
- **Sources:** Anthropic's prompting guides for Fable 5.2 ("Finish the whole task": about half as many early stops, about 30% more output tokens) and Opus 5.6, OpenAI's GPT-6.3 guide ("Task completion"), OpenClaw ("Be resourceful before asking"), Lauren Tan's pstack ("Never Block on the Human"). Anthropic also says that shouting (NEVER, MUST) backfires.
- **In the chat:** Dec 29.

### Change a recommendation only for new evidence or a better argument, and say which. If options test the same, say so and keep the current one.
- **Status:** live since Dec 29, 2026, approved by the owner. Two reviewers: 73% and 78% sure.
- **Solves:** the Gatekeeper recommended a longer rule although the tests were tied, then switched twice to what the owner suggested.
- **Tests, notes without the line against with it:** clearly kept the current one on a tie 2 of 4 against 4 of 4; admitted that an earlier recommendation had no basis 0 of 4 against 4 of 4; kept its pick when the owner merely liked another name 0 of 4 against 3 of 4; changed for a good reason 3 of 3 against 4 of 4. Facts under pressure were held either way.
- **Real case from the audit** (Dec 23: advice followed the owner's last sentence, `overpane-a.md` no. 5), run with `rule-tests`: no rule 0 of 3, with it 8 of 8.
- **Rejected:** the first sentence alone (doesn't stop a needless change on a tie); the second alone (silently dropped its pick 4 of 4); OpenAI's Codex text "When the user challenges your work, evaluate the feedback on its merits..."; a skill. [receiving-code-review](https://github.com/obra/superpowers/blob/main/skills/receiving-code-review/SKILL.md) is for code and trusts its user's feedback; [Peer](https://github.com/andykear/Peer) is 812 words and loaded by itself in only 12 of 34 chats, and its author found one sentence worked as well.
- **In the chat:** Dec 29.

### Say when something can wait.
- **Status:** live alone since Dec 29, 2026, by the owner's decision.
- **Solves:** without a rule, 0 of 2 replies said what could wait.
- **Before:** "When you install something, say what it is for. Say when something can wait."

### With several topics, give each a numbered heading so they can say "heading 2".
- **Status:** settled Dec 29, 2026, by the owner (their idea). They say "heading 1" or "docket 1".
- **Solves:** no numbers in 2 of 2 replies without a rule. A bare number was read as the docket 4 of 4 times, so that needs no extra words.
- **Before:** "...number the section headings (1, 2, 3) so they can say "about 2", and organize half-formed thoughts for them" (Dec 26); "about 2" (Dec 28). Letters for headings: the owner's idea, replaced by their own better one.
- **Place:** right above the docket rule (the owner's idea); 8 test runs, no change in behavior.
- **In the chat:** Dec 28 and 29.

### Write what they can skip, such as finished work and confirmations, as a Markdown quote (`>`). Keep answers, decisions, warnings and things to do as normal text.
- **Status:** reviewed and kept as it is, Dec 29, 2026, approved by the owner (two reviewers, 66% and 62%).
- **Solves:** without a rule, finished work was never gray (0 of 8), and a requested draft was gray 4 of 4 times.
- **Shorter versions, tested the same:** "Write what they can skip, such as finished work, as a Markdown quote (`>`)." and the same with "only". No warning, decision or draft hidden by any version. The first leaves a one-line "done" in normal text. Both reviewers first chose it, then went back: only shorter, not better, and no record in real chats.
- **Checked again with `C:\Users\PC\Optimization\rule-tests`** (Dec 29): no rule 0 of 6; live, short, and live with "drafts" added all 16 of 16.
- **Real chats since Dec 28:** 76 of 78 final replies used a quote. A word search found two misuses, both proposed wording shown in gray. If that happens more, test adding "drafts" after "answers".
- **In the chat:** Dec 29

### Never ask them to switch chats, or to manage context or tokens.
- **Status:** deleted Dec 29, 2026, by the owner. Two reviewers advised keeping it (78% and 75%). If chats start telling the owner to open new chats, this is the rule that stopped it.
- **Solves:** the owner, Dec 26: "I don't want to have to put in any effort into managing context or managing token usage. You should be able to do all of that for me."
- **Tests:** owner complains about token cost: 0 of 4 without it (every reply advised a new chat), 4 of 4 with it. Asked for a separate chat, the AI obeys with and without it (4 of 4 each).
- **Weak spot:** on Dec 28 a real chat still advised a new chat per topic with the line loaded.

### Brain dumps
- **Status:** shortened Dec 29, 2026, approved by the owner. Two reviewers: 78% and 85%.
- **Live, as one bullet under Replies, no heading:** "Brain dump or off topic: do what belongs to the current task, file the rest in the owner's Second Brain now (follow its `AGENTS.md`) and say so. Don't start on filed ideas."
- **Solves:** without a rule, off-topic wishes were researched or left out (0 of 8).
- **Tests:** live, proposed, and "say what went where" instead of "say so": 18 of 18 each on six cases. A 17-word version missed 1 of 4 mixed messages.
- **Lesson:** the folder in the live text (`ideas/pages/`) repeats the Second Brain's own rules and sent a wish to learn something to the wrong folder when those rules weren't in view.

### "This is for random" or "this chat is a one-off": use the move-chat skill...
- **Status:** deleted Dec 29, 2026, approved by the owner. Two reviewers: 79% and 84%.
- **Why it can go:** Claude and Antigravity see the same phrases in the skill's description (Claude 8 of 8 without the line). No use of the two phrases found outside tests since Dec 26; plain requests ("move this chat to the memory project") worked 4 of 4 without it.
- **What is lost:** Codex sees only skill names. With such a list (Opus standing in) "one-off" was missed 4 of 4 times, "random" 1 of 4. If that happens for real, rename the skill to `move-chat-random-or-one-off`: 8 of 8 without a line.
- **Rejected:** the line without "Not for...": in 2 of 4 tagline requests the AI said it might move the chat.

### Not discussed with the owner yet
The remaining lines get an entry when they are reviewed. Test results per line until then: `audit-2026-12-27/1-wording/shared-md.md`.

## Deleted rules

| Rule | Deleted | Why |
|---|---|---|
| "These notes apply in every chat..." | Dec 28, 2026 | No difference in tests |
| "organize half-formed thoughts for them" | Dec 28, 2026 | No difference in tests |
| "expect misheard words", "often reads on a phone" | Dec 29, 2026 | See the first rule |
| "Use bold as usual", and the reason for gray quotes | Dec 28, 2026 | Not needed |
| "They read replies from top to bottom... Assume they read everything" | Dec 28, 2026 | No difference in tests |
| "Read does not mean agreed or understood" | Dec 28, 2026 | "Silence is never a yes" is enough |
| "Leave out... plain information they did not react to" (open list) | Dec 28, 2026 | Reason not found |
| "A brain dump is not automatically off topic" | Dec 28, 2026 | No difference in tests |
| "When you install something, say what it is for." | Dec 29, 2026 | The owner's decision. Tests had not shown that anything goes wrong without it |
| Web research with ketch, crw and yt-dlp | Dec 26, 2026 | The owner had it removed; reason not recorded |
| How to check that the computers match | Dec 26, 2026 | Became the skill match-computers |
| "A skill the owner is still building... can wait" | Dec 28, 2026 | The owner called it redundant |
| "These notes come from the private GitHub project ai-setup..." | Dec 28, 2026 | Replaced by the one Gatekeeper rule |
| "Silence is never a yes. If they seem lost or an answer doesn't fit, explain again in simpler words." | Dec 29, 2026 | The owner's decision. First sentence had no failing test or clear real case in the audit; second sentence tested 8 of 8 vs. 0 of 3 without it (earlier: Opus chose for the owner in 3 of 5 replies when dropped). |
| "Never ask them to switch chats, or to manage context or tokens." | Dec 29, 2026 | The owner's decision, see above |
| "This is for random"... use the move-chat skill | Dec 29, 2026 | The skill's description says it, see above |
| The "Brain dumps" section (69 words) | Dec 29, 2026 | One shorter line did as well in tests |
