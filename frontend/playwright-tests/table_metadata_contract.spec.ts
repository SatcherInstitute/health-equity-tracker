import { DatasetMetadataMap } from '../src/data/config/DatasetMetadata'
import {
  getDatasetName,
  type ManifestRow,
} from '../src/data/loading/SourceManifest'
import { expect, test } from './utils/fixtures'

// Contract guard for table metadata (issue #5442).
//
// Card footers, the Data Catalog and the methodology take a dataset's years
// only from its source's manifest, which each DAG's publish job writes. A
// registered dataset missing from it shows no years, silently. This nightly
// probe fetches every source's manifest and fails if any registered dataset
// id is not in it.

const API_BASE =
  process.env.HET_ALLS_API_URL ?? 'https://dev.healthequitytracker.org'

// Datasets no DAG writes, so no manifest covers them; they show no years.
// CTP stopped publishing in March 2021 and is offered only as a download,
// the @unitedstates legislator file is fetched by the CAWP pipeline, and the
// geographies are the map's own topojson.
const SOURCES_WITHOUT_MANIFEST = new Set([
  'covid_tracking_project',
  'the_unitedstates_project',
  'geographies_states',
  'geographies_counties',
])

const datasetIdsByName = new Map<string, string[]>()
for (const id of Object.keys(DatasetMetadataMap)) {
  const name = getDatasetName(id)
  if (SOURCES_WITHOUT_MANIFEST.has(name)) continue
  datasetIdsByName.set(name, [...(datasetIdsByName.get(name) ?? []), id])
}

test('every registered dataset has table metadata in its manifest', async ({
  request,
}) => {
  expect(
    datasetIdsByName.size,
    'expected at least one source with registered datasets',
  ).toBeGreaterThan(0)

  const missing: string[] = []

  for (const [name, datasetIds] of datasetIdsByName) {
    const resp = await request.get(
      `${API_BASE}/api/dataset?name=${name}-manifest.json`,
    )
    if (resp.status() !== 200) {
      missing.push(`${name}-manifest.json → ${resp.status()}`)
      continue
    }
    const rows = (await resp.json()) as ManifestRow[]
    const inManifest = new Set(rows.map((row) => row.id))
    missing.push(...datasetIds.filter((id) => !inManifest.has(id)))
  }

  expect(
    missing,
    `Registered datasets without table metadata in their source's manifest:\n${missing.join('\n')}`,
  ).toEqual([])
})
