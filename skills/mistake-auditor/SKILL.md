---
name: mistake-auditor
description: "Audit a mistake an AI made in a Claude Code or Codex chat: find out why, fix the setup, and prove with replays of the real chat that the mistake stops. Use only when the owner types /mistake-auditor."
disable-model-invocation: true
---

# Mistake auditor

Find out why an AI made a mistake, change the setup, and prove the change works. The proof is a replay: the real chat is put back exactly as it was at that moment, and the same model answers again, several times with the old setup and with the new one. In a replay the AI has no real tools. A pretend computer answers its tool calls.

Tool: `node "<this folder>/scripts/audit.mjs"`. Without a command it lists all commands. It needs Node 22 or newer and a signed-in `claude`, also for Codex chats.

You do the thinking, the tool does the measuring. Never call a cause or a fix proven that the tool didn't prove.

## 1. Find the moment
`find <words>`, then `show <chat> --step <n>`. Pick the step where it first went wrong, which is often earlier than where the owner noticed. If their description fits several moments, show them the candidates and ask. For a mistake that came again and again, take the first moment where the AI could already have done better.

`new <name> --chat <chat> --step <n>` saves it. The replay starts right before that step, so nothing the AI did earlier can change. It works from the chat file, so do it on the computer that holds the chat.

## 2. Say what counts as the mistake
Fill in `audit.json` (format: [references/audit-file.md](references/audit-file.md)):
- **What went wrong and what should have happened.** Judge the AI by what it could know at that moment.
- **How a replay is graded, with examples.** Describe the mistake so that a stranger could judge an answer they have never seen. Don't name your fix in it.
- **`computer`:** what the AI would have found if it had looked. Without it each replay makes up its own facts, and the comparison is about those.

## 3. Find the cause
1. `facts <name> --rule "<exact words>"`, once for every rule that should have prevented it. It shows what the AI was really given, where it stood, and outages of that day. Ask it also for the mistake's own words: they may already stand in the AI's earlier answers, which it tends to repeat. The AI's own explanation of its mistake is a hint, not evidence.
2. `sources <name>` lists the known causes, their signs and how to test each.
3. Write down the two or three causes that fit the facts, each with its evidence and a test that changes only that one thing.
4. `sources <name> <cause>` for each: today's official guidance and new papers. Base your fix on what they say now, not on memory, and copy the sentence you rely on into `sources`.

## 4. Test the causes
1. `check <name>`: tests the audit itself. Fix whatever it calls WRONG. If the grader gets an example wrong, change the grading words, not the example. Once replays have run, change the grading only where it judged wrongly, never to get another result.
2. `run <name> causes`: replays the old setup next to each test. A supported cause is one where changing that one thing clearly reduces the mistake. If none is, try the next causes on the list once. Still none? Say that the cause is unknown, and go for an automatic check or the closest rule: a fix is proven by its own test, not by its cause.

If the mistake doesn't come back with the old setup, say so. It was rare or came from something outside the setup, and no fix can be proven at that moment. Try an earlier step once, then stop.

## 5. Fix it
Take the first of these that fits:
1. Remove the cause: a wrong or old line, a broken tool, a missing permission.
2. An automatic check (hook, script, deny rule), when the rule was already there and ignored, or when it must never happen.
3. The skill or project notes where that kind of work happens.
4. A shared rule. Every chat pays for it, so keep it to one line and replace an old line where you can.

A Stop hook runs after the answer: the owner has seen the first version by then. If they must never see it, test a reminder before the answer (`near`), which a UserPromptSubmit hook can give in real chats.

Fix the kind of mistake, not this one sentence: no names, paths or words that only fit this case. Then:
1. Write it in `fix` with the guidance it is based on, `check` again, `run <name> fix`. For a hook, `check` also shows which recent real answers it would have sent back. Make it narrower until those deserved it.
2. Read some replays graded fine and every other one in `runs.jsonl`. Is the good answer good, or did it only slip past the grader?
3. Stress it. Fill `elsewhere` with one or two other real moments where the same mistake happened (`find` and the owner's own list of mistakes help). If there is none, make this moment harder with `vary`: the last message in other words, another model, a lower effort. Fill `guards` with one to three moments that went well and that the fix could spoil, best the ones it touches by accident. `check` again, then `run <name> elsewhere` and `run <name> guards`. A fix that works only at the first moment fits that chat, not the mistake.
4. Not good enough? `report.md` says what went wrong in each failed replay. Change the fix and run again. After three versions stop and report the best one with its numbers.

## 6. Tell the owner
Read `report.md`, the harm as closely as the verdict, then answer in plain words: what caused it, the exact change, how often the mistake happened before and after, what it could spoil, how many versions you tried, and what wasn't tested. Scripts must be installed in the same place on every computer. Say "at most x%", never "fixed for good". Install nothing until they agree, and follow their rules on who installs shared changes.

After the change is installed: `recheck <name>` replays the moment with today's rules files, and with the tested hook if it is in the settings now. Any other kind of change you try once in a new chat. `recheck` without a name replays every saved audit. Offer it after bigger changes to the rules or a new model.

## Good to know
- **Usage:** a replay costs about as much plan usage as that answer did, plus grading. The first two full audits took 125 and 130 replays: tell the owner this and get a yes before the first `run`. The tool checks the plan between rounds, if it can read it, not during one: it starts none from 80% of the 5-hour limit or 95% of the weekly one, and the same command goes on later. Codex replays use the ChatGPT plan, and there is no automatic stop there: ask the owner before the first one.
- **Private:** audits in `~/mistake-audits` hold whole chats. Don't commit, publish or send them. `sources` sends only the cause's search words.
- **Limits:** replays and grading send the chat, and unchanged files the AI asks for, to the signed-in account; parts of a Codex chat also go to Claude. Most tool answers are made up by a model, and no real Codex replay has been done yet.
- **Hooks are real:** a hook you test runs its command for real in every replay, and in `check` on recent real answers. Test only hooks that read their input and answer.
- **Can't be replayed:** other AIs, helpers' own chats, and Claude Code chats from before about October 2026. Then do parts 1 to 3 and say that the cause is a reasoned guess.
- **One audit at a time per name**, and don't edit this folder while one runs.
