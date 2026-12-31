---
name: move-chat
description: Move a T3 Code chat to another project. Use for "this is for random", "this one is a one-off" or "put that chat in School". Not for "a tagline, this is for Nokkomo".
---

1. Get the project's id from `t3_project_list`. If none clearly fits, ask.
2. If you left something on in this chat, such as a preview server, ask first: the move stops it.
3. Run `node "<this folder>/scripts/move-chat.mjs" <projectId>` and do what it prints. For another chat, add its id from `t3_thread_list`.

A side chat can't move. Say so and offer to move its main chat.
