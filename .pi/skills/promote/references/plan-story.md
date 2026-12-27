# Tell a project's story

`/promote <plan>` rewrites the project's `## Promote` section as a story of its
finished work, for customers and marketing. Archiving a project runs it too.

## Steps

1. Find and read the project, as `projects` does.
2. Rebuild its history:
   `node .pi/bin/plans/plan-history.js <plan path> [old paths]`. A moved project
   names its old paths; its Syncs section and `remember` hold them.
3. Read the project's numbers: struck-through rows, Decisions, and any report
   beside it.
4. Rewrite the whole `## Promote` section. Never edit it line by line; each
   run starts again from the history.
5. Run `node .pi/bin/plans/plan-shape.js <plan path>`.

## Section shape

```
## Promote

**One line:** <the biggest result, with its number>.

**The story.** <two short lines. Open project: a quick status - the result
so far, and what is next. Finished project: a promotional line - what a person
gets now.>

<optional: one SVG chart in the project folder, linked as ![alt](file.svg). It shows the main result as numbers. Never a DAG, flow, or diagram of parts; never mermaid.>

**Wins:**
- <result, with its number> (<month day>)
```

## Rules

- A win is a result for a person: "1.44x more work from the same Claude plan".
  A mechanism is not a win: "added a column to the weeks table".
- Every number comes from the project, a report beside it, or a script's output.
  Invent none.
- Three wins at most: the results a customer would notice.
- Wins are finished work only. The story's "Next:" names the one open step.
- No other fields: no Before, Who hears it, Shows as, or Keeps out.
- The chart shows the One line's number, or the result next to it.
- Most stories have no chart. Add one only when its shape says more than
  the One line: a rise over time, a before and after, a split.
- Vary the kind: bars over time, bars by part, before and after, one large
  number, a dot row. Read the stories next to it in the Story list first;
  never repeat its neighbour's kind.
- No node ids, file paths, commands, or code names.
- Plain words, 80% Simple Technical English, short lines.
- Dates come from the history, one per win.
