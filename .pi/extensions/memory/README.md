# Memory Extension

Ranked recall over your own past sessions, vault notes, and plans.

k6: the sync server answers every action from your synced vault. The Mac and
every actor ask the same place, so they see the same memory. Nothing is indexed
on the device; there is no `memory.db`.

## Usage

| Where       | What                                                                           |
| ----------- | ------------------------------------------------------------------------------ |
| `remember`  | tool for the agent: `search`, `note`, `related`, `where`, `unwritten`, `stats` |
| `/remember` | the same search, posted to the chat for a human to read                        |

- `related` takes a plan itemid, name, or node id: its nodes, linked plans, and
  the sessions that touched it.
- `where` names the last session that touched a plan, how it ended, and the
  next step.
- `unwritten` lists decision-like turns with no line under the plan's
  Decisions. A person confirms each one.
- `others: true` on `search` adds sessions other people shared.

## How it asks

- On the Mac: `sync.js` POSTs to `${REALNESS_URL}/v1/remember`, signed with
  `realness-model-pass`.
- In an actor: `realness vault remember <params json>`, signed with the actor's
  harness pass.
- The server side is `apps/realness/src/sync/remember.js`, over the per-vault
  graph in `vault-graph.js`.
