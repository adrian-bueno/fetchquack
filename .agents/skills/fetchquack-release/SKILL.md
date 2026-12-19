---
name: fetchquack-release
description: Versioning and release process for fetchquack — SemVer rules, trunk-based flow on main with release tags, hotfixes, stacked release/x.y.z batch branches, one-commit-per-change, CHANGELOG handling, migration guide for majors, and the publish checklist. Agents never merge, push, tag or publish. Use when starting or finishing a release.
---

# Releasing fetchquack

## Versioning
- **Patch (x.y.Z):** bug fixes, security fixes, docs, CI, test infrastructure, dependency bumps. No API additions.
- **Minor (x.Y.0):** backwards-compatible features, new options and exports, deprecations.
- **Major (X.0.0):** breaking changes (types, defaults, thrown errors, removed options/exports, raised runtime/Angular minimums).
  Breaking changes are only allowed in a major. **The exception is security fixes**, which can change behavior in a patch and must be flagged under `### Security` in the CHANGELOG.

## Branches (trunk-based)
- **`main`** is the only long-lived branch. It can hold unreleased work but must stay releasable (CI green, docs and `[Unreleased]` up to date).
  The live docs site is deployed from release tags, not from `main`, so unreleased docs on `main` are fine.
- **Day-to-day changes:** one short-lived branch per change, created from `main`: `fix/<topic>`, `feat/<topic>`, `refactor/<topic>`, `docs/<topic>`, `ci/<topic>`, `chore/<topic>`.
  It is merged into `main` through a PR (CI runs the reduced matrix). One logical change per commit; a branch usually holds one commit.
- **Batch work** (e.g. the local `improvements-plan.md` roadmap): stacked `release/x.y.z` branches. The first is created from `main`, each following one
  **from the previous release branch** (`git switch -c release/1.1.0 release/1.0.2`), each ending with its `chore(release)` commit.
  The maintainer reviews, merges into `main`, tags, and deletes the branch. If the maintainer changes an earlier branch, rebase the later ones onto it only when asked.
- **Hotfix** (a fix for the released version while `main` holds unreleased work): create `hotfix/x.y.z` from the latest `vX.Y.Z` tag, commit the fix and the
  `chore(release): x.y.z` commit there, and the maintainer tags it. Then bring the fix into `main` (merge the hotfix branch or cherry-pick the fix) and
  resolve the `CHANGELOG.md` sections so `main` lists the hotfix release.
- Merge PRs with rebase-merge or a merge commit, **never squash**.
- **Agents never merge** into `main`, and never push, tag or publish. The maintainer reviews, merges, tags and publishes.
- **Pushed history is immutable.** Force-pushing is disabled on GitHub. Never plan a fix that rebases, amends or resets commits that are already on
  `origin/main`. Fix forward with new commits.

## Commits
- One logical change per commit (fix + its regression test, one feature, one refactor, one CI change). Use Conventional Commits.
- Each user-visible commit adds a line under `## [Unreleased]` in `CHANGELOG.md`, in the right subsection: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` or `Security`.
- Each commit that changes the public interface or documented behavior updates the docs in the same commit (see "Documentation" in `AGENTS.md`).

## Cutting a release
On `main`, the release is a short-lived `chore/release-x.y.z` branch with only the release commit, merged through a PR and then tagged.
On a batch `release/x.y.z` or `hotfix/x.y.z` branch, the release commit is the last commit of that branch. In both cases:
1. Check the docs: for every `[Unreleased]` entry in `CHANGELOG.md`, confirm the affected docs pages, `api/index.md` and `docs/public/llms.txt` describe the new behavior.
   Fix any gap in a `docs:` commit before the release commit.
2. Run `bun run lint && bun run typecheck && CI=true bun run build && bun run test` (all runtimes and the Angular apps), plus `bun run test:package`. Everything must be green.
   Build with `CI=true` as GitHub does: bunup only warns about declaration errors outside CI, but fails the build in CI. Treat any `WARN` in the build output as an error.
   On a developer machine run the heavy targets one at a time (see the `fetchquack-add-test` skill).
3. Commit `chore(release): x.y.z`:
   - Bump `version` in the root `package.json`. `dist/package.json` is generated from it.
   - In `CHANGELOG.md`, rename `[Unreleased]` → `[x.y.z]` (never add a release date), add a fresh empty `[Unreleased]`, and update the compare links at the bottom.
4. The `chore(release)` commit must be the **last** commit on the branch. If more commits are needed after it, move it back to the tip.
5. Stop and report to the maintainer: the branch name, the list of commits, the test results, and anything that's skipped or pending.

## Majors: migration guide
Every breaking-change commit on a major release branch must, in the same commit, add or update its entry in the v(N-1)→vN migration guide. The guide lives in
`MIGRATION.md` (repo root) and in a docs page linked from the sidebar and the README. Each entry covers:
- what changed and why
- a before/after snippet
- how to find affected code

The guide also lists the deprecations that are already available in the previous major, and the runtime/Angular support changes.
Update `docs/public/llms.txt` as well.

## Publishing (maintainer)
Pushing a `vX.Y.Z` tag triggers `.github/workflows/publish.yml`, which runs these steps in order:
1. The full CI matrix (it reuses `ci.yml` via `workflow_call`).
2. A check that the tag matches `dist/package.json`'s version.
3. `npm publish --provenance` of the **exact `dist/` artifact CI tested**.
4. The GitHub release, with generated notes.
5. The docs site deploy (`.github/workflows/deploy-docs.yml`) from the same tag.

**If the publish workflow fails** after the tag is pushed, check npm (`npm view fetchquack versions`) before doing anything:
- **Nothing was published:** fix forward on `main` (new commits through a PR, never a rewrite). Then either delete the tag (`git push origin :refs/tags/vX.Y.Z`)
  and tag the same version again on the fixed commit, or release the next patch. The maintainer decides.
- **npm has the version:** npm versions can't be reused. Fix forward and release the next patch.

To ship a docs-only fix between releases, run **Deploy Docs to GitHub Pages** manually with a ref (empty = latest tag).
Don't deploy `main` while it documents unreleased features.

The root package is private. Only `dist/` is published.

Workflow hygiene:
- Third-party actions are pinned by commit SHA, with the version in a comment. Dependabot proposes the updates.
- Every workflow declares least-privilege `permissions`.
- CI installs use frozen lockfiles.

Dependency updates (`.github/dependabot.yml`):
- Dependabot opens one grouped PR per ecosystem for minor/patch updates and a separate one for majors, after a cooldown.
  A failing major PR doesn't hold back the minor/patch one. Close it and do the major by hand on a `chore/deps-<name>` branch
  (one `chore(deps): …` commit per manifest, with any code or config changes it needs, plus `bun audit` / `npm audit` before and after).
- A Dependabot PR built on an old `main` can fail for reasons fixed since then: comment `@dependabot rebase` before debugging it.
- Dev dependencies don't ship (the published package has no runtime dependencies), so they get no CHANGELOG line.
- The `ngx/` build and the Angular test apps keep their Angular major, TypeScript and zone.js on purpose.
  Patch advisories in their transitive tooling with `overrides` (see "Angular apps" in `README-tests.md`) and rerun `bun run test:angular`.
