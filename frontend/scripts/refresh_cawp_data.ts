#!/usr/bin/env tsx

/**
 * Refresh all locally-cached CAWP source data files.
 *
 * Run from frontend/:
 *   npm run refresh-cawp
 *
 * Or from repo root with tsx installed:
 *   tsx scripts/refresh_cawp_data.ts [--force] [--section SECTION]
 *
 * Options:
 *   --force           Bypass the 30-day freshness cache and re-download everything
 *   --section NAME    Only run one section: numerator | statewide_exec | state_leg | crosswalk
 *
 * Cache: each section records its last-run timestamp in data/cawp/.refresh_cache.json.
 * By default the script skips any section that ran successfully within the last 30 days.
 *
 * What this updates:
 *   data/cawp/cawp-by_race_and_ethnicity_time_series.csv  numerator: women by race/ethnicity
 *   data/cawp/cawp-statewide_executive_time_series.csv  numerator: women in statewide executive office
 *   data/cawp/cawp_state_leg_{fips}.csv  50 state legislature denominator tables
 *   data/cawp/tab20_cd11{8,9}20_county20_natl.txt  118th and 119th Congress county crosswalks (Census)
 *   data/cawp/cou_cd110_natl.txt, cdsld{13,16,18}_natl_cocd_delim.txt  2009-2022 county crosswalks (Census)
 *   data/cawp/nc_cd117_county.csv  North Carolina's 2021-2022 county crosswalk (NC General Assembly)
 *
 * The numerator download requires only a name and email (no account, no payment). It opens
 * a headed browser (required to pass Cloudflare), fills a modal form, re-applies the
 * "Show All Years" filter (the modal resets it), runs Search, then clicks Download CSV.
 * The unfiltered export omits Statewide Executive rows, so the statewide_exec section runs a
 * second export filtered to that level (small, a few minutes). The main export takes
 * roughly 30-60 minutes.
 * Run via: npm run refresh-cawp -- --section numerator  (or --section statewide_exec)
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { type Browser, chromium } from '@playwright/test'

// --- Paths ---
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(SCRIPT_DIR, '..', '..')
const DATA_DIR = join(REPO_ROOT, 'data', 'cawp')
const CACHE_FILE = join(DATA_DIR, '.refresh_cache.json')

// --- Constants ---
const CACHE_TTL_DAYS = 30
const CRAWL_DELAY_MS = 2000
// 90 min covers the single all-years export for the three ingested levels.
// The retry loop handles transient 502s from the CAWP Drupal batch processor.
const EXPORT_TIMEOUT_MS = 90 * 60 * 1000

// One county-to-district crosswalk per Congress. Keep in sync with
// COUNTY_CD_CROSSWALK_FILES in python/datasources/cawp.py; add the new file each Congress.
// The older files share a Census filename, so each is saved under its own name.
const CROSSWALK_BASE_URL =
  'https://www2.census.gov/geo/docs/maps-data/data/rel2020/cd-sld/'
const LEGACY_CROSSWALK_BASE_URL = 'https://www2.census.gov/geo/relfiles/'
const CROSSWALK_FILES = [
  {
    url: `${LEGACY_CROSSWALK_BASE_URL}cd110th/natl_code/cou_cd110_natl.txt`,
    file: 'cou_cd110_natl.txt',
  },
  ...['13', '16', '18'].map((year) => ({
    url: `${LEGACY_CROSSWALK_BASE_URL}cdsld${year}/natl/natl_cocd_delim.txt`,
    file: `cdsld${year}_natl_cocd_delim.txt`,
  })),
  ...['tab20_cd11820_county20_natl.txt', 'tab20_cd11920_county20_natl.txt'].map(
    (file) => ({ url: CROSSWALK_BASE_URL + file, file }),
  ),
]
// North Carolina's 2020 court-ordered map (Session Law 2019-249) was used only for the 117th
// Congress, and Census published no crosswalk for it. Its county-to-district pairs are built
// from the NC General Assembly's block assignment file for the enacted plan (HB 1029, 3rd
// Edition). Keep in sync with STATE_CROSSWALK_REPLACEMENTS in python/datasources/cawp.py.
const NC_117TH_BLOCKFILE_URL =
  'https://webservices.ncleg.gov/ViewBillDocument/2019/6950/0/Blockfile'
const NC_117TH_CROSSWALK_FILE = 'nc_cd117_county.csv'
const CAWP_STATE_INFO_BASE =
  'https://cawp.rutgers.edu/facts/state-state-information/'
const CAWP_NUMERATOR_URL =
  'https://cawp.rutgers.edu/data/women-elected-officials-database'
const CAWP_NUMERATOR_FILE = 'cawp-by_race_and_ethnicity_time_series.csv'
// The unfiltered "all levels" export omits Statewide Executive rows, so governors and
// other statewide executives need their own export, filtered to that level.
const CAWP_STATEWIDE_EXEC_FILE = 'cawp-statewide_executive_time_series.csv'
const CAWP_STATEWIDE_EXEC_LEVEL = 'Statewide'

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'

// Column header that identifies the legislature denominator table on each state page
const STLEG_TOTAL_COL = 'Total Women/Total Legislature'

const FIPS_TO_STATE_SLUG: Record<string, string> = {
  '01': 'alabama',
  '02': 'alaska',
  '04': 'arizona',
  '05': 'arkansas',
  '06': 'california',
  '08': 'colorado',
  '09': 'connecticut',
  '10': 'delaware',
  '12': 'florida',
  '13': 'georgia',
  '15': 'hawaii',
  '16': 'idaho',
  '17': 'illinois',
  '18': 'indiana',
  '19': 'iowa',
  '20': 'kansas',
  '21': 'kentucky',
  '22': 'louisiana',
  '23': 'maine',
  '24': 'maryland',
  '25': 'massachusetts',
  '26': 'michigan',
  '27': 'minnesota',
  '28': 'mississippi',
  '29': 'missouri',
  '30': 'montana',
  '31': 'nebraska',
  '32': 'nevada',
  '33': 'new-hampshire',
  '34': 'new-jersey',
  '35': 'new-mexico',
  '36': 'new-york',
  '37': 'north-carolina',
  '38': 'north-dakota',
  '39': 'ohio',
  '40': 'oklahoma',
  '41': 'oregon',
  '42': 'pennsylvania',
  '44': 'rhode-island',
  '45': 'south-carolina',
  '46': 'south-dakota',
  '47': 'tennessee',
  '48': 'texas',
  '49': 'utah',
  '50': 'vermont',
  '51': 'virginia',
  '53': 'washington',
  '54': 'west-virginia',
  '55': 'wisconsin',
  '56': 'wyoming',
}

// --- Types ---
interface CacheEntry {
  lastRun: string
  // eslint-disable-next-line @typescript-eslint/naming-convention
  last_run?: string // legacy key written by the old Python script
  etag?: string
  lastModified?: string
}
type Cache = Record<string, CacheEntry>

// --- Cache helpers ---
function loadCache(): Cache {
  if (existsSync(CACHE_FILE)) {
    try {
      return JSON.parse(readFileSync(CACHE_FILE, 'utf8')) as Cache
    } catch (e) {
      console.warn(`  Warning: cache file corrupt, ignoring (${e})`)
    }
  }
  return {}
}

function saveCache(cache: Cache): void {
  writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2))
}

function isFresh(cache: Cache, key: string, ttlDays = CACHE_TTL_DAYS): boolean {
  const entry = cache[key]
  if (!entry) return false
  const ts = entry.lastRun ?? entry.last_run // last_run = legacy Python format
  if (!ts) return false
  const diffMs = Date.now() - new Date(ts).getTime()
  return diffMs < ttlDays * 24 * 60 * 60 * 1000
}

function markDone(cache: Cache, key: string): void {
  if (!cache[key]) cache[key] = { lastRun: '' }
  cache[key].lastRun = new Date().toISOString()
  saveCache(cache)
}

// --- HTTP helpers ---
async function fetchIfChanged(
  url: string,
  dest: string,
  cache: Cache,
  cacheKey: string,
): Promise<boolean> {
  const headers: Record<string, string> = {}
  const cached = cache[cacheKey] ?? {}

  if (existsSync(dest)) {
    if (cached.etag) headers['If-None-Match'] = cached.etag
    else if (cached.lastModified)
      headers['If-Modified-Since'] = cached.lastModified
  }

  const res = await fetch(url, { headers })

  if (res.status === 304) {
    console.log(`  Unchanged (304) - skipping ${basename(dest)}`)
    return false
  }

  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`)

  const buffer = await res.arrayBuffer()
  writeFileSync(dest, Buffer.from(buffer))

  if (!cache[cacheKey]) cache[cacheKey] = { lastRun: '' }
  cache[cacheKey].lastRun = new Date().toISOString()
  cache[cacheKey].etag = res.headers.get('etag') ?? undefined
  cache[cacheKey].lastModified = res.headers.get('last-modified') ?? undefined
  saveCache(cache)
  return true
}

// --- Section: County crosswalk ---
async function refreshCrosswalk(cache: Cache, force: boolean): Promise<void> {
  console.log('\n--- Census county-to-congressional-district crosswalk ---')
  const key = 'crosswalk'
  if (!force && isFresh(cache, key)) {
    const last = (cache[key].lastRun ?? cache[key].last_run ?? '').slice(0, 10)
    console.log(`  Fresh (last run ${last}), skipping`)
    return
  }
  for (const { url, file } of CROSSWALK_FILES) {
    const dest = join(DATA_DIR, file)
    process.stdout.write(`  Downloading ${file}... `)
    const updated = await fetchIfChanged(url, dest, cache, `${key}_${file}`)
    if (updated) {
      const lines = readFileSync(dest, 'utf8').split('\n').length
      console.log(`${lines} lines saved.`)
    }
  }
  // Never changes (the 117th Congress is over), so build it once unless forced
  if (force || !existsSync(join(DATA_DIR, NC_117TH_CROSSWALK_FILE)))
    await buildNc117thCrosswalk()
  markDone(cache, key)
}

async function buildNc117thCrosswalk(): Promise<void> {
  process.stdout.write(`  Building ${NC_117TH_CROSSWALK_FILE}... `)
  const res = await fetch(NC_117TH_BLOCKFILE_URL)
  if (!res.ok)
    throw new Error(`HTTP ${res.status} fetching ${NC_117TH_BLOCKFILE_URL}`)
  const zipPath = join(tmpdir(), 'nc_cd117_blockfile.zip')
  writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()))
  // The zip holds one CSV of "Block","District" rows keyed by 2010-census block ID, whose
  // characters 3-5 are the county code
  const blocks = execFileSync('unzip', ['-p', zipPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const pairs = new Set<string>()
  for (const line of blocks.split('\n').slice(1)) {
    const [block, district] = line.replaceAll('"', '').trim().split(',')
    if (block && district)
      pairs.add(`37,${block.slice(2, 5)},${district.padStart(2, '0')}`)
  }
  writeFileSync(
    join(DATA_DIR, NC_117TH_CROSSWALK_FILE),
    `${['state_fips,county,district_num', ...[...pairs].sort()].join('\n')}\n`,
  )
  console.log(`${pairs.size} county-district pairs saved.`)
}

// --- Section: State leg denominator tables (50 states via Playwright) ---
async function scrapeState(
  browser: Browser,
  fips: string,
  slug: string,
): Promise<string> {
  const context = await browser.newContext({ userAgent: BROWSER_UA })
  const page = await context.newPage()

  try {
    await page.goto(`${CAWP_STATE_INFO_BASE}${slug}`, {
      waitUntil: 'load',
      timeout: 30000,
    })
    await page.waitForTimeout(1500)

    const pageContent = await page.content()
    if (pageContent.includes('Just a moment')) {
      throw new Error('Cloudflare challenge not resolved')
    }

    type TableRow = { year: string; total: string }

    const rows = await page.evaluate(
      ({ totalCol }): TableRow[] | null => {
        const tables = Array.from(document.querySelectorAll('table'))
        for (const table of tables) {
          const headers = Array.from(table.querySelectorAll('th')).map(
            (th) => th.textContent?.trim() ?? '',
          )
          const totalIdx = headers.indexOf(totalCol)
          if (totalIdx === -1) continue

          const yearIdx = headers.indexOf('Year')
          if (yearIdx === -1) continue

          const dataRows = Array.from(
            table.querySelectorAll('tbody tr, tr'),
          ).filter((tr) => tr.querySelectorAll('td').length > 0)

          return dataRows.map((tr) => {
            const cells = Array.from(tr.querySelectorAll('td'))
            return {
              year: cells[yearIdx]?.textContent?.trim() ?? '',
              total: cells[totalIdx]?.textContent?.trim() ?? '',
            }
          })
        }
        return null
      },
      { totalCol: STLEG_TOTAL_COL },
    )

    if (!rows || rows.length === 0) {
      throw new Error(`No table with '${STLEG_TOTAL_COL}' column found`)
    }

    const csvLines = rows
      .filter((r) => r.year.length > 0)
      .map((r) => {
        // Strip footnote markers (e.g. "1982*") so years match the downstream scaffold.
        const year = r.year.match(/\d{4}/)?.[0] ?? r.year
        // Extract total legislature count from "X women / Y total" format.
        const denominator = r.total.split('/')[1]?.match(/(\d+)/)?.[1] ?? ''
        return `${year},${fips},${denominator}`
      })

    return `time_period,state_fips,total_state_leg_count\n${csvLines.join('\n')}\n`
  } finally {
    await context.close()
  }
}

async function refreshStateLegTables(
  cache: Cache,
  force: boolean,
): Promise<void> {
  console.log(
    '\n--- CAWP state legislature denominator tables (50 states via Playwright) ---',
  )

  const statesToScrape = Object.entries(FIPS_TO_STATE_SLUG).filter(([fips]) => {
    const key = `state_leg_${fips}`
    const outPath = join(DATA_DIR, `cawp_state_leg_${fips}.csv`)
    return force || !isFresh(cache, key) || !existsSync(outPath)
  })

  if (statesToScrape.length === 0) {
    const lastDates = Object.keys(FIPS_TO_STATE_SLUG)
      .map((f) =>
        (
          cache[`state_leg_${f}`]?.lastRun ?? cache[`state_leg_${f}`]?.last_run
        )?.slice(0, 10),
      )
      .filter((d): d is string => Boolean(d))
      .sort()
    const oldest = lastDates[0] ?? 'unknown'
    console.log(`  All 50 states fresh (oldest: ${oldest}), skipping`)
    return
  }

  console.log(`  Scraping ${statesToScrape.length}/50 states...`)

  const errors: Array<[string, string, string]> = []
  const browser = await chromium.launch({ headless: true })
  const total = statesToScrape.length

  try {
    for (let i = 0; i < statesToScrape.length; i++) {
      const [fips, slug] = statesToScrape[i]
      const outPath = join(DATA_DIR, `cawp_state_leg_${fips}.csv`)
      const idx = String(i + 1).padStart(2)

      try {
        const csv = await scrapeState(browser, fips, slug)
        writeFileSync(outPath, csv)
        markDone(cache, `state_leg_${fips}`)
        const rowCount = csv.split('\n').filter((l) => l.trim()).length - 1
        console.log(`  [${idx}/${total}] ${slug.padEnd(22)} ${rowCount} rows`)
      } catch (e) {
        console.log(`  [${idx}/${total}] ${slug.padEnd(22)} FAILED: ${e}`)
        errors.push([fips, slug, String(e)])
      }

      if (i < statesToScrape.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, CRAWL_DELAY_MS))
      }
    }
  } finally {
    await browser.close()
  }

  if (errors.length > 0) {
    console.log(`\n  ${errors.length} states failed (will retry on next run):`)
    for (const [fips, slug, err] of errors) {
      console.log(`    ${fips} ${slug}: ${err}`)
    }
  } else {
    console.log(`\n  All ${total} states saved successfully.`)
  }
}

// --- Section: Numerator (race/ethnicity time series via Playwright form) ---
interface NumeratorExport {
  key: string
  file: string
  label: string
  // CAWP "Level of Office" option values; empty means no level filter
  levels: string[]
}

const LEGISLATIVE_EXPORT: NumeratorExport = {
  key: 'numerator',
  file: CAWP_NUMERATOR_FILE,
  label: 'women by race/ethnicity time series',
  levels: [],
}

const STATEWIDE_EXEC_EXPORT: NumeratorExport = {
  key: 'statewide_exec',
  file: CAWP_STATEWIDE_EXEC_FILE,
  label: 'women in statewide executive office by race/ethnicity time series',
  levels: [CAWP_STATEWIDE_EXEC_LEVEL],
}

async function refreshNumerator(
  cache: Cache,
  force: boolean,
  { key, file, label, levels }: NumeratorExport,
): Promise<void> {
  console.log(`\n--- CAWP numerator data (${label}) ---`)

  const dest = join(DATA_DIR, file)

  if (!force && isFresh(cache, key)) {
    const last = (cache[key].lastRun ?? cache[key].last_run ?? '').slice(0, 10)
    console.log(`  Fresh (last run ${last}), skipping`)
    return
  }

  // Flow (single Drupal batch export, ~30-60 min):
  //   1. Navigate to the "All Data" tab
  //   2. Fill + submit the registration modal (name + email, no account needed)
  //   3. Re-apply "Show All Years" — the modal resets the radio to "Currently In Office"
  //   4. Click Search to populate results (all levels; HET ingests Congress, State Leg, Territorial)
  //   5. Click "Download CSV" — triggers server-side Drupal batch export
  //   6. Save via auto-download event or the resulting download link
  //
  // Cloudflare: headless mode is blocked; headed mode with AutomationControlled suppressed passes.
  console.log('  Opening browser window (Cloudflare requires non-headless)...')
  console.log('  Export takes ~30-60 min — please do not close the browser.')

  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
  })
  const context = await browser.newContext({
    userAgent: BROWSER_UA,
    viewport: { width: 1280, height: 800 },
  })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
  })
  const page = await context.newPage()

  // Helper: (re)apply filters and run Search. Called before each download attempt.
  const applyFiltersAndSearch = async (): Promise<void> => {
    await page.goto(CAWP_NUMERATOR_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    })
    await page.waitForTimeout(2000)

    // Re-apply Show All Years (modal submission resets it).
    await page
      .getByLabel(/show all years/i)
      .first()
      .click()
    await page.waitForTimeout(500)

    // The page renders several copies of the filter form, and the level picker may be
    // a styled widget over a hidden <select>, so set the options on every copy directly.
    if (levels.length > 0) {
      await page.evaluate((wanted) => {
        for (const select of document.querySelectorAll<HTMLSelectElement>(
          'select[name="level[]"]',
        )) {
          for (const option of select.options) {
            option.selected = wanted.includes(option.value)
          }
          select.dispatchEvent(new Event('change', { bubbles: true }))
        }
      }, levels)
      await page.waitForTimeout(500)
    }

    await page
      .getByRole('button', { name: /^search$/i })
      .first()
      .click()
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(3000)
    const resultCount = await page
      .locator('text=/Displaying.*unique individuals/')
      .first()
      .textContent()
      .catch(() => null)
    console.log(`  Search result: ${resultCount?.trim() ?? 'unknown'}`)
  }

  // Helper: click Download CSV and wait for the Drupal batch export to complete.
  const attemptDownload = async (): Promise<'success' | '502' | 'timeout'> => {
    let saved = false
    let got502 = false

    const onDownload = async (
      dl: import('@playwright/test').Download,
    ): Promise<void> => {
      console.log('  Auto-download event fired — saving...')
      await dl.saveAs(dest)
      saved = true
    }
    const onResponse = (r: import('@playwright/test').Response): void => {
      if (r.status() === 502) got502 = true
    }
    page.on('download', onDownload)
    page.on('response', onResponse)

    try {
      // The search-results export link carries the active filters in its query string.
      // The page has several hidden copies of the export controls, so click it via the DOM
      // rather than waiting on a visible match.
      const exportLink = page.locator('a[href*="/export/roles/csv"]').first()
      if ((await exportLink.count()) > 0) {
        await exportLink.evaluate((el: HTMLElement) => el.click())
      } else {
        await page
          .getByRole('button', { name: /download csv/i })
          .or(page.getByRole('link', { name: /download csv/i }))
          .first()
          .click()
      }

      const end = Date.now() + EXPORT_TIMEOUT_MS
      while (Date.now() < end) {
        await page.waitForTimeout(5000)
        if (saved) return 'success'
        if (got502) return '502'
        try {
          await page.waitForLoadState('domcontentloaded', { timeout: 3000 })
          const dlLink = await page.$(
            'a[href*="views_data_export"], a[href*="search_officeholders"]',
          )
          if (dlLink) {
            console.log('  Export complete — downloading via link...')
            const [dl] = await Promise.all([
              page.waitForEvent('download', { timeout: 60000 }),
              dlLink.click(),
            ])
            await dl.saveAs(dest)
            return 'success'
          }
        } catch {
          // Page navigating through batch steps — keep waiting.
        }
      }
      return 'timeout'
    } finally {
      page.off('download', onDownload)
      page.off('response', onResponse)
    }
  }

  const MAX_ATTEMPTS = 3
  try {
    // Fill the modal once.
    await page.goto(CAWP_NUMERATOR_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    })
    await page.waitForTimeout(2000)
    console.log('  Opening download modal...')
    await page
      .getByRole('button', { name: /download data/i })
      .first()
      .click()
    await page.waitForTimeout(1500)
    await page
      .locator('input[name*="first"], input[placeholder*="First"]')
      .first()
      .fill('HET')
    await page
      .locator(
        'input[type="email"], input[name*="email"], input[placeholder*="mail"]',
      )
      .first()
      .fill('data@healthequitytracker.org')
    console.log('  Submitting modal...')
    await page
      .getByRole('button', { name: /download data/i })
      .last()
      .click()
    await page.waitForTimeout(2000)

    let downloaded = false
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (attempt > 1)
        console.log(`  Retry attempt ${attempt}/${MAX_ATTEMPTS}...`)
      await applyFiltersAndSearch()
      console.log(
        `  Starting CSV export (attempt ${attempt}/${MAX_ATTEMPTS})...`,
      )
      const result = await attemptDownload()
      if (result === 'success') {
        downloaded = true
        break
      }
      console.log(`  Attempt ${attempt} ${result}.`)
    }

    if (!downloaded) {
      await page.screenshot({ path: '/tmp/cawp-export-timeout.png' })
      throw new Error(
        `Export failed after ${MAX_ATTEMPTS} attempts. Screenshot: /tmp/cawp-export-timeout.png`,
      )
    }

    markDone(cache, key)
    const rows = readFileSync(dest, 'utf8')
      .split('\n')
      .filter((l) => l.trim()).length
    console.log(`  Saved ${rows} rows to ${file}`)
  } catch (e) {
    throw new Error(`Numerator download failed: ${e}`)
  } finally {
    await context.close()
    await browser.close()
  }
}

// --- Main ---
const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    force: { type: 'boolean', default: false },
    section: { type: 'string' },
  },
  strict: false,
})

const force = values.force ?? false
const section = values.section as
  | 'numerator'
  | 'statewide_exec'
  | 'state_leg'
  | 'crosswalk'
  | undefined

console.log(
  `CAWP data refresh  |  cache TTL: ${CACHE_TTL_DAYS} days  |  force: ${String(force)}`,
)
console.log(`Output directory: ${DATA_DIR}\n`)

mkdirSync(DATA_DIR, { recursive: true })
const cache = loadCache()

const runAll = section == null
if (runAll || section === 'numerator')
  await refreshNumerator(cache, force, LEGISLATIVE_EXPORT)
if (runAll || section === 'statewide_exec')
  await refreshNumerator(cache, force, STATEWIDE_EXEC_EXPORT)
if (runAll || section === 'crosswalk') await refreshCrosswalk(cache, force)
if (runAll || section === 'state_leg') await refreshStateLegTables(cache, force)

// Note: territories (11, 60, 66, 69, 72, 78) are maintained as manual CSV files
// and are not scraped by this script.
// cawp_lt_gov_offices.csv (lieutenant governor seats) is also maintained by hand.
// See data/cawp/README.md for every file's source and update steps.

console.log('\nDone. Review changes with: git diff data/cawp/')
console.log('Then commit and re-run the relevant DAG pipelines.')
