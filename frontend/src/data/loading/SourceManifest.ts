// Each source's manifest, written by its DAG's publish job (exporter `/publish`),
// holds every exported dataset's metadata: the years each topic covers. Card
// footers take their data years only from it (#5426).

import type { MetricId } from '../config/MetricConfigTypes'

export interface TimePeriodRange {
  min: string
  max: string
}

// {topic_prefix: {min, max}}; a metric belongs to the topic its id starts with
export type TopicTimePeriods = Record<string, TimePeriodRange>

export interface ManifestRow {
  id: string
  topics: TopicTimePeriods
}

// Dataset id to its topics
export type SourceManifest = Record<string, TopicTimePeriods>

export const MANIFEST_FILE_ID = 'manifest'

// The dataset name is the part of a dataset id before the first hyphen
export function getDatasetName(datasetId: string): string {
  return datasetId.split('-')[0]
}

export function toSourceManifest(rows: readonly ManifestRow[]): SourceManifest {
  return Object.fromEntries(rows.map((row) => [row.id, row.topics]))
}

// Topics a source's datasets carry from another source. Geo context holds ACS
// population next to its own SVI, and its datasets are credited to SVI, so
// their years leave population out.
const TOPICS_FROM_OTHER_SOURCES: Record<string, string[]> = {
  geo_context: ['population'],
}

// A dataset's manifest topics without those it carries from another source
export function getOwnTopics(
  manifest: SourceManifest,
  datasetId: string,
): TopicTimePeriods | undefined {
  const topics = manifest[datasetId]
  const borrowed = TOPICS_FROM_OTHER_SOURCES[getDatasetName(datasetId)]
  if (!topics || !borrowed) return topics
  return Object.fromEntries(
    Object.entries(topics).filter(([prefix]) => !borrowed.includes(prefix)),
  )
}

const YEAR_PATTERN = /^\d{4}$/

// The span of the topics the requested metrics belong to. A query for two
// metrics with different coverage gets the union, which is the span the card
// draws. Returns undefined when no metric matches a topic, or when the topics
// mix year and year-month values, which can't be ordered against each other.
export function getDataYears(
  topics: TopicTimePeriods | undefined,
  metricIds: readonly MetricId[],
): TimePeriodRange | undefined {
  if (!topics) return undefined
  return spanOf(
    Object.entries(topics)
      .filter(([prefix]) => metricIds.some((id) => id.startsWith(prefix)))
      .map(([, range]) => range),
  )
}

// The span of every topic a dataset covers, for places that describe the
// whole dataset rather than one metric (e.g. a Data Catalog download)
export function getDatasetYears(
  topics: TopicTimePeriods | undefined,
): TimePeriodRange | undefined {
  if (!topics) return undefined
  return spanOf(Object.values(topics))
}

function spanOf(
  ranges: readonly TimePeriodRange[],
): TimePeriodRange | undefined {
  if (ranges.length === 0) return undefined

  const bounds = ranges.flatMap(({ min, max }) => [min, max])
  const allYears = bounds.every((tp) => YEAR_PATTERN.test(tp))
  const noYears = bounds.every((tp) => !YEAR_PATTERN.test(tp))
  if (!allYears && !noYears) return undefined

  // Fixed-width YYYY / YYYY-MM strings sort chronologically as text
  const sorted = [...bounds].sort()
  return { min: sorted[0], max: sorted[sorted.length - 1] }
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

const YEAR_MONTH_PATTERN = /^\d{4}-\d{2}$/

function formatTimePeriod(timePeriod: string): string {
  if (!YEAR_MONTH_PATTERN.test(timePeriod)) return timePeriod
  const [year, month] = timePeriod.split('-')
  return `${MONTH_NAMES[Number(month) - 1]} ${year}`
}

// "2022", "2017-2022", or "January 2020 - May 2024"
export function formatTimePeriodRange({ min, max }: TimePeriodRange): string {
  if (min === max) return formatTimePeriod(min)
  // Month ranges get spaced dashes, which read better between month names
  const separator = YEAR_MONTH_PATTERN.test(min) ? ' - ' : '-'
  return `${formatTimePeriod(min)}${separator}${formatTimePeriod(max)}`
}
