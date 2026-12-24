# Server

Combined Go HTTP server. A single binary and a single Docker image (~15 MB) serves:

- React static files with correct Cache-Control headers and SPA fallback
- GCS dataset and metadata endpoints
- AI insight generation (direct Gemini API call, no proxy hop) with usage budgets,
  driven by a server-rendered view descriptor
- Insight cache and flagging (direct GCS reads/writes — no inter-service HTTP)
- Webflow news feed with TTL cache
- Admin insight management (requires `Authorization: Bearer $ADMIN_TOKEN`)

## Commands

```bash
# Run locally (from server/ directory)
go run .

# Build and run
go build -o server . && ./server

# Run tests
go test ./...
```

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `GCS_BUCKET` | Yes | - | GCS bucket for dataset files |
| `METADATA_FILENAME` | Yes | - | Filename of the metadata NDJSON in GCS |
| `INSIGHTS_CACHE_BUCKET` | No | - | GCS bucket for persisted AI insight cache |
| `FLAGGED_INSIGHTS_BUCKET` | No | - | GCS bucket for flagged insight records |
| `ADMIN_TOKEN` | No | - | Bearer token for admin routes (`/flagged-insights`) and the `?force=true` cache bypass on `/insight`. Deployed envs read it from the `insight-admin-token` Secret Manager secret (`config/run.tf`); the same value is the `INSIGHT_ADMIN_TOKEN` GitHub secret used by `cronInsightCanary.yml`, so rotate both together |
| `GEMINI_API_KEY` | No | - | Required for AI insight generation. Unset disables generation; cached insights still serve |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.6-flash` | **Comma-separated fallback chain**, tried in order (a single name is a one-entry chain). Every entry must be a free-tier text model, or the feature silently starts billing. **Terraform sets this explicitly** (`config/variables.tf`), so the Go default is unreachable on any deployed environment — change both together. `TestGeminiModelDefaultMatchesTerraform` fails if they drift |
| `INSIGHT_MAX_GENERATIONS_PER_DAY` | No | `300` | Daily generation ceiling, tracked in the usage ledger. See [Ceiling sizing](#ceiling-sizing) before changing |
| `INSIGHT_MAX_GENERATIONS_PER_MINUTE` | No | `10` | Service-wide generations per minute, enforced by a window in the daily ledger. See [Ceiling sizing](#ceiling-sizing) before changing |
| `INSIGHT_MAX_GENERATIONS_PER_MONTH` | No | `6000` | Monthly generation ceiling, tracked in the usage ledger. See [Ceiling sizing](#ceiling-sizing) before changing |
| `INSIGHT_CEILING_WARN_PERCENT` | No | `80` | Share of a ceiling at which a `ceiling_approaching` warning is logged. Must be `1`-`100`; anything else falls back to the default |
| `INSIGHT_ALLOWED_ORIGINS` | No | prod, www, dev, `localhost:3000`, `*.netlify.app` | Comma-separated origins permitted to request generation |
| `WEBFLOW_API_TOKEN` | No | - | Required for `/het-news` |
| `INSIGHT_NEGATIVE_EXAMPLES_ENABLED` | No | `false` | Feed prior flagged outputs back into prompts |
| `STATIC_DIR` | No | `/static` | Directory containing the React build |
| `PORT` | No | `8080` | HTTP listen port |

## How it works

The server handles all traffic on a single port:

- **Data requests** (`/dataset`, `/metadata`): served from GCS via a 150 MB byte-aware LRU
  cache with a 2-hour TTL. On each cache hit, GCS metadata is checked every 30 seconds to detect
  DAG rewrites (via generation number change); `/dataset` responses carry `Cache-Control: no-cache`
  and `ETag: <generation>` to let browsers revalidate cheaply. NDJSON files are converted to JSON arrays on the fly.
- **AI insights** (`/insight`): the caller posts what the view is showing (kind, hash ID,
  topic, location, metric configs, rendered rows, URL pathname and params). The server renders
  the prompt from those templates, derives the cache key from the rendered text, then checks a
  `sync.Map` in-process cache, then the GCS persistent cache, then calls the Gemini API
  directly and writes back to GCS. Wording and key derivation live in one place: a template
  edit takes effect without a client deploy, and a client cannot mint a key that disagrees with
  the prompt it is for. Generation is metered before the call against daily and monthly ledgers
  under `budget/` in the insights cache bucket, updated by compare-and-swap. Two runtime kill
  switches live in the same bucket as GCS objects; their existence, not their content, is what
  the server reads, memoized for up to 60 seconds per instance:

  | Object | Checked | Effect | Failure mode |
  |---|---|---|---|
  | `insights-generation-disabled` | after cache lookups | Stops new generation; cached insights keep serving | Fails **closed** — a read error keeps generation off |
  | `insights-serving-disabled` | before suppression and both caches | Stops all serving (cached and fresh) | Fails **open** — a read error does not hide a working feature |

  Use `scripts/review_flagged_insights.sh --disable-serving` for a content emergency,
  `--disable-generation` for quota pressure. Both switches are exercised by `--switch-status`.
  When a ceiling is reached, the ledger cannot be written, or either kill switch is set,
  the endpoint returns `{"unavailable": true}` and the frontend renders no insight section. The route is scoped to the origins in `INSIGHT_ALLOWED_ORIGINS` and rate limited per
  client. `{"preview": true}` stops after rendering and returns `{"cacheKey","prompt"}` without
  consulting the cache, reserving a slot, or calling the provider, which is how a client checks
  the server renders the text it expects. The generating path returns `{"content","cacheKey"}`;
  the key rides along because flagging needs it, and the prompt does not because it is up to
  72 KB the client has no use for. `content` is the JSON envelope described below, not a
  bare sentence. `?force=true` with a valid `Authorization: Bearer $ADMIN_TOKEN` skips both
  cache layers so the provider path runs regardless of cache state, and adds `"forced":true`
  to the response. It does not skip the kill switches, suppression, or the ledger. The nightly
  canary (`cronInsightCanary.yml`) uses it and requires `"forced":true`, so a token that has
  drifted from Secret Manager fails the canary instead of quietly passing on a cache hit.
- **Flagging** (`/flag-insight`): writes a flag record to GCS, deletes the cached insight, and
  clears the in-process `sync.Map` entry — all in the same process with no HTTP hops.
- **News** (`/het-news`): fetches from the Webflow CDN API with a 5-minute TTL cache (tags
  cached for 1 hour). Serves stale data on upstream errors.
- **Static files**: served from `STATIC_DIR` with proper `Cache-Control` headers:
  - `/assets/*` — `immutable` (Vite fingerprints filenames with content hashes)
  - `index.html` — `no-store` (shell must always be fresh)
  - Everything else — `public, max-age=7200`
  - Unknown paths → `index.html` (SPA client-side routing fallback)

## Link previews

Slack, iMessage, LinkedIn and X read a link's Open Graph tags from the HTML the server returns and never run the app (#2116). `index.html` keeps the site-wide default card between `<!-- share-meta:start -->` and `<!-- share-meta:end -->`; `serveIndex` (`share.go`) replaces that block on every SPA route, so `og:url` is always the page's own URL. On `/exploredata` it also resolves `mls`, `mlp`, `dt1`, `dt2` and `demo` the way the app does (unknown place → mode default, foreign data type → topic's first, unknown demographic → topic default) and writes that report's title, description and an `og:image` pointing at `/share-image.png`. An unknown topic gets the default card. Every other page listed in `PAGE_META` (`frontend/src/pages/pageMeta.ts`, which also sets each page's browser title) gets its own title and description, and an image of the headline card with its name over its description (`share_pages.go`, `/share-image.png?page=<path>`). A route with no entry previews as its nearest listed parent, so a methodology section shares its page's preview; home and unlisted routes keep the default card. The description credits the sources of the report's data ("Data from CDC.", `share_credit.go`).

The display names come from `share-meta.json`, which `frontend/scripts/share-meta/build-share-meta.ts` writes into the build after `vite build` from the same configs the report's browser title uses. The server never renders text taken from the URL. A build without the file still gets per-page `og:url`.

`/share-image.png` (`share_image.go`) draws a 1200x630 PNG in DM Sans with the logos in `share_assets/` (embedded; the Dockerfile copies that directory). A single-place report also gets a bar chart of its rate by group (`share_chart.go`).

The card reads what the app already defines from `share-meta.json` rather than keeping its own copy:

- **Routing:** for every data type, demographic and geography level, the dataset id, rate column and source, from the frontend's own `getDatasetDetails`, `resolveDatasetId` and `getExclusionList`. The server reads the rows through `cachedDownload` (county files are per state, `<id>-<state fips>.json`).
- **Groups:** the rate chart's exclusions (`RATE_BAR_EXCLUDED_GROUPS`, `RATE_BAR_DROPPED_GROUP` in `frontend/src/charts/rateBarChart/constants.ts`) and the short race labels (`raceNameToCodeMap`). Groups with no value get no bar, as in the app. On intersectional topics (`rateComparisonMetricForAlls`: HIV among Black women, gun deaths among Black men) the dataset's `All` row is the subgroup's own total, so it takes that label ("All Black Men").
- **Wording:** data type and demographic names, place names as the app writes them in a sentence (`Fips.getSentenceDisplayName`), each topic's default demographic (`getDefaultDemographic`), and the demographics each data type offers at each geography level (`getAllDemographicOptions`). A demographic the report doesn't offer switches to the first it does, as the report does; comparing two places on one data type uses the county's options if either place is a county.
- **Colors:** the design tokens in `frontend/src/styles/tokens/colors.ts`, by name (`newSharePalette`). A share-meta.json without them leaves the site on the default card.

The card is a teaser that sends people to the report, not a copy of its chart: it shows the groups and the shape of the gaps, with no values or years. That keeps the server free of Go copies of the app's formatting and manifest logic.

Bars use the rate chart's colors and rounded right ends (groups `altGreen`, `All` in `timeYellow`); `All` is drawn first as the reference, age groups keep their order, and other groups rank highest first. A chart with more than five bars shows four, fades out the fifth, and notes under the fade how many groups the app shows beyond them ("+3 more groups"), so the card invites the click without hiding that the chart continues. The chart's source goes in the footer under the domain. Bump `shareImageVersion` whenever the drawing changes, since crawlers cache the image by URL. An alls-only fallback table or fewer than two groups with data keeps the headline-only card.

A card's share menu ("Copy link" and the share buttons, `cardLinkUrl` in `frontend/src/utils/hooks/useCardImage.tsx`) adds `card=<hash id>` to the link alongside its `#hash`, because browsers never send the fragment to the server. The server reads `card` to pick the image (#5465); an unknown card or one without its own image keeps the bar chart, and only a card with its own image carries `card` into the image URL. The app removes `card` from the address bar on load (`frontend/src/utils/shareCardParam.ts`), so a link copied from there carries none and keeps the bar chart too.

`card=rates-over-time` draws the rates over time card's lines (`loadShareTrends`, `drawShareTrends`): the same rate from the data type's historical dataset, with the groups and election-year cadence `RateTrendsChartCard` uses, recorded per chart as `trends` in `share-meta.json`. Lines take the trends chart's colors (`GROUP_COLOR_MAP`, written as `groupColors`). A group the map doesn't name gets its own color from `fallbackGroupColors` (`lineColors`), which repeats `assignGroupColors` in the app, so a change to one needs the same change to the other. The image has no axes or values, and break where the series has a gap, as in the app. A two-column legend names each line in the bar chart's order; past six groups it shows four in full, fades out the next row into a note of the rest ("+4 more groups") as the bar chart does, and draws only the lines it names (`drawnShareLines`). A data type with no time series at that level keeps the bar chart, and so does a series whose drawn lines have fewer than two groups or time periods (`drawableTrends`, checked on the drawn lines so a cut legend can't leave an image with no lines). On intersectional topics only the subgroup's own total is drawn, not the app's second reference line.

`card=inequities-over-time` draws the relative inequity over time card's lines through the same loader and drawing (`loadShareInequity` wraps `loadShareLines`): each group's `pct_relative_inequity` from the historical dataset, recorded per chart as `inequity` in `share-meta.json` with the groups `ShareTrendsChartCard` leaves out (All, unknowns), plus a gray line at zero, where a group's share matches its population share. Each line chart spec carries its own `metric` and `title`. A data type with no inequity series with a cadence at that level keeps the bar chart.

`card=population-vs-distribution` draws the population vs. distribution card's paired bars (`loadShareShares`, `drawShareBars`): each group's share of the population (`barChartLight`) above its share of the outcome (`barChartDark`), from the columns `StackedSharesBarChartCard` reads, recorded per chart as `shares` in `share-meta.json` along with the card's title and legend labels. Groups follow the app's order (`sortSharePairs`: age and income by lower bound, everything else by name), All and unknowns are left out as in the card, and a long chart fades out as the bar chart does. A data type with no `pct_share` or no `populationComparisonMetric` at that level keeps the bar chart. Each card with its own image is one `shareCard*` constant, one `hasCard` case and one `cardLoaders` entry. A new kind of chart is one case in `drawShareChart` plus its own draw function, which starts from `drawChartPanel` and notes left-out groups with `drawMoreGroups`.

`card=rate-map` and `card=unknown-demographic-map` draw the report's states (national) or counties (state) colored as the app's map colors them (`share_map.go`), under a legend strip from lower to higher with no values, fading out toward the bottom. A county report keeps the bar chart, since its map is the county alone. The rate map draws the All group's rate (`map` per chart in `share-meta.json`: the children's dataset, the `rateMapMetricConfig` column, the colors from `mapColorRange`, the zero color, the Medicare adherence breakpoints and the suppression flag). The unknowns map draws each place's highest share among the unknown groups (`unknownsMap`, from `UNKNOWNS_MAP_GROUPS`, the rule `highestUnknownRows` applies in the card), on the app's interpolator sampled into the top-level `unknownsMap.ramp`. The shapes come from `share-geo/`, which `frontend/scripts/share-meta/shareGeo.ts` writes with the app's own `createFeatures` and `createProjection`, so Go fills polygons and projects nothing. Only applying the scale to the rows stays in Go, because it depends on the data: `steppedMapScale` repeats `createColorScale`'s quantile, few-values and breakpoint steps, and `symlogMapScale` its symlog position. `TestMapScaleParity` and `colorSchemes.test.ts` both read `testdata/map_scale_parity.json`, so one set of cases pins the colors on both sides; a change to the app's map scales needs a new case there. A place with no row is white with a gray edge and a withheld rate gray, as in the app (`mapRegions`).

A link's selected groups carry into the image on the cards that take them (#5487): `group1` on the rate map draws that group's rate and names it after the title, in the app's wording for that demographic (`groupLabels` in `share-meta.json`, from `getDemographicGroupLabel`); `rateGroups1` on rates over time and `shareGroups1` on relative inequity over time draw only those lines, any number of them, still colored as among every group's. The server never reads a group name from the URL: it writes each dataset group the way the app writes it in a URL (`groupParam`, the same steps as `getGroupParamFromDemographicGroup`) and compares, and `TestGroupParamParity` and `urlutils.test.ts` both read `testdata/group_param_parity.json` to keep the two in step. A selection naming no group, or none with anything to draw, gets the default image and shares its cache entry (`shareImageKey`), so arbitrary values can't fill the cache. On compare reports, `group1` and `group2` pick each column's group (below).

Other state a link can carry (#5492):

- **Compare reports** (`mlp=comparegeos`, `comparevars`) get one image whatever `card` they name, since both columns' cards share one hash id (`share_compare.go`, #5495): each column's rate map side by side, as the report shows them (`loadShareRateMap` per column), each on its own scale, stacked in rows beside a bold title: its place (comparing places) or its topic's name (comparing topics). Each row gets its own legend, even when both maps use the same colors, since each is on its own scale and one legend would read as a shared one. A county column draws the county alone from its state's county map, as a county report's map does. `group1` and `group2` pick each column's group, as the map cards do, and the column's title names it. The map views below carry too: `extremes` narrows the first column and `extremes2` the second (MapCard's `EXTREMES_1/2_PARAM_KEY`), and the one `city` param zooms whichever column's state has the region, which a place title then names. A column with no map or nothing to draw leaves the headline card.
- **The small multiples modal** writes `card=multimap-modal`, which previews and caches as the rate map (`shareCardAliases`); the recipient lands with the modal open (`multiple-maps=true`).
- **The report insight panel** (`report-insight`) is left out of card links (`cardLinkUrl`), so a recipient doesn't land with it open or start a generation. A link copied from the address bar keeps it. Card-level insights live in app state, not the URL, so no link reopens them.
- **The highest / lowest view** (`extremes=true` on the rate map, #5494) draws only the extreme places, colored on a scale built from them, with every other place white and every outline gray, as `MapCard` and `getFillColor` do, and says so in the title. `extremePlaces` repeats `getExtremeValues`, ties and all; `TestMapExtremesParity` and `datasetutils.test.ts` both read `testdata/map_extremes_parity.json`. How many places it keeps is `mapExtremesCount` in `share-meta.json`, and what the map calls its places `childPlaces`.
- **A city region** (`city=atl`, or the legacy `atl=true`, as `useCityRegion` reads them) draws only the region's counties on a scale built from them, under the app's title ("HIV diagnoses in the 11-county Atlanta Region"). The regions come from `CITY_REGIONS` as `cityRegions` in `share-meta.json`; a region outside the report's state is ignored.
- **The accessible table** on the trends cards is component state, not the URL, so a link shows the chart, in the preview and on landing.
- `chlp-maps`, `topic-info` and `vote-dot-org` open panels the image doesn't depict; the server ignores them.

Images are cached in memory for a day, keyed by their canonical params and the dataset's GCS generation, so a DAG rewrite redraws them. When the data read fails the handler serves the headline card without caching it, with `Cache-Control: no-store` so nothing downstream keeps it either. Every image request logs one JSON line under `jsonPayload.shareImage` (`share_log.go`): `outcome` (`chart`, `headline` for a report with no chart to draw, `fallback` when the data read failed or timed out, `redirect` for a query naming no report, `error`), `card`, `kind` (`bars`, `paired_bars`, `lines`, `map`, `compare`, `headline`), `cached` and `durationMs`. The share of previews that lost their chart, which decides whether images need a cache shared across instances (#5498):

```bash
gcloud logging read 'resource.type="cloud_run_revision" resource.labels.service_name="frontend-service" jsonPayload.shareImage.outcome=("chart" OR "fallback")' \
  --project "$PROJECT" --freshness=7d --format='value(jsonPayload.shareImage.outcome)' | sort | uniq -c
```

To look at a design change:

```bash
SHARE_IMAGE_OUT=/some/dir go test -run TestWriteShareImageSamples

# Real reports from a deployed site's data, with a local build's share-meta.json
SHARE_IMAGE_OUT=/some/dir SHARE_IMAGE_LIVE=https://dev.healthequitytracker.org \
  SHARE_META=../frontend/build/share-meta.json \
  SHARE_IMAGE_QUERIES="mls=1.hiv-3.13121&demo=sex mls=1.poverty-3.00" \
  go test -run TestWriteLiveShareImages -v
```

## Insight generation deadlines

Three deadlines stack on the generation path, and **each one must be strictly larger than
the one it contains** or the inner value is dead code:

```
geminiTimeout (75s)          whole model chain, set once in callGemini
  < insightRequestTimeout (90s)   resolveInsight: cache + ledger + generation
    < insightWriteDeadline (100s) per-handler, via http.NewResponseController
```

A context deadline cannot be extended by a child, so raising `geminiTimeout` alone does
nothing — it was once raised to 60s while `resolveInsight` still capped the request at 30s,
and the effective limit stayed 30s. Change them as a set.

`insightWriteDeadline` is set per handler rather than by raising the server-wide
`WriteTimeout` in `main.go` (35s), which would loosen the slow-client guard on every route
to accommodate one. Failing to set it is logged and not fatal, since cache hits are over 99%
of requests and need none of this budget.

The chain shares one deadline rather than giving each model its own: a generation that is
actually running is a success worth waiting for (measured up to 54s), while the "high demand"
503 the chain routes around returns in under 11s. One shared budget lets a slow success
finish and still falls through several fast refusals.

## Insight request logs

Every `/insight` request emits exactly one JSON line to stdout, which Cloud Run ships to
Cloud Logging as a structured payload under `jsonPayload.insight`. That
line is the only reporting surface for this feature. **The usage ledger is not a
reporting surface**: `reserveGeneration` writes it before the provider call so it can
refuse a generation, and it stays write-only. Cache hits in particular must never be
routed through it, since `mutateLedger` is a compare-and-swap against a single GCS
object and hits are the hot path.

```json
{"severity":"INFO","message":"insight generated","insight":{
  "outcome":"generated","cacheKey":"a1b2c3","topic":"hiv","reserved":true,
  "model":"gemini-3.5-flash-lite","promptTokens":1840,"outputTokens":96,
  "dailyGenerations":42,"dailyLimit":300,"minuteGenerations":3,"minuteLimit":10,
  "monthlyGenerations":903,"monthlyLimit":6000,"durationMs":812}}
```

`outcome` is one of:

| Outcome | Meaning |
|---|---|
| `memory_hit` | Served from the in-process `sync.Map` |
| `gcs_hit` | Served from the GCS persistent cache |
| `generated` | Called the provider. Carries `model` and token counts |

`model` on a successful generation is the single chain entry that actually answered, which is
not necessarily the configured head. When nothing answered there is no one model to name, so
`model` carries the entries that were actually called, comma-separated. That is not always the
whole configured chain: the walk shares one deadline, so a slow failure can end it before the
tail is reached, and naming a model that was never called would misread as a failure it did
not have. Queries that filter on a single model name therefore select successes only, which is
what the token and volume queries below want.
| `unavailable` | No insight shown. `reason` says which gate closed |
| `suppressed` | A reviewer suppressed this exact insight |
| `rejected` | Malformed request (missing, invalid, or oversize prompt or descriptor) |
| `preview` | A descriptor rendered to a prompt and key with nothing generated. Consults no cache and reserves nothing, so it counts toward neither hit rate nor volume |
| `error` | Provider or suppression-check failure |
| `unknown` | The handler returned without classifying the request. Always a bug |
| `ceiling_approaching` | Not a request. See the alert below |

`reason` narrows the non-serving outcomes: `serving_disabled`, `ceiling_reached`,
`generation_disabled`, `no_api_key`, `no_cache_bucket`, `ledger_error`, `no_content`,
`malformed_response`, `provider_quota`, `provider_error`, `suppression_check`,
`prompt_too_large`, `invalid_descriptor`.

`reserved` is true when the request claimed a slot against the ceilings. **This is not
the same as `outcome="generated"`**, and the difference is what makes the volume query
below correct. `reserveGeneration` claims the slot *before* the provider call, so a
call that then fails still spent one: a provider error or an empty response logs
`error` or `unavailable` while having consumed ceiling budget. Counting only
`generated` would undercount the ceilings by exactly the failure rate.

`model` marks a request that reached the provider, not one that succeeded, so it is
present on `provider_error` and `no_content` lines too. Group by it, but never use its
presence as a stand-in for a successful generation: `outcome` and `reserved` are the
fields that answer that.

**These strings are an interface.** The queries below and the alert filter match on
them literally, so renaming one silently returns fewer rows rather than failing.
`TestInsightRequestLogRecordsEveryOutcome` pins the `/insight` outcomes and reasons
along with each one's severity and `reserved` value; `TestInsightHandlerLogOutcomes`
pins `preview` and `invalid_descriptor`.

### Queries

The Cloud Run service is named `frontend-service`, not `het-server` (see the domain
mapping note in `config/run.tf`). All three queries share this prefix:

```bash
PROJECT=$(gcloud projects list --filter='name~het-infra-prod' --format='value(projectId)')
FILTER='resource.type="cloud_run_revision"
resource.labels.service_name="frontend-service"'
```

**Generation volume and tokens this month.** Filter on `reserved`, not on
`outcome="generated"`, so failed provider calls that still consumed ceiling budget are
counted. Reservations are the reliable number: `reserveGeneration` claims a slot before
the call and cannot lose one. Tokens are approximate, because `recordTokenUsage` is
deliberately best-effort and swallows errors, so treat them as refining the
per-generation average rather than as a total.

```bash
# reserveGeneration keys the monthly ledger on the provider's quota calendar, so
# the window has to be on it too. A rolling --freshness=30d would straddle two of
# them and could not be compared against the monthly counter or the ceiling; a
# UTC month would be off by the Pacific offset at both ends. python3 is used
# rather than date because the offset changes with daylight saving, and it emits
# the colon form gcloud expects.
MONTH_START=$(python3 -c "
from datetime import datetime
from zoneinfo import ZoneInfo
now = datetime.now(ZoneInfo('America/Los_Angeles'))
print(now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat())
")

gcloud logging read "$FILTER jsonPayload.insight.reserved=true timestamp>=\"$MONTH_START\"" \
  --project "$PROJECT" \
  --format='value(jsonPayload.insight.outcome,jsonPayload.insight.promptTokens,jsonPayload.insight.outputTokens)' \
| awk -F'\t' '{n++; if ($1=="generated") s++; i+=$2; o+=$3}
       END {print n" reservations ("s" produced an insight), "i" input tokens, "o" output tokens"}'
```

Two details that are easy to get wrong here:

- `--freshness` is dropped on purpose, not forgotten. It applies only to filters with
  no timestamp restriction, so leaving it alongside one is misleading rather than
  additive.
- `-F'\t'` is load-bearing: `value()` emits tab-separated fields, and a zero token
  count is omitted from the JSON entirely, so under awk's default whitespace splitting
  the empty field would collapse and shift every column after it.

The gap between the two counts is reservations that produced no insight, and it is
ceiling budget spent on nothing. Group the gap by `reason` before reading anything into
it: `provider_error`, `provider_quota`, and `no_content` are provider failures, while
`unknown` is a bug in the handler and means an outcome went unset. A widening gap is
worth chasing on its own.

Cross-check against the ledger without reading GCS: the newest line's
`dailyGenerations` and `monthlyGenerations` are the ledger's own counters at that
moment, and now cover the same window as the query, so `monthlyGenerations` and the
reservation count should agree. A persistent gap means log entries aged out of the
default 30-day retention, which a 31-day month will always clip slightly, so trust the
counter over the query when they disagree.

One other source of drift, visible only near the monthly cap: `reserveGeneration`
claims the daily slot before the monthly one, so a request the monthly ceiling refuses
logs `reserved=false` after already consuming a daily slot. The daily counter can
therefore sit slightly above what the reservation query returns.

Spend is $0 while the project is on the provider's free tier, so the tokens are read
as quota headroom rather than dollars. They are recorded per line with the model that
produced them so that a move to a paid tier, or a `GEMINI_MODEL` change, needs no code
change to price: group by `jsonPayload.insight.model` and apply that model's published
input and output rates. Never apply a single blended rate, since input and output
price differently and the model is configurable.

**Cache hit rate.** This is the dominant factor in what the feature costs, and the
reason steady-state cost approaches zero.

```bash
gcloud logging read \
  "$FILTER jsonPayload.insight.outcome=(\"memory_hit\" OR \"gcs_hit\" OR \"generated\")" \
  --project "$PROJECT" --freshness=7d \
  --format='value(jsonPayload.insight.outcome)' | sort | uniq -c
```

Hit rate is `(memory_hit + gcs_hit) / (memory_hit + gcs_hit + generated)`. Those three
outcomes are the whole denominator on purpose: `suppressed` and `rejected` requests
never consulted the cache, so counting them would understate the rate.

**Ceiling events.** Every request refused for hitting a cap, plus the threshold crossing:

```bash
gcloud logging read \
  "$FILTER (jsonPayload.insight.reason=\"ceiling_reached\" OR jsonPayload.insight.outcome=\"ceiling_approaching\")" \
  --project "$PROJECT" --freshness=30d --format='value(timestamp,jsonPayload.message)'
```

### Ceiling sizing

The ceilings are a quota and abuse guard, not a cost control. Generation runs on the
provider's free tier, so marginal spend is zero and there is no dollar figure to work
back from. What constrains them is the provider's own quota and the share of traffic the
cache does not absorb.

**Provider quota.** Free-tier limits are granted per project per model, not per API key,
and are readable from the Service Usage API rather than from the public docs, which no
longer publish a table:

```bash
# Quota is granted per project, so this must be the project that issues
# gemini-api-key, not a HET service project. List the candidates with
# `gcloud projects list --filter='projectId~^gen-lang-client'` and confirm which
# one the secret's key belongs to before trusting the numbers.
GEN_LANG_PROJECT=<project that issues gemini-api-key>

TOKEN=$(gcloud auth print-access-token)
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://serviceusage.googleapis.com/v1beta1/projects/$GEN_LANG_PROJECT/services/generativelanguage.googleapis.com/consumerQuotaMetrics?pageSize=500" \
| jq -r '(.metrics//[])[] | .displayName as $d | (.consumerQuotaLimits//[])[] | .unit as $u
         | (.quotaBuckets//[])[] | select(.dimensions.model == "gemini-3.5-flash-lite")
         | "\($d) | \($u) | \(.effectiveLimit)"'
```

For `gemini-3.1-flash-lite` on the free tier that returned 15 requests per minute, 500 per
day, and 250,000 input tokens per minute. **That measurement is for a model no longer in the
chain, and no current chain entry's limits have been read**, so the ceiling sizing below is
provisional until someone runs the query above for each one. Re-read it after any
`GEMINI_MODEL` change: the limits are per model and differ sharply between them, and a project
that gains a billing account moves to paid-tier limits roughly two orders of magnitude higher,
at which point these ceilings are sized against the wrong numbers.

**Quota limits are per model, which is what makes the fallback chain work.** A 429 on one
chain entry says nothing about the next entry's budget, so `callGemini` advances on 429
rather than failing, and reports `errInsightQuota` only when every failure in the walk was a
429. A mixed chain (one model spent, another merely full) reports capacity instead: quota is
the one outcome that hands the reserved ledger slot back, and a capacity failure has not
proven nothing was generated. Probing
on 2026-10-22 found `gemini-3.6-flash` returning a 429 where both 3.5 models did not, which
is why it sits last in the chain. Our own ledger ceilings
(`insight_max_generations_per_*`) are a single service-wide budget spent once per request,
not once per chain entry: one reservation covers the whole walk, so falling through costs
nothing against our limits.

**Requests bind before tokens.** Measured prompts average about 3,200 input tokens and
peak near 9,400. Even at the full 15 requests a minute, the worst case is roughly 141,000
input tokens a minute against a 250,000 allowance, so the token limit is not reachable
through this path. Size against request counts and treat tokens as headroom.

**Traffic.** Thirty days of dev traffic recorded 481 memory hits, 391 GCS hits and 76
generations: a 92% hit rate, against a busiest day of 59 generations. Generation volume
tracks distinct views opened multiplied by data changed since they were last opened, not
pageviews, so the hit rate is what keeps steady-state volume near zero and is the number
to re-measure before revisiting any of this.

Read that 92% as an upper bound rather than a forecast. Dev traffic is mostly the team
reopening a small set of views, which is the pattern that flatters a cache most. Real
users spread across many more topic, geography and demographic combinations, so the
production hit rate should be expected lower and the generations per pageview higher.
Re-measure it from production logs once generation is enabled there, and treat the
ceilings below as provisional until that number exists.

**The numbers.** A daily ceiling of 300 sits below the provider's 500 so that the limit
reached first is this one. That ordering is the whole point. A reservation is claimed
before the provider call and is not released when the call fails, so once the provider is
the limit reached first, its rejections consume ledger slots and return nothing and the
daily count stops resembling insights produced. Our ceiling binding first is what keeps
exhaustion a graceful cached-only path.

The comparison only holds because both sides count the same day. `ledgerPeriods` keys
each period on the provider's quota calendar, `America/Los_Angeles`, which is where the
provider resets requests-per-day. Keying in UTC put a UTC day at 17:00 PT to 17:00 PT, so
one provider day straddled two ledger days and could draw a full allowance from each,
putting up to twice the ceiling inside a single quota day. `TestLedgerPeriodsUseProviderQuotaCalendar`
pins instants on both sides of that boundary, in daylight and standard
time, so the alignment cannot regress quietly.

Three hundred rather than any other value below 500 is a judgment, not a derivation. It
leaves room for a second environment drawing on the same project's allowance, for
retries, and for the unguarded per-minute axis described below. Raise it once production
has its own Generative Language project (#5201) and the per-minute guard has landed
(#5168); until then the distance from the provider's limit is doing real work. At the
measured 92% hit rate, 300 generations supports roughly 3,700 insight requests in a day,
and covers the busiest observed dev day five times over.

A monthly ceiling of 6,000 is the backstop behind the daily one, and the two cross at an
average of 194 a day. Below that the daily ceiling is what any single day meets; above it
the monthly binds first, after twenty full-cap days, and the rest of the month serves
cached insights only. That crossover is the number to watch, not the ceiling itself.

Nothing measured here speaks to the monthly figure, because the provider publishes no
monthly quota and spend is zero, so the only thing it guards is a sustained pattern that
stays under the daily ceiling for a whole month. The `ceiling_approaching` alert is what
surfaces that; blocking on it adds nothing the alert did not already say, and the block is
the more expensive of the two, because exhausting a month goes dark for weeks where
exhausting a day goes dark at the next quota reset. If production ever settles above 194 a
day, raise the monthly rather than let it become the routine limit — it is meant to catch
an anomaly, not to meter normal traffic.

**Two things these numbers do not cover.**

A cold cache. Both figures assume a warm cache, and production's starts empty, so the
early hit rate is far below 92% and the daily ceiling is reachable on launch day. The
provider's 500 a day is a hard wall on how fast a cold cache can be filled, whatever this
ceiling says.

A cold start on more than one instance. The per-minute window is shared, but the
in-memory per-client limiters are not, so the first requests after a scale-up are guarded
by the ledger alone.

**Lead time on the warning.** At `INSIGHT_CEILING_WARN_PERCENT` of 80, the daily alert
fires with 60 generations left. Against ordinary traffic that is hours of warning and
behaves as intended. Against a burst it is about four minutes, but no threshold fixes
that: at 15 requests a minute even a 50% threshold buys ten. The percent is the right
lever for drift and the wrong one for bursts, which is why 80 stays.

### The per-minute guard

The free tier's binding constraint is requests per minute, and it is reached long before
either the daily or the monthly ceiling: at 15 a minute the day's 300 is gone in twenty
minutes. `INSIGHT_MAX_GENERATIONS_PER_MINUTE` sits under the provider's limit so the one
reached first is ours, whose failure path serves cached insights, rather than the
provider's, whose rejections cost a call and return nothing.

It cannot be a per-process limiter. Cloud Run runs this service up to 50 instances
(`config/run.tf`), so a per-instance share of 15 a minute rounds to less than one request,
and any per-instance number drifts with autoscaling rather than holding. The window is
therefore shared state, carried as `minute` and `minuteCount` on the **daily** ledger
object that every reservation already writes under compare-and-swap. That buys a
service-wide guard for no extra round trip and no per-minute objects to sweep — a separate
object per minute would be 1,440 a day.

`reserveDayAndMinute` checks the window before the daily ceiling, so a shed burst is
reported as `reason="rate_ceiling_reached"` rather than `ceiling_reached`. The two call for
opposite responses: a burst clears on its own, an exhausted day does not. Neither refusal
writes the ledger, so a burst cannot drain the day one rejected request at a time.

Two edges worth knowing. The window resets when the daily object rolls at the quota-day
boundary, so the minute spanning that boundary can allow up to twice the limit; the
headroom under the provider's 15 absorbs it. And a ledger written before this field
existed arrives with an empty `minute`, which reads as a window that has not started yet.

**Releasing a slot.** Reservation stays before the provider call so a crash cannot lose a
slot, and two paths give one back.

A provider rate-limit rejection is the one failure that certainly produced nothing, so
`releaseGeneration` returns all three claims. The request log follows the ledger there:
`reserved` is `false` on that line only when the release actually landed, because a line
claiming otherwise while the ledger still held the reservation would create exactly the
disagreement releasing exists to prevent. That is why the release reports its error rather
than only logging it.

A monthly refusal arrives after the daily and per-minute claims are already written, so
`releaseDayAndMinute` returns those two. Without it they would not stay one high: once the
month is spent, every refused request after it adds another, inflating the daily count and
filling the minute window with generations that never happened.

Both credit the window the slot was taken from rather than whichever is current, because a
generation can outlast the minute it started in.

### Guarding the write endpoints

`/insight` is not the only route that can cost a generation. `/flag-insight` writes a flag
record and then deletes the cached insight, so the bad one stops being served. That
eviction is correct for its purpose, but it means each call turns a cache hit into a
future generation against the daily ceiling.

Both routes therefore carry `insightOriginOnly`, and flagging carries its own tighter
allowance (`flagRatePerMinute`) rather than a share of generation's. Legitimate flagging is
a rare deliberate act; generation's 5 a minute is far more headroom than the behavior
needs.

`/flagged-examples` is `adminOnly`. It returns flagged insight text along with the reasons
they were flagged, and it has no caller outside this server — `buildNegativeExamplesBlock`
reaches `fetchFlaggedExamples` directly rather than over HTTP.

`newRouter` exists so this wiring is testable. Which middleware a route carries is the
difference between an endpoint being protected and only looking protected, and testing the
middleware in isolation cannot tell them apart. `TestInsightWriteRoutesAreGuarded` drives
the real router.

The remaining exposure is bounded rather than closed. The origin header is not a security
control against a deliberate script, and the per-client limiters are per process, so the
service-wide flag allowance scales with the instance count. What bounds the cost is the
shared ledger: however fast entries are evicted, regeneration cannot exceed the per-minute
guard or the daily ceiling. Whether flagging should evict at all from an untrusted caller
is a product question, recorded in #5168.

### Ceiling alert

`ceiling_approaching` fires once per period, on the single request whose count lands on
`INSIGHT_CEILING_WARN_PERCENT` of the ceiling. The ledger's compare-and-swap hands out
each count exactly once, so it cannot double-fire across Cloud Run instances and cannot
degrade into a line per request for the rest of the period.

Because the signal is a single exact count, a percent outside `1`-`100` would put the
threshold where no count can reach it and turn the alert off with no error, so an
out-of-range value is ignored in favor of the default. The threshold is also not wired
through Terraform on purpose: `terraform apply` rolls a new revision anyway, so an env
var would not buy a deploy-free way to change it.

A daily ceiling needs a real-time signal. The weekly `cronReviewFlaggedInsights.yml` is
too coarse for it: a Tuesday overrun would not surface until the following Monday, long
after uncached views had stopped showing insights.

Create the log-based alert once per project, against this filter:

```plaintext
resource.type="cloud_run_revision"
resource.labels.service_name="frontend-service"
jsonPayload.insight.outcome="ceiling_approaching"
```

```bash
# Pick the channel to notify, then create the policy. The heredoc is unquoted so
# CHANNEL and PROJECT expand; a quoted <<'YAML' would post the literal names and
# the policy would be created with no working notification target.
CHANNEL=$(gcloud alpha monitoring channels list --project "$PROJECT" \
  --format='value(name)' --limit=1)

gcloud alpha monitoring policies create --project "$PROJECT" --policy-from-file=- <<YAML
displayName: Insight generation ceiling approaching
combiner: OR
conditions:
  - displayName: Insight generation ceiling warn threshold reached
    conditionMatchedLog:
      filter: >-
        resource.type="cloud_run_revision"
        resource.labels.service_name="frontend-service"
        jsonPayload.insight.outcome="ceiling_approaching"
alertStrategy:
  notificationRateLimit:
    period: 3600s
notificationChannels:
  - $CHANNEL
YAML
```

`gcloud alpha monitoring channels list` returns the full
`projects/<project>/notificationChannels/<id>` resource name, which is the form the
policy wants. Confirm it is the channel the team actually watches before creating the
policy; `--limit=1` just takes the first one.

Alerting on `ceiling_approaching` rather than on `ceiling_reached` is the point: by the
time reservations are being refused, uncached views are already rendering no insight
section. Raising `INSIGHT_MAX_GENERATIONS_PER_DAY` is the immediate lever.

## Insight response envelope

Every surface returns the same shape: a JSON object of section key to
`{text, highlight}`. A card or contrast carries one section under `insight`; a report
carries `keyFindings`, `locationComparison`, `demographicInsights`, and `whatThisMeans`.
`highlight` is the one phrase to draw the reader's eye, and the client underlines that
exact run of characters inside `text`.

`normalizeInsightResponse` in `insight_response.go` repairs whatever the model returned
into that shape once, before the response is served or cached, so a shape the model only
occasionally gets wrong cannot persist for the full TTL. It strips code fences, coerces a
bare string section to `{text}`, and **drops a highlight that is not a verbatim substring
of its own `text`**, is whitespace-only, or covers the whole sentence — a wrong underline
is worse than none.

Failure is asymmetric on purpose. A card or contrast always resolves: a response that fails to parse
falls back to `{"insight":{"text":<raw>}}`, losing the highlight and nothing
else. A report cannot, since there is no way to split one string into four sections, so
it logs `unavailable` / `malformed_response` and **is not cached**, the same reasoning
that keeps an empty response out of the cache.

Cached entries are served as stored, never re-normalized. The cache key is a hash of the
rendered prompt and the envelope shipped as a prompt edit, so no pre-envelope entry is
reachable.

## Insight cache keys

A key is the URL pathname, `?`, the query params, the view scope (`#<hashId>` for a
card, `#<hashId>-2` for its compare twin, `#<hashId>-contrast`, empty for a report),
`-`, and an FNV-1a-32 hash of the rendered prompt. The server is the only place that
builds it. The browser posts a descriptor and gets the key back on the response, where
it is used solely for flagging; `buildInsightCacheKey` once mirrored this logic
client-side and no longer exists.

Two details are still load-bearing, but for the cache rather than for client parity.
Every already-cached insight was keyed with them, so changing either silently displaces
the whole cache instead of failing.

- **The hash runs over UTF-16 code units, not UTF-8 bytes**, inherited from the
  browser's `charCodeAt(i)` iteration. The peer-median line carries a U+2013 en dash,
  so byte iteration would change the key for every map card with a peer comparison. Go
  gets there via `utf16.Encode([]rune(text))`. `TestFNV1a32MatchesBrowser` pins the
  hashes, including an en dash and an astral-plane surrogate pair.
- **The params string is opaque text and must never be parsed and re-encoded.**
  `URLSearchParams.toString()` preserves insertion order; Go's `url.Values.Encode()`
  sorts. So `stripReportInsightParam` edits the string directly.

**Invalidation is automatic, which is why there is no flush tool.** The rendered prompt
carries both the template wording and the data rows, so a template edit or a data
refresh mints new keys on its own: the orphaned entries become unreachable and the
bucket's 210-day TTL sweeps them. A single bad insight is handled by flagging and
suppression, which deletes that one key directly.

The gap to watch is a change that alters output *without* altering rendered prompt text,
such as a `GEMINI_MODEL` swap or new `normalizeInsightResponse` rules, since cached
entries are served as stored and never re-normalized. Bundle a prompt edit with such a
change to force new keys, the way the response-envelope change did.

**Negative examples are the one such input that changes on its own.** When
`INSIGHT_NEGATIVE_EXAMPLES_ENABLED` is on, `resolveInsight` prepends the flagged-examples
block for the topic *after* the key is hashed, so a reviewer flag changes what the model
receives without minting a new key. Flagging deletes only the flagged key; other cached
views on that topic keep serving entries generated before the flag, and the same view
regenerated before and after a flag differs under one key. This is deliberate: the block
is a nudge, not a correctness mechanism. Hashing it in would make the key depend on the
current flags, so every request, cache hits included, would have to list and download the
topic's flagged records (today only generations do; a hit reads just its own key for the
suppression check), and each flag would invalidate its whole topic.
Revisit if flag volume grows (#5216).

## Insight prompt fixtures

`testdata/insight_prompts/` pins the exact text sent to the model for a set of
representative views. Each case is a `.json` input plus a committed
`.prompt.txt` of the rendered prompt.

A `.json` input **is** an `insightDescriptor`, the same body `/insight` accepts, and
the Go harness renders it through the same `renderInsightPrompt` the endpoint runs.
So the committed set is a direct readout of which input shapes the endpoint is known
to handle, and a new surface (multimap, say) is covered by adding a fixture rather
than by asserting coverage in prose.

```bash
cd server
go test -run TestInsightPromptFixtures ./...                # check
go test -run TestInsightPromptFixtures ./... -args -update  # accept a change
```

These templates are the only ones that exist. The browser posts a descriptor and
renders nothing itself, so a wording change ships with the server and needs no
client deploy.

`plainLanguageRules` in `insight_prompt.go` is the single copy of the writing rules
that cards, contrasts, and the report all carry, so editing it moves every fixture at
once. A per-template instruction must never contradict it: a card asking for "the
specific numbers shown" outweighs the shared rule asking for a rounded comparison, and
the output drifts back to restating the chart in words. The rules ask the model to
reason from the exact figures and then round them for the reader, so an instruction
that pins the output to the raw values defeats the whole block.

The rules also forbid comparing against any figure outside the data. A prompt
carries no parent-geography row (map rows are child places only), and levels often
come from different sources or scopes: incarceration counties are Vera, states and
the nation are BJS, and BJS national prison rates include federal prisons while state
rates do not. So the fix is to forbid outside figures, never to supply a parent row.

A map showing 2+ places sends only the group on screen, plus each place's `All` row as the
baseline when the selected group is not `All` itself; a single-place map sends every group. In a
compare, each side carries its own `activeDemographicGroup` on its view, since the two maps can show
different groups; the top-level context group is set only when both sides share one. The
card budget (32 KB) is sized so the largest state's county map with a group selected fits whole
(`card_map_large_state_group`), and each side of a compare gets the same budget, so two such maps
fit side by side (`contrast_compare_large_states`). The prompt cap is two card budgets plus
template headroom. A map still over it is trimmed by `trimMapLinesToBudget`, not in
file order: each group's highest and lowest row and every place's `All` row are kept first, then
the rest fill the remaining budget. A trim in file order silently dropped whichever places sorted
last, so the model could name "the highest" place without seeing it.
`TestTrimMapLinesKeepsExtremesBeforeAllRows` pins the trim order.

It is deterministic and offline: no API key, no network, no clock. A template
edit shows up as a diff in the `.prompt.txt` files, and **that diff is the thing
to review.** Since #5029/#5053 the cache key is a hash of the rendered prompt and
template text appears in every prompt, so the fixtures a change moves are a
direct readout of how much of the cache it displaces.

Every already-cached insight was keyed off text the browser rendered, so two
JavaScript behaviors are frozen into these templates and any change still has to
preserve them:

- **Number formatting must match exactly.** JavaScript renders `4.0` as `4`,
  `-0` as `0`, and exponents unpadded (`1.5e-7`, not `1.5e-07`); the committed
  prompts record that, and `jsNumber` reproduces it. `TestJSNumberMatchesJavaScript`
  pins the cases.
- **The reading-level instruction is spelled two ways.** Card and contrast
  templates say "8th grade reading level"; the report template says
  "8th-grade reading level". Both are load-bearing cached text, so normalizing
  them would displace every cached insight for no user-visible gain.

Reading level is asserted as *instruction presence*, not measured. The prompt is
instructions, so its own reading level is meaningless; measuring the reading
level of generated output belongs to the opt-in generate mode in #5064.

## Dockerfile

Three-stage build (build context is the repo root, like all other services):

1. `node:24-slim` — builds the React frontend
2. `golang:1.26.3-alpine` — builds the Go binary
3. `gcr.io/distroless/static-debian12:nonroot` — runtime (~15 MB, no shell)

Build with `DEPLOY_CONTEXT` arg set to `dev`, `prod`, or `deploy_preview`:

```bash
# From repo root
docker build -f server/Dockerfile --build-arg DEPLOY_CONTEXT=dev -t het-server .
docker run -p 8080:8080 \
  -e GCS_BUCKET=het-bucket \
  -e METADATA_FILENAME=all_metadata.ndjson \
  -e GEMINI_API_KEY=... \
  -e WEBFLOW_API_TOKEN=... \
  het-server
```

## Insight quality pass

Flagging and the request logs are reactive: they describe an insight after a visitor has
read it. The proactive check is the quality pass in `frontend/scripts/insight-quality-pass/`
(`npm run insight-pass` from `frontend/`). It harvests a fixed 30-view set against
production, records each sentence next to the prompt the server rendered for it, and
produces a worksheet whose rubric splits blocking failures (a factual error, stigmatizing
language, an unsupported causal claim, a revealed suppressed value: any one blocks launch)
from non-blocking ones (empty, above reading level, awkward: rate recorded, not gated).
`--tally` turns a filled worksheet into the go/no-go. The README there states the bar and
the process; `results/` holds each committed pass. Run it after any template change in
`insight_prompt*.go`, since a wording change displaces every cached insight it reaches and
the new output has not been judged.
