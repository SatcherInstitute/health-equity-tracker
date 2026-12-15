// Note: this Will be replaced with real API calls. Leaving data fetches
// untyped for now, but we should define types for the API calls once we
// establish the API types.

import type { Environment } from '../../utils/Environment'
import {
  type DatasetId,
  type DatasetIdWithStateFIPSCode,
  DatasetMetadataMap,
} from '../config/DatasetMetadata'
import type { HetRow, MapOfDatasetMetadata } from '../utils/DatasetTypes'
import {
  MANIFEST_FILE_ID,
  type ManifestRow,
  type SourceManifest,
  toSourceManifest,
} from './SourceManifest'

type FileFormat = 'json' | 'csv'

// The geographies topojson files are static app assets generated at build
// time (see scripts/geo/split-geographies.ts), served fingerprinted from
// /assets/ with immutable caching rather than fetched from the data API.
const geoAssetUrls = import.meta.glob<string>('../../assets/geo/*.json', {
  query: '?url',
  import: 'default',
  eager: true,
})

function getGeographiesAssetUrl(fileName: string): string {
  const url = geoAssetUrls[`../../assets/geo/${fileName}`]
  if (!url) {
    throw new Error(`Unknown geographies file: ${fileName}`)
  }
  return url
}

export interface DataFetcher {
  /**
   * Fetches and returns the dataset associated with the provided ID.
   * @param datasetId The id of the dataset to load.
   */
  loadDataset: (
    datasetId: DatasetId | DatasetIdWithStateFIPSCode,
  ) => Promise<HetRow[]>

  /** Fetches and returns the MetadataMap for all datasets. */
  getMetadata: () => Promise<MapOfDatasetMetadata>

  /**
   * Fetches a source's manifest. Resolves empty when the source has none, so
   * footers fall back to the hand-maintained label.
   * @param datasetName The source's dataset name, e.g. `cdc_hiv_data`.
   */
  loadManifest: (datasetName: string) => Promise<SourceManifest>
}

export class ApiDataFetcher implements DataFetcher {
  environment: Environment

  constructor(environment: Environment) {
    this.environment = environment
  }

  /**
   * Returns whether the dataset should be fetched as a static file from the
   * tmp directory. If false, fetches normally from the data server. This is
   * mainly for local development, though it may be used for in-progress
   * datasets that have not been fully productionized on the data server.
   * @param fileName The full name of the dataset file, including file
   *     extension.
   */
  private shouldFetchAsStaticFile(fileName: string) {
    return (
      (this.environment.deployContext === 'localhost' &&
        !this.environment.getBaseApiUrl()) ||
      this.environment.forceFetchDatasetAsStaticFile(fileName)
    )
  }

  private getApiUrl() {
    return this.environment.getBaseApiUrl() + '/api'
  }

  /**
   * @param datasetId The ID of the dataset to request
   * @param format FileFormat for the request.
   */
  private getDatasetRequestPath(
    datasetId: DatasetId | DatasetIdWithStateFIPSCode,
    format: FileFormat = 'json',
  ) {
    const fullDatasetName = datasetId + '.' + format
    if (datasetId.startsWith('geographies')) {
      return getGeographiesAssetUrl(fullDatasetName)
    }
    const basePath = this.shouldFetchAsStaticFile(fullDatasetName)
      ? '/tmp/'
      : this.getApiUrl() + '/dataset?name='
    return basePath + fullDatasetName
  }

  /**
   * @param datasetId The ID of the dataset to request
   * @param format FileFormat for the request.
   */
  private async fetchDataset(
    datasetId: DatasetId | DatasetIdWithStateFIPSCode,
    format: FileFormat = 'json',
  ) {
    const requestPath = this.getDatasetRequestPath(datasetId, format)
    const resp = await fetch(requestPath)
    if (resp.status !== 200) {
      throw new Error('Failed to fetch dataset. Status: ' + resp.status)
    }
    return await resp.json()
  }

  // TODO: build in retries, timeout before showing error to user.
  async loadDataset(
    datasetId: DatasetId | DatasetIdWithStateFIPSCode,
  ): Promise<HetRow[]> {
    const result = await this.fetchDataset(datasetId)

    // Note that treating geographies as a normal dataset is a bit weird
    // because it doesn't fit the normal dataset model, so the dataset "rows"
    // aren't really rows. But in practice there aren't issues with it.
    return result
  }

  async getMetadata(): Promise<MapOfDatasetMetadata> {
    // TODO: replace with real API call.
    return DatasetMetadataMap
  }

  async loadManifest(datasetName: string): Promise<SourceManifest> {
    // Served like a dataset: one NDJSON row per dataset id
    const manifestId = `${datasetName}-${MANIFEST_FILE_ID}` as DatasetId
    try {
      const rows: ManifestRow[] = await this.fetchDataset(manifestId)
      return toSourceManifest(rows)
    } catch {
      // No manifest yet, e.g. before the source's DAG first publishes one
      return {}
    }
  }
}
