---
name: report-out
model: opus
description: Write a non-technical executive summary of a month's work and add it to the top of the Deliverable Metrics Catch-All Notion page. Pulls the month's merged PRs, Gmail threads, Google Drive docs and het-core Slack discussion, asks how the big items landed, then translates everything into impact language (health equity, financial sustainability, profile, team velocity) with numbers wherever possible. Use when the user wants to report out on the month's work, catch up the Notion page, or runs /report-out.
---

# /report-out

Summarize a month of work for non-technical readers (funders, leadership, board members) and add it to the Deliverable Metrics Catch-All Notion page (ID `39e852c1676e8057b66ef141e18d9322`). Lead with outcomes, not code.

The user may name a month (`/report-out June 2026`). Otherwise use the previous calendar month. Set `REPORT_MONTH` ("July 2026"), `START` (first day, `2026-07-01`) and `END` (last day, `2026-07-31`).

If a connector below isn't available, say what's missing and carry on with the rest.

---

## Step 1: Gather everything in one pass

Issue all of these together; they're independent.

**Merged PRs** (REST, per the root `AGENTS.md`):

```bash
REPO=$(gh api 'repos/{owner}/{repo}' -q .full_name)
gh api -X GET search/issues --paginate -f q="repo:$REPO is:pr is:merged merged:$START..$END -author:app/dependabot" \
  -q '.items[] | {number, title, author: .user.login, body}'
```

**The Notion page:** fetch it with the Notion connector to see which months it covers and the format to match.

**Gmail:** threads in the period that touch the project (`after:<START> before:<day after END> ("health equity tracker" OR HET OR Satcher OR disparity)`). Skim subjects and openings, and flag grants, funding or partnership inquiries, press, demos and talks, and substantive user or stakeholder feedback.

**Google Drive:** decks, reports, proposals and methodology docs modified in the period.

**Slack:** the `het-core` channel (ID `C02A2RWN53L`) for the period. Open the threads under substantive messages, since key discussions often live there. Look for funding, partnerships, events, and decisions that GitHub and email wouldn't show. Skip standups, reaction-only threads and banter.

---

## Step 2: Cluster the PRs

Group the PRs by theme, letting the actual work set the themes (for example: AI insights, data quality and maps, accessibility and mobile, performance, developer tooling, docs). For each cluster, ask what a reader would care about:

- Did it remove a wait? Give the before and after.
- Did it cut cost? Give the % or dollars.
- Did it add a dataset or health topic? Name it.
- Did it fix something users hit? Describe the problem it solved.
- Did it improve accessibility measurably (a WCAG criterion met)?

Leave out dependency bumps, spelling-dictionary additions, fixture updates, lint or format-only changes, and tooling with no visible effect.

---

## Step 3: Ask before writing

Ask the user 3 to 7 short, numbered questions to fill the gaps: impact numbers the diff can't show, how big items landed (did the demo go well? did the grant come through?), and work that never touched GitHub (talks, partnerships, feedback). Wait for answers, or an explicit go-ahead, before writing.

---

## Step 4: Write the report

Use these sections in this order, and drop any that would be empty:

- **Health Equity Advancement:** how the month's work helps people find, understand or act on health disparities. Name the population or outcome where possible.
- **Financial Sustainability:** cost cuts, avoided spend, grants, funding-relevant demos, in dollars or percentages.
- **Profile and Visibility:** media, talks, demos, partnerships, new uses of the data. Name organizations and events.
- **Team Velocity:** what lets the team ship faster or with fewer errors, framed as time saved or errors prevented, not as refactoring.
- **Product Quality and Reliability:** user-facing fixes that fit nowhere else: what was broken, and what it does now.

Rules:

- Each bullet passes the test "would a funder or board member find this meaningful?"
- Put a number on it wherever you can, and label estimates as estimates.
- No PR numbers, branch names, file paths, commit hashes or engineering jargon.
- Merge PRs that serve one outcome into one bullet.
- Aim for 8 to 15 bullets in total; fewer tight bullets beat many vague ones.
- The page is read outside the team, so write for that audience. When unsure whether something clears the bar, leave it out and mention it to the user.

---

## Step 5: Add it to Notion

The page is newest-first. The new month goes **above** the current top month, never at the bottom of the page (appending blocks puts it there). Match the heading levels already on the page:

```
## <REPORT_MONTH>

### Health Equity Advancement
- ...
```

With the Notion connector, update the page content so the current top `## <Month Year>` heading is replaced by the new section followed by that same heading. Everything below it stays untouched.

---

## Step 6: Report back

Tell the user the month covered, how many bullets went into which sections, the page URL, and anything significant you left out and why, so they can override it.
