import type { DropdownVarId } from '../data/config/DropDownIds'
import type { DemographicType } from '../data/query/Breakdowns'
import { AGE, RACE } from '../data/utils/Constants'

// The demographic a report opens on when its URL names none. HIV among Black
// women already covers one race and sex, so any report that includes it opens
// on age. The share image server reads this through share-meta.json.
export function getDefaultDemographic(
  ...dropdownVarIds: DropdownVarId[]
): DemographicType {
  return dropdownVarIds.includes('hiv_black_women') ? AGE : RACE
}
