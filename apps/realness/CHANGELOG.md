# Changelog

## Unreleased

## v3.2.8 - 2027-01-02

- **Posters live in the vault** - Every page loads a poster from its file in your vault. A new poster saves into its thought's folder.
- **Blog posters by itemid** - An article names its poster by itemid. The blog reads it from sync, and the published build copies it in.
- **Drag makes room** - While you drag a poster, the wall opens a gap where it will land.

## v3.2.7 - 2026-12-31

- **No more busy errors** - Archiving old posters moves one poster at a time. Before, it sent about 500 requests at once and the sync server turned other people's reads away.
- **Faster writes** - The sync server waits 1 second between index updates instead of 1.5.
- **Spinners settle** - Sign-on, terminal, poster queue, and chat each keep one state, so a spinner never sticks.
- **Halo state** - Each halo machine keeps one state list; the gate shows sleeping when a machine is parked.

## v3.2.6 - 2026-12-27

- **Poster wall** - On a wide screen, the Thoughts title opens a wall of posters only. Two tall posters share a column; a click opens one to the full column, the next opens its menu. A lone tall poster fills its column.
- **Smooth feed** - The feed of days draws only the days near the screen. Fast paging no longer leaves posters blank.
- **Chat starts fresh** - Chat starts a new session after an hour quiet, and its first turn recalls where the last one ended. Chat on a project's computer does the same.
- **Chat knows the page** - Chat answers about the open page without starting a computer; the page goes to the model as microdata.
- **No stray marks** - Option+` toggles chat without typing a mark into the open input.

## v3.2.5 - 2026-12-25

- **Seam-free mosaic** - The poster tracer runs on vtracer 1.0. Cells meet edge to edge, a poster traces about 1.6 times faster with a third of the cells, and each layer holds an equal share of the poster's area, largest cells at the bottom.

## v3.2.4 - 2026-12-22

- **Feeds on the dashboard** - Vault notes group by topic and site into feed cards.
- **Suggested links** - The dashboard suggests plans that share sessions and notes; link or skip each pair.
- **Remember asks sync** - Remember on the Mac asks the sync server, which answers from synced sessions, notes, and the graph. The local index database is gone.
- **One seed build at a time** - The halo service and a release no longer build the actor seed at the same moment, and the idle sweep leaves a seed in progress alone.
- **Scout pacing** - A scout run reads three sources at a time and reports progress while it runs.

## v3.2.3 - 2026-12-22

- **Terminal starts again** - The actor template links the harness to `/apps/realness`, so pi loads its gates extension and the halo warms.
- **Ready seed on release** - Ship builds and warms the actor seed before it serves; a wake only restores it. A failed rebuild keeps the last good seed, and a halo that never answers health stops the release.
- **Harness import check** - The template build fails when a harness `realness/...` import does not resolve.
- **Dashboard lists every plan** - Org plans return, the list matches Work, inner plans nest under their root, and Recent activity is gone.
- **Conflict cards** - Sync conflicts show as cards to resolve.

## v3.2.2 - 2026-12-21

- **Dashboard reaches production** - Sync serves the dashboard, gate decisions, and clipping filing from each person's vault, and the dashboard builds on open.
- **Cards and gates** - Gate cards ask for an explicit approval, Discuss opens chat, and one approval path serves the dashboard and tools. Mobile tables stack as labelled rows.
- **Chat finds your vault** - Remember and vault searches read the person's cloud vault and index on sync. Chat stops sending duplicate messages.
- **A graph per vault** - Each vault and org gets its own Relate graph with a shared change log. Sync applies each change without a full rebuild, and clippings, sessions, and sources keep stable itemids.
- **Vault keyboard navigation** - Arrow keys move through vault items, and a gate card stays an explicit approval barrier.
- **Local stack and Lima halo** - `npm run local` and halo startup work again, with config paths and startup checks fixed.
- **Terminal reconnect** - Pressing a key in a sleeping terminal starts its actor again.
- **Release check catches a missing dashboard** - `verify-deploy --services` now fails when `/v1/dashboard` is not live.

## v3.2.1 - 2026-12-21

- **Project addresses** - Project links and itemids move from `/plans/` to `/projects/`, with no redirect. The `/projects` skill replaces `/planning`.
- **Wider grids** - Work and Dashboard fill the width with up to four columns, or three with chat open. Cards slide when chat toggles, and diagrams draw once.
- **Calmer cards and clear header** - Question cards use plain links for second actions, and the Work header stays inside the page when chat is open.
- **Phone chat fixes** - Swipe closes chat, the return key sends, the check mark sends, and typing shows a working glow.
- **Terminal retry after wake** - Pressing a key in a sleeping terminal starts the actor again.
- **Named grid breakpoint** - `grid-begins` sets where grids go to columns.

## v3.2.0 - 2026-12-20

- **Chat input sits at the bottom on phones** - On the Home Screen app the message input now rests just above the home bar.
- **Waiting count updates** - Answering a waiting card lowers the count on the page.
- **Dashboard** - Open plans, recent activity, and gates in one read-only page.
- **Box sessions reach the vault** - Chat sessions from the box sync straight to Sessions.
- **Ship takes --minor** - `npm run ship -- --minor` steps 3.1.9 to 3.2.0.

## v3.1.9 - 2026-12-20

- **Mobile chat keeps only needed status** - The plan footer no longer sits above the message input on phones; the other-tab notice shows only when it matters.

## v3.1.8 - 2026-12-20

- **Mobile chat sits at the bottom** - On phones the message input stays at the bottom of the chat, and the other-tab notice no longer crowds Use here.
- **Halo sleeps with a tab open** - Passive terminal attaches and hidden vault pages no longer keep the halo awake; the terminal shows a sleep notice and wakes when you type.

## v3.1.7 - 2026-12-18

- **Terminals open in seconds** - Folders load on demand when a terminal starts.
- **Terminal chat answers before the VM is ready** - Chat replies in the browser while the VM warms, keeps replying if warm-up fails, and follows the VM once it is up.
- **Trusted sync carries org plans** - Org plan folders sync from the Mac, and an upload deletes only files sync knew or plans moved to archive.
- **Store commands name their server** - `ls` and `cat` say whether they read production or local.
- **Disk-watch tests are steady** - They wait for the watcher to listen before writing.

## v3.1.6 - 2026-12-17

- **The local stack stops the real sync group** - `npm run local` stops the watch parent that owns the old sync server, and fails with the holder named if the port stays taken.
- **The commit guard stops asking for commits** - Its block message no longer tells the agent to offer a commit, and says to leave commits unmentioned unless asked.
- **Vault docs wording** - The Account extras explanation reads more simply.

## v3.1.5 - 2026-12-17

- **Plans can be marked ongoing** - A plan carries `ongoing: true` and appears
  under an Ongoing filter, with an Ongoing label on its card.
- **Plan views move into the header** - Work, Story, and Dashboard are one
  switch; nested plans stay on their project card.
- **The dashboard files waiting clippings** - A waiting card shows each
  clipping with its pick and lets you file it, pick another folder, or skip
  for later.
- **Conflicts show what differs** - Each sync conflict lists both sizes and
  the lines only one side holds, with keep mine, keep theirs, keep both, or
  delete both.
- **Waiting changes are decided in place** - Quarantined writes show why they
  wait and can be approved or rejected from the page.
- **A stale halo restarts itself** - Local stack sees an old agent build or
  runtime and rebuilds it; halo start waits longer before timing out.
- **Media syncs without extra gzip** - Already-compressed media stays raw,
  while text still syncs compressed.
- **Chat guards catch repeated habits** - Deterministic checks stop Python in
  Node projects, timers, skipped hooks, unasked commits, `.mjs` files, JSON
  data, and plan loads that skip planning.

## v3.1.4 - 2026-12-15

- **Animations call models from a smaller actor** - Actors carry no models
  disk; an actor gets its model pass from the halo.

## v3.1.3 - 2026-12-15

- **Halo deploys copy only source** - A halo gets the files git keeps,
  so build caches stay on your machine and a deploy copies 15 MB, not 800.

## v3.1.2 - 2026-12-15

- **Plan lists come from one graph** - Sync keeps a graph of people, orgs,
  and plans, so the plans you can open come back in one query.
- **Sync no longer fails on busy plan writes** - Many plan writes at once
  share one revision write, and a slow revision never fails your save.
- **Each session is one file** - A chat saves under the same name pi uses,
  and sessions stored twice are folded back into one, keeping every row.
- **Plans show as work or story** - A switch on Planning turns the plan
  covers into their story.
- **Plans can sit deeper in folders** - A plan inside a plan inside a plan
  is listed.

## v3.1.1 - 2026-12-13

- **Chat runs pi 1.10.0** - The browser bundle, the actor image, and the
  pinned runtime run the newer pi fork.
- **Actors boot kernel 6.1.194** - The image carries the kernel we built
  from Firecracker's 6.1 config.
- **Dependencies carry no advisories** - npm audit and Dependabot report
  zero alerts.

## v3.1.0 - 2026-12-13

- **Saves only when something changed** - The page checks the stored
  copy first and sends nothing when it already matches.
- **Actor files come back safely** - A file an actor hands back is recorded
  as it goes, so a stopped return never sends it twice.
- **Small screens get a More menu** - About and Legal sit behind a `…`
  button so the top bar fits on one line. Terminal shows its icon.
- **Diagram plates open cleanly** - A lone plate fills the row, a focused
  plate fills the screen, and links in a caption work.
- **Every actor box is 1 GiB** - Boxes match the actor size.

## v3.0.10 - 2026-12-09

- **Chat starts and stops the actor itself** - Chat wakes the actor a plan
  needs, sends the turn, and puts the actor back to sleep when the work is
  done. It never asks you to start one, and there is no button.
- **An actor fits in 1 GiB** - Actors were sized for models at 4 GiB. They
  run pi and plan scripts, so the same halo now holds about 30 of them.
- **Plan filters name where a plan lives** - Filters read My vault, then each
  org, then Commons. A plan may carry a `topic:` line to add its own filter,
  and a filter with one plan stays hidden.
- **A plan shows when its actor runs** - A play icon marks the plan whose
  actor is running, so a long turn is visible from the list.
- **Terminal sign-in asks for the code the terminal prints** - The sign-on
  page asks for the six digits `realness login` prints and sends nothing
  until they match, so a program that opens the page unseen gets nothing.
- **Sign out sits above Advanced** - The account page offers Sign out before
  the tools Advanced reveals, not after them.

## v3.0.9 - 2026-12-09

- **Chat remembers after a break** - A pause no longer starts chat over;
  it keeps the whole conversation.
- **Long chats stay quick** - Chat draws the newest turns and shows older
  ones when you scroll up.
- **Chat talks in pages and items** - Replies name a plan by its title and a
  poster by its number or link, never a file, folder, or command.

## v3.0.8 - 2026-12-09

- **A plan tells its story in the Vault** - A plan with a Promote section
  gets a Work and Story switch. A finished plan opens on its story.
- **Diagrams color their series from Realness** - Charts with several series
  use the Realness fills in place of their own colors.
- **A plan opens without waiting for the list** - The plan an address names
  is read on its own first, so it shows while the full list loads.
- **Buying credits asks for a card and an email only** - Checkout takes card
  payments, keeps the phone field off, and asks for a billing address only
  where a card network demands one.
- **A fresh server opens a note without reading the vault** - The itemid of
  every note is kept as one page per person, so the first read on a new
  instance costs one page and one note, not the whole vault.
- **Index pieces are pages only** - The old JSON pieces are gone from the
  bucket and the code no longer reads or writes them.
- **The Vault list stops walking every member** - The plans others share are
  kept a minute, so opening Vault no longer reads each person's plans.
- **A vault index builds in a third of the time** - Notes are read 48 at a
  time instead of 16, so the first read on a fresh instance is quick.
- **Chat keeps its own notes out of your words** - After a break, the short
  handoff chat writes to itself no longer shows as a message of yours, and it
  no longer repeats its own opening line.
- **Chat carries no Vault link** - The menu already has it. Chat still names
  the file that waits.
- **Vault about shows the Vault** - In place of four descriptions, the page
  carries real shared plans, one action, and a short list of what is inside.
- **A dropped cloud request is tried again** - One network reset no longer
  fails a read or a start-up index.
- **Shared search starts warm** - The sync server builds each shared folder's
  index at start-up, so a first question no longer waits two minutes.

## v3.0.7 - 2026-12-08

- **Session search stays light** - The sync server drops each person's
  index as it finishes, so a network-wide search no longer runs out of
  memory.

## v3.0.6 - 2026-12-08

- **Search other people's sessions** - `remember` widens to the sessions
  other people shared when asked; `realness vault sessions` asks the sync
  server.
- **Waiting files on the Vault page** - Files that wait in quarantine are
  listed above the plans, each with Approve and Reject.
- **Vault about** - The About page gains its Vault side, with the
  experiences tabs on both.
- **Hide thinking** - Chat offers a button that folds away the thinking
  while it is open.
- **Chat writes your plans** - Markdown chat writes reach the cloud vault
  as you; a new plan opens, and the rest waits.
- **Shared orgs in chat** - Chat lists the orgs you are in and searches
  their pages; each org carries its short name.

## v3.0.5 - 2026-12-05

- **Actor time per day** - Each halo reports owner hours by day;
  `realness costs` sums the month from those days.
- **Free actor time, then credit** - Past the daily free time with no
  credit, chat answers "payment required".
- **Actor price** - `npm run actor-price` shows what an actor hour costs.
- **Chat reads past sessions** - Chat always has `remember`, and reads the
  planning skill on a plan page.
- **Quieter sync line** - A turn says nothing when no file arrived or waits.
- **Account order** - Notifications moved below organizations.
- **Chat's actor sees the vault as sync has it** - At each turn start an
  actor pulls the folders that changed, and drops files the cloud deleted.
- **Lapsed chat keeps your words** - The handoff after a long gap leaves
  the page JSON out of "Earlier in this chat".
- **Animations reads the poster plan** - The skill points at Poster
  Decompression, and keeps one dependency list for its models.

## v3.0.4 - 2026-12-05

- **Cost per person** - `realness costs` shows each person's actor hours
  and model cost for the month; each halo reports its owners' hours.
- **Checkout returns to Account** - After buying credit, the person lands
  back on Account and sees the new balance.
- **Ship steps the version** - `npm run ship` makes 3.0.4 from 3.0.3;
  `npm run ship -- --alpha` makes a letter release.
- **Plan diagrams** - A plan page shows once its diagrams are drawn.

## v3.0.3 - 2026-12-03

- **Chat keeps its sessions** - After each turn, a chat is saved as a
  session page in `vault/Sessions/`, where `remember` reads it.
- **Chat runs pi's own tools** - Chat lists every tool pi's extensions
  register and runs them on the person's VM, with code mode in the browser.
- **Skills name their rooms** - A skill marked `rooms: mac` stays out of
  chat; chat offers pi's prompts as slash commands.
- **Posters save whole from chat** - Chat draws each poster in its own
  box, so a saved poster holds every layer.
- **One home link** - The logo always links to the Realness home.

## v3.0.2 - 2026-12-02

- **Edit a poster's shapes** - `/vault/poster` opens a poster beside a
  plan with the mask pen and saves it back to the plan's folder.
- **Chat saves posters with the page tool** - Chat treats the page as the
  database and runs on the actor a plan names.
- **Item links open in the vault** - A link such as `/+A/plans/...` opens at
  `/vault/+A/plans/...`.
- **`realness link`** - On the Mac, takes the jobs realness.online asks for
  once a minute while the local halo is up; it never wakes the halo.
- **Scouts skip a repeat role** - A find with the same company and role as
  one on the page is a repeat, even at a new link.
- **Lighter poster viewer** - The live shadow texture and HTML-in-canvas code
  are gone.

## v3.0.1 - 2026-11-30

- **Orgs are added in chat** - The Account page lists your orgs and their
  people; the forms to add people, hand over, and make an org are gone.
- **Your avatar in the top bar** - The account icon shows your avatar when you
  have one, else the silhouette.
- **Cloud chat returns its edits** - After a turn that ran on the VM, the chat
  sends its changes back to the Mac; a chat with no VM starts none.
- **Trusted sync** - The Mac vault and org folders sync two ways; a write the
  Mac does not own is refused with a warning.
- **Quieter loading** - Sign-in and plans show a working icon instead of text.

## v3.0.0-z - 2026-11-16

- **Pricing shows up in search** - Each tier, Endorse, Teams, and
  Enterprise, is its own page that Google can index, and `/pricing` sends
  search engines to Endorse.
- **Docs is the one copy search sees** - `documentation.md` points search
  engines to `/docs` and leaves the sitemap.
- **Search can follow the home page and Privacy links** - robots.txt lets
  Google read `/?from=...` links and the `/privacy` redirect.
- **A parked VM leaves the watch within a minute** - The watch reads machine
  and disk state every minute and service health every five, while the paid
  billing export stays on its hourly read.
- **A quiet chat stream closes itself** - A chat/events stream that sends
  nothing for five minutes is closed, and the browser waits for your next
  message instead of reopening it, so a forgotten tab stops waking the VM.
- **A stale tab cannot wake a VM** - The gate answers 404 for an actor the
  halo no longer reports instead of starting the machine.
- **Scouts check the ground before they spend** - A run clears free space and
  takes a fresh Chrome copy first, and a probe reports the gate result without
  using the run.
- **Login-only pages read with the saved cookie jar** - A reader fetches the
  server-rendered page with the jar and falls back to a browser copy.
- **Scout finds land in their plan's Finds section** - The digest and mail
  scouts write each day's finds newest first.

## v3.0.0-y - 2026-11-04

- **The header stays still between views** - Every header bar has one
  height, so the page no longer jumps when you move between Thoughts, chat,
  and the other views.
- **Pricing, Prints, and Legal are back in the nav** - They were hidden at
  every width. On a phone they fold into a menu that closes when you pick
  one; the account icon sits beside the logo.
- **Phone layout lines up** - The footer stays at the bottom as the browser
  toolbar collapses, chat spaces its input evenly, and the About page shows
  at once.
- **/pay opens without signing on first**
- **Your notes have their own page** - /vault reads your notes through
  sync, and links each published note to its page on your site.
- **Published sites list their pages in one index** - A note finds its
  published page by its itemid.

## v3.0.0-x - 2026-10-31

- **Your VM wakes even when another took its network slot** - It moves to a
  free one instead of refusing. Tab from chat no longer errors while the
  terminal is still opening.

## v3.0.0-w - 2026-10-31

- **The terminal opens after your VM wakes from disk** - Pi starts on its
  own again: the first keys reach the shell instead of being dropped, and a
  stuck start retries. If Pi still fails, the terminal opens at a shell
  prompt instead of never appearing. Existing VMs pick this up on their
  next wake.

## v3.0.0-v - 2026-10-31

- **Chat no longer wakes the halo** - Only opening the terminal does. Chat
  answers in the browser; its bash tool starts your VM on the first command.
- **`npm run watch` tracks production on GCP** - It reads production sync
  with your saved sign-in and only the `realness-online` project, even while
  the local stack runs. It renews its sign-in after a 401. Model spend
  counts calls and tokens, so free-model use shows instead of "no model use".
  Cloud spend reads production's own billing export in `realness-online`.
- **JetBrains Mono in the terminal** - With Nerd Font icons, so LazyVim and
  Doom show their symbols. It loads only when a terminal opens. Panes get
  even padding on every side.
- **Neovim and Emacs in every terminal** - `nvim` opens LazyVim on Neovim
  0.12 and `emacs` opens Doom, with the owner's theme, plugins, and keys,
  installed in the image so they start offline. Your own config in
  `~/.config` wins.
- **Terminal prompt like your Mac's** - Gray time, git branch, yellow folder,
  and the cursor on its own line.
- **Split the pane you're in** - Option+Space then `\` splits the focused
  pane to the right, `-` splits it below, arrows move to the pane on that
  side, `[` and `]` step between panes. Option+Cmd keys go back to the
  browser and the Dock.
- **Account back in the site nav** - The account icon sits beside the logo
  again, not in the Thoughts header.
- **Chat stays where you left it** - Reloading keeps chat open or closed as
  you had it.

## v3.0.0-u - 2026-10-30

- **Background workers allowed** - The site's security policy lets the app
  start its own background workers, including ones built in the browser.
- **Quieter poster loading** - When an archive repeats a poster you already
  have, the console notes it quietly instead of warning.

## v3.0.0-t - 2026-10-30

- **Posters arrive zipped** - Sync sends a poster's stored gzip as is: a layer
  is about 17 KB on the wire instead of 63 KB.
- **Posters stay at the edge** - The CDN keeps a poster's layers for a year
  and the browser for a day; a poster's own page re-checks every minute, so a
  sale shows quickly and a deleted poster leaves viewers within a day of the
  next release.

## v3.0.0-s - 2026-10-30

- **Your files go through sync** - The app reads and writes through the sync
  service at `/v1`; your browser no longer talks to storage directly. Public
  posters are cached at the edge, so a second look loads from nearby.
- **Posters load each layer once** - A poster's picture and its layers share
  one request instead of asking twice.
- **Pi 1.4.0 on actors** - Actors run the new Pi; actor scripts are Node and
  bash only.
- **Split panes work like terminals** - A split pane shows what you type,
  starts each line at the left, and knows its size.
- **Your actor searches your vault** - `realness vault search` and
  `realness vault note` ask your Mac's index instead of keeping a copy.
- **Lighter actor recovery** - A new actor keeps sessions packed and leaves
  older ones in storage: about 300 MB instead of 720 MB.
- **Diagrams follow light and dark** - Diagrams switch with your system's
  appearance right away.
- **Pages work offline** - Shared PWA settings for the app, blog, and plans;
  checks prove offline loading and clean canonical URLs.

## v3.0.0-r - 2026-10-26

- **Services prove what they run** - Sync, proxy, and gate answer
  `/v1/release` with their version and a hash of their files, and every
  release checks it.
- **Verify waits out a slow deploy** - A file or service that has not landed
  yet is checked again for up to three minutes before the release fails.
- **A stopped release can finish** - `npm run ship -- --resume` picks up
  where a release stopped, without a new version.

## v3.0.0-q - 2026-10-26

- **The harness syncs zipped** - Every harness file is stored and sent as
  `name.gz`, and its version is the hash of those bytes, so stores pass files
  through untouched. Your checkout stays plain.
- **Deletes go to a server trash** - A deleted file is kept for 30 days;
  `realness trash` lists it and `realness restore` puts it back.
- **Sync dry run** - `realness sync --dry-run` names every push, pull, delete,
  and conflict without writing anything.
- **Sync records know their server** - Switching servers starts a fresh
  record instead of deleting files.
- **Local, then production** - An explicit sync to the local stack runs again
  against production unless the harness is held local.
- **Posters from production** - `realness local pull posters` brings
  production posters down, replacing local copies.
- **Statement history fixed** - Older statements show again.
- **Harness layout** - Tools moved to `.pi/bin`, harness rules to
  `.pi/agent/APPEND_SYSTEM.md`, and your own rules to the root `AGENTS.md`.

## v3.0.0-p - 2026-10-21

- **Account icon in the site nav** - The account link is now a
  silhouette icon, labelled with your name for screen readers. The Legal link
  left the nav.
- **The halo keeps serving after a failed reply** - A streamed reply that fails
  partway no longer takes the halo down.
- **Existing actors get the current guest agent** - Actors created before an
  update pick up the current guest agent when they boot.

## v3.0.0-o - 2026-10-19

- **One build per release** - The release publishes the file list of the build
  it deployed, not of a separate build that ran before.

## v3.0.0-n - 2026-10-19

- **The working ring reaches the top of the screen** - The ring was pinned to
  the phone safe area, so its top edge stopped below the clock and status
  icons. It now sits on the screen edge on all four sides.

## v3.0.0-m - 2026-10-19

- **An open tab picks up a new build** - The worker claims the page it installs
  on, and a page it has never controlled still looks for a newer build, so
  leaving and returning loads the newest build.

## v3.0.0-l - 2026-10-19

- **Reading back through chat keeps your place** - A new message no longer pulls
  you to the input. A button and the G key take you to the newest message when
  you are ready.

## v3.0.0-k - 2026-10-19

- **One command releases** - `npm run ship` takes the next version, tags it,
  releases it, deploys every target whose inputs changed, and verifies. It
  refuses a worktree that does not match its tag.
- **The proxy reports a day of calls** - `GET /usage` returns every person's
  rows for one day with totals, or a daily series for up to 31 days, behind an
  operator bearer secret.
- **A person's calls read as a report** - `realness <environment> report` groups
  calls by model, provider, and client with p50 and p95 latency, cache hit rate,
  and cost.
- **Each model call can export a span** - The proxy writes one OTLP/HTTP span
  per call when an endpoint is set, and leaves out the payer phone.

## v3.0.0-j - 2026-10-19

- **Every call records who made it and how slow it started** - Usage rows keep
  the caller's user agent, the upstream provider, the time to first reply chunk,
  and cache reads and writes. Older rows read back as empty and zero.
- **An operator can read a day of use** - `GET /usage` returns one day's rows
  with totals, or a daily series for up to 31 days. It needs a bearer secret and
  stays switched off until one is set.

## v3.0.0-i - 2026-10-19

- **Chat is a pane, not a page** - The chat view is gone; the chevron opens and
  closes chat beside whatever you are reading.
- **Sessions live in your vault** - Every session reads and writes the vault,
  with no separate local store to drift out of step.
- **A stuck poster can be removed** - An upload that fails or goes quiet for
  90 seconds is marked as an error, and you can drop it from the queue.
- **A lone poster sits centred** - A day with one poster shows it centred at
  two thirds width.
- **The compose box centres itself** - It spans the page, then narrows to one
  column and centres when you start typing.

## v3.0.0-h - 2026-10-18

- **Chat starts in your browser** - Answers begin at once, before a terminal
  wakes.
- **Bash hands over to the terminal** - When a request needs a shell, the
  conversation moves to terminal Pi and continues there.
- **Terminal trouble stays in the terminal** - Chat keeps working when the
  terminal fails to start.

## v3.0.0-g - 2026-10-17

- **Halo in the monitor** - The service watch labels its machine panel HALOS.
- Old loop and startup names are no longer accepted.

## v3.0.0-f - 2026-10-17

- **Sharper terminal graphs** - Braille dots, bar blocks, and box lines draw
  to the cell edges, so charts in the terminal join up cleanly.
- **Faces on posters** - A poster's author shows as a small profile chip.
- **Halo, by name** - Waking and the loops view call the machine a halo.

## v3.0.0-e - 2026-10-17

- **Two tabs, one terminal** - A tab that loses the terminal to another tab
  says so, and a tab you come back to reconnects at once.
- **Pi is there when you wake** - A woken computer shows Pi without a
  reload.
- **Your desktop syncs to Realness** - `realness sync` on your own computer
  reaches your Realness files.

## v3.0.0-d - 2026-10-16

- **Startup speaks plainly** - Waking shows steps like "Waking up" and
  "Bringing back your files", with a clock that counts every second.
- **Chat is ready to type** - Showing chat puts the cursor in the message
  box.
- **A cursor you can see** - The terminal cursor blinks when the terminal
  has focus and shows as an outline when it does not.

## v3.0.0-c - 2026-10-16

- **Chat is ready when you are** - Chat opens straight to the conversation.
  Send right away; your message shows while your machine wakes, then Pi
  answers. Problems show only if waking fails.

## v3.0.0-b - 2026-10-16

- **Chat waits for your machine** - A message sent while your machine is
  waking stays in the box, then sends as soon as it is ready.
- **A quiet terminal lets it sleep** - An open terminal no longer keeps your
  machine awake when nothing is happening; your next message wakes it.
- **Long replies sync whole** - Replies over 24 KB no longer cut off.

## v3.0.0-a - 2026-10-15

- **Your own computer in Realness** - Signing in gives you a private
  machine with Pi, a terminal, and chat. Your files sync to it and back.
- **It sleeps when you leave** - The machine stops after you go idle and
  starts again when you sign in, in about a minute, showing each stage.
- **Closer to the West Coast** - Realness services now run in Los Angeles.
- **Statement editing stays in the feed** - Tap on touch, double-click on
  desktop, or use Tab then Enter. Drafts survive a sync refresh, line breaks
  stay intact, and saving a caption keeps its poster open.
- **Touch callouts stay off app controls** - Native text selection stays
  available inside editors and on desktop. Haptic switches keep their native
  click path. Builds now check the Safari selection rules.

## v2.10.7 - 2026-10-06

- **One Realness install** - Realness builds, tests, and checks from the
  Realness root with Vite+; its published packages link in by `file:`.

## v2.10.6 - 2026-10-04

- **Thoughts sync as notes** - Folder sync writes one titled markdown note per
  thought, with `itemid`, `created`, and a `statements:` list, so the files open
  as notes and keep every statement's time.
- **Downloaded posters keep their layers** - Layer opacity is written into the
  exported SVG, so a downloaded or synced poster matches the screen.
- **Older sync folders refresh themselves** - A format version makes sync
  rewrite files written by an earlier build instead of trusting them.

## v2.10.5 - 2026-10-03

- **A print's page offers its editions** - The thought and the poster read in the
  background now. Words a visitor may not read no longer hold up the prices.

## v2.10.4 - 2026-10-03

- **Every print has its own page** - A print opens at `/prints/<id>` instead of a
  dialog: the poster, the thought it was made with, the three editions, and a
  share button. The page shares as that print, with its own image in the link
  preview. The shop's grid is now only the way in.
- **Prices read as one row** - The three editions sit side by side on a phone
  rather than stacked.
- **Long press stays in the app on iOS** - Long pressing a poster while the 3D
  view is on no longer offers Safari's Copy / Look Up / Translate menu over the
  poster.

## v2.10.3 - 2026-10-01

- Saved files now end in `.html`; files under the old `.html.gz` name still open.

## v2.10.2 - 2026-10-01

- Open tabs now pick up new deploys: when the page is hidden and idle, it activates the new version and reloads.
- New saves are stored gzipped in the cloud.
- Pinned dependency versions.

## v2.10.1 - 2026-09-29

- **Print editions per poster** - One $5 print, one $100 print, and unlimited
  $500 prints. The dialog lists all three prices without borders and marks
  sold editions with dots. Sold posters still open, and closed dialogs no
  longer block clicks. The page shows the 21 newest posters.
- **Production poster source** - The site now reads the same Firebase project
  as the print checkout and sale webhook.

## v2.10.0 - 2026-09-28

- **Prints are for sale** - `/prints` lists the posters finished by hand and
  shipped, priced at what the next sale costs right now. The ladder is global:
  the first print sold anywhere is $5, the second $100, and every one after that
  $500, with Stripe keeping count. A print sells once. Sold prints wear a red
  dot, and one that sells while your tab is open turns into a dot on its own.
- **Footage to artwork** - Realness traces your footage into layered artwork.
  Realness, an optional harness, can run that tracing frame by frame and make
  a video. You choose the footage and finish the art. About lists it, and the
  guide's "Converting a video" shows how. Using Realness never requires it.

## v2.9.3 - 2026-09-07

- **Google could not make sense of the site** - the homepage never said which
  URL it was, so a link with tracking junk on the end looked like a second
  homepage. The license page was listed in the sitemap and blocked in the same
  breath. And /privacy answered like a real page, then moved you to the terms
  page once the app loaded, which a crawler never sees. It is a redirect now.

  - **Tracing a poster no longer needs a build** - `npm run poster` drove a copy
    of the site it started itself. It uses the deployed site, the way
    `poster:video` already did. Point `REALNESS_URL` somewhere else to override.

## v2.9.2 - 2026-09-02

- **Signing in on a phone gets past the captcha** - when Google decided to ask
  for the picture puzzle, the puzzle opened behind the sign-in window and there
  was no way through. The window used to sit in the browser's top layer, which
  paints over everything regardless of stacking. It is a normal window now,
  with its own scrim and Esc to close, and on a phone it takes the whole
  screen instead of floating as a card.

- **A downloaded poster is the drawing, nothing else** - the PNG used to come
  out with the realness icon burned into a corner.

- **Making a movie from a poster moved to the harness** - `npm run
  make:animation` from the realness root does what `render-poster-video.js`
  did inside this repo. The driver page and the documentation say so, and the
  prompt the page hands a coding assistant points at the new script.

- **Posters say what they are in a way other readers can follow** - the
  microdata types were relative paths, which only made sense to us. They are
  full `https://realness.online/...` addresses now. Posters saved before this
  still read fine.

## v2.9.1 - 2026-08-22

- **Other people's thoughts show up again** - a contact's writing was cached
  the first time you read it and never checked again. Signing out and clearing
  the app was the only way to see anything new they wrote. Sync now checks each
  contact's thoughts on its own, rather than waiting for something about their
  profile to change - posting does not change a profile, so it never did.

- **A sync that fails tries again** - the eight hour clock was set before the
  work, not after. A tab closed mid-check, or one file erroring, and the app
  believed it had caught up and waited another eight hours.

- **Everyone has a profile from the moment they sign in** - a person who never
  edited their name had no profile file at all, so the phonebook could only
  show their phone number. Same for thoughts: nothing was written until you
  wrote one, and every read of them asked for a file that was not there.

- **The poster driver page explains itself** - it used to apologise for being
  undressed. It now shows how to call it, how to trace a movie from the
  terminal, and hands over a prompt you can paste into a coding assistant.

## v2.9.0 - 2026-08-18

- **Turning mosaic or a layer off lets it leave** - it used to vanish on the
  same frame. It now fades out, then goes. The menu and grid do the same, and
  they stay in the page so they can; the geology layers still unmount, one
  beat later.

- **A layer key with mosaic off now shows that layer alone.** It used to do
  nothing you could see. The group comes back carrying just that layer.
  Background stays; it is the ground the others sit on.

- **Arrow keys pan the poster** instead of jumping by slice. Hold to pick up
  a little speed. Home still centres.

- **Mosaic still builds up when you turn the group on** - cutouts arriving
  one by one used to look like five separate presses, and the stagger
  dropped. The entrance now holds for the whole arrival.

- **The sign-in window keeps still while it works** - it used to shrink around
  the three dots between steps, leaving them crowded against the close button.
  The window now holds its size, the dots sit in the middle of it, and they are
  the same clay as its border instead of looking like a second button.

## v2.8.6 - 2026-08-16

- **The name field says "Name" once** - it used to say it twice, as a heading
  and again in grey inside the box. The grey one is gone, and the heading is
  now what a screen reader announces.

## v2.8.5 - 2026-08-16

- **Signing in no longer takes over your settings** - the account page was two
  different pages wearing one address: a phone number form when you were signed
  out, your settings when you were signed in. Signing in now happens in a
  window that opens over the page, so the settings are always where you left
  them - and folder sync, which never needed an account, is there whether you
  sign in or not.

- **Wipe is a real button** - clearing what Realness keeps in this browser used
  to be a small grey word tucked under the sign-in form. It sits with the other
  settings now, and it asks before it clears anything.

## v2.8.4 - 2026-08-16

- **Your avatar comes back** - while the poster listing was wrong, every failed
  look-up was written down as "this file does not exist", and that note outlived
  the fix. Realness now forgets those notes the moment it hears from storage
  what you actually have.

## v2.8.3 - 2026-08-16

- **Posters you made on another device show up again** - the listing of your
  posters was being rebuilt from whatever this device happened to have on hand,
  and nothing ever asked storage what was really there. Work made on your phone
  stayed on your phone. It now asks, and mends itself the next time you open
  Realness.

- **Avatars are not blank circles** - same cause. The list that says where older
  posters were filed away was being wiped, and an avatar is usually one of the
  oldest posters you have, so it could not be found.

## v2.8.2 - 2026-08-16

- **Ask an AI to help you run your own Realness** - the ready-made prompt now
  sits on the License page and in the documentation, under "A Realness of your
  own", with a word about what it is. It used to be an unlabelled button on the
  pricing page.

## v2.8.1 - 2026-08-16

- **Terms and pricing now match the license** - Realness is GPL, so you can
  already run it, change it, host it and use it commercially without paying.
  The paid tiers are for the written agreement procurement asks for, and to
  keep the project going.

## v2.8.0 - 2026-08-16

- **Your posters can be lava lamps** - the layers drift between shapes, slowly,
  never quite repeating. It leans on the GPU, so it stays off until you ask:
  turn on Animate, then Lava lamp under it, in Preferences or on the About page.

- **Name the things in your picture** - the mask pen (the ✎ in the poster menu)
  groups mosaic cells into subjects: a face, a flower, the foreground. Press and
  drag to grow a selection through cells of a similar tone, press again to
  erase. Subjects now save with the poster and come back when you open it, each
  with its own color, a name you can edit, and a two-tap remove. Opening the
  pen turns mosaic on if it was off.

- **Pinch to zoom works on posters again.** Swiping between them is unaffected,
  and no longer eats the tap on posters that already fit the screen.

- **Tapping the caption no longer toggles the poster switch** - the switch's
  label had grown to cover the 3D viewer and the whole caption, so a tap meant
  for a subject button or a rename field landed on the switch as well.

- **Your own posters show up when you haven't signed in.**

- **The license is GPL-2.0 and now says so** - `/license` used to redirect to
  the pricing page. It's a real page now with the copyright notice, the
  no-warranty disclaimer, where to get the source, and the full text. The Terms
  link to it instead of describing a license we don't use.

- **The 3D viewer got its lighting redone** - drama lights and single-ink
  strokes. Behind an opt-in preference, it can also texture the model with the
  live, morphing poster instead of a still.

## v2.7.4 - 2026-08-09

- **You can make posters from a whole folder of photos now** - point
  `npm run poster` at a directory instead of one image. Add
  `--formats svg,png,psd,glb` to pick what comes out. GLB is new to the command
  line, so a 3D model no longer has to come from the menu.

- **Batch renders were writing empty posters** - if a poster's layers had not
  finished saving, the file still came out perfectly well formed with nothing
  in it, and nothing noticed. A render now waits for every layer to be stored,
  checks the tracer found something, and names the frame when it did not. Only
  one poster is drawn at a time, so two can no longer be half-drawn at once.

## v2.7.3 - 2026-08-06

- **Video renders were leaving frames blank** - the renderer photographed each
  frame before its poster had finished drawing, and a blank frame still writes
  a perfectly good file, so nothing caught it. It waits for the poster now and
  will not write an empty frame. Renders also carry the clip's audio and work
  at any width.

- **The pricing page would not scroll on a phone** - swiping sideways moves
  between tiers, and a thumb scrolling down drifts sideways as it travels. So
  every scroll changed the tier, and changing tier put you back at the top of
  the page. A swipe now has to travel further across than down, and moving
  between tiers keeps your place.

## v2.7.2 - 2026-08-06

- **Posters now render for a whole video, not just a single still** -
  `npm run poster:video <clip>` extracts every frame of a clip, traces each one
  in a pool of parallel headless browsers, and stitches the traced frames back
  into an mp4. Frames already rendered are skipped on rerun, so an interrupted
  batch resumes where it left off instead of starting over. The tracing runs
  against the deployed site (override with `REALNESS_URL`), so a render never
  depends on a local build being present or current.

- **A screen reader announced something that is not there** - the feed ends in
  an invisible marker that asks for the next page of history when you reach it,
  and it was meant to be hidden from assistive technology. `aria-hidden`
  written with no value is the empty string, which means nothing at all, so the
  marker was read out like any other item in the feed. It says `true` now.

## v2.7.1 - 2026-08-05

- **The footer island sat too close to the bottom edge** - it was pinned one
  base-line off the viewport. It now sits at one and a half.

- **Statements stopped years short of the beginning** - they archive into whole
  sections saved under a timestamped filename, and that timestamp is also one of
  the statements inside. Asking for the page id therefore found that one
  statement, so a page of history read as a single sentence and everything
  behind it stayed shut. The section still carries the plain
  `/+author/statements` id, so realness asks it for its list. Every archive
  opens, back to the first thing you ever wrote.

- **Posters never paged past the first screenful on a profile** - a poster
  coming into view is what asks for the next page of history, and the line
  listening for it was written so that Vue ran the handler once while drawing
  the page and threw the result away. Nothing was ever told a poster had been
  seen, so nothing ever asked for more. Both feeds reach the oldest poster now.

- **A thought that came into view three times fetched the same page of history
  three times** - a day can bring several thoughts on screen in one frame, and
  each read the list of pages already seen before any of them had written to it.
  The duplicate statements then collided as list keys and the feed stopped
  drawing where they landed. One page loads at a time per person, and a
  statement that arrives twice is only kept once.

- **The oldest thoughts would not open** - a thought written alongside a poster
  is drawn as that poster's overlay rather than on its own, so there was
  nothing to report it had come into view, and coming into view is what asks
  for the next page of history. The oldest thoughts are exactly the ones riding
  under posters, so history stopped where they began. The poster now speaks for
  the thought it carries.

- **The synced folder was missing everything before the newest page of
  statements** - it read the index and stopped, the way the feed used to. It
  walks every archived page, so `notes.md` holds the whole library.

- **Thought folders repeated the year in every name** - they already sit in a
  folder named for their year, and the current year is the one you are standing
  in. `2019/2019-12-08 Sunday morning` is now `2019/12-08 Sunday morning`. Still
  sorts by date; the part that varies is easier to find.

## v2.7.0 - 2026-08-03

- **Exported video did not move the way the poster does** - the export reimplemented SVG animation rather than reading it. It parsed `dur`, `values`, `keyTimes` and `keySplines` off each `<animate>` and solved the easing curve itself, so every frame was a second, independent guess at what the browser was already drawing, and the two drifted apart. Each frame now seeks the poster's own timeline and copies what the browser computed there - `animVal` for geometry, computed style for paint. Easing, `keyTimes` and repeats come out exactly as they look on screen, because they are the same numbers.

- **Video exports ran at a fixed crawl no matter what the animation preference said** - the export pinned its timeline to `crawl` and sampled three poses a second, holding each for four ticks of the 24fps file and cross-fading between them to cover the gap. It renders one frame per tick at the speed you set now, so the video is paced like the poster in front of you. With no audio dropped on it, the video is one full cycle at that speed.

- **A song longer than one animation cycle froze on the last pose** - covering the extra time meant wrapping the render clock back to the start of the cycle by hand, and anything the wrap did not account for held still until the track ended. The animations repeat indefinitely on their own, so the export just keeps seeking and the poster keeps moving for the whole song.

- **Your track was re-encoded on its way into the video** - audio was muxed as 192 kbps AAC, so a file that had already been through a lossy encoder took a second pass before it reached your DAW. `.mov` carries PCM natively, so the decoded audio is written through untouched.

- **Exporting a poster that had scrolled off screen produced a blank video** - posters are marked `content-visibility: auto`, which lets the browser skip rendering one that is not on screen, and the export rasterized those skipped frames as empty. The poster is held visible for the length of the export.

- **The favicon was a grey smudge in the tab** - the mark is a mosaic, and at
  16 pixels a single tile is about a pixel and a half wide, so the tiles blur
  into each other and the whole palette averages out to grey. Only the favicon
  and Safari's pinned tab draw the mark from the top of `icons.svg`, so that
  drawing now crops tight and fills flat, with the palest tiles darkened enough
  to hold their shape against a dark tab strip. The mark everywhere else in the
  app is untouched.

- **Pressing the realness mark left it stuck on its solid fill** - a press snaps the six tiles together and swaps the mosaic for flat colour; letting go is supposed to fade back. The rewind that resets the drift animations collects `getAnimations()`, which hands back CSS transitions alongside keyframe animations, so it caught that fade one frame in and paused it at frame zero. Only keyframe animations get rewound now.

- **The 3D and grid preferences lost their icons** - `preference.vue`'s `icon` prop was renamed `show_icon` (as `icon` shadowed the imported `<icon>` component) and two of the three call sites in the menu still passed the old name, so the attribute fell through to the fieldset instead.

## v2.6.7 - 2026-07-31

- **Nobody could see anybody else** - v2.6.6 closed a hole that let anyone read your follow list, and in doing so took away permission to list the directory of people, so realness could only show you your own posters and thoughts. Reading the directory is allowed again, for signed-in people only. Your follow list stays private, and the phone directory is no longer readable by anyone who is not signed in.

## v2.6.6 - 2026-07-31

- **Your follow list was readable by anyone** - the rule meant to keep
  `relations.html.gz` private compared a whole path against a filename, which
  never matches, so it never excluded the file. Storage rules grant access if
  any one of them says yes, and that single permissive match handed the list to
  any reader, signed in or not. Every rule that can reach the file now excludes
  it by name, and `npm run test:rules` checks `storage.rules` against the
  storage emulator before every commit.

- **Crawlers were locked out of the assets that render the site** - `robots.txt` disallows `/` and allows named paths back, and `/assets/` and `/fonts/` were never on that list, so the CSS, JS, and fonts behind every page we do want indexed were off limits, along with the OG images. All four are allowed now.

- **Your thoughts and posters are on screen the moment you open realness** - the feed used to wait for the whole contact list to come down from the server before it drew anything, even though your own work was already on the device. It draws what it has first, and other people fill in behind it.

- **Anything not yet on your device arrives in half the trips** - fetching a poster asked the server where the file was, then asked again for the file. Those turn out to be the same request, so realness remembers the answer.

- **Scrolling a big feed stopped stuttering** - every person in your feed made realness read through its entire local store, once each. Posters keep six layers apiece, so that added up fast on a long history. It reads once now and shares the answer.

- **Coming back to the tab is immediate** - leaving and returning kicked off filing and cleanup work that had nothing to do with what you were looking at. That runs on its own schedule now.

- **The border only lights up when realness is talking to the server** - it used to come on for anything that took a moment, including work happening entirely on your device, so it never told you much. The feed has its own quiet spinner for loading.

- **A new poster no longer rebuilds the whole feed** - any change used to reload every person on screen. Realness now knows what moved and refreshes just that.

- **Reloading no longer re-reads everyone you follow** - your own profile, thoughts, events and posters reconcile every time realness runs, so anything you make on another device still turns up right away. Reading back through other people's files is the part that runs on a schedule, and a page reload was resetting that schedule every time.

## v2.6.5 - 2026-07-28

- **Only the homepage was indexed** - Firebase appended a trailing slash to `/about`, `/docs`, `/pricing` and `/terms`, so every sitemap URL answered with a 301 and each prerendered page's `rel=canonical` pointed back at the redirecting URL. Search Console had one valid page. `trailingSlash: false` serves the prerendered HTML at the canonical URL.
- **Pressing an icon turned it into a blob** - a rule written for picking out poster layers matched every icon in the app, so holding the gear down thickened its outline until the teeth filled in. The rule only reaches posters now.
- **OG image is a real poster now** - a hand-picked 1280x960 jpg replaces the generated card across `index.html`, the prerender defaults, and the JSON-LD image.
- **OG candidates generated from the admin's posters** - an unlisted `/og-candidates` route mounts each landscape poster and cuts two 1200x630 frames: full bleed, and the same poster under the marketing card copy. A driver script serves `dist` and works the route in headless Chrome over the devtools protocol - no new dependencies, reusing the `CHROME_PATH` the score script already needs. `npm run og:pick` installs a chosen frame as `public/og.jpg` after checking its dimensions.
- **`npm run ship` verifies the version it just cut** - `verify` defaults to the newest GitHub release carrying a manifest, so ship was checking the previous release rather than `package.json`'s version.

## v2.6.4 - 2026-07-25

- **Download menu had no surface over a poster** - the poster footer styled its menus with a descendant selector and then reset `background`/`backdrop-filter` on anything nested, which caught the download sheet along with the author row. Footer menu rules are scoped to direct children now, and the bar's glass moved to a `::before` so the bar stops being a Backdrop Root - nested `backdrop-filter` was sampling the bar instead of the poster, leaving the sheet's blur dead.
- **PNG, PSD, and layer exports cropped the poster edges** - every raster path clones the live `<svg>`, which carries `preserveAspectRatio="xMidY… slice"` to fill its grid cell. `slice` scales to cover the target canvas, so it can only ever crop; export clones now set `xMidYMid meet` to fit the whole viewBox.
- **Download menu rebuilt** - formats are real `<button>`s (focusable, Enter activates) in a column sized to its labels; the per-layer PNG export moved from an unlabelled icon buried in the corner of the PNG button to its own chip alongside it; sheet and chip slide up on the poster grid's easing curve.

## v2.6.3 - 2026-07-24

- **Favicons and OG image matched to the bone-background icons** - `192.png`, `512.png`, and `og.png` were still generated on the old dark surface; the generator now renders them on `bone` with dark text.

## v2.6.2 - 2026-07-24

- **Storytelling mode trapped touch users** - the poster `<svg>` hardcoded `touch-action: pan-y`, blocking the horizontal swipe storytelling scrolls on; and the footer nav (the only way to reach Preferences and turn storytelling back off) unmounted whenever storytelling was on, leaving no touch-reachable escape since the toggle is keyboard-only (`w`). Fixed both: posters allow horizontal pan while storytelling, and the footer stays mounted.

## v2.6.1 - 2026-07-22

- **Homepage was blocked from indexing** - `robots.txt` disallowed `/` with no exception for the homepage itself, and `sitemap.xml` never listed it. Added `Allow: /$` and the homepage entry so Google can crawl and index it.

## v2.6.0 - 2026-07-21

- **Build no longer rewrites `public/sitemap.xml`** - every build regenerated it with today's date, leaving a perpetual uncommitted diff after each deploy. `dist/sitemap.xml` (what actually ships) is unaffected; `public/sitemap.xml` stays as the static checked-in copy until next touched deliberately.

## v2.5.13 - 2026-07-21

- **Folder sync rebuilt** - File System Access API directory handle persisted in IndexedDB, mutex-guarded queue mirrors thought/poster saves and deletes as human-readable files (date-titled thought folders, snippet-named poster SVGs/PNGs) instead of raw itemid dumps. New `sync_svg` preference toggles SVG export.
- **Account page rebuilt** - Sync folder section (choose/re-sync, live progress, Brave detection with a how-to-enable dialog) and notifications now both live under Account, visible ahead of sign-in status resolving.
- **`base-line.styl` split** - constants-only now; the actual reset/root-properties/fluid-type-scale CSS output moves to a new `reset.styl` loaded once from `index.styl`.
- **About hero fade** - tagline and hero poster now fade/rise in with the rest of the hero instead of snapping in or sitting blank; stagger tightened so the reveal settles quickly.

## v2.5.12 - 2026-07-17

- **Verifiable releases** - Keep a changelog `## Unreleased` (hidden on `/docs` until cut); `npm version` promotes and tags, `npm run ship` publishes build-manifest + notes to GitHub. Copy points skeptics at the ritual.
- **useless realign** - views/components drop invented class hooks for markup state, rename `--on-emphasis` → `--contrast`, align with design skill conventions.
- **Markdown as an element stylesheet** - content typography moved from Stylus mixin into `src/style/elements/markdown.styl`.
- **Notification opt-in onboarding** - once per device after sign-in, a modal offers push when the instance supports it.
- **Mosaic logo smalti wobble** - clipped fragment paths on each tile, paced off the glint cycle, for more physical glitter.
- **Preferences markup tidy** - notifications fieldset rename, tweakpane slide simplified to attribute selectors; orphan `grid.svg` removed.
- **`npm run verify`** - deploy checksum CLI defaults clarified; docs updated for independent GitHub-manifest checks.
- **Test coverage surge** - ~2k net test lines across posters, profile, views, sync/persistence, potrace, and utils.

## v2.5.10 - 2026-07-13

- **A pass over the whole codebase looking for real bugs** - storage, components, workers, the tracer and the 3D viewer, read end to end. It turned up saves that could collide and lose each other, a sign-in that could hang, a tracer that could mix one image into another, keyboard handling that failed in the compose box, memory the 3D viewer never gave back, and an upload queue that could stall. Every fix carries a regression test.
- **Cloud archive consistency** - partial poster archive failure now rolls back cleanly instead of leaving orphaned files.
- **Pricing page rewritten as real HTML** - tier content hand-authored per semantic-HTML convention instead of generated from JS data.
- **Poster video export overhauled** - fixed ~8x-too-fast playback, cross-fade frames, 1440p/14 Mbps encode.

## v2.5.9 - 2026-07-11

- **Materials-and-roles design system** - palette converted to OKLCH, materials as static CSS custom properties with derived weights, new `--info` role. Automated contrast/harmony guardrails.
- **`/colors` view** - live palette renderer in-app with swatches, roles, geology demo, Depth demo.
- **Stylus → native CSS migration** - element styles that don't need mixins moved to plain `.css`.
- **Shared `focus-ring()` mixin** - fixed silently dropped keyboard focus indicators.
- **Realness mosaic logo** - placeholder glyph replaced with mosaic mark: palette colors, smalti masks, per-tile drift, color cycle, press-to-flatten via Web Animations API.
- **Pricing split into per-tier carousel** - `/pricing/:tier` drives tier nav, prev/next, touch swipe, all synced to URL.
- **Switched to GPL-2.0** - closed-source-license gap closed; name/logos trademarked outside GPL; commercial tiers as support contract.
- **Drag-and-drop image upload** - photos and SVGs dropped onto the app queue like paste; SVGs resize through the vectorize path.
- Small fixes: dark-mode compose caret, `--basalt-transparent` reference, `clamp()` order bug, button/checkbox style leaks, Colors header, Buy Button iframe reflow, TOC not tracked in git.

## v2.5.8 - 2026-07-04

- **Instance capabilities** - runtime `/capabilities` probe discovers optional features (push, phone integrity); falls back to shipped `capabilities.json` (all off). Firebase auth split into its own vendor chunk.
- **Deleted posters stay gone** - cached posters no longer resurrected; `remove_missing_poster` purges HTML, shadow, geology layers, and cached directories on delete.
- **Root indexable** - home route dropped `noindex` for search engines.
- **Thoughts shell drops after mount** - static `<h1>` removed from DOM once Vue mounts.
- **Preload Lato Light** - closes FCP→LCP gap from font repaint.
- **Dated poster labels** - poster SVGs announce "Poster from <day>" instead of generic "Poster".

## v2.5.7 - 2026-07-04

- **Static LCP shell for home route** - `index.html` renders `<h1>Thoughts</h1>` in `#app` at first HTML parse, gated by pathname. Placeholder `<header>` reserves real header height. LCP 2.0 s, performance 93, accessibility 100, CLS 0.002.
- **Poster SVG labels** - `role="img"` + `aria-label` + `aria-roledescription="poster"`; `aria-label` on avatar toggle, messenger `sms:` link, delete button. Lighthouse accessibility 74 → 100.
- **Fonts cached a year** - `/fonts/**` `max-age=31536000, immutable`.
- **Deleted posters drop from visitor feeds** - missing loads no longer render blank figures.

## 2026-07-03 - Removed EXIF metadata feature

- **EXIF capture + overlay removed** - iOS Photos picker strips camera/date/GPS before our code runs. Deleted exif files, preference, and capture code. Rationale: `docs/monopoly.md`.

## 2026-07-02 - Performance

- **Lazy vectorize on first paint** - `use_vectorize` loads via dynamic import after `rAF`; boot imports ~80KB lighter.
- **Deferred `init_serverless`** - Firebase auth after Vue mount to not block first paint.
- **Trimmed preconnects** - removed 8 unused preconnect/dns-prefetch links; only `firebasestorage.googleapis.com` remains.
- **Lazy InstallGuide + PreferencesMenu** - `defineAsyncComponent` for 242KB video and preferences panel.
- **CLS shell** - `#app` gets `min-height: 100dvh` to prevent layout shift on mount.
- **Stable feed render** - `Thoughts rendered` improved from 4.2s to ~2.7s.

## 2026-07-02 - Support layout, build-time TOC, scroll & swipe

- **Support layout** - site-nav rendered once by `support-layout.vue` replacing 5 hand-rolled copies.
- **Build-time TOC** - `scripts/generate-toc.js` precomputes heading trees; views import static arrays instead of runtime `markdown_toc()`.
- **Swipe-back & scroll** - removed `scrollRestoration = 'manual'`; TOC links use `router-link replace`; `scrollBehavior` handles `to.hash` with smooth scroll.
- **Mobile TOC UX** - larger sub-level fonts, `touch-action: manipulation`, heading `scroll-margin-top` for safe-area.
- **Pricing page** - padding fixes, space between buy button and actions, removed redundant price text.

## 2026-07-02 - Account, performance

- **Require a name** - nameless users redirected to `/account`; validation on save and sign-on.
- **Lazy 3D and download** - `defineAsyncComponent` for viewer and download in poster figures.
- **Smaller first feed page** - `optimize()` caps each author's directory to `SIZE.MAX` (55).

## 2026-07-02 - Discoverability & social previews

- **Open Graph cards** - marketing URLs prerender with full `og:*` and Twitter Card tags.
- **`og.png` (1200×630)** - social image with headline, value prop, CTA.
- **Meta tag pass** - titles, descriptions, `og:image:alt`, `twitter:image:alt`.
- **Sitemap & robots** - crawlable marketing pages in `sitemap.xml`; app shell unindexed.
- **Static docs** - `public/documentation.md` and `public/llms.txt` for crawlers and LLM discovery.

## 2026-07-01 - Early in the v2.5.7 cycle

- **Stripe buy buttons** wired into $100/$500 pricing tiers.
- **Mask subjects** - named path groups with grow-select/erase (WIP).
- **3D mode poster menu gesture** - reveal poster menu in 3D with same gesture as SVG mode.

## v2.5.6 - 2026-06-29

- **Blank duplicate-poster avatars fixed** - visibility-aware canonical election.
- **PSD export** - stroke stripped from shadow fill layers.
- **Statement text selectable**; touch callout suppressed on tappable elements.
- **"Copy prompt" agent buttons** inline in docs and pricing.
- **SSR hardening** - prerender and standalone guards; `var(--base-line)` in viewport-relative `calc()`s.

## v2.5.5 - 2026-06-28

- **Account overhaul** - inline sign-in, web push notification preference, Stripe reduced to CTA.
- **Pricing and legal pages** - ToS simplified (arbitration removed), LICENSE updated, `security.txt` refreshed.

## v2.5.4 - 2026-06-17

- **Install guide** - native install prompt, platform detection, synthetic walkthrough animations (HyperFrames) for iOS/Android.

## v2.5.3 - 2026-06-15

- **Big simplification** - removed phonebook, relations, events, picker; simplified profile/poster menus; expanded docs.
- **Preferences menu** - hints, icons, keybindings; animated silhouette toggle for `only_mine` feed filter.
- **About page refresh** with gallery cap and lore.
- **Archive location map** with self-healing `sync:index`.

## v2.5.1-2.5.2 - 2026-06-11

- **Prerendered marketing pages** and public site structure.
- **About page rebuilt** - integrations, feature list, balanced gallery; archive loading fixes.
- **Frosted-glass styling consolidated**; account UI polish; 3D "haze" renamed to atmosphere.

## v2.5.0 - 2026-05-31

- **Mask pen drawing tool** debuts.

## 2026-05-16 → 05-25 - v2.4.x: 3D posters land

- **3D poster viewer and export tooling** migrated in from `projects/3d`; scene motion refactored with tests; device orientation handling; iOS touch/orientation polish.

## 2026-04 → 05 - v2.3.x: platform

- **Vite+ toolchain transition.**
- **Stripe sponsorship** integrated; profile account hero; homescreen icon management.
- **One poster on the page** - deduplicated rendering; caching and performance work.

## 2026-02 → 04 - v2.0-v2.2: the Thoughts interface

- Interface re-centered around **Thoughts**; navigation removed; color scheme green → blue.
- Safari feed performance; off-screen cutout removal; feed ordering fixes.
- **Sync folder** for poster output export; download-video improvements; landscape poster swipe.
- Local dev setup simplified.

## 2025-10 → 2026-02 - v2.0.0: the rebuild

- Offline/anonymous poster creation synced after sign-in; cutouts and shadows stored for later sync; **PNG and PSD export** alongside SVG; layer naming; dark-mode color-scheme declared.

## 2024 → mid-2025 - v1.5-v1.8: the on-device tracer

- **vtracer (wasm) integrated** - on-device color-region tracer behind mosaic layers.
- Offline actions merged with sign-in sync; iPad standalone detection; preferences and docs growth.

## 2017 → 2023 - origins

First commit 2017-12-20. Realness grew up as a phone-number-identity social PWA - profiles, avatars, statements, events, phonebook - with dark mode by 2018 and steady releases through v1.x. The poster emerged as the core creative object through experiments from 2018 to 2022. Most of that social surface was shed in 2026 (v2.5.3) to focus on posters and thoughts.
