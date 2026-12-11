---
name: pre-release
description: Summarize what's on main since the last release and look for footguns that could break production, such as new env vars, Terraform, server routing, dependencies, DAG reruns, data contract changes and CI changes. Use before cutting a release, or run /pre-release.
---

# /pre-release

Audit the unreleased commits on `main` and surface anything that could cause a bad deploy or break prod. This skill only reads; it changes nothing.

---

## Step 1: Establish the diff base

```bash
git fetch --tags origin main --quiet
LAST_TAG=$(git tag --sort=-version:refname | grep -E '^ReleaseV[0-9]+\.[0-9]+$' | head -1)
echo "Last tag: $LAST_TAG"; git log --oneline "$LAST_TAG"..origin/main
```

---

## Step 2: Sort the commits

A release only ships files that the deploy workflow builds. Read the `paths:` filter in `.github/workflows/deployInfraTest.yml` for the current list; don't use a copy. Sort each commit by its changed files (`git diff-tree --no-commit-id -r --name-only <sha>`):

1. **Ships at release:** touches a deploy path.
2. **Pipeline/data:** the subset of 1 that touches datasource, ingestion or pipeline-service code. These also need DAG reruns after the deploy (root `CLAUDE.md`).
3. **Already live:** touches no deploy path (`.claude/`, docs, workflows and so on). It took effect on merge and doesn't belong in the user-facing changelog. One exception: a shared action that the prod deploy references at `@main` is live already *and* affects every future release. Flag it in Step 3.

---

## Step 3: Look for footguns

Run these checks in parallel over `git diff "$LAST_TAG"..origin/main`:

- **[ENV] New env vars or secrets:** added lines in `.env*`, `*.tf` and server code that read the environment (`os.Getenv`, `os.LookupEnv` and the like). Flag each as "confirm it's set in prod Cloud Run before releasing". Live prod config is the source of truth, not `variables.tf`.
- **[INFRA] Terraform:** any changed `.tf`. The release applies Terraform to prod, so name every new resource, IAM binding or secret it creates. A new secret must already exist in prod Secret Manager or the deploy fails.
- **[SERVER] Startup and routing:** new or changed routes, handlers, middleware order, ports or listen addresses in `server/`.
- **[DEPS] Dependencies:** changes to `go.mod`, `package.json`, Python requirements, and their lock files. Flag major bumps and manifest changes without a matching lock-file change.
- **[PIPELINE] DAG reruns:** each changed datasource and its DAG (root `CLAUDE.md` explains the mapping).
- **[CONTRACT] Data contracts:** renamed JSON fields, removed columns, or changed BigQuery dataset or table IDs in `server/`, `exporter/` or `python/`. These break the frontend if data and code ship out of order.
- **[CI] Workflows and actions:** changes to release, deploy or E2E workflows, and to actions the prod deploy pins at `@main`.

---

## Step 4: Risk summary

```
Pre-release audit: $LAST_TAG → main (<N> commits)

USER-FACING CHANGES
  feat: <list>
  fix: <list>

PIPELINE/DATA CHANGES (DAGs to rerun after the deploy)
  <list>

ALREADY LIVE (not in the release)
  <list>

RISK FLAGS
  [ENV] <list or none>
  [INFRA] <summary or none>
  [SERVER] <summary or none>
  [DEPS] <summary or none>
  [PIPELINE] <list or none>
  [CONTRACT] <summary or none>
  [CI] <summary or none>

RECOMMENDATION
  <safe to release / release with caution / hold, and why>
```

Any `[ENV]`, `[INFRA]` or `[CONTRACT]` flag means "release with caution" or "hold", with the specific action to take first.
