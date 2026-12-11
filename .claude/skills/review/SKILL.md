---
name: review
model: opus
description: "Senior engineer review of an open PR (the current branch's, or a given number) through five lenses: correctness, scientific accuracy, inclusive language, maintainability, and accessibility. Verifies each finding against the code, reports in the conversation as plain prose, and saves a GitHub-ready copy. Use when the user asks for a review of a PR, or runs /review."
---

# /review

Review a PR the way a senior HET engineer would. Does it work, does the data stay correct, does the language respect the people behind the numbers, will the next contributor understand it, and can everyone use it?

This skill only reviews. Never push, comment on GitHub, or change the user's checkout.

The user may pass a PR number (`/review 4764`). Otherwise use the open PR for the current branch.

---

## Step 1: Gather the PR

Fetch everything in one call. Review the PR's own head, never whatever is checked out locally:

```bash
N=<number>
git fetch origin main --quiet && git fetch origin "pull/$N/head" --quiet && PR_SHA=$(git rev-parse FETCH_HEAD) && echo "PR_SHA=$PR_SHA"
echo "=== pr ===";       gh api "repos/{owner}/{repo}/pulls/$N" -q '{title, body, state, draft, author: .user.login, association: .author_association, base: .base.ref}'
echo "=== reviews ===";  gh api "repos/{owner}/{repo}/pulls/$N/reviews" -q '.[] | {user: .user.login, state, body}'
echo "=== comments ==="; gh api "repos/{owner}/{repo}/pulls/$N/comments" -q '.[] | {user: .user.login, path, line, body}'
echo "=== stat ===";     git diff --stat "origin/main...$PR_SHA"
echo "=== diff ===";     git diff "origin/main...$PR_SHA"
```

If the PR isn't open, say so and stop.

Then, in a single follow-up call, read each changed source file in full at the PR head (`git show <PR_SHA>:<path>`, with the SHA printed above). Generated or bulk files (golden data, fixtures, lock files, `data/` snapshots) get `--stat` and a spot check of the rows the change predicts, not a full read.

Read the `AGENTS.md` of every service the PR touches. Those files hold the conventions and invariants this review checks against. When a finding rests on a convention, cite the doc, don't restate it from memory.

---

## Step 2: Weigh the lenses

Classify the PR by where its changes land. A PR can span several areas.

| Lens | Pipeline (`python/`, `exporter/`, `data/`) | Frontend | Server | Infra (`.github/`, `run_*`, config) | Docs and tooling |
|---|---|---|---|---|---|
| Correctness | HIGH | HIGH | HIGH | HIGH | LOW |
| Scientific accuracy | HIGH | MEDIUM | MEDIUM | LOW | LOW |
| Inclusive language | HIGH | HIGH | LOW | LOW | MEDIUM |
| Maintainability | HIGH | HIGH | HIGH | MEDIUM | LOW |
| Accessibility | LOW | HIGH | LOW | LOW | LOW |

Apply every lens, and spend your depth on the HIGH ones.

---

## Step 3: Mission alignment

Answer in one sentence: does this PR make the tracker more accurate, more usable, or easier to maintain so more health equity data can flow? Developer experience counts. HET welcomes early-career contributors, and tooling, docs and modern patterns that widen the contributor pool are real contributions.

If `association` is `FIRST_TIME_CONTRIBUTOR`, `FIRST_TIMER` or `NONE`, say so warmly at the top of the review and frame the findings as "here's what to address before merge".

If the PR serves none of these, raise it as a question for the author, not a blocker.

---

## Step 4: Review through each lens

**Correctness.** Logic errors, unhandled empty or null cases, off-by-one ranges, wrong conditions, async races in UI state, error paths that swallow failures. Trace the changed code with a realistic input.

**Scientific accuracy.**
- Numerators and denominators cover the same population, place and period.
- Each rate, share or relative-inequity metric uses the denominator its definition calls for.
- Suppressed and missing values stay distinct from zero, and from each other, through every transform and on screen.
- Demographic categories map onto the project's standard categories with nothing dropped or double counted, including combined groups, "unknown" and "all" rows.
- Merges line up on year and geography, and aggregating to a coarser geography doesn't silently drop rows.
- Methodology text and the PR description match what the data actually measures.
- Any data invariant a AGENTS.md states for this area still holds.

**Inclusive language.** Check UI strings, methodology copy, user-facing metric or column names, and docs against "Writing for users" in the root `AGENTS.md`.

**Maintainability.**
- The change follows the patterns its service's `AGENTS.md` describes and its nearest sibling implementation. Search for an existing helper before calling something duplicated, and don't ask for an abstraction with one call site.
- Tests exercise the behavior that changed through real code paths. Golden or fixture changes are regenerated, not hand-edited, and differ only where the change predicts.
- Work that the docs say must happen outside the merge is named in the PR: a DAG rerun, cleanup after a table rename, a new env var or secret in deploy config.
- New TODOs link an issue.

**Accessibility.** Check against the "Accessibility" section of `frontend/AGENTS.md`.

---

## Step 5: Verify before reporting

For each candidate finding, open the cited code at the PR head and confirm the problem is really there.

- Drop anything you can't show from the code.
- If a finding depends on data you can't see, turn it into a question for the author.
- Skip what an earlier review already raised and the author answered, unless the answer is wrong.

Then sort what survives:

- **Blocking**: wrong data, harmful language, an accessibility failure that shuts users out, a bug users will hit, or a security problem. Scientific errors and harmful language are always blocking, whatever the PR's size.
- **Important**: pattern breaks, missing tests for significant logic, imprecise but not harmful language.
- **Nits**: style that tooling could enforce. Mention them only if there are three or more and one config change would fix them all.

---

## Step 6: Deliver

In the conversation:

1. One sentence on what the PR does, in the plainest words possible.
2. One sentence verdict: the blockers and why, or a clear "no blockers".
3. Findings grouped as blockers, then important, then nits. Plain prose or dashes, no tables. Cite file and line inline. Two or three sentences each: what's wrong, why it matters, what to do.
4. One sentence on what the PR does well.

Then, without asking, write a GitHub-ready copy to a file the user can open: the session's scratchpad if one is listed, otherwise `/tmp/het-review.md`. Tell them the path in one line at the end.

```markdown
## Health Equity Tracker review

**PR type:** <areas>
**Mission alignment:** <one sentence>

### Blocking
<findings or "None">

### Important
<findings or "None">

### Nits
<only if reported>

*Review by Claude Code (/review).*
```


---

## Notes

- Be specific. "This could be cleaner" wastes the author's time; cite the file, the line and the exact issue.
- Be proportionate. A one-line config change and a new data pipeline get different depth.
- When unsure about scientific accuracy, ask instead of guessing.
- Be honest and constructive. Early-career contributors gain as much from hearing what works as from what needs to change.
