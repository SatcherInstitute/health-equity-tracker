---
name: pr
model: sonnet
description: Polish a PR for review. Runs only the checks its changed areas need (frontend, python, go), works through review comments, keeps the AGENTS.md docs current, verifies the test plan, rewrites the title and description with a verified preview link, then waits for CI and reports. Opens the PR first if the branch has none. Use when the user wants a PR ready for review, or runs /pr.
---

# /pr

Get the PR ready for human review. The user may pass a PR number (`/pr 4764`); otherwise use the current branch's open PR, and open one if there isn't one.

GitHub calls follow "GitHub from the command line" in the root `AGENTS.md`.

---

## Step 1: Find or open the PR, and get on its branch

**A number was given:** if it isn't an open PR, say so and stop.

**No number:** look up the current branch's open PR. If there is none, open it. Stop if the branch is `main`, HEAD is detached, or `git log origin/main..HEAD` is empty. Use the last commit subject as a placeholder title; Step 8 rewrites the title and body.

```bash
BRANCH=$(git branch --show-current); GH_USER=$(gh api user -q .login)
if [ "$CLAUDE_CODE_REMOTE" = "true" ]; then REMOTE=origin; HEAD_SPEC=$BRANCH
else REMOTE=$(git remote -v | grep -i "github.com[/:]$GH_USER/" | head -1 | cut -f1); HEAD_SPEC=$GH_USER:$BRANCH; fi
[ -z "$REMOTE" ] && { echo "No fork remote found; add your fork as a remote (see README.md)." >&2; exit 1; }
git push -u "$REMOTE" HEAD && gh api 'repos/{owner}/{repo}/pulls' -f base=main -f head="$HEAD_SPEC" \
  -f title="$(git log origin/main..HEAD --format=%s | tail -1)" -f body='Draft, populated by /pr.' -q .number
```

Then assign the user, find the remote the PR's head lives on, and switch to the PR's branch if you aren't on it:

```bash
N=<number>; GH_USER=$(gh api user -q .login)
gh api "repos/{owner}/{repo}/issues/$N/assignees" -f "assignees[]=$GH_USER" > /dev/null
PR=$(gh api "repos/{owner}/{repo}/pulls/$N" -q '[.head.ref, .head.repo.full_name] | @tsv')
HEAD_REF=$(echo "$PR" | cut -f1); HEAD_REPO=$(echo "$PR" | cut -f2)
PUSH_REMOTE=$(git remote -v | grep '(push)' | grep -iE "github\.com[/:]$HEAD_REPO(\.git)?[[:space:]]" | head -1 | cut -f1)
echo "head=$HEAD_REPO:$HEAD_REF push_remote=${PUSH_REMOTE:-NONE}"
if [ -n "$PUSH_REMOTE" ]; then
  git fetch "$PUSH_REMOTE" "$HEAD_REF" && \
  { [ "$(git branch --show-current)" = "$HEAD_REF" ] || git checkout "$HEAD_REF" 2>/dev/null || git checkout -b "$HEAD_REF" --track "$PUSH_REMOTE/$HEAD_REF"; } && \
  git merge --ff-only "$PUSH_REMOTE/$HEAD_REF"
fi
```

- If the fast-forward fails, the local branch has diverged from the PR's head. Ask the user before running any check or push.
- If no remote points at the head repo (usually another contributor's fork), ask the user which remote to use before pushing anything. A cloud session can't push to a fork; say so and stop.
- If a dirty working tree blocks the checkout, ask the user to commit or stash. Never discard their changes.
- Every push in this skill goes to `$PUSH_REMOTE`. Never move a PR between a fork and `origin`.

Then gather context in one call, and reuse it for the rest of the run:

```bash
git fetch origin main --quiet
echo "=== changed files ==="; git diff --name-only origin/main...HEAD
echo "=== missing from this branch ==="; git log --oneline HEAD..origin/main
echo "=== commits ==="; git log --oneline origin/main..HEAD
```

Before anything else, tell the user in one plain sentence what the PR does, so they know you're on the right one.

---

## Step 2: Classify the changes

Sort the changed paths:

- **frontend**: `frontend/`
- **python**: `python/`, `exporter/`
- **go**: `server/` (ignore the embedded frontend build)
- **infra/docs**: only `.github/`, Markdown or config

Run the steps tagged with each area the PR touches. Skip the rest and say so in a line.

---

## Step 3: Bring the branch up to date

If commits on `main` are missing from the branch, merge without asking and push:

```bash
git merge origin/main --no-edit && git push "$PUSH_REMOTE" HEAD
```

On conflicts, stop, list the files, and ask the user to resolve them.

---

## Step 4: Checks and tests

Commit and push any fix each check produces before moving on.

- **frontend:** from `frontend/`, `npm run cleanup` (commit what Biome fixes) and `npx tsc --noEmit` (fix every error). CI also runs these, so they stay out of the test plan.
- **python:** format, lint and test the touched package as `python/AGENTS.md` and `exporter/AGENTS.md` describe. A backend PR has no browser to check, so these tests are its behavioral verification. Note the passing command and count for the test plan.
- **go:** build and test as `server/AGENTS.md` describes, and note the passing command for the test plan.

A failing test is fixed before continuing, never skipped.

---

## Step 5: Work through review feedback

Never skip this step, however small the PR. Bot reviewers post late, so check every time.

```bash
REPO=$(gh api 'repos/{owner}/{repo}' -q .full_name)
echo "=== reviews ==="; gh api "repos/{owner}/{repo}/pulls/$N/reviews" -q '.[] | {user: .user.login, state, body}'
echo "=== comments ==="; gh api "repos/{owner}/{repo}/pulls/$N/comments" -q '.[] | {id, user: .user.login, path, line, body, reply_to: .in_reply_to_id}'
echo "=== open threads ==="; gh api graphql -f query="{ repository(owner: \"${REPO%/*}\", name: \"${REPO#*/}\") { pullRequest(number: $N) { reviewThreads(first: 100) { nodes { id isResolved comments(first: 1) { nodes { databaseId } } } } } } }" \
  -q '.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | {thread: .id, comment: .comments.nodes[0].databaseId}'
```

In a cloud session the GraphQL call is refused, and the refusal names the session's own route for review threads. Use that route instead.

For each comment, answer three questions before touching code:

1. **Is it right?** Read the flagged code in context. Automated reviewers often misread control flow or flag intentional patterns.
2. **Is it worth changing?** A real bug is; a hypothetical edge case that can't happen, or a style point that fights the project's conventions, usually isn't.
3. **What's the right fix here?** Treat the suggestion as a description of the problem, not a diff to apply. Match how the codebase already handles the same thing.

Then:

- **Fix it:** commit, push, reply in one line (`gh api "repos/{owner}/{repo}/pulls/$N/comments/<id>/replies" -f body='Fixed: <what>.'`), and resolve the thread. When one commit answers several threads, reply to and resolve all of them in one call.
- **Decline it:** reply with a one-line reason and leave the thread open.

---

## Step 6: Keep the docs current

Read the `AGENTS.md` nearest each changed area, plus the root `AGENTS.md` and `README.md`, in one message, then read the diff body (`git diff origin/main...HEAD`). Ask:

1. **Stale:** does the PR change something a doc states (a command, key file, architecture note, invariant, convention or workflow)? Update the doc.
2. **Missing:** does the PR add something a new contributor would need as much as what the docs already cover (a pattern, invariant, command or key file)? Add it in the surrounding doc's style.

Write durable facts only; notes about this PR belong in its description. Commit doc changes separately and push.

---

## Step 7: Audit and verify the test plan

The checklist holds behavioral checks only, never static tooling. Read the current PR body, keep its checklist items and their checked state, drop static-tooling items, and drop or rewrite items about code that no longer exists.

**For python and go PRs**, the checklist items are the passing test commands from Step 4. Skip 7a and 7b.

### 7a: Catch E2E regressions (frontend)

Most E2E specs run only nightly, after merge (`frontend/AGENTS.md` explains the split), so a PR that changes a label, title or aria-label can pass CI and break a spec the next night. Find specs that use strings this PR changed or removed:

```bash
git diff origin/main...HEAD -- frontend/src/ | grep -E '^[-+].*"[A-Z][^"]{5,}"' | head -40
grep -rl "<changed or removed string>" frontend/playwright-tests/
```

Start the dev server the way `frontend/AGENTS.md` says, freeing port 3000 first so the server that answers is this checkout's, then run the matched specs against it:

```bash
kill $(lsof -ti :3000) 2>/dev/null; sleep 1
lsof -ti :3000 > /dev/null && { echo "Port 3000 is still in use; free it before continuing." >&2; exit 1; }
cd frontend && npm run localhost > /tmp/het-dev-server.log 2>&1 &
for i in $(seq 60); do curl -s localhost:3000 > /dev/null && break; sleep 1; done
cd frontend && E2E_BASE_URL=http://localhost:3000 npx playwright test playwright-tests/<matched>.spec.ts --project=E2E_NIGHTLY --reporter=line
```

If a spec expects the old behavior, update it to the new labels, commit and push, and rerun until it passes. Don't continue with failing specs.

### 7b: Verify checklist items in a browser (frontend)

For each unchecked item that a browser can confirm (URL params, navigation, UI state), write a test named after the item in a temporary `frontend/playwright-tests/_pr_verify.spec.ts` and run it the same way.

- Passed: check it.
- Failed: leave it unchecked with `(Playwright: <reason>)`.
- Can't be automated: keep its current state, unless recent commits clearly invalidated a checked item; then uncheck it and say why.

Delete the temporary spec and stop the dev server and the type-check watcher it started (`kill $(lsof -ti :3000); pkill -f 'tsc --watch'`) when done.

### 7c: Fill gaps

Add a specific item (an interaction and its observable outcome) for any behavior the diff introduces that the checklist and CI don't cover.

---

## Waiting on checks

Steps 8 and 9 wait on the head commit's checks with this snippet. Launch it with the Bash tool's `run_in_background` so the harness wakes you when it finishes; don't poll by hand. Set `ONLY` to a name fragment to wait on matching checks only, or leave it empty for all of them.

```bash
SHA=$(git rev-parse HEAD); ONLY=netlify
# Fails, so the loop retries, if either request fails; one can't mask the other
ci() { RUNS=$(gh api "repos/{owner}/{repo}/commits/$SHA/check-runs?per_page=100" -q '.check_runs[] | [.name, (.conclusion // .status)] | @tsv') &&
       STATUSES=$(gh api "repos/{owner}/{repo}/commits/$SHA/status" -q '.statuses[] | [.context, .state] | @tsv') &&
       printf '%s\n%s\n' "$RUNS" "$STATUSES" | grep -v '^$' | grep -i -- "$ONLY"; }
sleep 60
until out=$(ci) && [ -n "$out" ] && ! echo "$out" | cut -f2 | grep -qxE 'queued|in_progress|pending|waiting|requested'; do sleep 30; done
echo "$out"
```

`success`, `skipped` and `neutral` count as passing; anything else is a failure.

---

## Step 8: Rewrite the title and description

**Gate 1: no unanswered threads.** Rerun Step 5's thread listing. Any open thread without a reply from this run sends you back to Step 5.

**Linked issue.** Keep any closing keyword (`Closes #N`, `Fixes #N` and so on). If there is none, compare the user's open assigned issues (`gh api "repos/{owner}/{repo}/issues?assignee=$GH_USER&state=open"`) with the diff, and add `Closes #N` only when an issue's body clearly matches what the PR does.

**Milestone.** Give the PR the linked issue's milestone (`gh api -X PATCH "repos/{owner}/{repo}/issues/$N" -F milestone=<number>`). If the issue has none and the work spans more than one issue or ships as more than one PR, create the milestone first, following the root `AGENTS.md` ("Work Tracking").

**Preview link (frontend only; omit it otherwise).** Build one deep link on the PR's deploy preview that lands directly on the changed UI, including any param that opens the card, panel or modal the PR touches. `frontend/AGENTS.md` gives the preview URL pattern and where routes are defined. Save it at once so it can't drift:

```bash
echo '<full deep link>' > /tmp/pr-preview-url.txt
```

**Gate 2: the link works.** Wait for the Netlify check (`ONLY=netlify` above), then load the link and confirm the changed UI is on screen. Status codes prove nothing on an SPA:

```bash
cat > /tmp/check-preview.mjs <<'EOF'
import { chromium } from '@playwright/test'
const [url, needle] = process.argv.slice(2)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(url, { waitUntil: 'domcontentloaded' })
const ok = await page.getByText(needle).first().waitFor({ timeout: 45000 }).then(() => true, () => false)
await page.screenshot({ path: '/tmp/preview-check.png' })
await browser.close()
console.log({ url, needle, visible: ok }); process.exit(ok ? 0 : 1)
EOF
(cd frontend && node /tmp/check-preview.mjs "$(cat /tmp/pr-preview-url.txt)" '<text only the changed UI shows>')
```

Look at `/tmp/preview-check.png` too. If the check fails, fix the link and check again. Never publish an unverified link.

**Write the body.** Start from the existing body: keep good human-written bullets and the checked state from Step 7. Keep any bot-generated block (delimited by `<!-- This is an auto-generated comment ... -->`) verbatim at the end. Follow the root `AGENTS.md` title rule, and keep the title under 70 characters.

```markdown
**Preview:** [<short label>](<verified link>)

<One plain sentence: what the PR does and why.>

## Summary

- <3 to 5 one-line bullets>

## Impact

- <see below>

## Test plan

- [x] <verified behavioral item>
- [ ] <still needs a human>
```

Add the attribution lines the session asks for at the end.

**Impact.** Every PR gets one. In order of preference: measured before-and-after numbers with % change (payload bytes, request counts, timings, bundle size); estimates derived from measurements, labeled as estimates; the specific guideline the change meets (a WCAG criterion, a Core Web Vitals threshold). Never invent numbers. For a chore, name the one concrete thing it improves, or say "No user-facing impact".

Apply it and check what GitHub now shows:

```bash
gh api -X PATCH "repos/{owner}/{repo}/pulls/$N" -f title='<title>' -F body=@/tmp/pr-body.md -q .html_url
FIRST=$(gh api "repos/{owner}/{repo}/pulls/$N" -q .body | head -1)
case "$FIRST" in '**Preview:**'*"$(cat /tmp/pr-preview-url.txt)"*) echo OK ;; *) echo "FAIL: $FIRST" ;; esac
```

A frontend PR isn't done until this prints `OK`.

---

## Step 9: Wait for CI and report

Run the wait snippet with `ONLY=` (empty) on the final head commit.

- **All passing:** tell the user the PR is polished and CI is green, with its URL.
- **Any failure:** diagnose before touching anything. Find the failing run with `gh run list --commit "$SHA"` and read `gh run view <id> --log-failed | tail -100`. Decide whether it's this PR's defect, a flaky test, or something unrelated (broken `main`, an expired secret, an outage). Tell the user which check failed, why, and the fix you'd make, then ask before pushing a fix or rerunning anything.
