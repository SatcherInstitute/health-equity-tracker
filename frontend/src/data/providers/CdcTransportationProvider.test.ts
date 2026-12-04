// cspell:words CDI
import type FakeDataFetcher from '../../testing/FakeDataFetcher'
import {
  autoInitGlobals,
  getDataFetcher,
  resetCacheDebug,
} from '../../utils/globals'
import type { ScrollableHashId } from '../../utils/hooks/useStepObserver'
import { type DatasetId, DatasetMetadataMap } from '../config/DatasetMetadata'
import type { MetricId } from '../config/MetricConfigTypes'
import VariableProviderMap from '../loading/VariableProviderMap'
import {
  Breakdowns,
  type DemographicType,
  type TimeView,
} from '../query/Breakdowns'
import { MetricQuery, MetricQueryResponse } from '../query/MetricQuery'
import { AGE, RACE, SEX } from '../utils/Constants'
import { appendFipsIfNeeded } from '../utils/datasetutils'
import { Fips } from '../utils/Fips'

const RATE: MetricId = 'lack_reliable_transportation_pct_rate'

async function ensureCorrectDatasetsDownloaded(
  datasetId: DatasetId,
  baseBreakdown: Breakdowns,
  demographicType: DemographicType,
  timeView: TimeView,
  scrollToHashId?: ScrollableHashId,
  isFallback?: boolean,
) {
  const provider = new VariableProviderMap().getProviderById(
    'cdc_transportation_provider',
  )
  dataFetcher.setFakeDatasetLoaded(
    appendFipsIfNeeded(datasetId, baseBreakdown),
    [],
  )

  const response = await provider.getData(
    new MetricQuery(
      [RATE],
      baseBreakdown.addBreakdown(demographicType),
      'lack_reliable_transportation',
      timeView,
      scrollToHashId,
    ),
  )

  expect(dataFetcher.getNumLoadDatasetCalls()).toBe(1)
  expect(response).toEqual(
    new MetricQueryResponse([], [datasetId], undefined, isFallback),
  )
}

autoInitGlobals()
const dataFetcher = getDataFetcher() as FakeDataFetcher

describe('CdcTransportationProvider', () => {
  beforeEach(() => {
    resetCacheDebug()
    dataFetcher.resetState()
    dataFetcher.setFakeMetadataLoaded(DatasetMetadataMap)
  })

  test('Current national race uses the CDI age-adjusted table', async () => {
    await ensureCorrectDatasetsDownloaded(
      'cdc_cdi_data-race_and_ethnicity_national_current-with_age_adjust',
      Breakdowns.forFips(new Fips('00')),
      RACE,
      'current',
    )
  })

  test('Current state race uses the CDI age-adjusted table', async () => {
    await ensureCorrectDatasetsDownloaded(
      'cdc_cdi_data-race_and_ethnicity_state_current-with_age_adjust',
      Breakdowns.forFips(new Fips('13')),
      RACE,
      'current',
    )
  })

  test('Historical state race uses the CDI historical table', async () => {
    await ensureCorrectDatasetsDownloaded(
      'cdc_cdi_data-race_and_ethnicity_state_historical',
      Breakdowns.forFips(new Fips('13')),
      RACE,
      'historical',
    )
  })

  test('Current national sex uses CDI', async () => {
    await ensureCorrectDatasetsDownloaded(
      'cdc_cdi_data-sex_national_current',
      Breakdowns.forFips(new Fips('00')),
      SEX,
      'current',
    )
  })

  test('Historical state age uses CDI', async () => {
    await ensureCorrectDatasetsDownloaded(
      'cdc_cdi_data-age_state_historical',
      Breakdowns.forFips(new Fips('13')),
      AGE,
      'historical',
    )
  })

  test('County race falls back to the PLACES Alls table', async () => {
    await ensureCorrectDatasetsDownloaded(
      'cdc_places_data-alls_county_current',
      Breakdowns.forFips(new Fips('13063')),
      RACE,
      'current',
      'rate-map', // the fallback logic needs a scrollToHashId
      true,
    )
  })
})
