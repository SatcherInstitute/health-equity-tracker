import { describe, expect, it } from 'vitest'
import {
  ALL,
  UNKNOWN,
  UNKNOWN_ETHNICITY,
  UNKNOWN_RACE,
} from '../../data/utils/Constants'
import { highestUnknownRows } from './unknownsMapRows'

const row = (fips: string, group: string, share?: number) => ({
  fips,
  race_and_ethnicity: group,
  share,
})

describe('highestUnknownRows', () => {
  it('keeps each place the higher of unknown race and unknown ethnicity', () => {
    const rows = highestUnknownRows(
      [
        row('13', ALL, 100),
        row('13', UNKNOWN_RACE, 10),
        row('13', UNKNOWN_ETHNICITY, 40),
        row('06', UNKNOWN_ETHNICITY, 5),
        row('06', UNKNOWN_RACE, 8),
        row('48', UNKNOWN, 3),
      ],
      'race_and_ethnicity',
      'share',
    )
    expect(rows.map((r) => [r.fips, r.share])).toEqual([
      ['13', 40],
      ['06', 8],
      ['48', 3],
    ])
  })

  it('keeps a share over a withheld one, and a withheld row over none', () => {
    const rows = highestUnknownRows(
      [
        row('13', UNKNOWN_RACE),
        row('13', UNKNOWN_ETHNICITY, 12),
        row('06', UNKNOWN_RACE, 7),
        row('06', UNKNOWN_ETHNICITY),
        row('48', UNKNOWN_RACE),
      ],
      'race_and_ethnicity',
      'share',
    )
    expect(rows.map((r) => [r.fips, r.share])).toEqual([
      ['13', 12],
      ['06', 7],
      ['48', undefined],
    ])
  })
})
