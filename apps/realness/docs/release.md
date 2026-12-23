# Release realness.online

Every ship of `realness.online` ties three things together: changelog story,
tagged commit, and GitHub manifesto. That is what makes
`npm run verify` an independent check. Same `dist/` for deploy and GitHub -
do not rebuild between them. The Firebase account must own the project
(`firebase login` / `firebase use production`).

1. **Write under Unreleased** - bullets go in `CHANGELOG.md` under
   `## Unreleased` (hidden from `/docs#changelog` until you cut).
2. **Cut the version**

   ```bash
   npm version patch -m "chore(release): v%s"
   # or: minor | major
   ```

   Bumps `package.json`, promotes Unreleased → `## vX.Y.Z - YYYY-MM-DD`,
   commits `chore(release): vX.Y.Z`, tags `vX.Y.Z`. Fails if Unreleased is empty.
   Always pass `-m "chore(release): v%s"` so every tag reads the same.

   Which bump - read the Unreleased bullets, not the commit log:

   - **patch** - fixes, performance, build and deploy work, copy. Nothing new
     to do in the app.
   - **minor** - a bullet describes something you can now do that you could
     not before. One feature is enough.
   - **major** - a stored file format, a storage rule, or a URL changes in a
     way an existing install cannot read.

3. **Ship**

   ```bash
   npm run ship
   ```

   Runs `deploy` → `release:gh` → `verify`. Expect `LEGIT` twice (local
   manifesto, then GitHub as root of trust). `release:gh` attaches
   `dist/build-manifest.json` and changelog notes to GitHub release `vX.Y.Z`.

Or step through: `npm run realness -- frontend deploy --env production` then `npm run release:gh` then `npm run verify`.

Anyone else can run `npm run verify` after step 3. Detail:
[verify-release.md](verify-release.md).
