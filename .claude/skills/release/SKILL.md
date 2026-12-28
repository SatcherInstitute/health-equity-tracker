---
name: release
model: sonnet
description: Cut a production release. Runs pre-flight checks, picks the next tag, gets the user's go-ahead, publishes the GitHub release, watches the prod deploy, smoke-tests prod with Playwright, then starts the nightly E2E run and closes milestones the release finished. Use when the user wants to ship a release, or runs /release.
---

# /release

Ship `main` to production: confirm dev is healthy, publish the next release tag with generated notes, watch the prod deploy, check prod, and start the nightly E2E run.

Run this from a local session. Step 2 (finding the last tag that reached prod) and Step 5 (watching the deploy) both read the private repo `SatcherInstitute/health-equity-tracker-prod`, and a cloud session can only reach this repository. In a cloud session, say so and stop before changing anything.

---

## Step 1: Pre-flight

One call:

```bash
git fetch --tags origin main --quiet
git status -sb | head -1
echo "=== latest runs on main ==="
gh run list --branch main --limit 20 --json workflowName,status,conclusion,createdAt \
  -q 'group_by(.workflowName) | map(sort_by(.createdAt) | last) | .[] | "\(.conclusion // .status)  \(.workflowName)"'
echo "=== last dev E2E ==="
gh run list --workflow e2eDev.yml --branch main --limit 1 --json status,conclusion,url -q '.[0]'
echo "=== recent tags ==="
git for-each-ref --sort=-version:refname --format='%(refname:short) %(taggerdate:iso8601)' 'refs/tags/ReleaseV*' | grep -v -- -test | head -5
```

- Not on `main`, or behind `origin/main`: warn and ask before continuing.
- A failed or cancelled workflow on `main`: name it and ask whether to proceed.
- Dev E2E failed: stop and report. Still running: say so and ask.

---

## Step 2: Pick the tag and the changelog base

- `PREV_TAG` is the highest `ReleaseV<major>.<minor>` tag. `NEW_TAG` increments the minor part, keeping its zero padding (`ReleaseV4.030` becomes `ReleaseV4.031`).
- `DIFF_BASE` is the last tag whose prod deploy succeeded. Compare the tag dates with the successful release runs in the prod repo:

  ```bash
  gh run list --repo SatcherInstitute/health-equity-tracker-prod --limit 10 --json name,conclusion,createdAt,url \
    -q '.[] | select(.name | test("release"; "i")) | "\(.conclusion // "running") \(.createdAt) \(.url)"'
  ```

If `DIFF_BASE` differs from `PREV_TAG`, some tags never reached prod. Warn the user that this release carries every change since `DIFF_BASE`. Never rerun a failed deploy; a new tag keeps the history accurate.

---

## Step 3: Smoke-test dev

Write a temporary spec at `frontend/playwright-tests/_release_smoke.spec.ts` with two checks: the home page shows its navigation, and one Explore Data report renders a chart. Take the URL and selectors from an existing spec in `frontend/playwright-tests/`, not from memory. Then run it:

```bash
cd frontend && E2E_BASE_URL=https://dev.healthequitytracker.org npx playwright test playwright-tests/_release_smoke.spec.ts --project=E2E_NIGHTLY --reporter=line
```

Keep the file for Step 6. If dev fails, stop; don't release on a broken dev site.

---

## Step 4: Show what ships and get consent

List `git log --oneline --no-merges "$DIFF_BASE"..origin/main`. Commits that touch only non-deploy paths (see `/pre-release`, Step 2) go under "Tooling (not deployed)". Group the rest by prefix:

```
Ready to publish $NEW_TAG (previous: $PREV_TAG, changes since: $DIFF_BASE)
[NOTE: $PREV_TAG never deployed; this release includes everything since $DIFF_BASE]

Features
  - <subject, 80 characters at most>
Fixes
  - ...
Other
  - ...
Tooling (not deployed)
  - ...

<N> commits. Dev smoke: passed. CI: <state>.

DAG plan (run on prod one at a time after the deploy, stopping on a failure)
  1. <dag>.yml: <datasource file> (#<PR>)
  ...
```

Build the DAG plan from commits that change what a datasource writes (`python/datasources/` or `python/ingestion/`, beyond comments, types or tests). Map each changed file to its DAG as the root `AGENTS.md` describes; a shared `python/ingestion/` helper maps to every DAG whose datasource imports it. Confirm each DAG exists in the prod repo (`gh workflow list --repo SatcherInstitute/health-equity-tracker-prod`). With no pipeline changes, write "DAG plan: none".

Ask: "Publish $NEW_TAG to production and run the DAG plan?" Continue only on an explicit yes. If the user accepts the release but not the plan, skip Step 7 and list the DAGs in the summary.

---

## Step 5: Publish and watch the deploy

```bash
gh release create "$NEW_TAG" --title "$NEW_TAG" --generate-notes --notes-start-tag "$DIFF_BASE" --latest
```

This starts `triggerRelease.yml`, which kicks off the deploy in the prod repo. Use GitHub's generated notes; don't hand-write them.

For each tag between `DIFF_BASE` and `PREV_TAG` that never deployed, put this at the top of its release notes, leaving its title and latest flag alone:

```
> [!WARNING]
> **Deploy failed.** This tag was published but never deployed to production. Its changes shipped in $NEW_TAG.
```

(`gh release view <tag> --json body -q .body`, then `gh release edit <tag> --notes-file <file>`.)

Find the new release run in the prod repo (it can take a minute or two to appear, using the Step 2 listing) and wait on it with `gh run watch <id> --repo SatcherInstitute/health-equity-tracker-prod --exit-status` via `run_in_background`. If it fails, give the URL and stop. If no run appears within three minutes, ask the user how to continue.

---

## Step 6: Smoke-test prod

Read the release notes (`gh release view "$NEW_TAG" --json body -q .body`). Add one shallow check to the temporary spec for each of the most notable user-facing features, up to five: a visible element or a URL param is enough. Run the spec with `E2E_BASE_URL=https://healthequitytracker.org`, then delete it.

The release is already live, so failures here are warnings for a human to investigate, not blockers. Report each test's result.

---

## Step 7: Run the DAG plan

Run the accepted plan in the prod repo, one DAG at a time, in a single `run_in_background` call so it doesn't wait on you between DAGs. For each DAG: note its latest run id, `gh workflow run <dag>.yml --repo SatcherInstitute/health-equity-tracker-prod`, wait for a new run id to appear, then `gh run watch <id> --repo SatcherInstitute/health-equity-tracker-prod --exit-status`. Print each DAG's run URL and result. Stop at the first failure and report its URL; never rerun it yourself.

Go on to Steps 8 and 9 while it runs. A milestone that waits on these DAGs closes only after they all succeed.

---

## Step 8: Start the nightly E2E run

```bash
gh workflow run e2eScheduled.yml --ref main
gh run list --workflow e2eScheduled.yml --limit 1 --json url -q '.[0].url'
```

---

## Step 9: Close finished milestones

A milestone is finished once its work is on production. Find the open milestones of the PRs this release shipped that have no open issues or PRs left:

```bash
git fetch --tags --quiet
for pr in $(git log --format=%s "$DIFF_BASE..$NEW_TAG" | grep -oE '[(]#[0-9]+[)]$' | tr -d '(#)'); do
  gh api "repos/{owner}/{repo}/issues/$pr" \
    -q 'select(.milestone.state == "open" and .milestone.open_issues == 0) | "\(.milestone.number)\t\(.milestone.title)\t\(.milestone.description)"'
done | sort -u
```

Close each one without asking, unless its description names an end state this release doesn't meet (a follow-up on another system, or a DAG rerun that hasn't succeeded yet); list those for the user instead.

```bash
gh api -X PATCH "repos/{owner}/{repo}/milestones/<number>" -f state=closed -q .title
```

---

## Step 10: Summary

```
Release: <tag> (<release URL>)
Prod deploy: completed
Prod smoke: <passed>/<total>
Nightly E2E: <run URL>
DAGs: <each DAG and its result, "declined" or "none">
Milestones closed: <titles or none> (left open: <titles and why, or none>)

What's Changed:
<the release notes' list>
```
