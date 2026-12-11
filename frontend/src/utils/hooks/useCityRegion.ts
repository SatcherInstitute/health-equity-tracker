import { useAtomValue, useSetAtom } from 'jotai'
import {
  type CityRegion,
  getCityRegionsForState,
} from '../../data/utils/cityRegions'
import type { Fips } from '../../data/utils/Fips'
import { locationAtom, urlParamAtom } from '../sharedSettingsState'
import { CITY_REGION_PARAM_KEY, LEGACY_ATLANTA_PARAM_KEY } from '../urlutils'

// The active region is stored as its id (`city=atl`), so a state can hold
// several. Links shared before that used `atl=true`, which still opens Atlanta.
export function useCityRegion(fips: Fips): {
  cityRegion?: CityRegion
  regionsInState: readonly CityRegion[]
  setCityRegion: (id?: string) => void
} {
  const cityParam = useAtomValue(urlParamAtom(CITY_REGION_PARAM_KEY))
  const legacyAtlantaParam = useAtomValue(
    urlParamAtom(LEGACY_ATLANTA_PARAM_KEY),
  )
  const setLocation = useSetAtom(locationAtom)

  const regionsInState = getCityRegionsForState(fips.code)
  const activeId = cityParam || (legacyAtlantaParam === 'true' ? 'atl' : '')
  const cityRegion = regionsInState.find((region) => region.id === activeId)

  function setCityRegion(id?: string) {
    // jotai-location pushes a history entry even for an unchanged URL
    if ((id ?? '') === (cityParam ?? '') && legacyAtlantaParam == null) return
    setLocation((prev) => {
      const params = new URLSearchParams(prev.searchParams)
      params.delete(LEGACY_ATLANTA_PARAM_KEY)
      if (id) params.set(CITY_REGION_PARAM_KEY, id)
      else params.delete(CITY_REGION_PARAM_KEY)
      return { ...prev, searchParams: params }
    })
  }

  return { cityRegion, regionsInState, setCityRegion }
}
