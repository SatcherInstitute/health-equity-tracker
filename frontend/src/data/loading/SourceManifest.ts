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
  const ranges = Object.entries(topics)
    .filter(([prefix]) => metricIds.some((id) => id.startsWith(prefix)))
    .map(([, range]) => range)
  if (ranges.length === 0) return undefined

  const bounds = ranges.flatMap(({ min, max }) => [min, max])
  const allYears = bounds.every((tp) => YEAR_PATTERN.test(tp))
  const noYears = bounds.every((tp) => !YEAR_PATTERN.test(tp))
  if (!allYears && !noYears) return undefined

  // Fixed-width YYYY / YYYY-MM strings sort chronologically as text
  const sorted = [...bounds].sort()
  return { min: sorted[0], max: sorted[sorted.length - 1] }
}
