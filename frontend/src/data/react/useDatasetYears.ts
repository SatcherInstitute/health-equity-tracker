import { getDataManager } from '../../utils/globals'
import {
  formatTimePeriodRange,
  getDatasetName,
  getDatasetYears,
  getOwnTopics,
  type SourceManifest,
} from '../loading/SourceManifest'
import { useResources } from './useResources'

// Each dataset's years from its source's manifest, spanning every topic the
// dataset's own source provides, formatted for display (e.g. "2017-2022"). A
// dataset whose manifest is loading, failed, or has no entry for it is left
// out, so callers show no years rather than wrong ones.
export function useDatasetYears(
  datasetIds: readonly string[],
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
    const range = getDatasetYears(getOwnTopics(allTopics, datasetId))
    if (range) years[datasetId] = formatTimePeriodRange(range)
  })
  return years
}
