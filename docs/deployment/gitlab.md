# GitLab: the repository, its CI, and the mirror to GitHub

The project's main home is the self-hosted GitLab, at
<https://gitlab.tail08e983.ts.net/meddlin/composition> (private, project id 17; decided
2026-12-29). It was made on 2026-12-15 from GitHub's `main` and every tag, and the two
were still level on 2026-12-29. GitHub's other branches (Dependabot's open PRs and old
work) were not copied.

To push to it from a clone:

```bash
git remote add gitlab https://gitlab.tail08e983.ts.net/meddlin/composition.git
```

## CI

[`.gitlab-ci.yml`](../../.gitlab-ci.yml) runs a pipeline for every merge request, and
when you press **Build › Pipelines › Run pipeline**. A plain branch push runs nothing,
so an MR's commits don't run twice.

| Job | What it does | GitHub workflow it matches |
| --- | --- | --- |
| `opengrep` | `node scripts/opengrep.mjs cli desktop web`: the same rules and options as `pnpm opengrep`. Any finding fails it. | `opengrep.yml` |
| `build-web` | Installs `apps/web` and runs `next build` | `build-apps.yml` |
| `build-desktop` | Installs `apps/web` and `apps/desktop`, then `pnpm --dir apps/desktop build` | `build-apps.yml` |
| `build-cli` | Installs `apps/web` and `apps/cli`, builds the bundle, checks `composition --version` | `build-cli.yml` |
| `build-windows` | **On Windows:** the same as `build-desktop` and `build-cli`, in one job. Then it assembles the CLI as the installer will carry it and runs that copy away from the repo | None. GitHub only had the throwaway `windows-spike.yml` |
| `windows-core` | **On Windows:** builds the native app's .NET core, runs its tests, and checks it against the desktop's data layer (`apps/windows/scripts/conformance.sh`) | `windows-core.yml`, its Windows leg |

The build jobs don't wait for `opengrep`. A failed scan doesn't stop a build, and a
failed build doesn't stop the scan. The tests don't wait for either.

The unit tests run in jobs of their own, next to each other. Any failure fails the
pipeline.

| Job | Runner | What it tests |
| --- | --- | --- |
| `test-scripts` | Linux | The repo's scripts, and that GitHub Actions are pinned (`pnpm lint:actions`) |
| `test-web` | Linux | `apps/web` |
| `test-desktop` | Linux | `apps/desktop`, with its typecheck |
| `test-cli` | Linux | `apps/cli`, with its typecheck |
| `test-sync-server` | Linux | `apps/sync-server`, with its typecheck |
| `test-windows` | Windows | The scripts, web and desktop tests again |
| `test-windows-cli` | Windows | The CLI tests again |

These cover what GitHub's `unit-tests.yml` does, except its container smoke test. The
suites run on Node 24, the version Electron bundles, and the CLI's on 26. On the Mac, two of
the desktop's test files crashed (`SIGSEGV`) on Node 22.13.1 and pass on 24, so if they
crash on your machine, check `node --version` first.

### The Mac runner

A **shell executor on the MacBook** (tags `macos`, `arm64`; config in `~/.gitlab-runner/config.toml`, started by `brew services`). So:

- Jobs run straight on macOS as your user, in `~/gitlab-runner/builds`. There are no
  containers. Every job carries `tags: [macos, arm64]`, because the runner won't take
  untagged jobs.
- Node comes from nvm, which each job loads, and pnpm from Homebrew. `opengrep` and
  the desktop and web builds use Node 22. `build-cli` uses Node 26. Both must stay
  installed (`nvm install 22`, `nvm install 26`).
- `opengrep` keeps one copy of the pinned `opengrep_osx_arm64` release per runner in
  `~/gitlab-runner/builds/.tools/opengrep/<version>/`, shared by every pipeline. It
  downloads the binary only when it's missing and checks its SHA-256 every run. The
  rules checkout goes in the job's cache. GitHub's release CDN can be very slow from
  here (about 15 KB/s per connection was seen on 2026-12-15, for a 47 MB file), so
  the first run of a new release can take a while. The job allows 45 minutes. To
  move to a new release, change `OPENGREP_VERSION` and `OPENGREP_SHA256` together,
  and keep the release the same as `opengrep.yml`'s.
- Jobs set `LANG` and `LC_ALL` to `en_US.UTF-8`. The runner starts under launchd with
  no locale, and opengrep's bundled Python then reads its UTF-8 rule files as ASCII
  and crashes.
- `build-desktop` needs Electron's binary, for its license files only
  (`collect-licenses.mjs` runs Electron's `install.js`). Electron keeps the download
  in `~/Library/Caches/electron`, so it's fetched once per Electron version. That
  download also comes from GitHub's release CDN: 121 MB for 45.3.3. Electron 45.3.3
  and opengrep 1.30.2 were both fetched by hand on 2026-12-15/16, with 32-64
  parallel ranged `curl` requests, because the CDN slows each connection, not the
  whole transfer. Each file was checked against its published SHA-256 before it
  went in place.
- `concurrent = 1`, so a pipeline's four Mac jobs run one after another. Raise
  `concurrent` in the runner config to run them side by side.
- Anyone who can open an MR here can run code on the Mac. That's fine while the
  project is private and only you push. Don't open it to forks or other people
  without moving the jobs to a runner that isn't your laptop.

### The Linux runner

A **Docker executor on the GitLab server** (tags `linux`, `docker`). Each job runs as root in
a fresh container, and several run at once. The images are the official `node` ones, pinned
by digest in `.gitlab-ci.yml`. Jobs can't use Docker themselves, so nothing that builds or
starts a container can run there.

**Each job's container may use 2.5 GiB of memory** (2,684,354,560 bytes: the runner's own
setting, not something in this repo). A job that goes past it is killed, and the log says
only `Killed`, or that a test worker went away. Node doesn't always keep itself under it, so
`apps/desktop/vitest.config.mts` gives each test worker 1 GB of heap: a test that needs more
fails with Node's own out-of-memory message, which names the cause.

### The Windows runner

A **shell executor on a Windows 11 x64 VM** (`WINVM`, tag `windows`), added 2026-12-29.
Its jobs share the hidden `.windows` job in `.gitlab-ci.yml`.

- **What the VM must have:** Node 22 (22.13 or later), a .NET 10 SDK that satisfies
  `apps/windows/global.json`, Git for Windows, and PowerShell 7. All were there on
  2026-12-29.
- **What the jobs fetch for themselves**, once, into `C:\GitLab-Runner\builds\.tools`:
  the root's pinned pnpm, and the `node.exe` of Node 24 (for the tests) and Node 26 (for the
  CLI), checked against a SHA-256. To move one, change its version and checksum together, in
  `.windows-node-24` or `.windows-node-26`.
- **pnpm.** `apps/web` pins another pnpm than the other apps. pnpm 11 can't restart
  itself as that version on Windows, so the jobs install `apps/web` with its own pnpm
  through `npx` and set `pnpm_config_pm_on_fail=ignore` to stop the switching.
- **PowerShell only checks the exit code after each `script:` entry**, not after each line
  of a multi-line block. Put one program in each entry, or a failure can go unseen.
- **Jobs run as `NT AUTHORITY\SYSTEM`**, with full control of the VM. As with the Mac,
  that's fine only while you're the one person who can open an MR.
- **Tests that skip themselves on Windows** are about things it doesn't have: Unix file modes,
  the `composition` link in a Unix bin folder, and a stand-in Meilisearch that is a script
  with a `#!` line. So starting and stopping the search server isn't tested there.
- **What a green pipeline means:** the desktop app and the CLI compile on Windows, their
  unit tests pass there, and the native core works. It also means the CLI that the installer
  will carry starts there. It doesn't make an installer or start the desktop app; that's
  steps 4 and 5 of the [Windows build plan](../windows-build-plan.md). The core's two
  search tests are skipped, as on GitHub, because the job has no Meilisearch.

### Not on GitLab (yet)

These still run only on GitHub Actions: the sync server's container smoke test (in
`unit-tests.yml`), desktop packaging, the iOS and Android core checks, the stress tests, and
the desktop release (`release-desktop.yml`, which runs when a `desktop-v*` tag reaches GitHub).

To stop an MR from merging while its pipeline fails, turn on **Settings › Merge
requests › Merge checks › Pipelines must succeed**.

## Push mirror: GitLab to GitHub

A push mirror makes GitLab the source of truth. Whatever lands on GitLab is pushed to
`github.com/meddlin/composition` within a minute or so.

### 0. Bring the two `main`s level

Until the mirror is on, whatever merges on GitHub doesn't reach GitLab. If GitLab's
`main` is behind GitHub's when the mirror starts, "Keep divergent refs" makes the
mirror skip `main` and mark the update failed. Without that box, it would rewind
GitHub's `main`. So just before step 2, check that GitLab's `main` contains GitHub's:

```bash
git fetch origin main && git fetch gitlab main && git merge-base --is-ancestor origin/main gitlab/main && echo "GitLab has all of GitHub's main"
```

If it doesn't, and GitLab has nothing of its own yet, push GitHub's `main` across:
`git push gitlab origin/main:main`. If both sides have new commits, merge GitHub's
`main` into a branch made from GitLab's `main`, and merge that through an MR.

### 1. Make a GitHub token

On GitHub, go to **Settings › Developer settings › Personal access tokens ›
Fine-grained tokens › Generate new token**:

- **Resource owner:** `meddlin`
- **Repository access:** Only select repositories › `meddlin/composition`
- **Repository permissions:**
  - **Contents:** Read and write
  - **Workflows:** Read and write. GitHub refuses pushes that touch
    `.github/workflows/` without this.
  - **Metadata:** Read-only (added on its own)
- **Expiration:** your call. When it expires the mirror stops, and GitLab shows the
  error under **Mirroring repositories**.

### 2. Add the mirror in GitLab

In the project, open **Settings › Repository › Mirroring repositories › Add new**:

- **Git repository URL:** `https://github.com/meddlin/composition.git`
- **Mirror direction:** Push
- **Authentication method:** Username and Password
- **Username:** `meddlin` (the token owner's GitHub username)
- **Password:** the token
- **Keep divergent refs:** ticked
- **Mirror only protected branches:** ticked

Then press **Mirror repository**, and **Update now** on the new row to push straight
away.

Or do the same from a terminal. `printf` is a shell builtin, so the token never
appears in a command line that `ps` can show:

```bash
printf 'GitHub token: '; read -rs GITHUB_MIRROR_TOKEN; echo
printf '{"url":"https://meddlin:%s@github.com/meddlin/composition.git","enabled":true,"only_protected_branches":true,"keep_divergent_refs":true}' "$GITHUB_MIRROR_TOKEN" | glab api --hostname gitlab.tail08e983.ts.net --method POST projects/17/remote_mirrors -H 'Content-Type: application/json' --input -
unset GITHUB_MIRROR_TOKEN
```

To check on it, and to push now (use the `id` from the list):

```bash
glab api --hostname gitlab.tail08e983.ts.net projects/17/remote_mirrors
glab api --hostname gitlab.tail08e983.ts.net --method POST projects/17/remote_mirrors/<id>/sync
```

### 3. Check it worked

`update_status` should read `finished`, and both of these should print the same SHA:

```bash
git ls-remote https://gitlab.tail08e983.ts.net/meddlin/composition.git refs/heads/main
git ls-remote https://github.com/meddlin/composition.git refs/heads/main
```

### Why those two boxes

- **Mirror only protected branches.** GitHub has branches GitLab doesn't, among them the
  heads of open PRs. GitLab's docs promise to leave remote-only refs alone only with
  **Keep divergent refs** on. With this box ticked, the mirror pushes only protected
  branches (`main`) and leaves your GitHub branches and PRs alone. It also pushes
  sooner: within one minute instead of five. The filter is on branches, so tags
  should still go across. The next time you tag a release on GitLab, check that the
  tag reaches GitHub and **Release desktop** starts. If it doesn't, push the tag by
  hand: `git push origin desktop-vX.Y.Z`.
- **Keep divergent refs.** Without it, if GitHub's `main` has a commit GitLab lacks (a
  PR merged on GitHub, say), the mirror overwrites it and the commit is gone from
  GitHub. Your admin role bypasses GitHub's `main` ruleset, including its block on
  force-pushes, so GitHub won't stop it. With the box ticked, GitLab skips that
  branch and marks the update failed, and nothing is lost.

### Living with it

- **Merge on GitLab only.** Once the mirror is on, a PR merged on GitHub splits the two
  `main`s and the mirror stops updating `main` until you bring GitLab level (pull
  GitHub's `main` into GitLab, then push).
- **GitHub's `main` ruleset requires a pull request.** The mirror can push straight to
  `main` only because the token belongs to you and the ruleset lets admins bypass it.
  Take that bypass away and the mirror fails.
- **GitHub Actions mostly go quiet.** Nearly every workflow here runs on pull requests,
  and the mirror opens none. Only `release-desktop.yml` (on `desktop-v*` tags) still
  starts from what the mirror pushes. The checks in "Not on GitLab (yet)" won't run
  on GitLab MRs either.
- The GitLab server needs to reach `github.com` over HTTPS.
