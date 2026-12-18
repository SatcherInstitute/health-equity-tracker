import type {
  DatasetId,
  DatasetIdWithStateFIPSCode,
} from '../../data/config/DatasetMetadata'
import { dataSourceMetadataMap } from '../../data/config/MetadataMap'
import {
  formatTimePeriodRange,
  type TimePeriodRange,
} from '../../data/loading/SourceManifest'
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

// Whether any row the card loaded has a race label marked "(NH)", which the
// pipeline appends to every race group that excludes Hispanic people
export function hasNonHispanicRows(
  queryResponses: MetricQueryResponse[],
): boolean {
  return queryResponses.some((response) =>
    response.data.some((row) =>
      String(row.race_and_ethnicity ?? '').endsWith('(NH)'),
    ),
  )
}

const YEAR_PATTERN = /^\d{4}$/

// Labels from each response's manifest years, keyed by the dataset the
// provider actually loaded its rows from, so they cover only the card's
// metrics. Other consumed datasets (e.g. ACS population) get the span of
// their whole dataset from `useDatasetYears`.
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

// `datasetYears` holds each dataset's label from its source's manifest; a
// dataset without one (or whose manifest is still loading) adds no label.
export function getDataSourceMapFromDatasetIds(
  datasetIds: string[],
  metadata: MapOfDatasetMetadata,
  datasetYears: Record<string, string> = {},
): Record<string, DataSourceInfo> {
  const dataSourceMap: Record<string, DataSourceInfo> = {}
  datasetIds.forEach((datasetId) => {
    const dataSourceId = metadata?.[datasetId]?.source_id

    if (dataSourceId === undefined || dataSourceId === 'error') {
      return
    }
    dataSourceMap[dataSourceId] ??= {
      name: dataSourceMetadataMap[dataSourceId]?.data_source_name || '',
      updateTimes: new Set(),
    }
    const label = datasetYears[datasetId]
    if (label) dataSourceMap[dataSourceId].updateTimes.add(label)
  })
  return dataSourceMap
}
