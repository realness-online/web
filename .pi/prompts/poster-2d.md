---
description: Take a poster apart and make it move
argument-hint: '[which poster, in your words]'
---

Which poster: ${@:-ask me}

Find the poster first:

- List my posters from `apps/realness`: `node tools/cli/bin/realness.js ls can://~/posters/`. Each poster is `<created>.html`, the created time in milliseconds; files with a `-layer` suffix belong to it. "Most recent" or "last week" means that number, in my local time.
- Read the one you pick with `realness.js cat can://~/posters/<created>.html` and its layer files, and save one SVG with the layers inlined as `poster.svg` in the sub-project folder. Compare against `poster-3/poster.svg` in the project.
- A path or a date in the words wins. Blog posters in `vault/Areas/Blog/posters/` count when I say "blog".
- Show me the one you picked, with its name and date, and wait for yes. On a tie, list them.
- Name the sub-project with the next free `poster-N` in the project.

Then read `vault/Projects/art-poster-decompression/prompt-2d.md` and follow the prompt in it, with this poster and name.
