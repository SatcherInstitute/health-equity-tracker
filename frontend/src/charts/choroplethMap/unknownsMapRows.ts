import type { DemographicType } from '../../data/query/Breakdowns'
import {
  UNKNOWN,
  UNKNOWN_ETHNICITY,
  UNKNOWN_RACE,
} from '../../data/utils/Constants'
import type { HetRow } from '../../data/utils/DatasetTypes'

// The groups whose share the unknown demographic map shows: unknown race (or a
// source's single unknown group) and unknown ethnicity. The Go share image
// reads this list from share-meta.json.
export const UNKNOWNS_MAP_GROUPS: readonly string[] = [
  UNKNOWN,
  UNKNOWN_RACE,
  UNKNOWN_ETHNICITY,
]

// Each place's row for the unknown demographic map: where a source reports
// unknown race and unknown ethnicity separately, the one with the higher share.
// A place whose unknown rows have no share keeps one, so the card can tell
// withheld data from none.
export function highestUnknownRows(
  rows: HetRow[],
  demographicType: DemographicType,
  metricId: string,
): HetRow[] {
  const byPlace = new Map<string, HetRow>()
  for (const row of rows) {
    if (!UNKNOWNS_MAP_GROUPS.includes(row[demographicType])) continue
    const kept = byPlace.get(row.fips)
    if (!kept || kept[metricId] == null || row[metricId] > kept[metricId]) {
      byPlace.set(row.fips, row)
    }
  }
  return [...byPlace.values()]
}
