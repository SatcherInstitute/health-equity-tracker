// Writes build/share-meta.json: what the Go server needs to fill in a report
// link's preview card (title, description and share image) without a browser.
// The server reads the URL params a link carries (mls, dt1, dt2, demo) and
// looks each one up here, so the wording on a card matches the report's own
// browser title, and the chart on the card reads the same dataset file, rate
// column and demographic groups the report's rate chart does. Runs after
// `vite build`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  RATE_BAR_DROPPED_GROUP,
  RATE_BAR_EXCLUDED_GROUPS,
} from '../../src/charts/rateBarChart/constants'
import { GROUP_COLOR_MAP } from '../../src/charts/trendsChart/constants'
import { FALLBACK_GROUP_COLORS } from '../../src/charts/trendsChart/groupColors'
import type { DatasetId } from '../../src/data/config/DatasetMetadata'
import type { DropdownVarId } from '../../src/data/config/DropDownIds'
import { dataSourceMetadataMap } from '../../src/data/config/MetadataMap'
import { METRIC_CONFIG } from '../../src/data/config/MetricConfig'
import {
  CAWP_AIANNH,
  CAWP_METRICS,
  getWomenRaceLabel,
} from '../../src/data/config/MetricConfigPDOH'
import type {
  DataTypeConfig,
  DataTypeId,
  MetricId,
} from '../../src/data/config/MetricConfigTypes'
import {
  applyGeoOverrides,
  metricConfigFromDtConfig,
} from '../../src/data/config/MetricConfigUtils'
import { PROVIDER_REGISTRATIONS } from '../../src/data/loading/VariableProviderMap'
import {
  Breakdowns,
  DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE,
  type DemographicType,
  type GeographicBreakdown,
} from '../../src/data/query/Breakdowns'
import { MetricQuery, resolveDatasetId } from '../../src/data/query/MetricQuery'
import {
  AIAN_API,
  ALL,
  NON_HISPANIC,
  type RaceAndEthnicityGroup,
  raceNameToCodeMap,
  SHORT_INTERSECTIONAL_COMPARISON_LABELS,
  UNKNOWN,
  UNKNOWN_ETHNICITY,
  UNKNOWN_RACE,
  UNKNOWN_W,
} from '../../src/data/utils/Constants'
import { getExclusionList } from '../../src/data/utils/datasetutils'
import { Fips } from '../../src/data/utils/Fips'
import { FIPS_MAP } from '../../src/data/utils/FipsData'
import { getDefaultDemographic } from '../../src/reports/defaultDemographic'
import { getAllDemographicOptions } from '../../src/reports/reportUtils'
import { colors } from '../../src/styles/tokens/colors'
import { DROPDOWN_TOPIC_MAP } from '../../src/utils/MadLibs'

const here = dirname(fileURLToPath(import.meta.url))
const outPath = resolve(here, '../../build/share-meta.json')

// One place per geography level. Dataset routing and group exclusions depend
// on the level, never on which state or county, so a representative place
// gives the answer for every place at that level.
const SAMPLE_PLACES: Partial<Record<GeographicBreakdown, string>> = {
  national: '00',
  state: '13',
  county: '13121',
}

// What the card's chart reads for one data type, demographic and geography.
interface ShareChart {
  dataset: string // dataset id; county files also get "-<state fips>"
  metric: string // rate column
  label: string // e.g. "HIV diagnoses per 100k"
  exclude: string[] // groups the report's rate chart hides
  source?: string // data source acronym, e.g. "CDC"
  // Intersectional topics only (rateComparisonMetricForAlls): the dataset's
  // All row is the subgroup's own total, e.g. "All Black Men".
  allLabel?: string
  // The rates over time card, when the data type has a time series here.
  trends?: ShareTrends
  // The population vs. distribution card, when the data type has share
  // figures and a population to compare them with here.
  shares?: ShareShares
}

// What the card's paired bars read (StackedSharesBarChartCard).
interface ShareShares {
  dataset: string
  title: string // e.g. "Population vs. distribution of total HIV diagnoses"
  share: string // the dark bar: each group's share of the outcome
  shareLabel: string
  population: string // the light bar: each group's share of the population
  populationLabel: string
  exclude: string[] // groups the card draws no bars for
}

// What the card's line chart reads (RateTrendsChartCard).
interface ShareTrends {
  dataset: string // the historical dataset id
  exclude: string[] // groups the trends chart draws no line for
  electionYears?: boolean // keeps only presidential election years
  // Groups the chart colors by another name, as CAWP's women's labels.
  colorKeys?: Record<string, string>
}

// Report combinations the app has no dataset for, counted by datasetFor.
let combinationsWithoutData = 0

// The dataset a query reads, or undefined when the provider doesn't offer the
// breakdown or only the alls fallback table has it.
function datasetFor(
  dataTypeId: DataTypeId,
  metricId: MetricId,
  breakdowns: Breakdowns,
  timeView: 'current' | 'historical' = 'current',
): DatasetId | undefined {
  const providerEntry = PROVIDER_REGISTRATIONS.find(([, dataTypeIds]) =>
    (dataTypeIds as readonly string[]).includes(dataTypeId),
  )
  if (!providerEntry) return undefined
  const providerConfig = providerEntry[2]
  if (!providerConfig.allowsBreakdowns(breakdowns, dataTypeId)) return undefined
  const query = new MetricQuery([metricId], breakdowns, dataTypeId, timeView)
  const { datasetName, tablePrefix = '' } =
    providerConfig.getDatasetDetails(query)
  // No hash id, so no fallback to the alls table: a card with only the
  // overall rate has no breakdown to draw and keeps the headline layout.
  // resolveDatasetId warns about every combination with no dataset, which the
  // app treats as a bug but this script hits routinely by trying them all, so
  // the warnings are counted instead of printed.
  const warn = console.warn
  console.warn = () => {
    combinationsWithoutData++
  }
  try {
    const { datasetId, isFallbackId } = resolveDatasetId(
      datasetName,
      tablePrefix,
      query,
    )
    return datasetId && !isFallbackId ? datasetId : undefined
  } finally {
    console.warn = warn
  }
}

// The groups RateTrendsChartCard draws no line for: its query filter, and the
// unknowns it moves to the bubbles below the chart. CAWP plots its unknowns as
// lines, and its state legislature topic keeps unknown race too.
function trendsExclusions(metricId: MetricId): string[] {
  const exclude: string[] = [NON_HISPANIC, AIAN_API]
  if (!CAWP_METRICS.includes(metricId)) {
    exclude.push(UNKNOWN, UNKNOWN_RACE, UNKNOWN_ETHNICITY, UNKNOWN_W)
  } else if (metricId !== 'state_leg_pct_share') {
    exclude.push(UNKNOWN_RACE)
  }
  return exclude
}

// RateTrendsChartCard renames CAWP's race groups to women's labels
// (getWomenRaceLabel), which is what its line colors are keyed by. CAWP's
// data names some groups only by the label without " women", so those names
// are read back from the labels.
const WOMEN_SUFFIX = ' women'
const CAWP_RACE_NAMES = [
  ...Object.keys(raceNameToCodeMap),
  ...Object.keys(GROUP_COLOR_MAP)
    .filter((label) => label.endsWith(WOMEN_SUFFIX))
    .map((label) => label.slice(0, -WOMEN_SUFFIX.length)),
  CAWP_AIANNH,
] as RaceAndEthnicityGroup[]
const CAWP_COLOR_KEYS = Object.fromEntries(
  CAWP_RACE_NAMES.map((race) => [race, getWomenRaceLabel(race)]).filter(
    ([race, label]) => race !== label && label in GROUP_COLOR_MAP,
  ),
)

// The population vs. distribution card's bars at one place, or undefined when
// the data type has no share figures there or nothing to compare them with.
function sharesFor(
  config: DataTypeConfig,
  demo: DemographicType,
  fips: Fips,
): ShareShares | undefined {
  const shareConfig = config.metrics?.pct_share
  const population = shareConfig?.populationComparisonMetric
  if (!shareConfig || !population) return undefined
  const share = shareConfig.knownBreakdownComparisonMetric ?? shareConfig
  const dataset = datasetFor(
    config.dataTypeId,
    shareConfig.metricId,
    Breakdowns.forFips(fips).addBreakdown(demo),
  )
  if (!dataset) return undefined
  return {
    dataset,
    title: population.chartTitle,
    share: share.metricId,
    shareLabel: share.shortLabel,
    population: population.metricId,
    populationLabel: population.shortLabel,
    // The card's query filter, and the unknowns splitIntoKnownsAndUnknowns
    // moves out of the chart. Unlike the rate chart, the card applies no
    // topic exclusions (getExclusionList), so neither does the image.
    exclude: [
      ...new Set([
        ALL,
        NON_HISPANIC,
        UNKNOWN,
        UNKNOWN_RACE,
        UNKNOWN_ETHNICITY,
        UNKNOWN_W,
      ]),
    ],
  }
}

function chartsFor(config: DataTypeConfig): Record<string, ShareChart> {
  const charts: Record<string, ShareChart> = {}

  for (const [geo, code] of Object.entries(SAMPLE_PLACES)) {
    const fips = new Fips(code)
    const resolved = applyGeoOverrides(config, geo as GeographicBreakdown)
    const rate = metricConfigFromDtConfig('rate', resolved)
    if (!rate) continue

    const comparisonLabel = rate.rateComparisonMetricForAlls?.shortLabel
    const allLabel =
      comparisonLabel &&
      (SHORT_INTERSECTIONAL_COMPARISON_LABELS[
        comparisonLabel as keyof typeof SHORT_INTERSECTIONAL_COMPARISON_LABELS
      ] ??
        comparisonLabel)

    for (const demo of Object.keys(
      DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE,
    ) as DemographicType[]) {
      if (demo === 'fips') continue
      const datasetId = datasetFor(
        config.dataTypeId,
        rate.metricId,
        Breakdowns.forFips(fips).addBreakdown(demo),
      )
      if (!datasetId) continue

      const source = Object.values(dataSourceMetadataMap).find((meta) =>
        meta.dataset_ids.includes(datasetId),
      )
      // The groups RateBarChartCard leaves out: the shared exclusion list,
      // its own query filter, and the group it drops from the rows.
      const exclude = new Set<string>([
        ...getExclusionList(resolved, demo, fips),
        ...RATE_BAR_EXCLUDED_GROUPS,
        RATE_BAR_DROPPED_GROUP,
      ])
      // The rate chart always draws the overall bar as the reference.
      exclude.delete(ALL)

      const trendsDataset =
        rate.timeSeriesCadence &&
        datasetFor(
          config.dataTypeId,
          rate.metricId,
          Breakdowns.forFips(fips).addBreakdown(demo),
          'historical',
        )
      const shares = sharesFor(resolved, demo, fips)

      charts[`${demo}|${geo}`] = {
        dataset: datasetId,
        metric: rate.metricId,
        label: rate.shortLabel,
        exclude: [...exclude],
        ...(source ? { source: source.data_source_acronym } : {}),
        ...(allLabel ? { allLabel } : {}),
        ...(trendsDataset
          ? {
              trends: {
                dataset: trendsDataset,
                exclude: trendsExclusions(rate.metricId),
                ...(CAWP_METRICS.includes(rate.metricId)
                  ? { colorKeys: CAWP_COLOR_KEYS }
                  : {}),
                ...(rate.timeSeriesCadence === 'fourYearly'
                  ? { electionYears: true }
                  : {}),
              },
            }
          : {}),
        ...(shares ? { shares } : {}),
      }
    }
  }
  return charts
}

const topics: Record<
  string,
  { name: string; defaultDataType: string; defaultDemographic: string }
> = {}
const dataTypes: Record<
  string,
  {
    name: string
    topic: string
    charts: Record<string, ShareChart>
    demographics: Record<string, string[]>
  }
> = {}

// The demographics a report on this data type offers at each geography level,
// in the app's order. The report switches to the first when the URL names one
// it doesn't offer.
function demographicsFor(config: DataTypeConfig): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [geo, code] of Object.entries(SAMPLE_PLACES)) {
    const fips = new Fips(code)
    const { enabledDemographicOptionsMap } = getAllDemographicOptions(
      applyGeoOverrides(config, geo as GeographicBreakdown),
      fips,
    )
    out[geo] = Object.values(enabledDemographicOptionsMap).filter(
      (d): d is DemographicType => Boolean(d),
    )
  }
  return out
}

for (const [topicId, configs] of Object.entries(METRIC_CONFIG)) {
  if (!configs?.length) continue
  topics[topicId] = {
    name: DROPDOWN_TOPIC_MAP[topicId as keyof typeof DROPDOWN_TOPIC_MAP] ?? '',
    defaultDataType: configs[0].dataTypeId,
    defaultDemographic: getDefaultDemographic(topicId as DropdownVarId),
  }
  for (const config of configs) {
    dataTypes[config.dataTypeId] = {
      name: config.fullDisplayName,
      topic: topicId,
      charts: chartsFor(config),
      demographics: demographicsFor(config),
    }
  }
}

const places: Record<string, string> = {}
for (const code of Object.keys(FIPS_MAP)) {
  // As the app writes a place in a sentence, e.g. "the United States".
  places[code] = new Fips(code).getSentenceDisplayName()
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(
  outPath,
  JSON.stringify({
    topics,
    dataTypes,
    places,
    demographics: DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE,
    // The short race labels the site's chart legends use.
    groupShortLabels: raceNameToCodeMap,
    // The trends chart's line color for each group. An intersectional topic's
    // own total is keyed by its short label too, the way its All row is named.
    groupColors: {
      ...GROUP_COLOR_MAP,
      ...Object.fromEntries(
        Object.entries(SHORT_INTERSECTIONAL_COMPARISON_LABELS).map(
          ([label, short]) => [
            short,
            GROUP_COLOR_MAP[label as keyof typeof GROUP_COLOR_MAP],
          ],
        ),
      ),
    },
    // The colors for a group the map above doesn't name, in the order the
    // trends chart hands them out (see assignGroupColors).
    fallbackGroupColors: FALLBACK_GROUP_COLORS,
    // What a report with no topic-specific default opens on.
    defaultDemographic: getDefaultDemographic(),
    // The site's design tokens, which the card draws in.
    colors,
  }),
)
const chartCount = Object.values(dataTypes).reduce(
  (n, dt) => n + Object.keys(dt.charts).length,
  0,
)
console.log(
  `share-meta: ${Object.keys(topics).length} topics, ${Object.keys(dataTypes).length} data types, ${chartCount} charts, ${Object.keys(places).length} places (${combinationsWithoutData} combinations have no dataset) -> ${outPath}`,
)
