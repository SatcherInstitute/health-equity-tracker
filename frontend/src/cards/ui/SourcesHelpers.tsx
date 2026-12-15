import type {
  DatasetId,
  DatasetIdWithStateFIPSCode,
} from '../../data/config/DatasetMetadata'
import { dataSourceMetadataMap } from '../../data/config/MetadataMap'
import type { TimePeriodRange } from '../../data/loading/SourceManifest'
import type { MetricQueryResponse } from '../../data/query/MetricQuery'
import type { MapOfDatasetMetadata } from '../../data/utils/DatasetTypes'
import { HET_URL } from '../../utils/internalRoutes'

export const CITATION_APA = `Health Equity Tracker. (${currentYear()}). Satcher Health Leadership Institute. Morehouse School of Medicine. ${HET_URL}.`

export function currentYear(): number {
  return new Date().getFullYear()
}

export function insertPunctuation(idx: number, numSources: number) {
  let punctuation = ''
  // ADD COMMAS (INCL OXFORDS) FOR THREE OR MORE SOURCES
  if (numSources > 2 && idx < numSources - 1) punctuation += ', '
  // ADD " AND " BETWEEN LAST TWO SOURCES
  if (numSources > 1 && idx === numSources - 2) punctuation += ' and '
  // ADD FINAL PERIOD
  if (idx === numSources - 1) punctuation += '.'
  return punctuation
}

export interface DataSourceInfo {
  name: string
  updateTimes: Set<string>
}

export function getDatasetIdsFromResponses(
  queryResponses: MetricQueryResponse[],
): Array<DatasetId | DatasetIdWithStateFIPSCode> {
  return queryResponses.reduce(
    (accumulator: Array<DatasetId | DatasetIdWithStateFIPSCode>, response) =>
      accumulator.concat(response.consumedDatasetIds),
    [],
  )
}

export const stripCountyFips = (
  datasetIds: Array<DatasetId | DatasetIdWithStateFIPSCode>,
): DatasetId[] => {
  const strippedData = datasetIds.map((id) => {
    // uses RegEx to check if datasetId string contains a hyphen followed by any two digits
    const regex = /-[0-9]/g
    if (regex.test(id)) {
      return id.split('-').slice(0, 2).join('-')
    } else return id
  })
  return strippedData as DatasetId[]
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const YEAR_PATTERN = /^\d{4}$/
const YEAR_MONTH_PATTERN = /^\d{4}-\d{2}$/

function formatTimePeriod(timePeriod: string): string {
  if (!YEAR_MONTH_PATTERN.test(timePeriod)) return timePeriod
  const [year, month] = timePeriod.split('-')
  return `${MONTH_NAMES[Number(month) - 1]} ${year}`
}

function formatTimePeriodRange({ min, max }: TimePeriodRange): string {
  if (min === max) return formatTimePeriod(min)
  // Month ranges get spaced dashes to match the hand-written labels,
  // e.g. "January 2020 - May 2024"
  const separator = YEAR_MONTH_PATTERN.test(min) ? ' - ' : '-'
  return `${formatTimePeriod(min)}${separator}${formatTimePeriod(max)}`
}

// Labels from each response's manifest years, keyed by the dataset the
// provider actually loaded its rows from. Other consumed datasets (e.g. ACS
// population) are not keyed, so they keep their metadata label.
export function getManifestSourceYears(
  queryResponses: MetricQueryResponse[],
): Record<string, string> {
  const ranges: Record<string, TimePeriodRange> = {}
  queryResponses.forEach((response) => {
    const { loadedDatasetId: datasetId, dataYears: range } = response
    if (!datasetId || !range) return
    const existing = ranges[datasetId]
    if (!existing) {
      ranges[datasetId] = range
      return
    }
    // Responses for one dataset with different granularities can't be merged
    if (YEAR_PATTERN.test(existing.min) !== YEAR_PATTERN.test(range.min)) return
    const bounds = [existing.min, existing.max, range.min, range.max].sort()
    ranges[datasetId] = { min: bounds[0], max: bounds[bounds.length - 1] }
  })
  return Object.fromEntries(
    Object.entries(ranges).map(([datasetId, range]) => [
      datasetId,
      formatTimePeriodRange(range),
    ]),
  )
}

export function getDataSourceMapFromDatasetIds(
  datasetIds: string[],
  metadata: MapOfDatasetMetadata,
  manifestSourceYears: Record<string, string> = {},
): Record<string, DataSourceInfo> {
  const dataSourceMap: Record<string, DataSourceInfo> = {}
  datasetIds.forEach((datasetId) => {
    const dataSourceId = metadata?.[datasetId]?.source_id

    if (dataSourceId === undefined || dataSourceId === 'error') {
      return
    }
    const label =
      manifestSourceYears[datasetId] ??
      metadata[datasetId].original_data_sourced
    if (!dataSourceMap[dataSourceId]) {
      dataSourceMap[dataSourceId] = {
        name: dataSourceMetadataMap[dataSourceId]?.data_source_name || '',
        updateTimes: label === 'unknown' ? new Set() : new Set([label]),
      }
    } else if (label !== 'unknown') {
      dataSourceMap[dataSourceId].updateTimes.add(label)
    }
  })
  return dataSourceMap
}
