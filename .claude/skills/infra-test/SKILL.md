---
name: infra-test
model: haiku
description: Force-push the current branch to infra-test to deploy it to the GCP test environment, wait for the deploy, run each DAG the change affects one at a time, then record the verified results in the PR description. Use when the user wants to verify backend changes on the test environment before merging, or runs /infra-test.
---

# /infra-test

Deploy the branch to the shared infra-test environment, run the affected DAG pipelines against it, and record the results on the PR.

The user may pass a PR number (`/infra-test 4854`); otherwise use the current branch's open PR. Stop if the PR isn't open or its base isn't `main`.

GitHub calls follow "GitHub from the command line" in the root `AGENTS.md`.

---

## Step 1: Deploy

```bash
git push origin HEAD:infra-test -f
```

This starts `testBackendChangesInfraTest.yml`. Find the run for this exact commit, so a leftover run from an earlier push is never mistaken for it:

```bash
SHA=$(git rev-parse HEAD)
for i in $(seq 12); do
  RUN_ID=$(gh run list --workflow testBackendChangesInfraTest.yml --commit "$SHA" --limit 1 --json databaseId -q '.[0].databaseId')
  [ -n "$RUN_ID" ] && break; sleep 5
done; echo "deploy run: $RUN_ID"
```

Wait with `gh run watch "$RUN_ID" --exit-status`, launched with `run_in_background` (deploys take 15 to 25 minutes). If it fails, give the run's URL and stop. Never run DAGs against a failed deploy.

---

## Step 2: Make sure main didn't overwrite the branch

Every merge to `main` deploys `main` to the same services (root `AGENTS.md`). If one finished after this deploy started, the DAGs would quietly run `main`'s code and still pass.

```bash
START=$(gh run view "$RUN_ID" --json createdAt -q .createdAt)
gh run list --workflow deployInfraTest.yml --limit 5 --json databaseId,status,createdAt \
  -q ".[] | select(.createdAt > \"$START\") | [.databaseId, .status, .createdAt] | @tsv"
```

If anything prints, wait for those runs to finish, then redeploy the branch with `gh run rerun "$RUN_ID"`, wait for it, and repeat this check with `START` set to the time of the rerun. Run the check again before each DAG in Step 4, since a merge can land at any time.

---

## Step 3: Find the affected DAGs

From the PR's changed files, find each datasource whose output the change can affect:

- A changed `python/datasources/<name>.py`, or a `data/<source>/` directory it reads, means that datasource.
- A change under `python/ingestion/`, `run_ingestion/` or `run_gcs_to_bq/` means every datasource that uses the changed code. Grep for the importers.

Map each datasource to its DAG as the root `AGENTS.md` describes (the DAG's `WORKFLOW_ID` equals the datasource's `get_id()`):

```bash
grep -lE "WORKFLOW_ID: \"?<ID>\"?" .github/workflows/dag*.yml
```

If no DAG is affected, say so and skip to Step 5. The deploy alone still checked the build.

---

## Step 4: Run each DAG, one at a time

For each DAG, trigger it, find its run id, and wait before starting the next:

```bash
DAG=<dag file>
PREV=$(gh run list --workflow "$DAG" --limit 1 --json databaseId -q '.[0].databaseId')
gh workflow run "$DAG" --ref infra-test
for i in $(seq 12); do
  DAG_RUN=$(gh run list --workflow "$DAG" --limit 1 --json databaseId -q '.[0].databaseId')
  [ -n "$DAG_RUN" ] && [ "$DAG_RUN" != "$PREV" ] && break; sleep 5
done; echo "$DAG run: $DAG_RUN"
```

Wait with `gh run watch "$DAG_RUN" --exit-status` via `run_in_background`. If a DAG fails, note its URL and carry on with the rest.

---

## Step 5: Record the results on the PR

Add this section to the PR body, above any attribution footer and before any bot-generated blocks, keeping everything else:

```markdown
## Infra-test results

Deploy: [run <id>](<url>), success

DAG pipelines:
- [x] <DAG name>: [run <id>](<url>), success
- [ ] <DAG name>: [run <id>](<url>), failed
```

Check an item only for a successful run, and always link the run. Write the body to a file and apply it:

```bash
gh api -X PATCH "repos/{owner}/{repo}/pulls/<n>" -F body=@/tmp/pr-body-infra.md -q .html_url
```

Report the deploy and every DAG result to the user.
