import type {
  DatasetId,
  DatasetIdWithStateFIPSCode,
} from '../../data/config/DatasetMetadata'
import { MetricQueryResponse } from '../../data/query/MetricQuery'
import { BLACK, BLACK_NH, HISPANIC } from '../../data/utils/Constants'
import type { MapOfDatasetMetadata } from '../../data/utils/DatasetTypes'
import {
  getDataSourceMapFromDatasetIds,
  getManifestSourceYears,
  hasNonHispanicRows,
  stripCountyFips,
} from './SourcesHelpers'

describe('hasNonHispanicRows', () => {
  const response = (rows: Array<Record<string, string>>) =>
    new MetricQueryResponse(rows, [])

  it('is true when a loaded race label is marked (NH)', () => {
    expect(
      hasNonHispanicRows([
        response([
          { race_and_ethnicity: HISPANIC },
          { race_and_ethnicity: BLACK_NH },
        ]),
      ]),
    ).toBe(true)
  })
  it('is false when no loaded race label is marked (NH)', () => {
    expect(
      hasNonHispanicRows([
        response([{ race_and_ethnicity: BLACK }]),
        response([{ age: '18-24' }]),
      ]),
    ).toBe(false)
  })
})

describe('stripCountyFips', () => {
  it('Should return string without fips code', () => {
    const output: Array<DatasetId> = [
      'cdc_restricted_data-race_and_ethnicity_county_historical',
    ]
    const input: Array<DatasetId | DatasetIdWithStateFIPSCode> = [
      'cdc_restricted_data-race_and_ethnicity_county_historical-48',
    ]
    expect(stripCountyFips(input)).toEqual(output)
  })
  it("Should return input when county level data isn't being displayed", () => {
    const output: Array<DatasetId> = ['some_state_set' as DatasetId]
    const input: Array<DatasetId | DatasetIdWithStateFIPSCode> = [
      'some_state_set' as DatasetId,
    ]
    expect(stripCountyFips(input)).toEqual(output)
  })

  it('Should return multiple strings without fips code', () => {
    const output: Array<DatasetId> = [
      'cdc_restricted_data-race_and_ethnicity_county_historical',
      'cdc_restricted_data-age_county_historical',
      'cdc_restricted_data-race_and_ethnicity_county_historical',
    ]
    const input: Array<DatasetId | DatasetIdWithStateFIPSCode> = [
      'cdc_restricted_data-race_and_ethnicity_county_historical-48',
      'cdc_restricted_data-age_county_historical-48',
      'cdc_restricted_data-race_and_ethnicity_county_historical',
    ]
    expect(stripCountyFips(input)).toEqual(output)
  })
})

describe('getManifestSourceYears', () => {
  const response = (
    loadedId: string | undefined,
    dataYears: { min: string; max: string } | undefined,
    consumedIds: string[] = loadedId ? [loadedId] : [],
  ) =>
    new MetricQueryResponse(
      [{ fips: '00', rate: 1 }],
      consumedIds as DatasetId[],
      undefined,
      false,
      loadedId as DatasetId | undefined,
      dataYears,
    )

  it('labels only the loaded dataset with its manifest years', () => {
    expect(
      getManifestSourceYears([
        response(
          'cdc_hiv_data-race_and_ethnicity_national_historical',
          { min: '2017', max: '2022' },
          ['cdc_hiv_data-race_and_ethnicity_national_historical', 'acs_x'],
        ),
      ]),
    ).toEqual({
      'cdc_hiv_data-race_and_ethnicity_national_historical': '2017-2022',
    })
  })
  it('labels nothing without manifest years', () => {
    expect(
      getManifestSourceYears([response('some_current', undefined)]),
    ).toEqual({})
  })
  it('labels nothing when the loaded dataset is unknown', () => {
    expect(
      getManifestSourceYears([
        response(undefined, { min: '2022', max: '2022' }, ['some_current']),
      ]),
    ).toEqual({})
  })
  it('gives a single year for current data', () => {
    expect(
      getManifestSourceYears([
        response('some_current', { min: '2022', max: '2022' }),
      ]),
    ).toEqual({ some_current: '2022' })
  })
  it('formats monthly ranges like the hand-written labels', () => {
    expect(
      getManifestSourceYears([
        response('covid', { min: '2020-01', max: '2024-05' }),
      ]),
    ).toEqual({ covid: 'January 2020 - May 2024' })
  })
  it('merges ranges across responses for one dataset', () => {
    expect(
      getManifestSourceYears([
        response('ds-county_historical', { min: '2010', max: '2015' }),
        response('ds-county_historical', { min: '2012', max: '2020' }),
      ]),
    ).toEqual({ 'ds-county_historical': '2010-2020' })
  })
})

describe('getDataSourceMapFromDatasetIds', () => {
  const metadata = {
    'cdc_hiv_data-race_and_ethnicity_national_historical': {
      source_id: 'cdc_atlas',
    },
    'acs_population-race_and_ethnicity_national_current': {
      source_id: 'acs',
    },
  } as unknown as MapOfDatasetMetadata

  it('labels each source with its datasets’ manifest years', () => {
    const map = getDataSourceMapFromDatasetIds(
      [
        'cdc_hiv_data-race_and_ethnicity_national_historical',
        'acs_population-race_and_ethnicity_national_current',
      ],
      metadata,
      {
        'cdc_hiv_data-race_and_ethnicity_national_historical': '2017-2022',
        'acs_population-race_and_ethnicity_national_current': '2023',
      },
    )
    expect([...map.cdc_atlas.updateTimes]).toEqual(['2017-2022'])
    expect([...map.acs.updateTimes]).toEqual(['2023'])
  })
  it('lists a source with no years when its manifest has none', () => {
    const map = getDataSourceMapFromDatasetIds(
      ['cdc_hiv_data-race_and_ethnicity_national_historical'],
      metadata,
    )
    expect(map.cdc_atlas.updateTimes.size).toBe(0)
  })
})
