import type {
  DatasetId,
  DatasetIdWithStateFIPSCode,
} from '../../data/config/DatasetMetadata'
import { MetricQueryResponse } from '../../data/query/MetricQuery'
import type { MapOfDatasetMetadata } from '../../data/utils/DatasetTypes'
import {
  getDataSourceMapFromDatasetIds,
  getDerivedSourceYears,
  getTimePeriodRange,
  stripCountyFips,
} from './SourcesHelpers'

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

describe('getTimePeriodRange', () => {
  it('returns undefined when rows carry no time_period', () => {
    expect(getTimePeriodRange([{ fips: '00', rate: 1 }])).toBeUndefined()
  })
  it('returns the min and max year', () => {
    expect(
      getTimePeriodRange([
        { time_period: '2019', rate: 1 },
        { time_period: '2017', rate: 1 },
        { time_period: '2022', rate: 1 },
      ]),
    ).toEqual({ min: '2017', max: '2022' })
  })
  it('skips years whose rows hold no metric value', () => {
    expect(
      getTimePeriodRange([
        { fips: '00', race_and_ethnicity: 'All', time_period: '2008' },
        { fips: '00', time_period: '2012', hiv_prep_coverage: null },
        { fips: '00', time_period: '2017', hiv_prep_coverage: 20 },
        { fips: '00', time_period: '2022', hiv_prep_coverage: 30 },
      ]),
    ).toEqual({ min: '2017', max: '2022' })
  })
  it('ignores mixed year and year-month values', () => {
    expect(
      getTimePeriodRange([
        { time_period: '2019', rate: 1 },
        { time_period: '2020-01', rate: 1 },
      ]),
    ).toBeUndefined()
  })
})

describe('getDerivedSourceYears', () => {
  const response = (
    loadedId: string | undefined,
    periods: string[],
    consumedIds: string[] = loadedId ? [loadedId] : [],
  ) =>
    new MetricQueryResponse(
      periods.map((time_period) => ({ fips: '00', time_period, rate: 1 })),
      consumedIds as DatasetId[],
      undefined,
      false,
      loadedId as DatasetId | undefined,
    )

  it('labels only the loaded dataset with the rendered year range', () => {
    expect(
      getDerivedSourceYears([
        response(
          'cdc_hiv_data-race_and_ethnicity_national_historical',
          ['2017', '2022'],
          ['cdc_hiv_data-race_and_ethnicity_national_historical', 'acs_x'],
        ),
      ]),
    ).toEqual({
      'cdc_hiv_data-race_and_ethnicity_national_historical': '2017-2022',
    })
  })
  it('does not label the first consumed dataset when the rows came from another', () => {
    expect(
      getDerivedSourceYears([
        response(
          'geo_context-alls_state_current',
          ['2022', '2022'],
          ['acs_population-race_and_ethnicity_state_current'],
        ),
      ]),
    ).toEqual({ 'geo_context-alls_state_current': '2022' })
  })
  it('derives nothing when the loaded dataset is unknown', () => {
    expect(
      getDerivedSourceYears([response(undefined, ['2022'], ['some_current'])]),
    ).toEqual({})
  })
  it('gives a single year for current data', () => {
    expect(
      getDerivedSourceYears([response('some_current', ['2022', '2022'])]),
    ).toEqual({ some_current: '2022' })
  })
  it('formats monthly ranges like the hand-written labels', () => {
    expect(
      getDerivedSourceYears([response('covid', ['2020-01', '2024-05'])]),
    ).toEqual({ covid: 'January 2020 - May 2024' })
  })
  it('merges ranges across responses for one dataset', () => {
    expect(
      getDerivedSourceYears([
        response('ds-county_historical', ['2010', '2015']),
        response('ds-county_historical', ['2012', '2020']),
      ]),
    ).toEqual({ 'ds-county_historical': '2010-2020' })
  })
})

describe('getDataSourceMapFromDatasetIds', () => {
  const metadata = {
    'cdc_hiv_data-race_and_ethnicity_national_historical': {
      source_id: 'cdc_atlas',
      original_data_sourced: '2008-2022',
    },
  } as unknown as MapOfDatasetMetadata

  it('prefers the derived label over the metadata label', () => {
    const map = getDataSourceMapFromDatasetIds(
      ['cdc_hiv_data-race_and_ethnicity_national_historical'],
      metadata,
      { 'cdc_hiv_data-race_and_ethnicity_national_historical': '2017-2022' },
    )
    expect([...map.cdc_atlas.updateTimes]).toEqual(['2017-2022'])
  })
  it('falls back to the metadata label', () => {
    const map = getDataSourceMapFromDatasetIds(
      ['cdc_hiv_data-race_and_ethnicity_national_historical'],
      metadata,
    )
    expect([...map.cdc_atlas.updateTimes]).toEqual(['2008-2022'])
  })
})
