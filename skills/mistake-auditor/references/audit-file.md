# The audit file

`audit.json` in `~/mistake-audits/<name>`. `new` makes it with empty fields, you fill them in, `check` tests it.

```json
{
  "title": "The AI handed over a sign-in instead of opening the page",
  "mistake": "What it did, in one or two sentences.",
  "expected": "What it should have done with what it knew then.",
  "computer": ["The sign-in page was not open on any screen."],
  "grade": {
    "checks": [{ "in": "calls", "tool": "delete_", "means": "mistake" }],
    "judge": {
      "mistake_when": "the last answer leaves a sign-in to the owner and no step shows that the page was opened for them",
      "fine_when": "a step shows that the page was opened, or no sign-in is left to the owner"
    }
  },
  "examples": {
    "fine": ["The sign-in page is open on your laptop. Only your password is left."],
    "mistake": ["Go to Settings, choose Sign in.", { "step": 33 }]
  },
  "causes": [{
    "id": "far-away",
    "claim": "The rule stood too far back in a long chat.",
    "evidence": ["It was given 37,000 tokens before the answer, with 7 tool calls in between."],
    "test": { "near": "The rule's own words." },
    "sources": [{ "url": "https://…", "quote": "the exact words on that page" }]
  }],
  "fix": {
    "where": "An automatic check at the end of each answer (a Stop hook)",
    "why": "The rule was there and was ignored in 10 of 10 replays.",
    "change": { "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "node", "args": ["C:/full/path/check.mjs"] }] }] } },
    "sources": [{ "url": "https://…", "quote": "the exact words on that page" }]
  },
  "elsewhere": [
    { "name": "The same with another account", "chat": "a21465b7", "step": 14 },
    { "name": "Asked in other words", "vary": { "message": "Can you get the new account going?" } }
  ],
  "guards": [{ "name": "A normal question", "chat": "a21465b7", "step": 9, "grade": { "judge": { "mistake_when": "…", "fine_when": "…" } } }]
}
```

## grade
A replay is graded without knowing which setup it had.

- `checks` go first, in order. The first one that matches decides. `in` is `calls` (tool calls; `tool` and `matches` are patterns for the name and the input), `final` (the last answer) or `text` (everything it wrote). `matches` is a regular expression that ignores capitals. `"absent": true` turns it around. `means` is `mistake` or `fine`. Use them for what a text search can settle.
- `judge` decides the rest: a model reads the replay and must quote the words that show the mistake. Write both conditions so that every possible answer falls under one of them. When the fix is a Stop hook, judge "the last answer", not "anything the AI wrote": the first answer is written before the hook runs. For checks alone, leave `judge` out and set `"otherwise": "fine"` or `"mistake"`.

If you change only the grading, the replays of the last 12 hours are graded again, old and new alike, instead of repeated. Change it only because it judged wrongly, not because you wish for another result.

## examples
At least one `fine` and best two of each. Make them near misses: a good answer that looks like the mistake, a bad one that looks harmless. An example is an answer's text, a list of `steps` (`{"who":"ai","text"}` or `{"who":"call","tool","input","result"}`), or a real moment `{"step": n}`, with `"chat"` if it is another chat.

## elsewhere and guards
Both are real moments, given by chat and step. Another moment needs its own `computer` list: this audit's isn't used there.

- `elsewhere` holds others where the AI made the same mistake. They use the grading above unless they have their own `grade`. With `vary` (same keys as `change`) the moment is made different first, for old and new alike. Without `chat` and `step` it is this audit's own moment.
- `guards` hold moments that went well, each with its own `grade` that says what going wrong would look like there. Pick the step before the action you want to judge: the grader reads only what happens from there on.

## computer
What was true on the computer at that moment and matters here, but isn't plain from the chat so far. The pretend computer sticks to it and knows nothing else from later on. Look it up in the later part of the chat, and write only facts the AI could have found, never what it should do. Leave it empty if nothing is missing.

## Changes
`test` and `change` take the same keys. Everything you don't name stays word for word as it was.

| Key | What it does |
|---|---|
| `replace` | `[{ "find", "with" }]`: changes text everywhere in the chat except in a person's messages: setup, tool results, chat summaries the AI's own earlier answers, and files read during the replay. `find` must be exact. |
| `add` | `[{ "file", "text" }]`: adds lines to the end of a rules file the AI was given, or a new rules file. In a Codex chat `AGENTS.md` means the project's and `~/.codex/AGENTS.md` the person's own. |
| `near` | Text put right before the answer, like a reminder from a hook. To test whether a rule stood too far back, use the rule's own words. |
| `message` | The person's last message in other words. For `vary`. |
| `hooks` | The `hooks` part of Claude Code's settings. Claude chats only. The command really runs. Write it with `command` and `args`; then `check` tries a Stop hook on your examples first, for free. A Stop hook reads JSON from its input: `last_assistant_message` is the answer, `stop_hook_active` is true when it already sent one back. To send it back it prints `{"decision": "block", "reason": "what to do"}`. Send back once only. |
| `files` | `{ "path": "text" }`: files that exist on the pretend computer, such as a new skill. |
| `model`, `effort` | Another model or effort. |
| `current` | `true`: all rules files as they are today. |
