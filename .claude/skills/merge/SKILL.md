---
name: merge
model: sonnet
description: Merge an open PR to main without waiting for review (admin squash merge), clean up its branch, sync local main and the personal fork, close issues the PR resolved, offer follow-up issues, refresh the ReadMe recipes, and offer a DAG rerun when pipeline output changed. Use when the user wants to close out a PR without waiting for review, or runs /merge.
---

# /merge

Squash-merge a PR as an admin, then tidy up everything the merge leaves behind.

The user may pass a PR number (`/merge 4764`). With a number, proceed without asking. With none, use the current branch's open PR, and confirm it with the user first.

GitHub calls follow "GitHub from the command line" in the root `AGENTS.md`.

---

## Step 1: Check the PR and the repo's health

One call:

```bash
N=<number>
echo "=== pr ===";       gh api "repos/{owner}/{repo}/pulls/$N" -q '{title, body, state, draft, base: .base.ref, head_ref: .head.ref, head_repo: .head.repo.full_name}'
echo "=== files ===";    gh api "repos/{owner}/{repo}/pulls/$N/files" --paginate -q '.[].filename'
echo "=== reviews ===";  gh api "repos/{owner}/{repo}/pulls/$N/reviews" -q '.[] | {user: .user.login, state, submitted_at, body}'
echo "=== comments ==="; gh api "repos/{owner}/{repo}/pulls/$N/comments" -q '.[] | {user: .user.login, path, line, created_at, body}'
echo "=== failing non-PR workflows (latest run of each) ==="
gh run list --limit 300 --json workflowName,event,headBranch,conclusion,status,createdAt,url \
  --jq '[.[] | select(.event != "pull_request" and .status == "completed")] | group_by(.workflowName) | map(sort_by(.createdAt) | last)
        | .[] | select(.conclusion != "success" and .conclusion != "skipped") | {workflowName, headBranch, conclusion, createdAt, url}'
```

- Stop if the PR isn't open or its base isn't `main`.
- Say in one plain sentence what the PR does.
- If reviews or comments arrived that nobody has answered (bots often post late), stop and ask whether to address them first.
- List any failing workflows (name, branch, conclusion, date, link). A failure on `infra-test` may be someone's backend test in progress, so say so. This is a warning, not a gate; otherwise say "CI on main: all green".

---

## Step 2: Merge

```bash
gh api -X PUT "repos/{owner}/{repo}/pulls/$N/merge" -f merge_method=squash -q .sha
```

An admin's merge bypasses required reviews and checks. If GitHub refuses, show the error and stop.

---

## Step 3: Clean up branches and sync main

```bash
HEAD_REF=<head_ref>; HEAD_REPO=<head_repo>
PUSH_REMOTE=$(git remote -v | grep '(push)' | grep -iE "github\.com[/:]$HEAD_REPO(\.git)?[[:space:]]" | head -1 | cut -f1)
[ -n "$PUSH_REMOTE" ] && git push "$PUSH_REMOTE" --delete "$HEAD_REF"
git checkout main && git fetch origin main && git reset --hard origin/main
git branch -D "$HEAD_REF" 2>/dev/null
```

`reset --hard` is right here: a squash merge always leaves local `main` diverged, and the merged work is on `origin`. If you were on the feature branch with uncommitted changes, stop and ask before switching.

Outside a cloud session, push `main` to the user's fork, the remote whose URL holds their GitHub login. It needs `--force` because the fork still has the pre-squash commits:

```bash
GH_USER=$(gh api user -q .login)
FORK_REMOTE=$(git remote -v | grep -i "github.com[/:]$GH_USER/" | head -1 | cut -f1)
[ -n "$FORK_REMOTE" ] && git push "$FORK_REMOTE" main --force
```

In a cloud session there is no fork; skip this and say so.

---

## Step 4: Close what the PR resolved

GitHub closes issues named with a closing keyword (`Closes #N`, `Fixes #N` and so on) by itself, and the project's "Item closed" workflow moves them to Done. For other issues:

- **Mentioned in the body without a closing keyword:** read the issue (`gh api "repos/{owner}/{repo}/issues/<n>"`). If the merged diff clearly finishes what it describes, close it with a comment and move it to Done:

  ```bash
  gh api "repos/{owner}/{repo}/issues/<n>/comments" -f body="Resolved by #$N." > /dev/null && \
  gh api -X PATCH "repos/{owner}/{repo}/issues/<n>" -f state=closed -f state_reason=completed -q .html_url && \
  scripts/board.sh set <n> Done
  ```

- **Not mentioned at all:** a PR can resolve an issue it never names. Compare the PR author's open assigned issues (`gh api "repos/{owner}/{repo}/issues?assignee=<author>&state=open"`) with the diff, and treat a clear match the same way.

Close an issue only when the diff does what the issue's body asks; a similar title isn't enough. Leave partial or incidental progress alone.

---

## Step 5: Offer follow-ups

Look through the PR body, the diff and Step 4 for deferred work: "follow-up", "out of scope", "revisit later", "TODO", or a problem noticed but not fixed. If there are candidates, ask with `AskUserQuestion` (multiSelect) which ones to pick up. For each issue they choose, assign the user and move it to Up Next:

```bash
gh api "repos/{owner}/{repo}/issues/<n>/assignees" -f "assignees[]=$GH_USER" > /dev/null && scripts/board.sh set <n> "Up Next"
```

File each new follow-up issue in the merged PR's milestone. If the PR has none, a follow-up makes the work span more than one item, so create a milestone for the PR and its follow-ups following the root `AGENTS.md` ("Work Tracking").

If nothing reads as a follow-up, say so in one line.

---

## Step 6: Refresh the ReadMe recipes

If the PR touched `frontend/src/` or `frontend/.env*`, run `/update-recipes $N`. Local `main` is already at the merge commit. Don't check for an API key first; the script reports a missing key itself.

---

## Step 7: Offer a DAG rerun for pipeline changes

If the PR changed what a datasource writes (`python/datasources/` or `python/ingestion/`, beyond comments, types or tests; read the diff if unsure), the data won't change until its DAG runs. Find the DAG as the root `AGENTS.md` describes (its `WORKFLOW_ID` matches the datasource's `get_id()`), then ask:

> "This PR changed `<file>`, which changes `<dataset>` output. Want me to rerun `<dag>.yml` on dev?"

If yes:

1. The merge started `deployInfraTest.yml`, which redeploys the services the DAG calls. Wait for that run to finish before triggering the DAG, or it runs the old code. Watch it with `gh run watch <id> --exit-status` launched with `run_in_background`; don't poll.
2. `gh workflow run <dag>.yml`, then find its run id with `gh run list --workflow <dag>.yml --limit 1` and watch it the same way.
3. After a successful run, check its dataset (the DAG's `DATASET_NAME`) for tables the change left behind:

   ```bash
   source .venv/bin/activate && python scripts/find_abandoned.py --env test --dataset <dataset> > /tmp/abandoned-test.txt 2>&1 \
     || { echo "CHECK FAILED"; tail -5 /tmp/abandoned-test.txt; }; grep -E "^  (table|json)|^#   " /tmp/abandoned-test.txt
   ```

   Report what it finds in two or three lines and point to the delete commands in the file. Never run them.

---

## Step 8: Summarize

> Merged PR #N. Local main matches origin/main (pushed to the fork / no fork in this session). CI on main: <green / failing list>. Issues closed: <list or none>. Board: <moves made / requested through boardMove.yml / failed>. Follow-ups: <list or none>. Recipes: <current / pushed / skipped (reason)>. DAG: <ran / declined / not needed>. Abandoned: <none / counts / check failed / skipped>.
