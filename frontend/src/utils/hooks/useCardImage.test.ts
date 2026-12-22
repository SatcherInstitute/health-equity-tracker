import { describe, expect, test } from 'vitest'
import { cardLinkUrl } from './useCardImage'

describe('cardLinkUrl', () => {
  const report =
    'https://healthequitytracker.org/exploredata?mls=1.hiv-3.13&dt1=hiv_diagnoses'

  test('names the card in a query param and in the hash', () => {
    expect(cardLinkUrl(report, 'rate-map')).toBe(
      `${report}&card=rate-map#rate-map`,
    )
  })

  test('replaces the card and hash of a link that already names one', () => {
    expect(
      cardLinkUrl(`${report}&card=rate-map#rate-map`, 'rates-over-time'),
    ).toBe(`${report}&card=rates-over-time#rates-over-time`)
  })

  test('keeps the report params in their order', () => {
    expect(
      cardLinkUrl(
        'https://healthequitytracker.org/exploredata?card=rate-map&mls=1.hiv-3.13',
        'rate-chart',
      ),
    ).toBe(
      'https://healthequitytracker.org/exploredata?card=rate-chart&mls=1.hiv-3.13#rate-chart',
    )
  })

  test('leaves out the open report insight panel', () => {
    expect(cardLinkUrl(`${report}&report-insight=true`, 'rate-map')).toBe(
      `${report}&card=rate-map#rate-map`,
    )
  })
})
