import { getDataManager } from '../../utils/globals'
import type { MetricId } from '../config/MetricConfigTypes'
import {
  formatTimePeriodRange,
  getDatasetName,
  getDatasetYears,
  getDataYears,
  type SourceManifest,
} from '../loading/SourceManifest'
import { useResources } from './useResources'

// Each dataset's years from its source's manifest, formatted for display
// (e.g. "2017-2022"). A dataset whose manifest is loading, failed, or has no
// entry for it is left out, so callers show no years rather than wrong ones.
// Without `metricIds` the years span every topic in the dataset; with them,
// only the topics those metrics belong to (e.g. SVI in geo context, which
// also holds population).
export function useDatasetYears(
  datasetIds: readonly string[],
  metricIds?: readonly MetricId[],
): Record<string, string> {
  const datasetNames = [...new Set(datasetIds.map(getDatasetName))].sort()
  const manifests = useResources<string, SourceManifest>(
    datasetNames,
    async (name) => await getDataManager().loadManifest(name),
    (name) => name,
  )
  if (typeof manifests === 'string') return {}

  const years: Record<string, string> = {}
  const allTopics = Object.assign({}, ...manifests) as SourceManifest
  datasetIds.forEach((datasetId) => {
    const topics = allTopics[datasetId]
    const range = metricIds
      ? getDataYears(topics, metricIds)
      : getDatasetYears(topics)
    if (range) years[datasetId] = formatTimePeriodRange(range)
  })
  return years
}
