import { getDownloadFilename } from './downloadDataset'

describe('getDownloadFilename', () => {
  it('names the data years when the manifest has them', () => {
    expect(
      getDownloadFilename('Population by race/ethnicity and state', '2024'),
    ).toBe('HET - Population by race/ethnicity and state (data from 2024).csv')
  })
  it('leaves the years out when the manifest has none', () => {
    expect(getDownloadFilename('COVID cases by race and state')).toBe(
      'HET - COVID cases by race and state.csv',
    )
  })
})
