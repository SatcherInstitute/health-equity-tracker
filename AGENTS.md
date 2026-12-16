# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, Cursor, Codex and others) when working with code in this repository.

## Project Overview

The [Health Equity Tracker](https://healthequitytracker.org/) aggregates demographic health data by race, ethnicity, sex, and socioeconomic status across the US. It consists of a React frontend, a combined Go server that serves the app and its data APIs, and a GCP-hosted data pipeline.

> **Service-specific guidance:** Read a service's own `AGENTS.md` before changing files there. Claude Code loads it automatically only when its Read tool opens a file in that directory, not on shell reads like `cat`.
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

**A `python/datasources/` or `python/ingestion/` change has no effect until its DAG runs.** Merging or deploying the code alone does not regenerate BigQuery/GCS data — the pipeline only reprocesses a source when its `dag*.yml` workflow is actually triggered. After any change that alters what a `DataSource.write_to_bq()` produces (new columns, new detection/suppression logic, changed transforms), rerun the matching DAG; otherwise dev/prod keep serving stale data even though the new code is live. A DAG's `WORKFLOW_ID` env equals its `DataSource.get_id()`, which is how to find the DAG for a datasource file.

**Merging to `main` deploys to the dev site** (`deployInfraTest.yml`, into the same infra-test GCP project). Production changes only when a release is cut (`/release`).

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

# Open a PR from the GitHub URL printed in the push output, or via the API:
gh api 'repos/{owner}/{repo}/pulls' -f base=main -f head=<your-github-username>:<branch-name> \
  -f title='<title>' -F body=@/tmp/pr-body.md
```

**Don't push feature branches directly to `origin`** (`SatcherInstitute`), with two
exceptions:

- **Cloud sessions run by core team members** (anyone with write access to
  `SatcherInstitute`, working in Claude Code on the web, the Claude app, or
  `claude --cloud`; these set `CLAUDE_CODE_REMOTE=true`) push their feature branch to
  `origin` and open the PR from there. A cloud session can't attach a fork with the same
  repository name as upstream, so it can't push to one. Pushing to `origin` also gives
  the PR's CI and Netlify preview the secrets that fork PRs don't get. Never push to
  `origin/main`.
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
gh api -X PATCH 'repos/{owner}/{repo}/pulls/<n>' -F body=@/tmp/pr-body.md
gh api 'repos/{owner}/{repo}/issues' -f title='<title>' -F body=@/tmp/issue-body.md
```

## GitHub from the command line

Use `gh api` with REST endpoints. `gh` fills in `{owner}/{repo}` in the endpoint path from the checkout. Cloud sessions refuse GitHub GraphQL, which also rules out the `gh pr`, `gh issue`, `gh search` and `gh repo view` commands. REST works in every environment, so skills use it locally too. `gh run`, `gh workflow` and `gh release` are REST-based and fine.

```bash
REPO=$(gh api 'repos/{owner}/{repo}' -q .full_name)   # for places gh doesn't expand, like a search query
# Open PR for the current branch. Match on the branch name: the commit-to-PR endpoint misses PRs opened from forks.
# If two forks use the same branch name, pick the PR whose head.sha is the local HEAD.
gh api 'repos/{owner}/{repo}/pulls?state=open&per_page=100' --paginate -q ".[] | select(.head.ref == \"$(git branch --show-current)\") | .number"
gh api 'repos/{owner}/{repo}/pulls/<n>'                  # title, body, head.ref, head.repo.full_name, head.sha, draft
gh api 'repos/{owner}/{repo}/pulls/<n>/files' -q '.[].filename'
gh api -X GET search/issues -f q="repo:$REPO is:pr is:merged merged:2026-07-01..2026-07-31"
git fetch origin "pull/<n>/head" && git rev-parse FETCH_HEAD   # a PR's head commit, no local branch
```

Two things have no REST endpoint: resolving review threads and the org project board. Locally, use GraphQL for those (`scripts/board.sh` wraps the board). In a cloud session the GraphQL refusal names the session's own route for review threads; the project board is out of reach, so `scripts/board.sh` dispatches the `boardMove.yml` workflow, which makes the move with its own GitHub App token.

## Work Tracking

Ideas progress through GitHub tools in stages — don't skip them:

- **Discussions** — unformed ideas; debate whether to build it and refine what it looks like
- **Issues** — concrete work; problem and intended solution are known, timeline is open
- **Milestones** — one discrete piece of work that spans more than one issue or PR

Promote a discussion to issue(s) only once the solution is refined.

Milestone rules:

- Work that spans more than one issue, or ships as more than one PR, gets its own milestone, created as soon as the second issue or PR exists (a tracking issue split into batch PRs counts). An issue and the one PR that closes it are a single item and get none.
- A milestone names what it delivers and has an end state ("Table years in metadata", not "Data Accuracy & Freshness"). Its description says when it's done. `/release` closes it once its last open issue or PR ships to production. Never create or file into a standing theme.
- Every issue and PR of the work goes in its milestone: the tracking issue, each batch PR, and every follow-up filed from them.
- An issue that fits no discrete milestone stays without one; don't park it in a near fit.

The team board is an org-level GitHub Project with a Status field (Backlog, Up Next, In Progress, Done). Move issues with `scripts/board.sh set <issue> "<Status>"` (or `add <issue>`), which holds the project's IDs. It calls the board directly from a local session and through `.github/workflows/boardMove.yml` from a cloud one; that workflow's header lists the GitHub App it needs. Closing an issue moves it to Done through the project's "Item closed" workflow.

Design decisions and "revisit later" notes go in the issue or PR, not local memory: GitHub is the durable record.

When an issue calls data "stale" or "old", check the source's release schedule first. Public health data routinely lags by one to several years, and that is not a defect.

## Writing for users

This applies to UI copy, methodology text, chart and table labels, and any column or metric name that reaches the screen.

- Use person-first language: "people with diabetes", "people experiencing homelessness", "people with a substance use disorder", not "diabetics", "the homeless" or "addicts".
- Name who is affected: "communities with lower incomes", "rural communities", not "vulnerable populations" or an unqualified "at-risk". Don't use "minority" as a noun; name the groups, following the source's own framing.
- Race and ethnicity labels come from the shared constants (`frontend/src/data/utils/Constants.ts`, `python/ingestion/standardized_columns.py`), never hand-typed.
- Instructions don't assume sight or a mouse: no "see the chart" or "click here".
- Describe a source's data and methods accurately and without editorializing.

## Commands

Frontend commands run from `frontend/` — see `frontend/AGENTS.md`.

Python tests run from the repo root with the venv activated:

```bash
source .venv/bin/activate
pip install python/datasources/ python/ingestion/ && pytest python/tests/
pip install python/datasources/ && pytest python/tests/datasources/test_cdc_hiv.py -s
```

> **Note:** Many Python tests load real fixture CSVs from `data/` (555 files tracked in git). The CI sparse-checkout includes `data/` for this reason.

## Adding a New Health Topic

Both frontend and backend changes are required.

**Frontend** (see `frontend/AGENTS.md` for file locations):

1. Create `MetricConfig<Topic>.ts` — define `MetricId`s, `DataTypeId`s, and chart configs
2. Register the new `DropdownVarId` in `DropDownIds.ts`
3. Create `DatasetMetadata<Topic>.ts` — list dataset IDs consumed, including each `alls_` id the backend exports (the nightly `alls_fallback_contract.spec.ts` probes every registered `alls_` id)
4. Register the provider in `VariableProviderMap.ts`: add a `DataSourceConfig` to `DataSourceConfigs.ts` (with `getDatasetDetails`, `allowsBreakdowns`, and optionally `getConsumedDatasetIds`/`islandAreaPopulation`), import its `DataTypeId` and config symbols into `VariableProviderMap.ts`, then add one entry to `PROVIDER_REGISTRATIONS`. No subclass needed.

**Backend:**

1. Create `python/datasources/<source>.py` — extends `DataSource`, implements `write_to_bq()`
2. Register in `python/datasources/data_sources.py`
3. Add a DAG GitHub Actions workflow `.github/workflows/dag<Source>.yml`, ending with the `publish-manifest` job every DAG has
4. Export an `alls_<geo>_<time_view>` table (overall rows only) at every geography the source covers; the frontend falls back to it when a demographic table is missing. See `python/AGENTS.md` → Adding a new data source.

## Pre-Commit Hooks

All of the following run automatically on `git commit`:

- **cspell** — spell-checks staged `.md`, `.html`, `.tsx`, `.ts`, `.py`, `.yaml` files
- **biome** — formats and lints JS/TS/JSON (`npm run cleanup` in `frontend/`)
- **tsc** — TypeScript type check (no emit)
- **black** — formats Python
- **pylint** — lints Python
- **dotenv-linter** — lints `.env` files

## Writing Skills

A skill is a workflow: the steps, their order, the gates between them, and what to report. Keep everything else out of it.

- Conventions, file locations, symbol names, design tokens and dev commands live in the AGENTS.md files. A skill tells the agent which AGENTS.md to read; it doesn't restate them, because a copy goes stale the moment the code changes.
- Derive at run time what the repo already records: which DAG a datasource maps to, which paths deploy, which recipe quotes a file. Don't keep a table of it.
- Name a path or symbol only when the step itself acts on it.
- GitHub calls follow "GitHub from the command line" above.
- Keep the rule and drop the incident ("this broke on PR #NNNN") unless the reason isn't clear from the rule.
- No model names or commit trailers; the harness adds attribution.
- Changes to skills or AGENTS.md ship in their own PR, on a branch cut from `main`.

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
| Frontend key files | See `frontend/AGENTS.md` |
