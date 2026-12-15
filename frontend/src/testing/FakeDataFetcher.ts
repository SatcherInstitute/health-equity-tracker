import type {
  DatasetId,
  DatasetIdWithStateFIPSCode,
} from '../data/config/DatasetMetadata'
import type { DataFetcher } from '../data/loading/DataFetcher'
import type { SourceManifest } from '../data/loading/SourceManifest'
import type { HetRow, MapOfDatasetMetadata } from '../data/utils/DatasetTypes'

export default class FakeDataFetcher implements DataFetcher {
  private loadedDatasets: Record<string, HetRow[]> = {}
  private datasetResolverMap: Record<string, (dataset: HetRow[]) => void> = {}
  private datasetRejecterMap: Record<string, (err: Error) => void> = {}
  private loadedMetadata: MapOfDatasetMetadata | undefined
  private metadataResolver?: (metadataMap: MapOfDatasetMetadata) => void
  private metadataRejecter?: (err: Error) => void
  private numLoadDatasetCalls: number = 0
  private numGetMetadataCalls: number = 0
  private loadedManifests: Record<string, SourceManifest> = {}

  async loadDataset(
    datasetId: DatasetId | DatasetIdWithStateFIPSCode,
  ): Promise<HetRow[]> {
    this.numLoadDatasetCalls++
    if (this.loadedDatasets[datasetId]) {
      return this.loadedDatasets[datasetId]
    }
    return await new Promise((resolve, reject) => {
      this.datasetResolverMap[datasetId] = resolve
      this.datasetRejecterMap[datasetId] = reject
    })
  }

  async getMetadata(): Promise<MapOfDatasetMetadata> {
    this.numGetMetadataCalls++
    if (this.loadedMetadata) {
      return this.loadedMetadata
    }
    return await new Promise((resolve, reject) => {
      this.metadataResolver = resolve
      this.metadataRejecter = reject
    })
  }

  async loadManifest(datasetName: string): Promise<SourceManifest> {
    return this.loadedManifests[datasetName] ?? {}
  }

  setFakeManifestLoaded(datasetName: string, manifest: SourceManifest) {
    this.loadedManifests[datasetName] = manifest
  }

  setFakeDatasetLoaded(
    datasetId: DatasetId | DatasetIdWithStateFIPSCode,
    data: HetRow[],
  ) {
    const resolver = this.datasetResolverMap[datasetId]
    if (!resolver) {
      this.loadedDatasets[datasetId] = data
    } else {
      resolver(data)
    }
  }

  setFakeMetadataLoaded(metadataMap: MapOfDatasetMetadata) {
    if (!this.metadataResolver) {
      this.loadedMetadata = metadataMap
    } else {
      this.metadataResolver(metadataMap)
    }
  }

  setFakeDatasetFailedToLoad(datasetId: DatasetId, err: Error) {
    this.datasetRejecterMap[datasetId](err)
  }

  setFakeMetadataFailedToLoad(err: Error) {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    this.metadataRejecter!(err)
  }

  getNumLoadDatasetCalls() {
    return this.numLoadDatasetCalls
  }

  getNumGetMetadataCalls() {
    return this.numGetMetadataCalls
  }

  resetState() {
    this.datasetResolverMap = {}
    this.datasetRejecterMap = {}
    this.metadataResolver = undefined
    this.metadataRejecter = undefined
    this.numLoadDatasetCalls = 0
    this.numGetMetadataCalls = 0
    this.loadedManifests = {}
  }
}
