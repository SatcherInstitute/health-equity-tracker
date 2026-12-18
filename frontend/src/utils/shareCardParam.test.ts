import { describe, expect, test } from 'vitest'
import { withoutShareCardParam } from './shareCardParam'

describe('withoutShareCardParam', () => {
  const report =
    'https://healthequitytracker.org/exploredata?mls=1.hiv-3.13&dt1=hiv_diagnoses'

  test('removes the card param and keeps the report params and hash', () => {
    expect(withoutShareCardParam(`${report}&card=rate-map#rate-map`)).toBe(
      `${report}#rate-map`,
    )
  })

  test('drops the query entirely when card was its only param', () => {
    expect(
      withoutShareCardParam(
        'https://healthequitytracker.org/exploredata?card=rate-map#rate-map',
      ),
    ).toBe('https://healthequitytracker.org/exploredata#rate-map')
  })

  test('leaves a URL without the param alone', () => {
    expect(withoutShareCardParam(`${report}#rate-map`)).toBeNull()
  })
})
