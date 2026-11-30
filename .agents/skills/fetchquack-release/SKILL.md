---
name: fetchquack-release
description: Versioning and release process for fetchquack — SemVer rules, stacked release/x.y.z branches, one-commit-per-change, CHANGELOG handling, migration guide for majors, and the publish checklist. Agents never merge, push, tag or publish. Use when starting or finishing a release.
---

# Releasing fetchquack

## Versioning
- **Patch (x.y.Z):** bug fixes, security fixes, docs, CI, test infrastructure, dependency bumps. No API additions.
- **Minor (x.Y.0):** backwards-compatible features, new options and exports, deprecations.
- **Major (X.0.0):** breaking changes (types, defaults, thrown errors, removed options/exports, raised runtime/Angular minimums).
  Breaking changes are only allowed in a major. **The exception is security fixes**, which can change behavior in a patch and must be flagged under `### Security` in the CHANGELOG.

## Branches
- The first release branch is created from `develop`: `git switch -c release/x.y.z develop`.
- Each following release branch is created **from the previous release branch**: `git switch -c release/1.1.0 release/1.0.2`.
- **Agents never merge** release branches into `develop` or `main`, and never push, tag or publish. The maintainer reviews each branch, then merges, tags and publishes.
  If the maintainer changes an earlier branch, rebase the later branches onto it only when asked.

## Commits
- One logical change per commit (fix + its regression test, one feature, one refactor, one CI change). Use Conventional Commits.
- Each user-visible commit adds a line under `## [Unreleased]` in `CHANGELOG.md`, in the right subsection: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` or `Security`.
- Each commit that changes the public interface or documented behavior updates the docs in the same commit (see "Documentation" in `AGENTS.md`).

## Finishing a release branch
1. Check the docs: for every `[Unreleased]` entry in `CHANGELOG.md`, confirm the affected docs pages, `api/index.md` and `docs/public/llms.txt` describe the new behavior.
   Fix any gap in a `docs:` commit before the release commit.
2. Run `bun run build && bun run test` (all runtimes, and the Angular apps once they exist). Everything must be green.
3. Commit `chore(release): x.y.z`:
   - Bump `version` in the root `package.json`. `dist/package.json` is generated from it.
   - In `CHANGELOG.md`, rename `[Unreleased]` → `[x.y.z]` (never add a release date), add a fresh empty `[Unreleased]`, and update the compare links at the bottom.
4. Stop and report to the maintainer: the branch name, the list of commits, the test results, and anything that's skipped or pending.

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

The root package is private. Only `dist/` is published.

Workflow hygiene:
- Third-party actions are pinned by commit SHA, with the version in a comment. Dependabot proposes the updates.
- Every workflow declares least-privilege `permissions`.
- CI installs use frozen lockfiles.
