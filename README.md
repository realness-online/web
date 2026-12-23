# Realness

_A harness for your anxious digital brain._

A shared harness for [pi](https://github.com/earendil-works/pi-coding-agent):
skills, extensions, agent config, and the Realness product in `apps/realness/`.

## What Realness does

- Turns photos and designs into small, animatable SVG posters.
- Runs on any device as a progressive web app. No tracking, no ads, no
  search indexing.
- One instance per community, with one moderator who answers for what gets
  posted.
- For developers: HTML is the database. Pages carry Schema.org microdata,
  and the work runs on the device.

More: [philosophy](apps/realness/docs/philosophy.md),
[architecture](apps/realness/docs/app-architecture.md),
[contributing](apps/realness/docs/contributing.md).

## Start

```bash
npm install    # dependencies and the pinned Pi fork
npm start      # open the harness
```

- Needs Node >= 22.19 and Bash (macOS, Linux, or WSL).
- In Pi, run `/login` for a provider, then `/model`.
- Credentials stay in `.pi/agent/auth.json`. Never commit it.

## Where things live

```
realness/
├── apps/realness/     the product and cloud tools
├── work/              projects (edit)
├── vault/             personal notes (edit)
│   ├── Projects/      plans: a file, or a folder with index.md
│   └── Sessions/      Pi session history
├── orgs/+name/        shared org content; plans in Projects/
├── artifacts/         scratch output, per project
└── .pi/
    ├── skills/        your skills (edit)
    ├── extensions/    your extensions (edit)
    ├── prompts/       your prompt templates (edit)
    ├── bin/           launcher (pi) and helper scripts
    ├── runtime/       the reviewed Pi fork release
    ├── starter/       files a new checkout starts from
    └── agent/         Pi's home: settings, models, memory index, add-ons
```

- Cursor and Claude Code read `.pi/skills/` through the `.cursor`, `.claude`
  and `.agents` symlinks. Write a skill once.
- Owned `.pi/` code is `.js` with JSDoc.
- `.pi/agent/npm/` holds Pi add-ons. It is Pi's folder name, not the npm
  program. Update them with `./.pi/bin/pi update --extensions`.

## Personal files

These stay out of git:

- `AGENTS.md` - your preferences for the agent. Starts from
  `.pi/starter/AGENTS.md`.
- `.pi/person.local.html` - who owns this checkout. It makes you an admin of
  your local stack:

```html
<p itemscope itemtype="https://schema.org/Person">
  <a itemprop="telephone" href="tel:+14155551234">Your name</a>
</p>
```

The harness rules are in `.pi/agent/APPEND_SYSTEM.md`.

## Commands

Run from the repository root. `npm run` lists them all.

| Command                | Does                                         |
| ---------------------- | -------------------------------------------- |
| `npm start`            | Open the harness.                            |
| `npm run check [step]` | Lint, types, dead code, format.              |
| `npm test`             | Every spec, with one coverage report.        |
| `npm run live [name]`  | Checks that need a halo, network or browser. |
| `npm run pi:reinstall` | Reinstall the pinned Pi fork.                |
| `npm run commands`     | Rebuild the full command index.              |

To move to a new Pi release, follow `work/pi/FORK.md`.

## License

Copyright (C) Scott Fryxell.

Realness is free software under the GNU General Public License, version 2. See
[LICENSE](LICENSE). It comes with NO WARRANTY. Anyone may run, change, and
share it, also for money, if changed versions stay GPL-2.0 with source.

- **One instance, one moderator.** Each instance belongs to one person, who
  answers for what is posted there. People move to the instance whose norms
  fit them.
- **Commercial support.** Tiers at <https://realness.online/pricing> add a
  contract, support, and indemnification. The GPL already allows commercial
  use.
- **Trademarks.** The Realness name and logos belong to Scott Fryxell and are
  outside the GPL. A changed version must not present itself as the official
  project.

Vector tracing includes a port of potrace by Peter Selinger, derived from
node-potrace by mattmc. Both are GPL-2.0. See
<https://realness.online/license>.
