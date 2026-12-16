---
name: tackle
description: "Start work on a GitHub issue: assign it, branch from a clean main, find related issues, PRs and sibling code to follow, then go straight into implementation with no confirmation gate, and hand off to /pr once the work is verified, unless the user may not want it pushed yet. Use when the user says \"work on #NNNN\", \"tackle #NNNN\", \"let's do issue NNNN\", or runs /tackle."
---

# /tackle

Take an issue from open to a polished PR: assign it, branch, gather context, implement, then hand off to `/pr`. There is no pause for plan approval.

The user passes an issue number (`/tackle 5124`). If none is given, ask which issue.

GitHub calls follow "GitHub from the command line" in the root `AGENTS.md`.

---

## Step 1: Check, fetch and assign

One call:

```bash
N=<number>
git status --porcelain; git branch --show-current
gh api "repos/{owner}/{repo}/issues/$N" -q '{title, state, body, labels: [.labels[].name], milestone: .milestone.title, assignees: [.assignees[].login]}'
gh api "repos/{owner}/{repo}/issues/$N/comments" -q '.[] | {user: .user.login, body}'
```

- A dirty working tree: stop and ask whether to commit or stash. Never discard work.
- The current branch has an open PR: mention it, since the user may want to finish it first, but carry on.
- The issue isn't open: say so and stop, before assigning it or moving the board. Read its comments for why it was closed.

Read the whole body and every comment. Scope and constraints often live in the thread.

Assign the user and move the issue to In Progress without asking; that's the point of running this skill. If the board move fails, note it and carry on.

```bash
gh api "repos/{owner}/{repo}/issues/$N/assignees" -f "assignees[]=$(gh api user -q .login)" > /dev/null
scripts/board.sh set "$N" "In Progress"
```

---

## Step 2: Branch from a clean main

```bash
git fetch origin main --quiet && git checkout -b <type>/<slug> origin/main
```

`<type>` comes from the labels: `bug` gives `fix`, `enhancement` or `feature request` gives `feat`, anything else gives `chore`. `<slug>` is the title in kebab-case, about five words. Always branch from `origin/main`, never from whatever is checked out.

---

## Step 3: Gather context

Do this research even for small issues; it's what stops you from reinventing an existing pattern.

**Related issues and PRs.** In one call: `#NNNN` links in the body and comments, plus keyword searches.

```bash
REPO=$(gh api 'repos/{owner}/{repo}' -q .full_name)
gh api -X GET search/issues -f q="repo:$REPO <keywords from the title>" -q '.items[] | {number, title, state, pr: (.pull_request != null)}'
gh api -X GET search/issues -f q="repo:$REPO is:pr is:merged <topic> follow-up OR deferred OR \"scoped out\"" -q '.items[] | {number, title}'
git log --oneline -20 --grep="<keyword>"
```

If the issue is a promised follow-up from an earlier PR, that PR is the pattern to follow. Read its description and the current state of the files it changed.

**Sibling code.** If the issue is "add X to topic A" and other topics already do X, read the most recent sibling implementation in full before writing anything. Recent siblings carry lessons older ones don't. Copy and adapt rather than inventing.

**Things to mention in passing, without stopping:**

- A change to a skill or `AGENTS.md` ships as its own PR (root `AGENTS.md`, "Writing Skills").
- "Stale" or "old" data may just be the source's normal lag (root `AGENTS.md`, "Work Tracking").
- This repo is public. Describe security-related work as neutral hardening, not as a vulnerability.
- Merging deploys to dev, not production (root `AGENTS.md`).

**Milestone.** Apply the milestone rules in the root `AGENTS.md` ("Work Tracking"). If the issue has no milestone and either the related issues and PRs you found are the same piece of work or the issue will ship as more than one PR, create the milestone now and file the issue, those related items and later PRs in it.

```bash
gh api 'repos/{owner}/{repo}/milestones' -f title='<what it delivers>' -f description='<what done means>' -q .number
gh api -X PATCH "repos/{owner}/{repo}/issues/<n>" -F milestone=<milestone_number> > /dev/null
```

Summarize what you found in two or three sentences, including the milestone.

---

## Step 4: Implement

Go straight into the work. Track it with tasks if it has more than a couple of parts. Record real design decisions in the issue or PR, not in local memory.

---

## Step 5: Hand off to /pr

When the work is done and the tests for the area it touches pass, invoke `/pr` yourself. This is the one place the skill moves on without a separate request, because `/pr` is how the work gets reviewed. Say in one sentence that you're doing it.

Ask first, with `AskUserQuestion`, when pushing now may not be what the user wants. Signs:

- The issue is a spike, an investigation or a "revisit later" note, or its body leaves a design question open.
- You made a judgment call the user hasn't seen, or deviated from what the issue asked.
- The change alters pipeline output, a data contract, auth, secrets, Terraform or workflow files, so a push could reach shared infrastructure.
- A check you couldn't run or a test you couldn't make pass.
- The issue says to wait for another PR, a release or a decision.
- The diff is much larger than the issue implies.

Ask one short question that names the specific concern and offers "Open the PR now" and "Hold, I'll review first". If the user holds, stop with the work committed locally.
