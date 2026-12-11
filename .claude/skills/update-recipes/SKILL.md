---
name: update-recipes
model: sonnet
description: Refresh the ReadMe contributor recipes (code tabs, line highlights and prose) after frontend changes land on main. Runs scripts/readme_recipes/sync_recipes.py, then checks recipe prose against the merged diff. Called by /merge after frontend PRs; also usable on its own via /update-recipes [PR number].
---

# /update-recipes

The recipes on healthequitytracker.readme.io quote real source files and go stale silently. Nothing else catches it. This skill syncs their code tabs and highlights mechanically and flags prose that needs a human.

The optional argument is a merged PR number (`/update-recipes 5250`). Without one, use the latest commit on local `main`.

GitHub calls follow "GitHub from the command line" in the root `CLAUDE.md`.

---

## Step 1: Decide whether to run

Get the changed paths: `gh api "repos/{owner}/{repo}/pulls/<n>/files" --paginate -q '.[].filename'` with a PR number, or `git show --name-only --format= HEAD` without one. Skip, with the reason, unless a path is under `frontend/src/` or is a `frontend/.env*` file.

Don't check for `README_API_KEY` yourself. The script finds it in the environment or in `.env.secrets` and reports a missing key as exit 5; your shell may not have read the file the key lives in.

The script must read the merged code. `/merge` guarantees that. Run on its own, stop unless you're on a clean `main` at the merge commit:

```bash
git fetch origin main
MERGE_SHA=$(gh api "repos/{owner}/{repo}/pulls/<n>" -q .merge_commit_sha)
[ "$(git branch --show-current)" = main ] && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$MERGE_SHA" ] \
  || echo "Refusing to sync: not on clean main at the merge commit."
```

---

## Step 2: Sync tabs and highlights

```bash
python3 scripts/readme_recipes/sync_recipes.py check     # add a slug to check one recipe
```

| Exit | Meaning | Do |
|---|---|---|
| 0 | Recipes are current | Nothing |
| 1 | Code tabs or highlights drifted | Run `... sync_recipes.py push`, report which recipes moved |
| 2 | An anchor or file a recipe points at was renamed or removed, or a recipe no longer matches `recipes.json` | Don't push. Name the broken recipe and offer a PR to update `scripts/readme_recipes/recipes.json` |
| 3 | readme.io error or timeout | Don't push. Report it and move on |
| 4 | Bad command line | Fix the invocation and rerun |
| 5 | No API key configured | Don't push. Relay the script's setup instructions as written; never print the key |

---

## Step 3: Check recipe prose

The script never touches step titles or bodies. Find the recipes the change affects: those whose tabs in `scripts/readme_recipes/recipes.json` quote a changed file, or sit beside one in the same directory.

```bash
python3 -c 'import json,sys; changed=set(sys.argv[1:])
for r in json.load(open("scripts/readme_recipes/recipes.json"))["recipes"]:
    paths={t["path"] for t in r.get("tabs",[]) if "path" in t}
    if paths & changed or {p.rsplit("/",1)[0] for p in paths} & {c.rsplit("/",1)[0] for c in changed}: print(r["slug"])' <changed paths>
```

This step calls the API directly, so the key has to be loaded in the same Bash call as each request:

```bash
{ [ -n "$README_API_KEY" ] || { set -a; . .env.secrets; set +a; }; } && \
  curl -sS -H "Authorization: Bearer $README_API_KEY" -H "User-Agent: het-readme-recipe-sync" \
    "https://api.readme.com/v2/branches/1.0/recipes/<slug>"
```

The `User-Agent` header matters: the default one gets a 403. If a step's title or body names a file, symbol, path or behavior the change removed or altered, show the user your proposed wording and ask before sending a PATCH. The PATCH must send the whole `content` object back, changing only the step fields you mean to.

---

## Step 4: Report

One line: `Recipes: current`, `pushed (<slugs>)`, `needs recipes.json update (<slug>)`, `prose flagged (<slugs>)`, or `skipped (<reason>)`. A skip always names its reason, so "nothing to do" can't be mistaken for "something broke".
