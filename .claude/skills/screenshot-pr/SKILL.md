---
name: screenshot-pr
model: sonnet
description: Take responsive screenshots of the current branch's frontend change, cropped to the changed UI in its activated state, upload them, and put them in the PR's Screenshots section (replacing any earlier set). Use when the user wants UI screenshots for a pull request, or runs /screenshot-pr.
---

# /screenshot-pr

Show reviewers what changed: one cropped screenshot of the activated feature at each breakpoint, never a default page view. Re-running replaces the PR's `## Screenshots` section.

The user may pass routes or selectors. Otherwise, work them out from the diff and confirm the plan before capturing.

GitHub calls follow "GitHub from the command line" in the root `CLAUDE.md`. Run everything from the repo root (`cd "$(git rev-parse --show-toplevel)"`).

---

## Step 1: Make sure the PR has the code being shot

Screenshots from a dirty tree don't match the PR. Run `npm run cleanup` in `frontend/`. If anything is modified or uncommitted, commit it and push to the remote the PR's head lives on (the remote whose push URL is the PR's `head.repo.full_name`; if none matches, ask). Continue once the tree is clean and pushed.

```bash
# Match branch and pushed commit, so a same-named branch on another fork can't be picked
N=$(gh api 'repos/{owner}/{repo}/pulls?state=open&per_page=100' --paginate \
  -q ".[] | select(.head.ref == \"$(git branch --show-current)\" and .head.sha == \"$(git rev-parse HEAD)\") | .number")
gh api "repos/{owner}/{repo}/pulls/$N" -q '{number, title, head: .head.ref, url: .html_url}'
```

No open PR: say so and stop. More than one: ask the user which.

Names for this run:

- **Slug:** the branch name without a `feat/`, `fix/`, `feature/` or `chore/` prefix, lowercased, with runs of other characters turned into `-`.
- **Local dir:** `/tmp/het-screenshots/pr-<N>/<slug>`
- **Bucket path:** `het-pr-screenshots/pr-<N>/<slug>/` (public read, deleted after 90 days), served from `https://storage.googleapis.com/het-pr-screenshots/pr-<N>/<slug>/`

---

## Step 2: Plan the captures

For each changed UI element in `git diff origin/main...HEAD -- frontend/src/`, work out:

1. The URL that loads it. Existing specs in `frontend/playwright-tests/` (`goto(` calls) and `useParamState` params that open modals and drawers are good sources.
2. The activation needed: a click, a URL param, or seeded `localStorage`.
3. A selector for the element to crop to: the dialog, popover, drawer or panel itself.

Show the user the list of captures (URL, activation, crop selector) and wait for their confirmation.

---

## Step 3: Start the dev server

Start it exactly as `frontend/CLAUDE.md` says: its npm script on port 3000. A server started any other way can answer 200 with no data behind it, and every screenshot comes out empty. Reuse a running server only if it was started through the npm script (`pgrep -f "env-cmd -f .env.localhost"`).

---

## Step 4: Capture

Write a temporary script at `frontend/scripts/_screenshots.ts` and run it with `npx tsx`. For each capture and each viewport:

- Use a fresh browser context, and load with `waitUntil: 'networkidle'` (the dev server pulls live data).
- Turn off animations with `page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' })`.
- Activate the feature, then wait for the crop element. If it never appears, log a warning and move on.
- Crop with padding, so the reviewer sees the element's edges and surroundings. Never use a full-page shot.

```ts
const VIEWPORTS = [
  { width: 375, height: 844, label: 'mobile' },
  { width: 768, height: 1024, label: 'tablet' },
  { width: 1280, height: 900, label: 'desktop' },
]
const PADDING = 80 // 120+ for modals, to show the backdrop edge
const box = await page.locator(CROP_SELECTOR).first().boundingBox()
if (box) {
  const x = Math.max(0, box.x - PADDING), y = Math.max(0, box.y - PADDING)
  await page.screenshot({
    path: join(OUT, `${name}-${vp.label}.png`),
    clip: { x, y, width: Math.min(vp.width, box.x + box.width + PADDING) - x, height: Math.min(vp.height, box.y + box.height + PADDING) - y },
  })
}
```

Delete the script when done.

---

## Step 5: Upload

Use Application Default Credentials against the GCS JSON API. Don't use `gsutil` or `gcloud storage`: they use the gcloud user credential, which this org expires with an interactive reauth that a tool call can't complete. ADC refreshes without a prompt. Read it at run time, and never copy a token or secret into a file.

```python
import json, os, urllib.parse, urllib.request
from pathlib import Path

BUCKET, PREFIX, SRC = 'het-pr-screenshots', 'pr-<N>/<slug>/', '/tmp/het-screenshots/pr-<N>/<slug>'
c = json.load(open(os.path.expanduser('~/.config/gcloud/application_default_credentials.json')))
tok = json.load(urllib.request.urlopen('https://oauth2.googleapis.com/token', urllib.parse.urlencode({
    'client_id': c['client_id'], 'client_secret': c['client_secret'],
    'refresh_token': c['refresh_token'], 'grant_type': 'refresh_token'}).encode()))['access_token']

def call(url, method='GET', body=None, ctype=None):
    h = {'Authorization': 'Bearer ' + tok, **({'Content-Type': ctype} if ctype else {})}
    return urllib.request.urlopen(urllib.request.Request(url, data=body, headers=h, method=method))

base = f'https://storage.googleapis.com/storage/v1/b/{BUCKET}/o'
for o in json.load(call(f'{base}?prefix={urllib.parse.quote(PREFIX)}')).get('items', []):  # clear earlier runs
    call(f'{base}/{urllib.parse.quote(o["name"], safe="")}', 'DELETE')
for p in sorted(Path(SRC).glob('*.png')):
    meta = json.dumps({'name': PREFIX + p.name, 'cacheControl': 'no-cache, no-store'}).encode()
    b = 'het-boundary'
    body = (f'--{b}\r\nContent-Type: application/json\r\n\r\n'.encode() + meta
            + f'\r\n--{b}\r\nContent-Type: image/png\r\n\r\n'.encode() + p.read_bytes() + f'\r\n--{b}--\r\n'.encode())
    call(f'https://storage.googleapis.com/upload/storage/v1/b/{BUCKET}/o?uploadType=multipart', 'POST', body, f'multipart/related; boundary={b}')
    print('uploaded', p.name)
```

Save it to a temporary file, run it with `python3`, then delete it. Check that the upload count matches the number of PNGs; the script is safe to rerun. If the token refresh fails (`invalid_grant`, or the ADC file is missing), ask the user to run `gcloud auth application-default login`, then retry.

---

## Step 6: Update the PR

Build the section, adding the same `?v=<unix time>` to every URL so GitHub's image cache shows the new images:

```markdown
## Screenshots

### <Feature>

**Mobile (375px)**
![<Feature> on mobile](<base>/<name>-mobile.png?v=<ts>)

**Tablet (768px)**
![<Feature> on tablet](<base>/<name>-tablet.png?v=<ts>)

**Desktop (1280px)**
![<Feature> on desktop](<base>/<name>-desktop.png?v=<ts>)
```

Separate features with `---`. Fetch the current body, cut everything from `## Screenshots` to the end (it's always last), append the new section, and apply it:

```bash
gh api -X PATCH "repos/{owner}/{repo}/pulls/$N" -F body=@/tmp/het-screenshots/pr-$N/body.md -q .html_url
```

---

## Step 7: Clean up

Stop the dev server if you started it, delete `/tmp/het-screenshots/pr-<N>`, and report: "<count> screenshots added to PR #<N>: <URL>".
