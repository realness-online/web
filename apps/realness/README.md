# Realness

Sign-on, private sync, hosted actors, models, and publishing.

```sh
npm install
npm --prefix ../.. test
npm run build
npm run realness -- local status
```

- The product CLI is `npm run realness -- <env> <command>`. Add `--help` for
  the list.
- The web app ([what it is](../../README.md), [release](docs/release.md)) uses Vite+ for dev, test, lint, and
  build.
- Specs mirror source in `specs/`. Live checks are in `checks/`. Docs are in
  `docs/`.
- Product imports use `#root/`.

## Where things live

| Path                        | What                                                     |
| --------------------------- | -------------------------------------------------------- |
| `src/app/`, `public/`       | The web app                                              |
| `src/control/`              | Control plane: creates halos, ships code, removes them   |
| `src/halo/`, `server/halo/` | Runs on the halo and owns actors (`guest/`, `clients/`)  |
| `src/can/`                  | `can()`, rights pages, phone identity, storage adapters  |
| `src/sync/`, `server/sync/` | Sync service; the only holder of storage keys            |
| `src/sign-on/`              | Login: `node/` and `browser/`                            |
| `src/settings/`             | Checkout paths, environments, output rules               |
| `tools/publish/`            | Builds and publishes the harness's `apps/`               |
| `tools/desktop/`            | The signed download that boots pi                        |
| `tools/control/scripts/`    | Mac and Lima build steps, starter staging                |
| `packages/`                 | Published itemid, store, and thoughts packages           |
| `lib/output.js`, `.sh`      | Output goes to `artifacts/realness`, or `dist` on a halo |

`src/control/` and `src/halo/` stay apart. Control reaches the halo only through
its HTTP API. `npm test` enforces this.

## Actors

A halo is a VM that runs many microVM actors. Every actor forks from one
booted snapshot and costs nothing while it sleeps.

- **In:** a browser page, a terminal, or the API.
- **Out:** served from the running actor, or from sync with nothing running.
- **Idle:** memory sleep (programs resume), disk sleep (files only), or none
  (files restored to a fresh disk).

All commands below are `node tools/cli/bin/realness.js <env> ...`, run on the
Mac.

| Task               | Command                         |
| ------------------ | ------------------------------- |
| Build the template | `local build`                   |
| Run it locally     | `local setup`, `local halo up`  |
| Run a halo         | `development halo up <name>`    |
| Move actors        | `development halo drain <name>` |

### Build the template

The template is an Ubuntu 24.04 image with pi, git, node, and the harness.
`ship-stage.js --env <env>` stages the harness; each environment builds its own
image. A seed with an old template, kernel, or Firecracker build rebuilds on the
next serve.

### Run it locally

Firecracker needs Linux, so the Mac runs it in a Lima guest
(`server/lima/fc-local.yaml`). Files live in the guest at `/opt/fc`.

```bash
node tools/cli/bin/realness.js local setup    # once
node tools/cli/bin/realness.js local halo up  # each time
```

- API: `http://127.0.0.1:18080/v1/health`. Terminal: `127.0.0.1:18081`.
- `local halo down` stops it. `local halo restart` loads new code.
- Log: `dist/dev-up.log`.

### Run a halo

Halos are GCP VMs in the environment's project (`realness-development` for
development).

```bash
node tools/cli/bin/realness.js development halo up realness-2
node tools/cli/bin/realness.js development halo restart realness-2
node tools/cli/bin/realness.js development halo down realness-2           # park, disks kept
node tools/cli/bin/realness.js development halo down realness-2 --delete  # drain, then delete
```

- People reach actors through the gate. The API is loopback only.
- `development probe` says which zone can create a VM now.
- The idle guard stops a halo after 30 minutes with nothing running.

### Move actors

An export bundle holds the actor's `/realness` files, its trace, and a
manifest. Bundles live in the environment's bucket under `actors/<id>/`.
A restore brings back files, not processes. Two restores of one export make two
actors.

## More

[documentation.md](docs/documentation.md) has the design decisions, what each
step proved, costs, and gotchas.

## License

Copyright (C) Scott Fryxell. GNU General Public License, version 2. See
[LICENSE](LICENSE). It comes with NO WARRANTY.

Vector tracing includes a port of potrace by Peter Selinger, derived from
node-potrace by mattmc. Both are GPL-2.0. See
<https://realness.online/license>.
