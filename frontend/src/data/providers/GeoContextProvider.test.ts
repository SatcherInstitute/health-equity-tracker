import type FakeDataFetcher from '../../testing/FakeDataFetcher'
import {
  autoInitGlobals,
  getDataFetcher,
  resetCacheDebug,
} from '../../utils/globals'
import { type DatasetId, DatasetMetadataMap } from '../config/DatasetMetadata'
import type { MetricId } from '../config/MetricConfigTypes'
import VariableProviderMap from '../loading/VariableProviderMap'
import { Breakdowns } from '../query/Breakdowns'
import { MetricQuery, MetricQueryResponse } from '../query/MetricQuery'
import { appendFipsIfNeeded } from '../utils/datasetutils'
import { Fips } from '../utils/Fips'

/* Given the geocontext id */
async function ensureCorrectDatasetsDownloaded(
  fips: Fips,
  metricIds: MetricId[],
  expectedGeoContextId: DatasetId,
  expectedDatasetIds: DatasetId[],
) {
  const breakdown = Breakdowns.forFips(fips)
  const provider = new VariableProviderMap().getProviderById(
    'geo_context_provider',
  )

  const specificId = appendFipsIfNeeded(expectedGeoContextId, breakdown)

  dataFetcher.setFakeDatasetLoaded(specificId, [])

  // Evaluate the response
  const responseIncludingAll = await provider.getData(
    new MetricQuery(metricIds, breakdown),
  )

  expect(dataFetcher.getNumLoadDatasetCalls()).toBe(1)

  expect(responseIncludingAll).toEqual(
    new MetricQueryResponse([], expectedDatasetIds),
  )
}

autoInitGlobals()
const dataFetcher = getDataFetcher() as FakeDataFetcher

describe('GeoContextProvider', () => {
  beforeEach(() => {
    resetCacheDebug()
    dataFetcher.resetState()
    dataFetcher.setFakeMetadataLoaded(DatasetMetadataMap)
  })

  test('County Pop+SVI', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('06037'),
      ['svi', 'population'],
      'geo_context-alls_county_current',
      ['geo_context-alls_county_current', 'acs_population-sex_county_current'],
    )
  })

  test('County SVI only', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('06037'),
      ['svi'],
      'geo_context-alls_county_current',
      ['geo_context-alls_county_current'],
    )
  })

  test('County Equivalent ACS Pop+SVI', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('72123'),
      ['svi', 'population'],
      'geo_context-alls_county_current',
      ['geo_context-alls_county_current', 'acs_population-sex_county_current'],
    )
  })

  test('County Equivalent Island Area Pop+SVI', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('78010'),
      ['svi', 'population'],
      'geo_context-alls_county_current',
      [
        'geo_context-alls_county_current',
        'decia_2020_territory_population-sex_county_current',
      ],
    )
  })

  test('State Pop', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('06'),
      ['population'],
      'geo_context-alls_state_current',
      ['acs_population-sex_state_current'],
    )
  })

  test('State Pop reports the geo context dataset as the one it loaded', async () => {
    dataFetcher.setFakeDatasetLoaded('geo_context-alls_state_current', [
      { state_fips: '06', state_name: 'California', population: 1 },
    ])
    const response = await new VariableProviderMap()
      .getProviderById('geo_context_provider')
      .getData(
        new MetricQuery(['population'], Breakdowns.forFips(new Fips('06'))),
      )

    expect(response.consumedDatasetIds).toEqual([
      'acs_population-sex_state_current',
    ])
    expect(response.loadedDatasetId).toBe('geo_context-alls_state_current')
  })

  test('Territory ACS Pop', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('72'),
      ['population'],
      'geo_context-alls_state_current',
      ['acs_population-sex_state_current'],
    )
  })

  test('Territory Island Area Pop', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('78'),
      ['population'],
      'geo_context-alls_state_current',
      ['decia_2020_territory_population-sex_state_current'],
    )
  })

  test('National Pop', async () => {
    await ensureCorrectDatasetsDownloaded(
      new Fips('00'),
      ['population'],
      'geo_context-alls_national_current',
      ['acs_population-sex_national_current'],
    )
  })
})
