---
name: request
model: sonnet
description: Flag the open PR as ready for human review — request GitHub review from teammates (the two who did not open it, or only the ones named), then post a "ready for review" message to the het-core Slack channel with the PR title and link, tagging @channel or only the named reviewers. Use when the user wants to hand a finished PR off for review, or runs /request.
---

# /request

Hand the open PR off for human review in two places at once:

1. **GitHub** — request a review from the chosen reviewers.
2. **Slack** — post a "ready for review" message to `het-core` with the PR title and link, tagging whoever was asked.

## Arguments

Free-form words in any order (e.g. `/request 5306`, `/request kim 5306`, `/request just from Eric 5411`, `/request kim eric`):

- **PR number** (any bare integer): the PR to hand off. If none, detect the open PR from the current branch.
- **Reviewer names** (Ben, Kim, or Eric, case-insensitive; filler words like "just", "from", "and" are ignored): the reviewers to ask.

The mode depends on whether any name was given:

| Names given? | GitHub review requested from | Slack tags |
|---|---|---|
| No | roster minus the PR author | `@channel` |
| Yes | only the named people (minus the author) | only the named people, **never** `@channel` |

---

## Team roster

Three people review each other's work. GitHub handles are public (they appear on every commit and PR already), so they live here. **No Slack user IDs or emails are stored in this skill**: resolve a person's Slack ID at runtime (Step 4) and never hardcode one into this file.

| Person | GitHub handle |
|---|---|
| Ben | `benhammondmusic` |
| Kim | `kccrtv` |
| Eric | `eriwarr` |

---

## Step 1 — Identify the PR

Gather everything in one call:

```bash
gh pr view <number> --json number,title,url,author,isDraft,state,headRefName
```

Omit `<number>` to detect the PR from the current branch. If no open PR is found: print an error and stop.

If `state` is not `"OPEN"` (e.g. the PR is closed or merged): print an error and stop — do not request review or ping Slack for a PR that is no longer active.

If `isDraft` is `true`: stop and tell the user the PR is still a draft — mark it ready first (`gh pr ready <number>`) or re-run once it is. A draft is not ready for review and no one should be pinged for one.

---

## Step 2 — Compute the reviewers

The author is in the `author.login` field from Step 1. Start from the named handles if any names were given, otherwise the full roster, then drop the author:

```bash
AUTHOR=$(gh pr view <number> --json author -q .author.login)
CANDIDATES="benhammondmusic kccrtv eriwarr"   # or only the named handles, e.g. "eriwarr"
REVIEWERS=$(printf '%s\n' $CANDIDATES | grep -v "^${AUTHOR}$" | paste -sd, -)
echo "Author: $AUTHOR  →  Reviewers: $REVIEWERS"
```

Edge cases:
- **Author is not in the roster** (an external contributor's PR) and no names given: request review from all three roster members. `grep -v` naturally leaves all three when the author matches none.
- **The only named person is the author** (`REVIEWERS` empty): stop and tell the user; there is no one to request.
- **An unrecognized name** (not Ben, Kim, or Eric): stop and ask rather than guessing.

---

## Step 3 — Request the GitHub reviews

```bash
gh pr edit <number> --add-reviewer "$REVIEWERS"
```

`--add-reviewer` is additive and will not error on a duplicate request. However, if a reviewer has already submitted their review, re-running will re-request them and trigger another notification. Only run this skill once per PR unless the team expects a re-request.

---

## Step 4 — Post to Slack

Post to the `het-core` channel (ID `C02A2RWN53L`) with the Slack `slack_send_message` tool, `unfurl_app_links: true` so the PR link expands into a rich preview.

The message starts with the tag, then a short "ready for review" line that **includes the PR title and URL** so no one has to switch apps to know what it is:

```
<tag> PR ready for review: *<PR title>*
<PR URL>
Requested review from <reviewer first names> on GitHub.
```

**`<tag>`:**
- **No names given:** `<!channel>` (Slack syntax for `@channel`).
- **Names given:** a mention of each named reviewer, `<@USER_ID>`, and **no** `<!channel>`. Resolve each ID at runtime with `slack_search_users` (search by first name; confirm the match is the HET teammate, and ask if it is ambiguous). Never write the IDs into this file.

List **every** reviewer Step 2 actually produced. Join them naturally: `Eric`, `Kim and Eric`, `Ben, Kim, and Eric`. Map the handles back to first names (`benhammondmusic`→Ben, `kccrtv`→Kim, `eriwarr`→Eric).

Keep the message to those few lines so it is scannable in one glance.

---

## Step 5 — Confirm

Print a single line:

> "✓ Review requested from <names> on PR #<number>; posted to het-core (tagged <@channel / names>)."

---

## Notes

- **No sensitive data in this file.** GitHub handles are public; Slack is addressed by `@channel`, a public channel ID, or IDs resolved at runtime, never by a stored user ID or email.
- **Re-running:** Step 3 re-requests any reviewer who has already submitted a review, triggering another GitHub notification. Step 4 posts a second Slack message. Only re-run if you genuinely want both of those to happen.
- **Draft guard.** Step 1 refuses to ping anyone for a draft PR.
- This skill does not open, merge, or modify the PR's code — it only requests review and announces it. Use `/pr` to polish a PR and `/merge` to land it.
