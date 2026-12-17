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
import type { DatasetId } from '../../src/data/config/DatasetMetadata'
import type { DropdownVarId } from '../../src/data/config/DropDownIds'
import { dataSourceMetadataMap } from '../../src/data/config/MetadataMap'
import { METRIC_CONFIG } from '../../src/data/config/MetricConfig'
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
import { exclude } from '../../src/data/query/BreakdownFilter'
import {
  Breakdowns,
  DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE,
  type DemographicType,
  type GeographicBreakdown,
} from '../../src/data/query/Breakdowns'
import { MetricQuery, resolveDatasetId } from '../../src/data/query/MetricQuery'
import { ALL, raceNameToCodeMap } from '../../src/data/utils/Constants'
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
  metricType: string // per100k, pct_rate or index
  label: string // e.g. "HIV diagnoses per 100k"
  exclude: string[] // groups the report's rate chart hides
  source?: string // data source acronym, e.g. "CDC"
  // Intersectional topics only (rateComparisonMetricForAlls): the label the
  // dataset's All row takes, and where the general population's All rate is.
  comparisonLabel?: string
  comparisonDataset?: string
  comparisonMetric?: string
}

// The dataset a query reads, or undefined when the provider doesn't offer the
// breakdown or only the alls fallback table has it.
function datasetFor(
  dataTypeId: DataTypeId,
  metricId: MetricId,
  breakdowns: Breakdowns,
): DatasetId | undefined {
  const providerEntry = PROVIDER_REGISTRATIONS.find(([, dataTypeIds]) =>
    (dataTypeIds as readonly string[]).includes(dataTypeId),
  )
  if (!providerEntry) return undefined
  const providerConfig = providerEntry[2]
  if (!providerConfig.allowsBreakdowns(breakdowns, dataTypeId)) return undefined
  const query = new MetricQuery([metricId], breakdowns, dataTypeId, 'current')
  const { datasetName, tablePrefix = '' } =
    providerConfig.getDatasetDetails(query)
  // No hash id, so no fallback to the alls table: a card with only the
  // overall rate has no breakdown to draw and keeps the headline layout.
  const { datasetId, isFallbackId } = resolveDatasetId(
    datasetName,
    tablePrefix,
    query,
  )
  return datasetId && !isFallbackId ? datasetId : undefined
}

function chartsFor(config: DataTypeConfig): Record<string, ShareChart> {
  const charts: Record<string, ShareChart> = {}

  for (const [geo, code] of Object.entries(SAMPLE_PLACES)) {
    const fips = new Fips(code)
    const resolved = applyGeoOverrides(config, geo as GeographicBreakdown)
    const rate = metricConfigFromDtConfig('rate', resolved)
    if (!rate) continue

    // RateBarChartCard's second query on intersectional topics: the general
    // population's rate, from the All row of a sex breakdown.
    const comparison = rate.rateComparisonMetricForAlls
    const comparisonDataset =
      comparison && resolved.rateComparisonDataTypeId
        ? datasetFor(
            resolved.rateComparisonDataTypeId,
            comparison.metricId,
            Breakdowns.forFips(fips).addBreakdown(
              'sex',
              exclude('Male', 'Female'),
            ),
          )
        : undefined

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

      charts[`${demo}|${geo}`] = {
        dataset: datasetId,
        metric: rate.metricId,
        metricType: rate.type,
        label: rate.shortLabel,
        exclude: [...exclude],
        ...(source ? { source: source.data_source_acronym } : {}),
        ...(comparison
          ? {
              comparisonLabel: comparison.shortLabel,
              ...(comparisonDataset
                ? { comparisonDataset, comparisonMetric: comparison.metricId }
                : {}),
            }
          : {}),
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
  `share-meta: ${Object.keys(topics).length} topics, ${Object.keys(dataTypes).length} data types, ${chartCount} charts, ${Object.keys(places).length} places -> ${outPath}`,
)
