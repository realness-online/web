# Memory Extension

Ranked recall over your own past sessions.

`rg` over `.pi/agent/sessions/` returns file paths, unranked, and cannot tell a
decision from a tool dump. In a sample of this harness's transcripts, 8% of
lines were the user's own words. This extension indexes the transcripts into
SQLite with FTS5 and answers with ranked turns: a snippet, a date, and the
session file to reopen.

## Usage

| Where       | What                                                              |
| ----------- | ----------------------------------------------------------------- |
| `remember`  | tool for the agent: `search`, `note`, `related`, `index`, `stats` |
| `/remember` | the same search as a widget, for a human to read                  |

`action: "related"` takes a plan itemid, a plan name, or a plan node id, and
answers with one hop of the graph: the plan's nodes and gates, the plans it
names and the plans that name it, and the sessions that touched it.

`action: "unwritten"` takes the same and answers with decision-like turns from
the plan's sessions that match no line under its `### Decisions`. A candidate,
not a decision: the person confirms each one.

Search filters: `project` (part of the working directory), `since` (ISO date),
`limit`. The index updates after a completed agent turn, in its own process, so
a session read or a graph rebuild never holds Pi's event loop and typing stays
live. A new conversation can search old turns without sending them to the model
by default; search results enter context only when the agent calls `remember`.

## How it works

- **One row per turn.** A user message and the assistant text that answers it
  become a single row, because a pair is the recall unit: the question alone
  loses the decision, the answer alone loses the ask. Two user messages in a row
  close the previous pair rather than merging into it.
- **No role column.** Who spoke is not something you filter on, and a label that
  does not narrow a search is a promise the index cannot keep. See the note
  below on why it was removed.
- **What is searchable.** User text; assistant text; each tool call reduced to
  its name plus the path, command, or pattern it touched; and the first line of
  a failed tool result. Thinking blocks are dropped, and successful tool output
  is dropped because the tool call already covers it.
- **Content is not copied.** The FTS5 table is external-content over the `turn`
  table, and `text` holds only what is needed to rank and snippet. A 12.6 MB
  index over 140 MB of JSONL. The transcripts stay the source of truth.
- **Forgiving queries.** Bare punctuation and prefix asterisks are FTS5 syntax
  and throw on a question someone actually typed. Every term is quoted, joined
  with `OR`, and the last one also matches as a prefix, so `firecra` finds it.
  bm25 ranks turns matching more terms higher.
- **Live newest session.** The most recently modified file is re-read every run,
  so the conversation you are in is searchable without a manual rebuild.
- **Incremental.** Files whose mtime has not moved are skipped. A repeat index
  is one `stat` per file: 12 ms for 417 sessions.
- **Off the event loop.** `settle.js` runs one pass in a child process, and
  `settle-run.js` shares that child with any other caller. Nothing that indexes
  runs in Pi's own event loop while a person is typing.

## Graph

Words cannot follow a chain: session to plan to decision to file to later fix.
Two tables in the same store hold the links, rebuilt from the pages:

- `graph_node` - a plan, a plan node, a gate, or a session.
- `graph_link` - `contains` (plan to its node), `precedes` (node to node),
  `related` (plan to the page it names), and `touched` (session to plan).

A plan is a markdown file in `vault/Projects/` or `orgs/+/Projects/`, named by
its `itemid`. The session links come from the turn text: a turn that names a
plan file touched that plan. Nothing is copied; the pages stay the truth and
the tables rebuild. Plan rows rebuild on each pass; session links only for turns
that landed since the last one, which is the difference between 70 ms and 2.5 s.

## Installed decoder

The launcher sets `PI_SESSION_READER` to its installed fork's read-only decoder.
HTML and compressed HTML sessions use that decoder; JSONL stays a direct read.
No `work/pi` source checkout is needed. Missing or failed decoders raise an error
instead of recording empty history. Decoding has a 30-second timeout and a
64 MiB output limit per file. Keep rendered exports outside the session tree.

Cold indexing now starts a decoder process for each HTML session. The previous
source-reader timings do not apply; this path has not been benchmarked.

Store: `.pi/agent/memory.db`, derived, gitignored, never synced.
Delete it any time.

## Bake-off

Five real questions, index against `rg` (`artifacts/memory-index-bakeoff.mjs`):
index found the right turn in the top 3 every time, 2-4 ms. `rg` found the
containing file every time, 12-25 ms, but only reached it in the _first_ file it
named 4 of 5 times - for one question it returned 204 candidate files with the
answer unranked among them. The win is not that `rg` fails; it is that the index
answers, and `rg` lists.

Keep `rg` for raw archaeology: every occurrence, exact strings, and the Cursor
and Claude Code stores, which this index does not cover.

## A removed column, and why

The first version stored a `role` per row and offered `role: "user"` as a
filter. It was wrong in two ways at once. Pairing meant nearly every row kept the
label `user` while its text was mostly assistant prose, so the filter returned
everything. And the assistant half never became its own row, so
`role: "assistant"` returned nothing. Measured over 3,988 turns: 3,984 `user`,
four `assistant`.

The fix was not to relabel it. A filter that cannot narrow a search should not be
in the tool, and "who said it" was not a question worth answering here - the
useful unit is the exchange. The column, its index, the query parameter, and the
documented filter are all gone.
