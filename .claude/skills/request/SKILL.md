---
name: request
model: sonnet
description: Hand an open PR off for human review. Requests GitHub review from teammates (everyone but the author, or only the ones named), then posts a "ready for review" message with the PR title and link to the het-core Slack channel, tagging @channel or only the named reviewers. Use when the user wants to hand a finished PR off for review, or runs /request.
---

# /request

Ask for review in two places at once: GitHub reviewers, and a short post in the team's Slack channel.

GitHub calls follow "GitHub from the command line" in the root `CLAUDE.md`.

## Arguments

Free-form words in any order (`/request 5306`, `/request kim 5306`, `/request just from Eric 5411`):

- **A bare number** is the PR. Without one, use the current branch's open PR.
- **Roster names** (case-insensitive; filler like "just", "from" and "and" is ignored) are the reviewers. An unrecognized name: ask, don't guess.

| Names given? | GitHub review requested from | Slack tag |
|---|---|---|
| No | the whole roster except the author | `@channel` |
| Yes | only the named people, except the author | only the named people, never `@channel` |

## Roster

GitHub handles are public, so they live here. Slack user IDs and emails never do; look them up at run time.

| Person | GitHub handle |
|---|---|
| Ben | `benhammondmusic` |
| Kim | `kccrtv` |
| Eric | `eriwarr` |

Slack channel: `het-core` (ID `C02A2RWN53L`).

---

## Step 1: Check the PR

```bash
gh api "repos/{owner}/{repo}/pulls/<n>" -q '{number, title, url: .html_url, author: .user.login, draft, state}'
```

- Not open: say so and stop.
- Still a draft: stop and tell the user to mark it ready for review first. Nobody gets pinged for a draft.

## Step 2: Pick reviewers

Start from the named handles, or the whole roster, and remove the author. An external contributor's PR therefore goes to the whole roster. If the only name given is the author's, there is no one to ask; say so and stop.

## Step 3: Request the reviews

```bash
gh api "repos/{owner}/{repo}/pulls/<n>/requested_reviewers" -f "reviewers[]=<handle>" -f "reviewers[]=<handle>" > /dev/null
```

Re-requesting someone who has already reviewed notifies them again. That's fine on purpose, but don't do it by accident.

## Step 4: Post to Slack

Post to `het-core` with the Slack connector, with link unfurling on:

```
<tag> PR ready for review: *<PR title>*
<PR URL>
Requested review from <first names> on GitHub.
```

- `<tag>` is `<!channel>` when no names were given. Otherwise it's a `<@USER_ID>` mention for each named reviewer, looked up by first name with the Slack user search; ask if the match is ambiguous.
- List every reviewer from Step 2, joined naturally ("Kim and Eric").

## Step 5: Confirm

One line: who was asked on which PR, and how the Slack post was tagged. Running this again re-requests reviewers and posts a second message, so don't rerun it unless the user wants both.
