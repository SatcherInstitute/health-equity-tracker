import type FakeDataFetcher from '../../testing/FakeDataFetcher'
import {
  autoInitGlobals,
  getDataFetcher,
  resetCacheDebug,
} from '../../utils/globals'
import { type DatasetId, DatasetMetadataMap } from '../config/DatasetMetadata'
import type { DataTypeId } from '../config/MetricConfigTypes'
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

async function ensureCorrectDatasetsDownloaded(
  hivDatasetId: DatasetId,
  baseBreakdown: Breakdowns,
  demographicType: DemographicType,
  dataTypeId: DataTypeId,
  timeView: TimeView,
) {
  const hivProvider = new VariableProviderMap().getProviderById('hiv_provider')
  const specificId = appendFipsIfNeeded(hivDatasetId, baseBreakdown)
  dataFetcher.setFakeDatasetLoaded(specificId, [])

  // Evaluate the response with requesting "All" field
  const responseIncludingAll = await hivProvider.getData(
    new MetricQuery(
      [],
      baseBreakdown.addBreakdown(demographicType),
      dataTypeId,
      timeView,
    ),
  )

  expect(dataFetcher.getNumLoadDatasetCalls()).toBe(1)

  const consumedDatasetIds = [hivDatasetId]

  expect(responseIncludingAll).toEqual(
    new MetricQueryResponse([], consumedDatasetIds),
  )
}

autoInitGlobals()
const dataFetcher = getDataFetcher() as FakeDataFetcher

interface TestCase {
  name: string
  datasetId: DatasetId
  breakdowns: Breakdowns
  demographicType: DemographicType
  dataTypeId: DataTypeId
  timeView: TimeView
}

const testCases: TestCase[] = [
  {
    name: 'County and Sex Breakdown for PrEP',
    datasetId: 'cdc_hiv_data-sex_county_historical',
    breakdowns: Breakdowns.forFips(new Fips('06037')),
    demographicType: SEX,
    dataTypeId: 'hiv_prep',
    timeView: 'historical',
  },
  {
    name: 'State and Race Breakdown Deaths',
    datasetId: 'cdc_hiv_data-race_and_ethnicity_state_historical',
    breakdowns: Breakdowns.forFips(new Fips('37')),
    demographicType: RACE,
    dataTypeId: 'hiv_deaths',
    timeView: 'historical',
  },
  {
    name: 'State and Age Breakdown PrEP',
    datasetId: 'cdc_hiv_data-age_state_historical',
    breakdowns: Breakdowns.forFips(new Fips('37')),
    demographicType: AGE,
    dataTypeId: 'hiv_prep',
    timeView: 'historical',
  },
  {
    name: 'State and Sex Breakdown Diagnoses',
    datasetId: 'cdc_hiv_data-sex_state_historical',
    breakdowns: Breakdowns.forFips(new Fips('37')),
    demographicType: SEX,
    dataTypeId: 'hiv_diagnoses',
    timeView: 'historical',
  },
]

describe('HivProvider Integration Tests', () => {
  beforeEach(() => {
    resetCacheDebug()
    dataFetcher.resetState()
    dataFetcher.setFakeMetadataLoaded(DatasetMetadataMap)
  })

  testCases.forEach((testCase) => {
    test(testCase.name, async () => {
      await ensureCorrectDatasetsDownloaded(
        testCase.datasetId,
        testCase.breakdowns,
        testCase.demographicType,
        testCase.dataTypeId,
        testCase.timeView,
      )
    })
  })
})

describe('HivProvider manifest years', () => {
  const datasetId = 'cdc_hiv_data-race_and_ethnicity_state_current'
  const breakdowns = Breakdowns.forFips(new Fips('06')).addBreakdown(RACE)
  const query = new MetricQuery(
    ['hiv_prep_coverage'],
    breakdowns,
    'hiv_prep',
    'current',
  )

  beforeEach(() => {
    resetCacheDebug()
    dataFetcher.resetState()
    dataFetcher.setFakeMetadataLoaded(DatasetMetadataMap)
    dataFetcher.setFakeDatasetLoaded(datasetId, [
      {
        state_fips: '06',
        state_name: 'California',
        race_and_ethnicity: 'All',
        hiv_prep_coverage: 20,
      },
    ])
  })

  test('sets the requested topic years from the source manifest', async () => {
    dataFetcher.setFakeManifestLoaded('cdc_hiv_data', {
      [datasetId]: {
        hiv_prep: { min: '2021', max: '2021' },
        hiv_deaths: { min: '2022', max: '2022' },
      },
    })
    const hivProvider = new VariableProviderMap().getProviderById(
      'hiv_provider',
    )

    const response = await hivProvider.getData(query)

    expect(response.loadedDatasetId).toBe(datasetId)
    expect(response.dataYears).toEqual({ min: '2021', max: '2021' })
  })

  test('leaves years unset when the source has no manifest', async () => {
    const hivProvider = new VariableProviderMap().getProviderById(
      'hiv_provider',
    )

    const response = await hivProvider.getData(query)

    expect(response.data).toHaveLength(1)
    expect(response.dataYears).toBeUndefined()
  })
})
