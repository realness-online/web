---
name: projects
description: >-
  Plan complex or creative work as a directed acyclic graph (DAG / mind-map)
  before executing, keeping the human as the decider at every gate. Use when a
  task branches, explodes like a mind map, or is a creative project - anything
  with parallel or dependent pieces a linear checklist would flatten. Produces
  an ordered, reviewable plan, checks in at each gate, then executes. Built from
  the Building an Advanced Agentic Harness article's Planner role, inverted so
  the harness plans and the human decides.
metadata:
  check: 'node ../../bin/checks/check-skills.js projects'
  category: Workflow
  tags:
    - planning
    - dag
    - mind-map
    - orchestration
    - human-in-the-loop
---

# Planning

Any words after `/projects` refer to a project: a name, a topic, or a phrase
such as "the project we just had". Find it and load it before asking questions:

1. Match file names and titles in the projects folder and `orgs/+name/Projects/`.
2. Ask `remember` for recent sessions that match the words, and read the project
   those sessions opened or edited.
3. Fall back on the most recently changed project.

Load the project when one fits best, and say which project you loaded. Ask only when
two projects fit equally, and list them.

Do not ask what the project can answer; read it first. Ask at most three
questions at a time, each with a recommended answer and a one-line reason.

Plan work as a directed acyclic graph before doing it. The agent proposes, you
approve, then execution runs. This skill never runs a crew solo.

## Roles

Five fixed names, used across this skill, AGENTS.md, and project files:

1. **Explorer** - figure out what the task really is. Skip once the ask is clear.
2. **Planner** - shape branchy work into a DAG and stop at Gate 1. Trivial or
   linear work passes straight through.
3. **Worker** - run nodes in topological order.
4. **Critic** - verify each node, cheapest deterministic check first.
5. **Promoter** - decide if verified work is worth showing off; most is not.

No aliases like "research phase" or "promote step."

## When to use

Work that branches, rejoins, or has dependencies between pieces. Skip trivial or
linear tasks - planning has a cost.

## Core rule

Nodes are units of work, edges are dependencies. Build the graph, check in at
each gate, and never self-run the whole DAG.

## Process

### 1. Planner - build the DAG

For code work, read `soundness` before proposing the solution architecture.
Use its rules for module boundaries, data flow, dependencies, platform choices,
and verification. This skill owns work order and gates, not coding standards.

- One node per unit of work: id, one-line goal, effort (cheap/medium/expensive),
  done when.
- Done when: one check a reader can run or read, and who confirms it -
  "Scott confirms" or "a spec confirms". "Is it done?" gets answered from it.
- A row names every id it mentions: "the tutor check (q1) passes".
- Node ids lead the label (`a1`, `b3`), are unique in the file, and are never
  dropped - no range shorthand.
- Edges only where one node depends on another. No cycles - a cycle means the
  project is muddled.
- Split anything that would become a paragraph to describe.
- One project, one file, one DAG, whatever its size. Never split a project.

### 2. Planner - render the DAG

**Use Mermaid**, so it renders in Obsidian, GitHub, and editors:

````
```mermaid
flowchart TD
  a["a research angle"] --> b["b pick sources"]
  b --> d["d assemble"]
  c["c draft section 1"] --> d
  d --> G{{"◆ GATE 1<br/>shape approved"}}

  classDef gate fill:#7e531c,stroke:#dfad6d,color:#e1be89;
  classDef done fill:none,stroke:#525252,stroke-dasharray:3 3,color:#525252;
  classDef active fill:#356e6e,stroke:#74b9b9,color:#ecebe4;
  classDef blocked fill:#933237,stroke:#ed8b8b,color:#ecebe4;
  class G gate;
  class a done;
  class b active;
```
````

Node ids lead the label (`a1`, `b3`) so the table can refer to them. Gates use
the `{{...}}` hexagon and the `gate` classDef. Keep labels to a few words and put
effort in the table, not the graph. Node ids take no hyphens: a hyphen in an id
plus a hyphen in its quoted label makes the chat renderer drop the whole graph.

**Name the node, then its id, everywhere you refer to it** - in the graph, the
table, Decisions, Notes, and chat: "the code stamp (c1)". An id alone (`c1`,
`x2`) says nothing to the person; it is a pointer into the file, and the reader
should not have to look it up.

Inside a mermaid fence, ASCII only: `-` for dashes, `"` for quotes, `...` for an
ellipsis, `-->` or `->` for an arrow. Prose keeps its wider characters.

<!-- rooms: mac -->

Before showing a DAG in chat, run `.pi/bin/plans/mermaid-fit.js <file>`. Pi's feed shows
the raw fence when a diagram is wider than the pane. Show a short-label copy in
chat until it passes; the project file keeps its labels.

<!-- rooms: mac, chat -->

The `classDef` lines are fixed: these four, plus `focus`, `next`, and `place` for graphics. `.pi/bin/lib/palette.js` derives them from the Realness palette. Do not invent fills.

**Status is color plus a text symbol**, so it reads in any renderer and in plain
text. Four symbols, all plain text: `✓` U+2713, `◐` U+25D0, `✕` U+2715, `◆`
U+25C6. They take the text color and dim with finished work.

| Status      | Symbol | classDef                |
| ----------- | ------ | ----------------------- |
| done        | ✓      | `done` (dimmed, dashed) |
| in progress | ◐      | `active` (teal)         |
| blocked     | ✕      | `blocked` (red)         |
| not started | none   | default                 |
| gate        | ◆      | `gate` (amber)          |

Plain characters only. No color emoji: the project checker rejects them.

Every project that marks state carries a legend line, the last line of the project,
starting `**Legend:**`. It never lists pruned nodes; git holds them.

```
**Legend:** ◐ active (teal), ✕ blocked (red), ◆ gate.
**Legend:** ◐ active (teal), ✕ blocked (red), ◆ gate. Done (dimmed): a1, a2.
```

**The default is to prune.** A finished node comes out of the graph and its row
leaves the table. The graph stays a picture of what is left.

Keep a finished node in place when its edges still show the shape of the work
that remains, and when a row above it is struck through: it takes `done` and
joins the `Done (dimmed):` list. Every table id stays in the DAG, so a kept node
is the only way a finished row can stay in the table.

No symbol goes in a node label: it costs width and the color already says it.
Update a node's `class` line as work moves.

**The node table dims too.** A finished row's id is struck through and marked,
`| ~~a1~~ ✓ |`. Markdown renders that as `<del>`, so any viewer dims the whole
row with `tr:has(del) { opacity: 0.45 }` and GitHub shows it crossed out.

**An active row goes teal too.** When a node takes `active` in the graph, bold
its id in the table and mark it, `| **b1** ◐ |`. Viewers color the row with
`tr:has(td:first-child strong)`, the same teal as the node. Unbold it when the
node leaves `active`.

**Explanatory graphics** show how the parts fit. They sit under the work DAG.

- Five to eight boxes. `flowchart TD`: every diagram draws top-down.
- No node ids in the visible label.
- A bold name, then a short grey line: `n["**freeze**<br/><small>a snapshot</small>"]`.
- One `focus` box: the thing the section is about.
- Dashed is next, solid works today: `-.->` and `next`.
- Nesting is a `subgraph`. Dashed outer for the place, solid inner for the machine.
- A boundary's label carries the facts: `"GCP instance - 4 vCPU, 16 GB"`.
- Repeats show as `1`, `2`, `...`, `n`.
- Clients sit left, outside. Storage sits below, outside.
- Arrows only where something flows.
- One grey caption under it: the fact the picture can't show.

```
  classDef focus fill:none,stroke:#ed8b8b,color:#ed8b8b;
  classDef next fill:none,stroke:#dfad6d,stroke-dasharray:3 3,color:#e1be89;
  classDef place fill:none,stroke:#525252,stroke-dasharray:3 3;
```

`.pi/bin/plans/plan-shape.js` accepts only these lines.

Prose around a graphic:

- Lead with one sentence that says what it is.
- Definitions as a two-column table: bold term, one short line.
- Who uses it: term, one line each.
- Status tags beside names: `WORKS`, `IN PROGRESS`, `NEXT`.
- Close the section on one line.

ASCII only for a throwaway sketch that will never persist.

<!-- rooms: mac -->

`.pi/bin/plans/plan-shape.js` checks these rules and runs in `npm run check`.

### Project file shape

One order, every time. Text above the nodes does not get read.

```
# Title

<DAG>

## Summary
<for a reader outside the plan>

## Promote
<a short abstract: status while open, a promo line when done>

## Nodes
<table>

## Notes
<context, depends on>

### Decisions, ### Open questions
**Legend:** ...
```

- The DAG comes first, directly under the title. `## Summary` follows it,
  then the node table.
- `## Summary`, `## Nodes`, and `## Notes` are the only `##` headings, plus an
  optional `## Syncs` after Nodes: the folders a task on this project may touch, one
  per bullet. Everything else goes in one `## Notes` section, below the nodes.
- Every other heading is `###` or lower: node groups inside Nodes;
  decisions, open questions, definitions, gates, and verification inside Notes.
  Rendered projects style `###` as Realness's h3.
- Every table id appears in the DAG, and every DAG id in the table.
- Explanatory graphics beside the work DAG sit between the DAG and `## Summary`,
  each with a caption. They are not checked for size.
- A caption for a diagram stays beside its fence. The first diagram has none;
  the title carries it.
- Multiple diagrams: first is the work DAG, the rest follow with their captions,
  all above `## Summary`.
- Nothing sits above the DAG except the title.

### Summary - for a reader outside the project

The reader has never seen the project, or is Scott weeks later with the
context gone. They read this section and nothing else, then pick the work
back up. Six lines at most, plus one per word, in this order:

- **What changes.** One sentence: who gets what when the project is done.
- **Why.** One sentence: the problem a person has today.
- **Where it stands.** One line: what is done, what is in work, what is next.
- **Next step.** One line: the next piece of work, and the question, gate,
  or person it waits on.
- **Words.** Each project term the project uses, with a few words of meaning.

Write it in whole, plain words. No node ids, file paths, commands,
abbreviations, or nicknames. Name a screen by what a person sees on it.

Test it: a person outside the project reads the Summary and says what the
project is for and what happens next. If they cannot, rewrite the Summary.

Update "Where it stands" and "Next step" when a node finishes or a gate
passes, before the session ends.

**Put the DAG in a project file.** `<plans>/<plan>.md`, or a companion
`<plans>/<plan>.plan.md` if that file should stay pure spec. Read `<plans>` from
`realness.plans` in `package.json`. One file per project,
normally with one work DAG. A diagram that only explains may sit beside it.
Gate decisions land in Decisions as one-liners, nowhere else.

**A project is active only while it sits in the projects folder.** The project tools read
that folder alone. A project filed outside it, such as in a vault Area, is parked:
the shape still counts, but it is not checked, not rendered, and not worked.
Move it back to the projects folder to resume it. The `vault` skill owns that
structure; this skill owns the file's shape.

**Every project opens with a diagram**, even a rough one. Work that sequences gets
a DAG. Work that does not - a project log, a research note, a design draft -
gets a graphic that says the same thing: a timeline, a data flow, a stage list,
a map. Mark a rough one `Preliminary.` under the fence and build it from claims
the document already makes. Invent nothing to fill it in.

### 3. Planner - keep it readable

Word bloat is the nemesis. Judge every line: **does this change a decision, or
could the code say it?** If neither, cut it.

Write ideas, not explanations: one idea per line, seven to ten words where
possible. The reader knows what to do; no instructions addressed to them, no
hedges, no reasoning they did not ask for.

The Summary names who the project is for and the job it does. The opening line of
Notes says what the project owns, and what it does not own when a neighbour project
could be mistaken for it. Every node is judged against that scope.

Carries: decisions and what was rejected, one line each. Open questions, as
questions. What to do next and how to judge it. What the code cannot say -
gotchas that bite, why the thing exists at all.

**Budgets.** A project is the DAG, the Summary, the table, then about a page of
Notes. When the
Notes outweigh the nodes, the project is carrying a second job or an archive.

- Decisions: about twenty lines. Each passes "does this change a decision?"
  Code, a spec, or a sibling project's job does not.
- Gotchas: five, the ones that bite a run. Longer ones move to AGENTS.md
  Learnings.
- Labels, boxes, and Notes say what a thing does in plain words; a code name
  goes only in the grey second line.
- Node goals read as outcomes, not mechanisms: "one live run finds YC leads",
  not "wire the probe into the door op".
- No finished-work list and no where-the-work-sits map. Git holds both; the
  dimmed rows and the code paths carry what still matters.
- A project that needs a second page of Notes is two projects. Propose the split at
  Gate 1.

Does not carry:

- A changelog. Git holds history. No dated "what changed" list, no gate log, no
  "approved on" section, no restating how the project got here.
- Settled questions. Move the decision to Decisions and delete the question.
- Nodes a decision absorbed. When a branch is picked, the choosing node
  disappears and the choice stands alone.

**Self-prune** when a node's Done when is met, and at each gate:

- Remove the node, its edges, its row, and any mention elsewhere.
- Search `remember` for the project first: Scott's confirmations and answers
  often sit in sessions, not the project.
- A Done when that says "Scott confirms" waits for Scott; the node stays.
- Cut Decisions only that node used; once it is done, cut lines its code says.
- Fix a Decision that names code that no longer exists.
- Move settled open questions to Decisions.
- Hold Decisions to about twenty lines, done or not: one line per decision,
  repeats merged, reasons cut, and detail the code or a spec holds cut.
- Report the cuts in one line.

- A decision explained twice - as a bullet, then prose, then a rationale
  paragraph. Or a rejected option kept as its own paragraph.
- Restated docstrings or how a function works inside.
- Prose explaining a command.

Trim words on the way out of a session, not later. Say what you cut. See the
prose pass in `soundness` for the sentence level.

Read the project top to bottom before Gate 1 and again after Gate 2: a reader with
no context must say its purpose after the Summary. If they cannot, the Summary
is wrong, not the reader.

### 4. Gate 1 - approve the shape

Present the rendered DAG and order. Ask one question: is the shape right? Only
topology counts - added, removed, or merged nodes, wrong dependencies, wrong
order. Wait for the go before executing. Revise and re-present if wrong. Record
the outcome as the Decisions line `- Gate 1: approved`, not a gate log.

<!-- rooms: mac -->

That line arms prewalk, which routes only the project this session is bound to and hands it
to the cheap model once one of its nodes has finished with a passing spec.
Until then the frontier model works the nodes, which sets the pattern. After
that, active nodes run cheap, in this session and in later ones, because the
passing spec is read back from the session pages in `vault/Sessions/`. A session
on the cheap model never switches back on its own. A failed spec, a cheap-model
error, or a gate stops the work; Scott types `/prewalk next` for a fresh session
on the right model, which reads the project and asks `remember` for the old
session. Scott saying he is lost brings the frontier model back at once.

<!-- rooms: mac, chat -->

A gate node in the DAG opens only through the `approve_gate` tool, after Scott
says yes, the same path as the dashboard's Approve button. It marks the gate
done in the graph and the table and writes its Decisions line, and it refuses
while work before the gate is open. The plan checker notes a done gate with
no dated decision line; add one if you know when.

<!-- rooms: mac -->

A session binds by `/projects <name>`, an edit to the project, or a read of an
approved project with an active node. Before the first node, check for the
"Prewalk: bound to…" notice; with none, run `/prewalk` and bind the project.

### 5. Worker - execute

Apply `soundness` when writing or changing code; add relevant specialist skills.
Production quality is part of each node, not a later cleanup phase.

Topological order, dependencies first, parallel where independent.

Before starting a node, mark it `active` in the project; prewalk routes on it. A
node that needs a design decision settles it at a gate before it goes active.

Plain execution is the default. A node that iterates toward a measurable target
runs as an autoresearch loop; there are no subagents.

After each node, read `soundness` (its critique part) and verify before marking it done.

Every project carries its story in `## Promote` from the start, in the shape of
[`../promote/references/plan-story.md`](../promote/references/plan-story.md). A new project writes the
problem a person has as `**The story.**`, and the open work as no wins yet.

A story is short, like an abstract. While open, it is a quick status; when
finished, a promotional line. When a node is done, before the next one starts:

- Rewrite `**The story.**` as two lines: the result so far, then "Next:".
- Keep three wins: swap one in only when it beats the weakest.
- Change `**One line:**` when the biggest result changes.
- Graphic: often none; at most one SVG chart of a result, in numbers, beside
  the project. Vary its kind from the stories next to it in the Story list.
  Never a DAG, flow, or mermaid; the Story view draws no mermaid.
- Gain over a baseline gets a gain chart: `.pi/bin/graphics/gain-chart.js`,
  drawn by the project's own script from its data, never typed by hand.
  Project performance's `weeks.js` is the example. The chart's rules:
  - Gray below 1x; only the gain above it takes color.
  - Unused headroom: a dashed outline on top, unused over used.
  - Cost hangs from the top edge and pushes back.
  - A one-word key; numbers inside bars, small and white.
  - The story says what the chart says, cost and waste included.

The project index Story view and a project's Story view show this section, so it
stays readable to someone outside the project.

### 6. Critic - verify

Apply `soundness` after each node or merge point. If a node changes the
shape of later work, stop and check in before the next gate.

Finishing the work is the goal. Verification serves it.

- One cheap check per node is enough. Do not stack reviews.
- A pass means move on. Do not look for more to check.
- Fix small faults in place. Do not add nodes for them.
- Do not add gates, sign-offs, or follow-up projects near the end.
- Ask "what is left to finish?" before "what is left to check?"
- Report only failures that block done. Note the rest in one line.

### 7. Promoter - when it earns it

Triggers: a feature genuinely worth showing off, or docs good enough to show.
Channels are YouTube, TikTok, and `About.vue`; motion graphics preferred (see
`promote`). Promoter nodes gate on the feature being verified, and the human
approves before it ships. Most nodes skip this.

### 8. Gate 2

Summarize what ran. Ask whether it meets the goal. Done is your call. Record
`- Gate 2: held`, or `- Gate 2: reshaped <ids>` naming the nodes that changed.

## Human in the loop

- Every gate pauses. No autonomous crew run.
- One question at a time; no question bombs.
- Explain stakes and options in plain words before any question form.
- A node that would change the shape mid-run means stop and re-present.
- Underspecified task? Ask before building the DAG, not after.

## Related

- `soundness` - default solution architecture and code quality rules.
- `soundness` - the Critic role: checks, critique, and code review.
- `project-tooling` - read a project's scripts before planning work inside it.
- `skill-writer` - when a node needs a capability you lack: find an existing skill, or write one.
- `promote` - motion graphics for the Promoter role.

## Source

<!-- rooms: mac -->

- "Building an Advanced Agentic Harness" (data4sci, 2026-07-15), clipped to
  the vault at `Resources/Engineering/Tools/Building an Advanced Agentic Harness.md`.
- "The Harness Is the Thing" - Realness's own planning article (source clipped to the vault).

## Project conventions

- vault/Projects holds files (active), Areas holds parked.
- A project an org shares lives in `orgs/+name/Projects/`; the `vault` skill's Orgs section owns orgs. Label it by the org's short name, as in SMS.
- Archive/Projects holds finished projects; move a project there after Gate 2. Add `archived: <date>` to its frontmatter, then run `/promote` on it.
- Projects builds, Areas learns; one subject can be both. Todo's is ignored.
- One project file per project, no companions; normally one work DAG per project.
- A project stays one markdown file until it needs scripts to run.
- Then it becomes `<Plan>/index.md`; its scripts sit beside it and archive with it.
- Check companion projects before scoping nodes.
- Project lines: seven to ten words; apply the rule during reviews.
- In chat, name the step, then its id: "file layout gate (L1)". Never the id alone.
- Skip what reference repos already teach. Labels beat pane fit.
- Independent nodes still run one at a time.
- Header links: front matter `related:` (`title`, `href`) renders as the header nav. Eight at most, one-to-three-word titles, the links a reader opens first.
- Other links: a `## Links` section at the end, grouped by kind (Watch, Read, GitHub, Demos, Local). The header doesn't repeat them.
- After project edits, confirm the change at https://haight.realness.online/vault; the app serves it live.
- Open a project: `https://haight.realness.online/vault/<itemid>`; itemid is in its frontmatter.
