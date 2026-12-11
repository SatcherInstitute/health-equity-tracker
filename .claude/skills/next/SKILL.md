---
name: next
model: sonnet
description: Figure out the best thing to work on next, favoring work we got sidetracked from. Pulls every open issue, the project board, milestones and your open PRs, then ranks issues that would finish or revive a stalled milestone, in-progress work that went quiet, and cleanly closeable bugs. Also surfaces drifting issues that are unassigned and off the board. Use when the user wants to know what to work on next, or run /next.
---

# /next

Recommend the single best issue to work on next, with a short ranked shortlist. The goal is to finish what we started before picking up whatever is newest: stalled milestones, in-progress issues that went quiet, and your own PRs that stopped moving rank above freshly opened issues. GitHub is the authoritative source; memory only adds standing priorities.

---

## Step 1 — Fetch everything in one call

Run this script. It uses REST for issues, milestones and PRs, so it works in cloud sessions too. The project board needs GitHub GraphQL, which cloud sessions refuse; when that happens the script sets `board_available: false` and carries on, and every issue gets board status `Unknown`.

```bash
python3 - <<'PYEOF'
import json, subprocess, sys

REPO = "repos/SatcherInstitute/health-equity-tracker"

def gh(args):
    r = subprocess.run(["gh", "api", *args], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip() or r.stdout.strip())
    return r.stdout

def gh_paged(path):
    # --slurp wraps each page in an outer array
    pages = json.loads(gh(["--paginate", "--slurp", path]))
    return [item for page in pages for item in page]

user = gh(["user", "-q", ".login"]).strip()

issues = [
    {
        "number": i["number"],
        "title": i["title"],
        "assignees": [a["login"] for a in i["assignees"]],
        "labels": [l["name"] for l in i["labels"]],
        "milestone": i["milestone"]["number"] if i["milestone"] else None,
        "created_at": i["created_at"],
        "updated_at": i["updated_at"],
        "url": i["html_url"],
        "node_id": i["node_id"],
    }
    for i in gh_paged(f"{REPO}/issues?state=open&per_page=100")
    if "pull_request" not in i
]

milestones = [
    {
        "number": m["number"],
        "title": m["title"],
        "open": m["open_issues"],
        "closed": m["closed_issues"],
        "updated_at": m["updated_at"],
        "due_on": m["due_on"],
        "state": m["state"],
    }
    # state=all so an open issue left in a closed milestone can still be named
    for m in gh_paged(f"{REPO}/milestones?state=all&per_page=100")
]

branch = subprocess.run(["git", "branch", "--show-current"], capture_output=True, text=True).stdout.strip()
open_prs = [
    {
        "number": p["number"],
        "title": p["title"],
        "author": p["user"]["login"],
        # head.repo is null when the fork was deleted
        "head": f'{(p["head"]["repo"] or {}).get("full_name", "?")}:{p["head"]["ref"]}',
        "branch": p["head"]["ref"],
        "draft": p["draft"],
        "updated_at": p["updated_at"],
        "url": p["html_url"],
    }
    for p in gh_paged(f"{REPO}/pulls?state=open&per_page=100")
]
my_prs = [p for p in open_prs if p["author"] == user]
# match on branch name from any owner, so PRs opened from a fork count too
current_branch_prs = [p for p in open_prs if branch and p["branch"] == branch]

# Project board (GraphQL). Unavailable in cloud sessions.
board, project_id, board_error = {}, None, None
try:
    cursor = None
    while True:
        after = f', after: "{cursor}"' if cursor else ""
        query = f"""{{ organization(login: "SatcherInstitute") {{ projectV2(number: 5) {{ id
          items(first: 100{after}) {{ pageInfo {{ hasNextPage endCursor }}
            nodes {{ fieldValues(first: 10) {{ nodes {{ ... on ProjectV2ItemFieldSingleSelectValue {{
                name field {{ ... on ProjectV2SingleSelectField {{ name }} }} }} }} }}
              content {{ ... on Issue {{ number repository {{ nameWithOwner }} }} }} }} }} }} }} }}"""
        resp = json.loads(gh(["graphql", "-f", f"query={query}"]))
        if "errors" in resp:
            raise RuntimeError(resp["errors"])
        pv2 = resp["data"]["organization"]["projectV2"]
        project_id = pv2["id"]
        for node in pv2["items"]["nodes"]:
            content = node.get("content") or {}
            number = content.get("number")
            # The org board can hold other repos' issues; numbers only mean anything for this one
            repo_name = (content.get("repository") or {}).get("nameWithOwner")
            if number is None or repo_name != "SatcherInstitute/health-equity-tracker":
                continue
            status = next(
                (v["name"] for v in node["fieldValues"]["nodes"]
                 if v and v.get("field", {}).get("name") == "Status"),
                "No Status",
            )
            board[number] = status
        if not pv2["items"]["pageInfo"]["hasNextPage"]:
            break
        cursor = pv2["items"]["pageInfo"]["endCursor"]
except (RuntimeError, KeyError, TypeError, json.JSONDecodeError) as e:
    # Any board failure falls back to ranking without it; keep the issue data already fetched
    board, project_id, board_error = {}, None, str(e)[:200] or type(e).__name__

print(json.dumps({
    "user": user,
    "board_available": board_error is None,
    "board_error": board_error,
    "project_id": project_id,
    "board_status": board,
    "issues": issues,
    "milestones": milestones,
    "my_open_prs": my_prs,
    "current_branch": branch,
    "current_branch_prs": current_branch_prs,
}))
PYEOF
```

Also read the project memory index if it exists, for standing priorities. It lives at `~/.claude/projects/<repo path with every / replaced by ->/memory/MEMORY.md`, for example `~/.claude/projects/-Users-you-code-health-equity-tracker/memory/MEMORY.md` for a checkout at `/Users/you/code/health-equity-tracker`. Skip it silently if it doesn't exist.

---

## Step 2 — Classify every open issue

For each open issue, set its board status:

- If `board_available` is true: the issue's board `Status` (In Progress / Up Next / Backlog / Done / No Status). An issue missing from the board is **Off Board** when it has a milestone, or **No Milestone** when it has none.
- If `board_available` is false: **Unknown** for every issue. Say so in the output (see Step 5).

Drop issues whose board status is Done. Keep everything else, including issues that are unassigned and off the board; older off-board issues are exactly the ones that drift.

Milestones come back with `state` open or closed. Use only **open** milestones for scoring, the stalled list and cleanup; closed ones are there so an open issue still filed under a closed milestone can be named (treat that issue as having no milestone for scoring, and mention it in cleanup).

For each open milestone compute:

- `done_ratio = closed / (open + closed)`; when the milestone has no issues at all, `done_ratio = 1.0` (nothing left to do). Such a milestone scores no issues and only appears in cleanup.
- `last_activity` = the latest of the milestone's `updated_at` and the `updated_at` of its open issues
- `idle_days` = days since `last_activity`

For each issue compute `idle_days` = days since its `updated_at`. Bots and label edits bump `updated_at`, so idle time is a lower bound.

---

## Step 3 — Score each issue

Score from 0 to about 100; apply every signal that matches. Higher = better to pick up next. The score only orders the list; it is not a filter. Keep the weights gentle so the board's own **Up Next** column stays visible instead of being buried under bonus points.

| Signal | Points |
|---|---|
| Board status **In Progress** | +40 |
| Board status **Up Next** | +25 |
| Board status **Backlog** | +5 |
| Board status **Off Board**, **No Milestone** or **Unknown** | +0 |
| Assigned to the current user (`user`) | +15 |
| Unassigned (available to pick up) | +5 |
| Assigned only to someone else | -30 (skip unless nothing better) |
| **In Progress** or assigned to you, idle 30+ days (sidetracked work) | +10 |
| Milestone has **1 open issue** (this closes it) | +20 |
| Milestone has **2–3 open issues** | +10 |
| Milestone has **4–6 open issues** | +5 |
| Milestone `done_ratio` ≥ 0.75 | +5 |
| **Stalled milestone**: milestone `idle_days` ≥ 60 | +10 |
| Stalled milestone that is also half done (`done_ratio` ≥ 0.5) | +5 more |
| Label `bug` | +10 |
| Label `enhancement` or `feature` | +5 |
| Label `infrastructure` | +3 |
| Top-priority milestone from memory | +20 |

There is deliberately no bonus for recently opened issues: new problems already get attention, and rewarding them is how older work gets sidetracked.

---

## Step 4 — Rank and collect the side lists

Sort scored issues descending (ties: older `updated_at` first, so neglected work wins). Take the top pick and up to 7 runners-up; when `board_available` is false, take up to 9 runners-up, since there is no Up Next list to fall back on. Discard issues assigned only to someone else unless nothing better exists; say so if you keep one.

Also collect, independent of score:

- **Up Next**: every issue in the board's Up Next column that is unassigned or assigned to you and not already in the shortlist, in score order. List all of them; this column is the team's own queue and should never be hidden by the scoring. Skip when `board_available` is false.
- **Stalled PRs**: entries in `my_open_prs` with `updated_at` 14+ days ago.
- **Stalled milestones**: milestones with at least one open issue and `idle_days` ≥ 60, sorted by `done_ratio` descending, then `idle_days` descending (up to 4). Most stall well before half done, so don't filter on `done_ratio`.
- **Drifting issues**: issues that are unassigned, not on the board (Off Board or No Milestone). When `board_available` is false, use unassigned issues with no milestone instead and label them "board status unknown", since some may be on the board, and idle 90+ days. Sort by `idle_days` descending; show up to 3 and the total count.

---

## Step 5 — Output the recommendation

Favor showing options over explaining the ranking: one line per issue, no prose beyond the top pick's sentence. Keep the response under about 400 words. Format:

```
**Top pick: #<number>: <title>**
<One sentence: why now. Name the milestone impact, stall, or assignment.>
<URL>

Runners-up:
1. #<number>: <title> (<milestone, if any>); <reason in under 8 words>
2. ...

Also Up Next:                                               ← only if any
- #<number>: <title> (<milestone, if any>)

Unfinished PRs: #<n> <title> (idle <d> days)            ← only if any
Stalled milestones: <title> (<closed>/<total> done, idle <d> days)   ← only if any
Drifting: <count> <"unassigned off-board" or, without the board, "unassigned, no-milestone (board status unknown)"> issues idle 90+ days, e.g. #<n>, #<n>, #<n>   ← only if any
```

- If the top pick is the last open issue in its milestone, say: "Closing this would wrap up the <Milestone Name> milestone."
- If there are stalled PRs, ask whether to finish those before starting the top pick.
- If `board_available` is false, add one line: "Board status unavailable here (GitHub GraphQL is blocked in cloud sessions); ranked without it." Run `/next` from a local CLI session for board-aware ranking.
- If `current_branch_prs` is not empty, mention the PR (it can come from a fork, which the `head` field shows) and ask whether to finish it first.

---

## Step 6 — Project management cleanup

After the recommendation, scan for obvious cleanup. Do what is clearly correct without asking; ask about anything that needs a judgment call. Never assign issues to people.

**Do without asking:**

- Add a milestone to an issue when the fit is unambiguous from the title and the milestone description:

  ```bash
  gh api repos/SatcherInstitute/health-equity-tracker/issues/<number> -X PATCH -F milestone=<milestone_number>
  ```

- Add an off-board issue that has a milestone to the project board. This needs GraphQL, so only when `board_available` is true; otherwise list the issue numbers for the user to add.

  ```bash
  gh api graphql -f query='mutation { addProjectV2ItemById(input: { projectId: "<project_id>" contentId: "<issue_node_id>" }) { item { id } } }'
  ```

**Ask about (one short question per item, grouped at the end):**

- A milestone with 0 open issues that is still open (close it?).
- An open issue filed under a closed milestone (move it to an open milestone, or clear it?).
- A drifting issue that clearly belongs in an existing milestone, or that looks obsolete (close it?).
- A stalled milestone whose remaining issues look blocked or obsolete (close or re-scope it?).
- A pattern in drifting issues that suggests a missing milestone.

Do not mention cleanup if there is nothing to do.
