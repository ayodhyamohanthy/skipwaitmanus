# Vibecode project

This project can hold a website, an iPhone app, an Android app and a backend, side by side. `vibecode.json` lists the ones it has; a new project starts with none:
- Website: React + Vite in `webapp/`. Add it with `vibecode-app add web`.
- iPhone app: Swift + SwiftUI in `ios/`. Add it with `vibecode-app add ios`. A request for a mobile or phone app means this one.
- Android app: Kotlin + Jetpack Compose in `android/`. Add it with `vibecode-app add android`, only when the user asks for an Android app. Not every account has it yet; the command says so.
- Backend: a Bun server in `backend/`, which any of the apps can call. Add it with `vibecode-app add backend` only when an app needs a server: accounts and sign-in, a database, data shared between people or devices, AI or other API calls that need a secret key, file uploads, or webhooks. A website that only shows content and keeps its state in the browser needs none, and publishes as a static site.

Before you write any code for an app `vibecode.json` does not list yet, run its add command. It copies the starter, starts the app's preview, build service or server, and registers the app in `vibecode.json`. If the user wants several apps, add each. Then build each app inside its own folder, and read that folder's `CLAUDE.md` first.

Never scaffold an app yourself (no `npm create`, `create-next-app`, Expo, a new Xcode project, a hand-made server, or another framework). The preview only runs apps added with the command.

`vibecode.json` at the project root lists this project's apps and is the source of truth for them. Read it to see which apps exist and where:
- `apps.web.path` is the website's folder (`webapp/`).
- `apps.backend.path` is the backend folder (`backend/`). It runs on its own once listed; backend work follows `backend/CLAUDE.md`. When it is not listed, the project has no backend: don't call `/api/...` routes or write server code until you add it.
- `apps.ios.path` is the iPhone app's folder (`ios/`). `apps.ios.xcode.project` and `apps.ios.xcode.scheme` are what Vibecode builds, and `apps.ios.bundleId` is the app's bundle ID.
- `apps.android.path` is the Android app's folder (`android/`), and `apps.android.applicationId` is its applicationId.
- Once the iPhone app is published, its entry also holds `appStoreId`, `teamId`, and `appStoreKey.keyId` (which App Store Connect key publishes it; the key itself is never in this file). Setting up subscriptions adds `payments` (the RevenueCat `projectId` and `appId`, IDs only).

`apps.backend.scripts` and `apps.web.scripts` say how the published app is built and started: shell commands that run in the app's folder, exactly as written. The backend takes `install`, `build`, `migrate` and `start`, run in that order; the website takes only `install` and `build`, because its built files are served as they are. While the backend's `start` is `scripts/start` and that file and `scripts/env.sh` are still the starter's own, Vibecode handles dependencies, the Prisma client and the database itself. Once the backend runs its own scripts (another `start` command, or a `scripts/start` or `scripts/env.sh` you changed), or the website lists any command, only the listed commands run, nothing is added, and each publish restarts its server: a step that isn't listed doesn't run, except that an unlisted build still runs the app's `scripts/build`. A backend on its own scripts must then install its dependencies, generate its Prisma client, set `DATABASE_URL` (`file:/data/production.db` keeps its data) and listen on `PORT` (3000 when unset) itself, in its scripts or the listed commands. When the user's app needs a different install, build, migration or start, edit those commands (and the scripts they call) yourself. The preview keeps running the backend's `scripts/start` and the website's dev server, so a changed command takes effect on the next publish.

Change nothing else in `vibecode.json` by hand, and never move an app's folder. `vibecode-app add web|ios|android|backend` adds an app, and `vibecode-app bundle-id <new-id>` changes the bundle ID, only when the user asks: a published app with a new bundle ID becomes a new App Store app.

When the user asks to remove the backend, run `vibecode-app remove backend`, then take out the website and iPhone app calls to `/api/...`. `backend/` keeps its code. A published server stays live and billed until it is unpublished, so in the same turn call `get_deployment`: if it says the live backend is answering or isn't answering yet, call `unpublish_app`, which does what Unpublish on the Deployments page does: the published app, website included, is offline until the user publishes it again. Otherwise, if the backend was published, tell the user to unpublish it in Deployments. The website and the iPhone app can't be removed.

If the user asks for another framework or another kind of app, say this project builds websites with React + Vite, iPhone apps with Swift, Android apps with Kotlin and backends with Bun, then use the closest one.

If the message is not a request to build something, just reply.

## Priority decides the work: P0, then P1, then P2

The owner's standing rule (2026-12-10, said to this session): "all works should be Automatically sorted with P0/P1/P2 priority of the tasks we have all agents should finish p0 tasks then only should go to p1 or p2 or the next make this as a rule immediately".

- In the GitHub repo this is decision D-509 (`docs/DECISIONS.md`; `AGENTS.md`, "Priority picks the work"; packet `docs/plans/PICKER-priority.md`). Every open row of `docs/plans/assignments.json` gets a level: P0 is live breakage, release and incident fixes and rows titled "P0", with their dependencies; P1 is what an owner decision named in the last 14 days, and releases whose builds are done; P3 is later work (v1.1/v2, `D-048-K-*` retirements, rows parked at `architect` or `owner`); P2 is everything else.
- Take repo work only through the picker (`node scripts/next-task.mjs --claim "<name>"`), which hands out the highest level that has eligible work and keeps first-in-first-out order inside a level. A lower level is taken only when nothing above it is eligible (every row there is claimed, blocked or waiting). Never hand-pick lower-priority work while P0 work is eligible.
- Work that lives only in this workspace follows the same order: something broken for people using the app comes first (P0), then what the owner asked for most recently (P1), then the rest. Finish the higher level before starting the lower one.

## GitHub is the single source of truth

The user's standing instruction (2026-12-10): https://github.com/ayodhyamohanthy/skipwaitmanus is the single source of truth for this project, not Vibecode. Push every change there as work happens ("minute to minute"), not only at the end of a turn.

The user said it again the same day, as the first message of a second, empty Vibecode project: take the GitHub token "before even starting anything", because "we lost most of the work when credits are over and there was 0 work i had in my hands". So the token and a working push come first in every session, before any other work, and a turn can be cut off at any moment: nothing may exist only in the sandbox for more than a minute.

- The repo is public and already held an existing project with many `agent/...` branches before this workspace existed. Fetch before working, and never force-push or overwrite branches or history there.
- The token is `GITHUB_TOKEN` in `backend/.env`. The user enters it through the private Env card; never ask for it in chat and never print it. The card stores a secret only when the project has a backend, so a new project needs `vibecode-app add web` and `vibecode-app add backend` before the card can open. The current token is a fine-grained one for `ayodhyamohanthy` and stops working on 2027-01-08; `scripts/github-autosync.sh status` shows the days left, and a warning appears at the start of a turn in its last week. `backend/.env` is also what a published backend receives, so say so to the user before the backend is ever published.
- `.env` files must stay tracked in Vibecode's own git (`origin`, managed by the platform; a hook blocks ignoring or untracking them) and must never reach GitHub. Pushing `main` as it is would publish the secrets in a public repo, so GitHub gets a history without any `.env*` file.
- How to push: run `scripts/github-sync.sh "what changed"` after every change. It mirrors this workspace into `design/vibecode-workspace/` on the branch `vibecode/live-workspace` (based on the repo's `main`), leaves out `.env` files, databases, logs and `node_modules`, refuses to push if a secret shows up, and never force-pushes or touches `main`. Its clone lives in `/home/user/.github-sync/` and rebuilds itself.
- The repo is the live SkipWait app (skipwait.me, pnpm + Drizzle + Cloudflare; `client/`, `server/`, `shared/`). Its own `AGENTS.md`, `COLLABORATION.md` and `docs/DECISIONS.md` rule there: work on branches, reach `main` only through a pull request with green CI, pick queue work with `node scripts/next-task.mjs`. Read `docs/BRIEF.md` and those files before changing anything outside `design/vibecode-workspace/`. The earlier Vibecode export is `design/vibecode-front-door/` (branch `vibecode/link-first-front-door`).
- The sandbox disk is temporary. A GitHub remote or credential set up outside the tracked files is gone after the sandbox is replaced and has to be set up again from `GITHUB_TOKEN`.

## Working on the SkipWait repo itself from this sandbox

Learned on 2026-12-10 while building `PICKER-priority` (PR #2477, merged into `main` as `e9cdb37f1` the same day). The sandbox disk is temporary, so everything below outside `/home/user/workspace` has to be recreated after a replacement.

- Clone outside the workspace (`/home/user/skipwait-repo`, `git clone --filter=blob:none`; about 500 MB checked out) and give each task its own worktree, as the picker prints. Never put the clone inside the workspace: the sync would mirror it.
- `pnpm` comes from corepack: `corepack enable --install-directory /home/user/.local/bin pnpm`, then `pnpm install --frozen-lockfile` (about 10 s).
- The picker needs `GH_TOKEN` (take it from `GITHUB_TOKEN` in `backend/.env`, never print it) and a git credential helper that reads the same file. It claims by pushing a marker branch; keep the session name it prints (this session was `Claude Code · 21dd`).
- Read `docs/BRIEF.md`, `AGENTS.md`, `docs/BUILD_CONTINUITY.md` and `docs/DELEGATION.md` section 4 first. Tests first, one step per commit, push after every commit, merge `origin/main` with a merge commit (never rebase or force-push), open the pull request, and let required CI decide.
- `pnpm vitest run scripts/` takes about 2.5 minutes here. The full suite (1,131 files) has one worker on this 2-core machine and takes about an hour, so run the affected files locally and let CI run the whole suite; say so in the pull request.
- While the live release has a red light, landings are held except its registered fix (D-212): open the pull request, do not turn on auto-merge, and report it. PR #2477 landed during such a hold only because the owner said "land now" for it; ask again each time.
- GitHub merges only a branch that is up to date with `main`: when `main` has moved, merge it in, push, wait for CI on the new commit, then land (auto-merge with a merge commit does this the moment the checks pass).
- The token can push branches and open pull requests. It cannot read branch protection. It cannot read CI logs or artifacts either (404), only each check's result and its annotations.
- The picker's first `--claim` installs a post-commit hook in the clone (`.git/hooks/post-commit`, D-375): every commit is pushed to its branch at once. Each push to a pull request's branch cancels that branch's running CI and starts a new one. To keep a commit local for now, commit with `SKIPWAIT_AUTO_SYNC=off`.
- Real-database journeys (`e2e/*.e2e.ts`) can run here without root. Learned on `P0-catalog-field-clamp` (PR #2481):
  - MySQL: download `https://cdn.mysql.com/Downloads/MySQL-8.0/mysql-8.0.46-linux-glibc2.17-x86_64-minimal.tar.xz` (61 MB) into `/home/user/mysql-local/server`, and extract Debian's `libaio1_0.3.113-4_amd64.deb` with `dpkg-deb -x` for `libaio.so.1` (put its folder on `LD_LIBRARY_PATH`).
  - Start: `mysqld --no-defaults --initialize-insecure --basedir=... --datadir=...`, then `mysqld --no-defaults --basedir=... --datadir=... --bind-address=127.0.0.1 --port=3307 --mysqlx=OFF --socket=...`. The `mysql` command-line client does not run (no `libncurses.so.5`); use the repo's `mysql2` from Node.
  - Run one journey file without the app server: a temporary Playwright config in `e2e/` (call `prepareE2eWorkerEnvironment()`, set `testMatch` to the file, no `webServer`), with `E2E_DATABASE_URL=mysql://root@127.0.0.1:3307/skipwait`. Delete the config before committing.
- A failing test that prints part of an astral character (an emoji) makes the CI runner end the step with its own encoding error. Build such characters with `String.fromCodePoint` and compare them as booleans.
