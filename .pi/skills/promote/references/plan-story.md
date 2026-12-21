# Tell a project's story

`/promote <plan>` rewrites the project's `## Promote` section as a story of its
finished work, for customers and marketing. Archiving a project runs it too.

## Steps

1. Find and read the project, as `projects` does.
2. Rebuild its history:
   `node .pi/bin/projects/plan-history.js <plan path> [old paths]`. A moved project
   names its old paths; its Syncs section and `remember` hold them.
3. Read the project's numbers: struck-through rows, Decisions, and any report
   beside it.
4. Rewrite the whole `## Promote` section. Never edit it line by line; each
   run starts again from the history.
5. Run `node .pi/bin/projects/plan-shape.js <plan path>`.

## Section shape

```
## Promote

**One line:** <the biggest result, with its number>.

**The story.** <three to five short sentences: the problem a person had, what
was built, what changed for them. Past tense.>

**Who hears it:** <the readers>.

**Wins:**
- <result, with its number> (<month day>)

**Shows as:** <a clip or poster idea>.
**Keeps out:** node ids, specs, and code names.
```

## Rules

- A win is a result for a person: "1.44x more work from the same Claude plan".
  A mechanism is not a win: "added a column to the weeks table".
- Every number comes from the project, a report beside it, or a script's output.
  Invent none.
- A long project gets about 10 wins: the results a customer would notice.
- Only finished work. An open step is not in the story.
- No node ids, file paths, commands, or code names.
- Plain words, 80% Simple Technical English, short lines.
- Dates come from the history, one per win.
