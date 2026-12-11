# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

The [Health Equity Tracker](https://healthequitytracker.org/) aggregates demographic health data by race, ethnicity, sex, and socioeconomic status across the US. It consists of a React frontend, a combined Go server that serves the app and its data APIs, and a GCP-hosted data pipeline.

> **Service-specific guidance:** See each service's own `CLAUDE.md` for details.
> `frontend/` · `server/` · `exporter/` · `python/`

## Batch tool calls

**Every tool call re-reads the entire conversation.** A lone `grep` returning 200 tokens
costs a re-read of a context that is routinely over 100K. Independent calls issued
separately are the single largest source of waste in this repo's sessions.

- Put every independent call in **one message**. Investigating a bug? Issue the greps,
  the file reads, and `git log` together, then reason over all the results at once.
- Chain dependent shell steps with `&&` in a single `Bash` call rather than taking a
  turn each.
- A turn whose only content is one `git status`, `ls`, `cat`, or `grep` is a defect
  unless its result determines what you do next.
- Prefer one precise command over a sequence of exploratory ones: `grep -n 'a\|b\|c'`
  over three greps; `git log --stat` over `log` then `show`.

Speak up when a stretch of work is mechanical enough to run on a cheaper model, and say
so plainly ("this part is mechanical, worth switching to Sonnet"). Do not switch silently.

## Architecture

### Serving Architecture

A single combined Go server handles both the React frontend and all data APIs:

```plaintext
frontend/  React app (TypeScript, Vite, MUI, Tailwind, D3, Jotai)
server/    Combined Go server: serves the frontend and all data/AI/news APIs.
           One ~15 MB binary (static files + GCS data + Gemini + Webflow).
```

### Backend Data Pipeline

```plaintext
run_ingestion/  →  GCS bucket  →  run_gcs_to_bq/  →  BigQuery  →  exporter/  →  GCS JSON  →  server/
(fetch raw data)                  (runs DataSource                  (splits county
                                   modules in /python)               files by state)
```

Each backend microservice is a Docker container triggered by Cloud Run. GitHub Actions workflows in `.github/workflows/dag*.yml` orchestrate the pipeline runs (one DAG per data source).

**A `python/datasources/` or `python/ingestion/` change has no effect until its DAG runs.** Merging or deploying the code alone does not regenerate BigQuery/GCS data — the pipeline only reprocesses a source when its `dag*.yml` workflow is actually triggered. After any change that alters what a `DataSource.write_to_bq()` produces (new columns, new detection/suppression logic, changed transforms), rerun the matching DAG; otherwise dev/prod keep serving stale data even though the new code is live.

**Renaming or moving a BigQuery table leaves the old one behind.** The exporter exports every table in the dataset, so the abandoned table keeps getting re-exported with a fresh timestamp. Run `/abandoned` (or `python scripts/find_abandoned.py --env test|prod`) after the DAG reruns: it lists abandoned tables and export JSON read-only and prints `bq rm` / `gcloud storage rm` commands to run by hand. Anything `frontend/src` still references is excluded from the commands.

**Testing backend changes:** Push your branch to the shared `infra-test` branch to trigger a GCP deployment:

```bash
git push origin HEAD:infra-test -f
```

This deploys the service code only — it does **not** run the pipeline. Then separately trigger the relevant DAG workflow against the test project:

```bash
gh workflow run dag<Source>.yml --ref infra-test
```

## Git Workflow

This repo uses a **fork-based PR model**, with one exception for cloud sessions.
`origin` points to the upstream `SatcherInstitute/health-equity-tracker`. Each
contributor has their own fork added as a personal remote. Push feature branches
to your fork, then open a PR from there against `origin/main`.

```bash
# Check your remotes — your fork should be listed alongside origin
git remote -v

# Push a feature branch to your fork (sets upstream for subsequent git push/pull)
git push -u <your-remote-name> <branch-name>

# Open a PR from the GitHub URL printed in the push output, or via gh:
gh pr create --base main --head <your-github-username>:<branch-name>
```

**Don't push feature branches directly to `origin`** (`SatcherInstitute`), with two
exceptions:

- **Cloud sessions run by core team members** (anyone with write access to
  `SatcherInstitute`, working in Claude Code on the web, the Claude app, or
  `claude --cloud`; these set `CLAUDE_CODE_REMOTE=true`) push their feature branch to
  `origin` and open the PR from there. A cloud session can't attach a fork with the same
  repository name as upstream, so it can't push to one. Pushing to `origin` also gives
  the PR's CI and Netlify preview the secrets that fork PRs don't get. Never push to
  `origin/main`. Cloud sessions have little or no `gh` CLI, so they do PR operations
  (create, view, comment, check status) with the session's built-in GitHub tools in place of the `gh`
  commands the skills show.
- **The shared backend test branch:**

  ```bash
  git push origin HEAD:infra-test -f   # backend GCP deploy only
  ```

Once a PR exists, keep pushing to whichever repository its branch lives on; don't move
an open PR between a fork and `origin`.

See `README.md` for full fork setup steps including how to add your fork as a remote.

**PR title convention:** Never put an issue number in the PR title (no `(#1234)` suffix). It is visually indistinguishable from a PR number at a glance. Use `Closes #NNNN` in the PR body instead.

**Multi-line commit/PR/issue bodies:** don't embed a `$(cat <<'EOF' ... EOF)` heredoc directly in a shell command for these. A heredoc body with backtick-quoted inline code (e.g. `` `location.hash` ``) can fail with `bad substitution` or `unexpected EOF` even though the delimiter is quoted. Write the body to a file first, then reference it:

```bash
git commit -F /tmp/commit-msg.md
gh pr create --body-file /tmp/pr-body.md
gh issue create --body-file /tmp/issue-body.md
```

## Work Tracking

Ideas progress through GitHub tools in stages — don't skip them:

- **Discussions** — unformed ideas; debate whether to build it and refine what it looks like
- **Issues** — concrete work; problem and intended solution are known, timeline is open
- **Milestones** — related issues grouped into a major prioritized push

Promote a discussion to issue(s) only once the solution is refined; create a milestone only when a group of issues becomes the team's next big push.

## Commands

Frontend commands run from `frontend/` — see `frontend/CLAUDE.md`.

Python tests run from the repo root with the venv activated:

```bash
source .venv/bin/activate
pip install python/datasources/ python/ingestion/ && pytest python/tests/
pip install python/datasources/ && pytest python/tests/datasources/test_cdc_hiv.py -s
```

> **Note:** Many Python tests load real fixture CSVs from `data/` (555 files tracked in git). The CI sparse-checkout includes `data/` for this reason.

## Adding a New Health Topic

Both frontend and backend changes are required.

**Frontend** (see `frontend/CLAUDE.md` for file locations):

1. Create `MetricConfig<Topic>.ts` — define `MetricId`s, `DataTypeId`s, and chart configs
2. Register the new `DropdownVarId` in `DropDownIds.ts`
3. Create `DatasetMetadata<Topic>.ts` — list dataset IDs consumed, including each `alls_` id the backend exports (the nightly `alls_fallback_contract.spec.ts` probes every registered `alls_` id)
4. Register the provider in `VariableProviderMap.ts`: add a `DataSourceConfig` to `DataSourceConfigs.ts` (with `getDatasetDetails`, `allowsBreakdowns`, and optionally `getConsumedDatasetIds`/`islandAreaPopulation`), import its `DataTypeId` and config symbols into `VariableProviderMap.ts`, then add one entry to `PROVIDER_REGISTRATIONS`. No subclass needed.

**Backend:**

1. Create `python/datasources/<source>.py` — extends `DataSource`, implements `write_to_bq()`
2. Register in `python/datasources/data_sources.py`
3. Add a DAG GitHub Actions workflow `.github/workflows/dag<Source>.yml`
4. Export an `alls_<geo>_<time_view>` table (overall rows only) at every geography the source covers; the frontend falls back to it when a demographic table is missing. See `python/CLAUDE.md` → Adding a new data source.

## Pre-Commit Hooks

All of the following run automatically on `git commit`:

- **cspell** — spell-checks staged `.md`, `.html`, `.tsx`, `.ts`, `.py`, `.yaml` files
- **biome** — formats and lints JS/TS/JSON (`npm run cleanup` in `frontend/`)
- **tsc** — TypeScript type check (no emit)
- **black** — formats Python
- **pylint** — lints Python
- **dotenv-linter** — lints `.env` files

## Writing Skills

Never put a literal `$0`, `$1`, `$2`... in a `.claude/skills/*/SKILL.md`. Claude Code substitutes those with the words of the skill's arguments, so `/pr and then ...` turns `awk '{print $1}'` into `awk '{print then}'`. Use `cut -f1` (tab-separated, like `git remote -v`) or `cut -d' ' -f2` instead.

## Key File Locations

| Purpose | Path |
|---|---|
| Python DataSource base class | `python/datasources/data_source.py` |
| Python BQ/GCS utilities | `python/ingestion/gcs_to_bq_util.py` |
| Python type definitions | `python/ingestion/het_types.py` |
| GCP pipeline DAG workflows | `.github/workflows/dag*.yml` |
| Claude Code settings | `.claude/settings.json` (shared, committed; never add personal permissions or plugins here); put those in `.claude/settings.local.json` (gitignored). If you had a personal `.claude/settings.json` before it was tracked, move its contents into `settings.local.json` before pulling (merge them if that file exists); git overwrites the old ignored file silently |
| Local developer credentials | `.env.secrets` at the repo root (gitignored; copy `.env.secrets.example` and ask a team member for the values) |
| Frontend key files | See `frontend/CLAUDE.md` |
