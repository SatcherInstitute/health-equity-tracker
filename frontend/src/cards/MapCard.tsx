import GridView from '@mui/icons-material/GridView'
import { useAtomValue, useSetAtom } from 'jotai'
import { useMemo } from 'react'
import { useLocation } from 'react-router'
import { createColorScale } from '../charts/choroplethMap/colorSchemes'
import ChoroplethMap from '../charts/choroplethMap/index'
import { getMaternalContextByFips } from '../charts/choroplethMap/mapHelpers'
import RateMapLegend from '../charts/choroplethMap/RateMapLegend'
import {
  type CountColsMap,
  SIZE_OF_HIGHEST_LOWEST_GEOS_RATES_LIST,
} from '../charts/mapGlobals'
import { getHighestLowestGroupsByFips } from '../charts/mapHelperFunctions'
import { generateChartTitle, generateSubtitle } from '../charts/utils'
import type { DatasetId } from '../data/config/DatasetMetadata'
import { dataSourceMetadataMap } from '../data/config/MetadataMap'
import { MATERNAL_CONTEXT_METRIC_IDS } from '../data/config/MetricConfigMaternalHealth'
import {
  CAWP_METRICS,
  COMBINED_INCARCERATION_STATES_LIST,
  COMBINED_QUALIFIER,
  PRIVATE_JAILS_QUALIFIER,
} from '../data/config/MetricConfigPDOH'
import { PHRMA_METRICS } from '../data/config/MetricConfigPhrma'
import type {
  DataTypeConfig,
  MetricConfig,
  MetricId,
} from '../data/config/MetricConfigTypes'
import {
  applyGeoOverrides,
  formatFieldValue,
} from '../data/config/MetricConfigUtils'
import { exclude } from '../data/query/BreakdownFilter'
import {
  Breakdowns,
  DEMOGRAPHIC_DISPLAY_TYPES,
  DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE,
  type DemographicType,
  type DemographicTypeDisplayName,
} from '../data/query/Breakdowns'
import {
  MetricQuery,
  type MetricQueryResponse,
} from '../data/query/MetricQuery'
import { getSortArgs } from '../data/sorting/sortingUtils'
import {
  ALL,
  type DemographicGroup,
  NON_HISPANIC,
  POPULATION,
  RACE,
  SVI,
  UNKNOWN,
  UNKNOWN_ETHNICITY,
  UNKNOWN_RACE,
} from '../data/utils/Constants'
import {
  getCityRegionLabel,
  sumRegionPopulation,
} from '../data/utils/cityRegions'
import type { HetRow } from '../data/utils/DatasetTypes'
import {
  allMissingValuesAreSuppressed,
  getExtremeValues,
  hasRateOrSuppression,
} from '../data/utils/datasetutils'
import { Fips } from '../data/utils/Fips'
import HetDivider from '../styles/HetComponents/HetDivider'
import HetLinkButton from '../styles/HetComponents/HetLinkButton'
import HetNotice from '../styles/HetComponents/HetNotice'
import HetTerm from '../styles/HetComponents/HetTerm'
import HetUnitLabel from '../styles/HetComponents/HetUnitLabel'
import {
  getPeerValues,
  getRegionAllRate,
  type InsightPeerConfig,
} from '../utils/generateVisualizationInsight'
import { useCityRegion } from '../utils/hooks/useCityRegion'
import { useGuessPreloadHeight } from '../utils/hooks/useGuessPreloadHeight'
import { useIsBreakpointAndUp } from '../utils/hooks/useIsBreakpointAndUp'
import { useParamState } from '../utils/hooks/useParamState'
import type { ScrollableHashId } from '../utils/hooks/useStepObserver'
import type { MadLibId } from '../utils/MadLibs'
import { locationAtom, urlParamAtom } from '../utils/sharedSettingsState'
import {
  EXTREMES_1_PARAM_KEY,
  EXTREMES_2_PARAM_KEY,
  getDemographicGroupFromGroupParam,
  getGroupParamFromDemographicGroup,
  MAP1_GROUP_PARAM,
  MAP2_GROUP_PARAM,
  MULTIPLE_MAPS_1_PARAM_KEY,
  MULTIPLE_MAPS_2_PARAM_KEY,
} from '../utils/urlutils'
import CardWrapper from './CardWrapper'
import ChartTitle, { getChartTitleId } from './ChartTitle'
import CAWPCountyMultiDistrictAlert from './ui/CAWPCountyMultiDistrictAlert'
import DemographicGroupMenu from './ui/DemographicGroupMenu'
import { ExtremesListBox } from './ui/ExtremesListBox'
import GeoContext from './ui/GeoContext'
import {
  getSubPopulationPhrase,
  getTotalACSPopulationPhrase,
} from './ui/geoContextHelpers'
import MissingDataAlert from './ui/MissingDataAlert'
import MultiMapDialog from './ui/MultiMapDialog'
import { findVerboseRating } from './ui/SviAlert'

const HASH_ID: ScrollableHashId = 'rate-map'

interface MapCardProps {
  className?: string
  key?: string
  fips: Fips
  dataTypeConfig: DataTypeConfig
  updateFipsCallback: (fips: Fips) => void
  demographicType: DemographicType
  isCompareCard?: boolean
  reportTitle: string
  trackerMode: MadLibId
}

// This wrapper ensures the proper key is set to create a new instance when required (when
// the props change and the state needs to be reset) rather than relying on the card caller.
export default function MapCard(props: MapCardProps) {
  return (
    <MapCardWithKey
      key={
        props.demographicType +
        props.dataTypeConfig.dataTypeId +
        props.trackerMode
      }
      {...props}
    />
  )
}

function MapCardWithKey(props: MapCardProps) {
  // HOOKS MUST NOT BE CALLED CONDITIONALLY.
  const preloadHeight = useGuessPreloadHeight([750, 1050])
  const location = useLocation()
  const extremesParamsKey = props.isCompareCard
    ? EXTREMES_2_PARAM_KEY
    : EXTREMES_1_PARAM_KEY

  const [isExtremesMode, setIsExtremesMode] = useParamState<boolean>(
    extremesParamsKey,
    false,
  )

  const MULTIMAP_PARAM_KEY = props.isCompareCard
    ? MULTIPLE_MAPS_2_PARAM_KEY
    : MULTIPLE_MAPS_1_PARAM_KEY

  const [multimapOpen, setMultimapOpen] = useParamState<boolean>(
    MULTIMAP_PARAM_KEY,
    false,
  )
  const setLocationAtom = useSetAtom(locationAtom)
  const MAP_GROUP_PARAM = props.isCompareCard
    ? MAP2_GROUP_PARAM
    : MAP1_GROUP_PARAM

  // Derived from the URL atom (not useState) so back/forward navigation and
  // write-site group resets stay in sync without a remount.
  const groupParam = useAtomValue(urlParamAtom(MAP_GROUP_PARAM))
  const activeDemographicGroup: DemographicGroup =
    getDemographicGroupFromGroupParam(groupParam || ALL)

  // Only a state with a registered region can show one, and only at state level
  const { cityRegion, regionsInState, setCityRegion } = useCityRegion(
    props.fips,
  )

  const resolvedDataTypeConfig = useMemo(
    () =>
      applyGeoOverrides(
        props.dataTypeConfig,
        props.fips.getChildGeographicBreakdown(),
      ),
    [props.dataTypeConfig, props.fips.code],
  )

  // The map renders children, but the second query and the population phrase
  // describe this place itself. A topic whose geoOverrides swap the population
  // columns by geography (county gun deaths reads CHR, state reads WISQARS)
  // would otherwise ask the state row for the county's column names.
  const selfResolvedDataTypeConfig = useMemo(
    () =>
      applyGeoOverrides(
        props.dataTypeConfig,
        props.fips.getGeographicBreakdown(),
      ),
    [props.dataTypeConfig, props.fips.code],
  )

  const metricConfig =
    resolvedDataTypeConfig.metrics?.per100k ??
    resolvedDataTypeConfig.metrics?.pct_rate ??
    resolvedDataTypeConfig.metrics?.index

  const selfMetricConfig =
    selfResolvedDataTypeConfig.metrics?.per100k ??
    selfResolvedDataTypeConfig.metrics?.pct_rate ??
    selfResolvedDataTypeConfig.metrics?.index

  const isMobile = !useIsBreakpointAndUp('sm')
  const isMd = useIsBreakpointAndUp('md')
  const isCompareMode = window.location.href.includes('compare')
  const mapIsWide = !isMobile && !isCompareMode

  const fipsTypeDisplayName = props.fips.getFipsTypeDisplayName()

  // ALL HOOKS MUST BE ABOVE THIS SHORT CIRCUIT
  if (!metricConfig) return <></>

  const demographicType = props.demographicType
  const prettyDemoType = DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE[demographicType]

  const isPrison = props.dataTypeConfig.dataTypeId === 'prison'
  const isJail = props.dataTypeConfig.dataTypeId === 'jail'
  const isIncarceration = isJail ?? isPrison

  const signalListeners: any = {
    click: (...args: any) => {
      const clickedData = args[1]
      if (clickedData?.id) {
        if (cityRegion) setCityRegion()
        props.updateFipsCallback(new Fips(clickedData.id))
        location.hash = `#${HASH_ID}`
      }
    },
  }

  const metricQuery = (
    metricIds: MetricId[],
    geographyBreakdown: Breakdowns,
    countColsMap?: CountColsMap,
  ) => {
    countColsMap?.numeratorConfig &&
      metricIds.push(countColsMap.numeratorConfig.metricId)
    countColsMap?.denominatorConfig &&
      metricIds.push(countColsMap.denominatorConfig.metricId)

    return new MetricQuery(
      metricIds,
      geographyBreakdown
        .copy()
        .addBreakdown(
          demographicType,
          demographicType === RACE
            ? exclude(NON_HISPANIC, UNKNOWN, UNKNOWN_RACE, UNKNOWN_ETHNICITY)
            : exclude(UNKNOWN),
        ),
      /* dataTypeId */ props.dataTypeConfig.dataTypeId,
      /* timeView */ 'current',
      /* scrollToHashId */ HASH_ID,
    )
  }

  const countColsMap: CountColsMap = {
    numeratorConfig: metricConfig?.rateNumeratorMetric,
    denominatorConfig: metricConfig?.rateDenominatorMetric,
  }

  const selfCountColsMap: CountColsMap = {
    numeratorConfig: selfMetricConfig?.rateNumeratorMetric,
    denominatorConfig: selfMetricConfig?.rateDenominatorMetric,
  }

  const buildMetricIds = (config: MetricConfig): MetricId[] => {
    const ids: MetricId[] = [config.metricId]
    const subPopulationId = config.rateDenominatorMetric?.metricId
    if (subPopulationId) ids.push(subPopulationId)
    const suppressionFlagId = config.suppressionFlagMetricId
    if (suppressionFlagId) ids.push(suppressionFlagId)
    if (
      props.dataTypeConfig.dataTypeId === 'women_in_us_congress' &&
      !props.fips.isUsa()
    ) {
      ids.push('congressional_districts')
    }
    return ids
  }

  const queries = [
    metricQuery(
      buildMetricIds(metricConfig),
      Breakdowns.forChildrenFips(props.fips),
      countColsMap,
    ),
    metricQuery(
      buildMetricIds(selfMetricConfig ?? metricConfig),
      Breakdowns.forFips(props.fips),
      selfCountColsMap,
    ),
  ]

  // Population count
  const popBreakdown = Breakdowns.forFips(props.fips)
  const popQuery = new MetricQuery([POPULATION], popBreakdown)
  queries.push(popQuery)

  // state and county level reports require county-fips data for hover tooltips
  let sviQueryIndex: number | undefined
  if (!props.fips.isUsa()) {
    const sviBreakdowns = Breakdowns.byCounty()
    sviBreakdowns.filterFips = props.fips
    const sviQuery = new MetricQuery([SVI], sviBreakdowns)
    sviQueryIndex = queries.length
    queries.push(sviQuery)
  }

  // ACS county populations, summed into the region's total population line.
  // Every topic has these, unlike the rate denominators some sources omit.
  let regionPopulationQueryIndex: number | undefined
  if (regionsInState.length > 0) {
    const regionPopBreakdowns = Breakdowns.byCounty()
    regionPopBreakdowns.filterFips = props.fips
    regionPopulationQueryIndex = queries.length
    queries.push(new MetricQuery([POPULATION], regionPopBreakdowns))
  }

  // Maternal health topics show state-level maternal care context in the
  // tooltip, the way SVI is shown for counties. AHR publishes these measures on
  // the "All" rows of every AHR table, so any one demographic file serves them;
  // the AHR dataTypeId routes the query there whatever the current topic's
  // provider is.
  let maternalContextQueryIndex: number | undefined
  if (props.dataTypeConfig.categoryId === 'maternal-health') {
    maternalContextQueryIndex = queries.length
    queries.push(
      new MetricQuery(
        MATERNAL_CONTEXT_METRIC_IDS,
        Breakdowns.byState().addBreakdown(RACE),
        'severe_maternal_morbidity',
      ),
    )
  }

  // A single-region map (a county whose subgroups are all suppressed, or a state
  // with no county-level data) has nothing local to compare. Rather than compare
  // against parent geographies — whose rates often come from different files,
  // time windows, and aggregations — rank the region against its SAME-LEVEL
  // peers (other counties in the state, or other states), which share its data
  // source and methodology. The peer file is NOT added to `queries`; the insight
  // card fetches it lazily only when opened on such a view, so multi-region maps
  // never pay for it. Gated to non-national geographies, since national has no
  // same-level peers.
  const parentFips = props.fips.getParentFips()
  const insightPeerConfig: InsightPeerConfig | undefined = !props.fips.isUsa()
    ? {
        // Peers sit at this region's own level, so they read its columns, not
        // the child geography's.
        peerQuery: metricQuery(
          buildMetricIds(selfMetricConfig ?? metricConfig),
          Breakdowns.forChildrenFips(parentFips),
        ),
        peerNoun: props.fips.isCounty()
          ? `${parentFips.getDisplayName()} ${parentFips.getPluralChildFipsTypeDisplayName()}`
          : 'states',
        // responses[1] is the region-self query; peerResponses[0] is the peer
        // query. Index here (MapCard owns the query order); the pure helpers
        // do the row shaping and carry the unit tests.
        getRegionAllRate: (responses) =>
          getRegionAllRate(
            responses[1],
            metricConfig,
            demographicType,
            props.fips.getDisplayName(),
          ),
        getPeerValues: (peerResponses) =>
          getPeerValues(
            peerResponses[0],
            metricConfig,
            demographicType,
            props.fips.code,
          ),
      }
    : undefined

  let selectedRaceSuffix = ''
  if (
    CAWP_METRICS.includes(metricConfig.metricId) &&
    activeDemographicGroup !== ALL
  ) {
    selectedRaceSuffix = ` and also identifying as ${activeDemographicGroup}`
  }

  let qualifierMessage = ''
  if (isPrison) qualifierMessage = COMBINED_QUALIFIER
  if (isJail) qualifierMessage = PRIVATE_JAILS_QUALIFIER

  let qualifierItems: string[] = []
  if (isIncarceration) qualifierItems = COMBINED_INCARCERATION_STATES_LIST

  const { metricId, chartTitle } = metricConfig
  const title = generateChartTitle(
    chartTitle,
    props.fips,
    undefined,
    cityRegion ? `the ${getCityRegionLabel(cityRegion)}` : undefined,
  )

  const pluralChildFips =
    props.fips.getPluralChildFipsTypeDisplayName() ?? 'places'

  function generateMapCardSubtitle() {
    const base = generateSubtitle(
      activeDemographicGroup,
      demographicType,
      resolvedDataTypeConfig,
    )
    return (
      base +
      (isExtremesMode ? ` (only ${pluralChildFips} with rate extremes)` : '')
    )
  }

  const subtitleForFilename = generateMapCardSubtitle()
  const filename = `${title} ${subtitleForFilename ? `for ${subtitleForFilename}` : ''}`
  return (
    <CardWrapper
      downloadTitle={filename}
      queries={queries}
      loadGeographies={true}
      minHeight={preloadHeight}
      scrollToHash={HASH_ID}
      reportTitle={props.reportTitle}
      expanded={isExtremesMode}
      isCompareCard={props.isCompareCard}
      className={props.className}
      fips={props.fips}
      dataTypeConfig={props.dataTypeConfig}
      demographicType={props.demographicType}
      activeDemographicGroup={activeDemographicGroup}
      insightPeerConfig={insightPeerConfig}
    >
      {(queryResponses, metadata, geoData, overrideCardHasData) => {
        // contains rows for sub-geos (if viewing US, this data will be STATE level)
        const childGeoQueryResponse: MetricQueryResponse = queryResponses[0]
        // contains data rows current level (if viewing US, this data will be US level)
        const parentGeoQueryResponse = queryResponses[1]
        const acsPopulationQueryResponse = queryResponses[2]
        // Fall back to the parent geography only when no child has anything to draw.
        // A suppressed child still counts: its shape renders grey instead of the
        // map collapsing to one parent outline. A legitimate rate of 0 is falsy, so
        // absence is tested explicitly or an all-zero map would also fall back.
        const parentHasRate = parentGeoQueryResponse.data.some(
          (row) => row[metricConfig.metricId] != null,
        )
        const hasSelfButNotChildGeoData =
          !childGeoQueryResponse.data.some((row) =>
            hasRateOrSuppression(row, metricConfig),
          ) && parentHasRate

        // No child has a rate even though the parent does: the child map can only show
        // grey (suppressed) shapes, so anything that needs rates, such as the group
        // list and small multiples, reads the parent geography instead.
        const noChildRates =
          !childGeoQueryResponse.data.some(
            (row) => row[metricConfig.metricId] != null,
          ) && parentHasRate

        const parentRateForGroup = parentGeoQueryResponse.data.find(
          (row) => row[demographicType] === activeDemographicGroup,
        )?.[metricConfig.metricId]

        const subtitle = generateMapCardSubtitle()
        const mapQueryResponse = hasSelfButNotChildGeoData
          ? parentGeoQueryResponse
          : childGeoQueryResponse

        const allMissingDataIsSuppressed = allMissingValuesAreSuppressed(
          mapQueryResponse.data,
          metricConfig,
        )

        const canShowCityRegion =
          regionsInState.length > 0 && !hasSelfButNotChildGeoData

        const totalPopulationPhrase = cityRegion
          ? getTotalACSPopulationPhrase(
              [
                {
                  population: sumRegionPopulation(
                    regionPopulationQueryIndex === undefined
                      ? []
                      : queryResponses[regionPopulationQueryIndex].data,
                    cityRegion,
                    POPULATION,
                  ),
                },
              ],
              `the ${cityRegion.name}`,
            )
          : getTotalACSPopulationPhrase(acsPopulationQueryResponse.data)

        let subPopSourceLabel =
          Object.values(dataSourceMetadataMap).find((metadata) =>
            metadata.dataset_ids.includes(
              parentGeoQueryResponse.consumedDatasetIds[0] as DatasetId,
            ),
          )?.data_source_acronym ?? ''

        // US Congress denominators come from @unitestedstates not CAWP
        if (props.dataTypeConfig.dataTypeId === 'women_in_us_congress') {
          subPopSourceLabel = '@unitedstates'
        }

        const sviQueryResponse: MetricQueryResponse | null =
          sviQueryIndex === undefined ? null : queryResponses[sviQueryIndex]
        const maternalContextByFips = getMaternalContextByFips(
          maternalContextQueryIndex === undefined
            ? []
            : queryResponses[maternalContextQueryIndex].data,
        )
        const sortArgs = getSortArgs(demographicType)

        const ratesQueryResponse = noChildRates
          ? parentGeoQueryResponse
          : mapQueryResponse

        const fieldValues = ratesQueryResponse.getFieldValues(
          /* fieldName: DemographicType */ demographicType,
          /* relevantMetric: MetricId */ metricConfig.metricId,
        )

        // a group whose every geography is suppressed still draws a grey map, so it
        // stays selectable alongside the groups that have rates
        const suppressedOnlyGroups = ratesQueryResponse.data
          .filter(
            (row) =>
              row[metricConfig.metricId] == null &&
              hasRateOrSuppression(row, metricConfig),
          )
          .map((row) => row[demographicType] as DemographicGroup)
        const selectableGroups = [
          ...new Set([...fieldValues.withData, ...suppressedOnlyGroups]),
        ]
        const demographicGroups: DemographicGroup[] =
          selectableGroups.sort.apply(selectableGroups, sortArgs)

        // Rows with no rate are kept: the map still needs to draw those geographies
        // grey and tell the user on hover whether the value is suppressed or simply
        // absent. Consumers that need a number filter it out themselves.
        let dataForActiveDemographicGroup = mapQueryResponse.data.filter(
          (row: HetRow) => row[demographicType] === activeDemographicGroup,
        )

        let dataForMultimaps = ratesQueryResponse.data
        let subPopulationPhrase = getSubPopulationPhrase(
          parentGeoQueryResponse.data,
          subPopSourceLabel,
          demographicType,
          selfResolvedDataTypeConfig,
        )

        if (cityRegion) {
          const isInRegion = (row: HetRow) =>
            cityRegion.countyFips.includes(row.fips)
          dataForActiveDemographicGroup =
            dataForActiveDemographicGroup.filter(isInRegion)
          dataForMultimaps = dataForMultimaps.filter(isInRegion)

          // The region's measured population is the sum of its counties' own
          // denominators, so it is read with the county-resolved config. Sources
          // that publish no county denominator (e.g. CDC MIOVD) get no line;
          // the ACS total above already says how many people live there.
          const popId = metricConfig.rateDenominatorMetric?.metricId
          const regionSubPopulation = popId
            ? sumRegionPopulation(
                dataForMultimaps.filter((row) => row[demographicType] === ALL),
                cityRegion,
                popId,
              )
            : null
          const regionSourceLabel =
            Object.values(dataSourceMetadataMap).find((metadata) =>
              metadata.dataset_ids.includes(
                ratesQueryResponse.consumedDatasetIds[0] as DatasetId,
              ),
            )?.data_source_acronym ?? ''
          subPopulationPhrase =
            popId && regionSubPopulation != null
              ? getSubPopulationPhrase(
                  [{ [demographicType]: ALL, [popId]: regionSubPopulation }],
                  regionSourceLabel,
                  demographicType,
                  resolvedDataTypeConfig,
                )
              : ''
        }

        const dataForSvi: HetRow[] =
          sviQueryResponse
            ?.getValidRowsForField(SVI)
            ?.filter((row) =>
              dataForActiveDemographicGroup.find(
                ({ fips }) => row.fips === fips,
              ),
            ) || []

        if (!props.fips.isUsa()) {
          dataForActiveDemographicGroup = dataForActiveDemographicGroup.map(
            (row) => {
              const thisCountySviRow = dataForSvi.find(
                (sviRow) => sviRow.fips === row.fips,
              )
              return {
                ...row,
                rating: findVerboseRating(thisCountySviRow?.svi),
              }
            },
          )
        }

        if (maternalContextByFips.size > 0) {
          dataForActiveDemographicGroup = dataForActiveDemographicGroup.map(
            (row) => ({ ...row, ...maternalContextByFips.get(row.fips) }),
          )
        }

        const ratedRows = dataForActiveDemographicGroup.filter(
          (row: HetRow) => row[metricConfig.metricId] != null,
        )

        const { highestValues, lowestValues } = getExtremeValues(
          dataForActiveDemographicGroup,
          metricConfig.metricId,
          SIZE_OF_HIGHEST_LOWEST_GEOS_RATES_LIST,
        )

        // Create and populate a map of demographicType display name to options
        const filterOptions: Record<
          DemographicTypeDisplayName,
          DemographicGroup[]
        > = {
          [DEMOGRAPHIC_DISPLAY_TYPES[demographicType]]: demographicGroups,
        }

        const hideGroupDropdown =
          Object.values(filterOptions).toString() === ALL

        const dropdownValue = filterOptions[
          DEMOGRAPHIC_DISPLAY_TYPES[demographicType]
        ].includes(activeDemographicGroup)
          ? activeDemographicGroup
          : ALL

        function handleMapGroupClick(_: any, newGroup: DemographicGroup) {
          const groupCode = getGroupParamFromDemographicGroup(newGroup)
          setLocationAtom((prev) => {
            const next = new URLSearchParams(prev.searchParams)
            next.set(MAP_GROUP_PARAM, groupCode)
            return { ...prev, searchParams: next }
          })
        }

        // extremes mode deliberately narrows to the top and bottom geographies,
        // so rows without a rate drop out of that view
        const displayData =
          isExtremesMode && ratedRows.length > 1
            ? highestValues.concat(lowestValues)
            : dataForActiveDemographicGroup

        const isPhrmaAdherence =
          PHRMA_METRICS.includes(metricId) && metricConfig.type === 'pct_rate'
        const isSummaryLegend =
          (hasSelfButNotChildGeoData || props.fips.isCounty()) &&
          !isPhrmaAdherence

        const mapConfig = props.dataTypeConfig.mapConfig

        // a map whose every geography is suppressed still draws them all grey
        const hasMapData =
          dataForActiveDemographicGroup.some((row) =>
            hasRateOrSuppression(row, metricConfig),
          ) && !!metricConfig
        overrideCardHasData?.(hasMapData)

        if (!hasMapData)
          return (
            <>
              <div className='w-full'>
                <ChartTitle
                  id={getChartTitleId(HASH_ID, props.isCompareCard)}
                  title={'Rate map unavailable: ' + title}
                  subtitle={subtitle}
                />
              </div>
              <MissingDataAlert
                dataName={title}
                demographicTypeString={
                  DEMOGRAPHIC_DISPLAY_TYPES[demographicType]
                }
                isMapCard={true}
                fips={props.fips}
                dueToSuppression={allMissingDataIsSuppressed}
              />
            </>
          )

        const highestLowestGroupsByFips = getHighestLowestGroupsByFips(
          props.dataTypeConfig,
          mapQueryResponse.data,
          props.demographicType,
          metricId,
        )

        const percentRateTooHigh =
          metricConfig.type === 'pct_rate' &&
          mapQueryResponse.data.some((row) => row[metricConfig.metricId] > 100)

        const fieldRange = useMemo(() => {
          return ratesQueryResponse.getFieldRange(metricConfig.metricId)
        }, [ratesQueryResponse.data, metricConfig.metricId])

        const colorScale = useMemo(() => {
          return createColorScale({
            data: displayData,
            metricId: metricConfig.metricId,
            colorScheme: mapConfig.scheme,
            isUnknown: false,
            fips: props.fips,
            reverse: !mapConfig.higherIsBetter,
            isPhrmaAdherence,
            mapConfig,
          })
        }, [
          displayData,
          metricConfig.metricId,
          mapConfig.scheme,
          props.fips,
          mapConfig.higherIsBetter,
          isPhrmaAdherence,
          mapConfig,
        ])

        return (
          <>
            <MultiMapDialog
              dataTypeConfig={props.dataTypeConfig}
              demographicType={demographicType}
              demographicGroups={demographicGroups}
              demographicGroupsNoData={fieldValues.noData}
              countColsMap={countColsMap}
              data={dataForMultimaps}
              fieldRange={fieldRange}
              fips={props.fips}
              geoData={geoData}
              handleClose={() => {
                setMultimapOpen(false)
              }}
              handleMapGroupClick={handleMapGroupClick}
              hasSelfButNotChildGeoData={noChildRates}
              metadata={metadata}
              metricConfig={metricConfig}
              open={Boolean(multimapOpen)} // Use local state for multimapOpen
              queries={queries}
              queryResponses={queryResponses}
              totalPopulationPhrase={totalPopulationPhrase}
              subPopulationPhrase={subPopulationPhrase}
              updateFipsCallback={props.updateFipsCallback}
              useSmallSampleMessage={
                !mapQueryResponse.dataIsMissing() &&
                (props.dataTypeConfig.surveyCollectedData ?? false)
              }
              pageIsSmall={!isMd}
              reportTitle={props.reportTitle}
              subtitle={subtitle}
              scrollToHash={HASH_ID}
              isPhrmaAdherence={isPhrmaAdherence}
              cityRegion={cityRegion}
              exitCityRegion={() => setCityRegion()}
            />

            {!mapQueryResponse.dataIsMissing() && !hideGroupDropdown && (
              <div className='hide-on-screenshot remove-height-on-screenshot pt-0 pb-1 text-left'>
                <DemographicGroupMenu
                  idSuffix={`-${props.fips.code}-${props.dataTypeConfig.dataTypeId}`}
                  demographicType={demographicType}
                  dataTypeId={props.dataTypeConfig.dataTypeId}
                  setMultimapOpen={setMultimapOpen}
                  value={dropdownValue}
                  options={filterOptions}
                  onOptionUpdate={handleMapGroupClick}
                />
                <HetDivider />

                <HetLinkButton
                  onClick={() => {
                    setMultimapOpen(true)
                  }}
                  className='flex items-start'
                  ariaLabel={`View small multiples: launch multiple maps view with side-by-side maps of each ${prettyDemoType} group`}
                >
                  <GridView className='mt-0.5 shrink-0' />
                  <span className='text-alt-green px-1 text-left'>
                    View small multiples
                  </span>
                </HetLinkButton>
              </div>
            )}

            <div className='pt-0'>
              <div className='flex flex-wrap'>
                <div className='w-full'>
                  <ChartTitle
                    id={getChartTitleId(HASH_ID, props.isCompareCard)}
                    title={title}
                    subtitle={subtitle}
                    filterButton={
                      isExtremesMode ? (
                        <HetLinkButton
                          buttonClassName='py-0 mx-0'
                          onClick={() => setIsExtremesMode(false)}
                        >
                          Reset to show all {pluralChildFips}
                        </HetLinkButton>
                      ) : null
                    }
                  />

                  {canShowCityRegion && !isExtremesMode && (
                    <div className='flex flex-wrap justify-center'>
                      {cityRegion ? (
                        <HetLinkButton
                          onClick={() => setCityRegion()}
                          className='flex items-center'
                        >
                          <span className='text-alt-green mt-1 px-1'>
                            Return to all counties
                          </span>
                        </HetLinkButton>
                      ) : (
                        regionsInState.map((region) => (
                          <HetLinkButton
                            key={region.id}
                            onClick={() => setCityRegion(region.id)}
                            className='flex items-center'
                          >
                            <span className='text-alt-green mt-1 px-1'>
                              Highlight {getCityRegionLabel(region)}
                            </span>
                          </HetLinkButton>
                        ))
                      )}
                    </div>
                  )}
                </div>

                <div className={mapIsWide ? 'sm:w-8/12 md:w-9/12' : 'w-full'}>
                  <div
                    className='w-full'
                    style={{ minHeight: preloadHeight * 0.3 }}
                  >
                    <ChoroplethMap
                      demographicType={demographicType}
                      highestLowestGroupsByFips={highestLowestGroupsByFips}
                      activeDemographicGroup={activeDemographicGroup}
                      countColsMap={countColsMap}
                      data={displayData}
                      filename={filename}
                      fips={props.fips}
                      geoData={geoData}
                      hideLegend={true}
                      hideMissingDataTooltip={isExtremesMode}
                      legendData={dataForActiveDemographicGroup}
                      legendTitle={metricConfig.shortLabel.toLowerCase()}
                      isExtremesMode={isExtremesMode}
                      metricConfig={metricConfig}
                      showCounties={
                        !props.fips.isUsa() && !hasSelfButNotChildGeoData
                      }
                      signalListeners={signalListeners}
                      mapConfig={mapConfig}
                      isPhrmaAdherence={isPhrmaAdherence}
                      cityRegion={cityRegion}
                      isSummaryLegend={isSummaryLegend}
                      updateFipsCallback={props.updateFipsCallback}
                      colorScale={colorScale}
                    />
                  </div>
                </div>

                <div className={mapIsWide ? 'sm:w-4/12 md:w-3/12' : 'w-full'}>
                  <RateMapLegend
                    colorScale={colorScale}
                    dataTypeConfig={props.dataTypeConfig}
                    metricConfig={metricConfig}
                    legendTitle={metricConfig.shortLabel}
                    data={displayData}
                    description={'Legend for rate map'}
                    fipsTypeDisplayName={fipsTypeDisplayName}
                    mapConfig={mapConfig}
                    isSummaryLegend={isSummaryLegend}
                    isExtremesMode={isExtremesMode}
                    isPhrmaAdherence={isPhrmaAdherence}
                    fips={props.fips}
                    isCompareMode={isCompareMode}
                  />
                </div>

                {/* keyed on the selected group: its counties can lack rates even
                    when other groups' counties have them */}
                {ratedRows.length === 0 &&
                  !hasSelfButNotChildGeoData &&
                  parentRateForGroup != null && (
                    <p className='text-small mt-2 mb-0 w-full px-4 text-left'>
                      No {pluralChildFips} in {props.fips.getDisplayName()} have
                      a reported rate. {props.fips.getDisplayName()} overall:{' '}
                      {formatFieldValue(metricConfig.type, parentRateForGroup)}
                      {metricConfig.type === 'per100k' && (
                        <HetUnitLabel> per 100k</HetUnitLabel>
                      )}
                    </p>
                  )}

                <div>
                  <GeoContext
                    fips={props.fips}
                    updateFipsCallback={props.updateFipsCallback}
                    dataTypeConfig={props.dataTypeConfig}
                    totalPopulationPhrase={totalPopulationPhrase}
                    subPopulationPhrase={subPopulationPhrase}
                    sviQueryResponse={sviQueryResponse}
                    cityRegion={cityRegion}
                  />
                  {props.dataTypeConfig.dataTypeId === 'women_in_us_congress' &&
                    props.fips.isCounty() && (
                      <CAWPCountyMultiDistrictAlert
                        queryResponse={mapQueryResponse}
                        demographicType={demographicType}
                      />
                    )}
                </div>
              </div>
              <div
                id={
                  props.isCompareCard
                    ? EXTREMES_2_PARAM_KEY
                    : EXTREMES_1_PARAM_KEY
                }
              >
                {/* extremes rank rates, so geographies without one don't count */}
                {!mapQueryResponse.dataIsMissing() &&
                  ratedRows.length > 1 &&
                  !cityRegion && (
                    <ExtremesListBox
                      dataTypeConfig={props.dataTypeConfig}
                      selectedRaceSuffix={selectedRaceSuffix}
                      metricConfig={metricConfig}
                      isOpen={isExtremesMode}
                      setIsOpen={setIsExtremesMode}
                      highestValues={highestValues}
                      lowestValues={lowestValues}
                      parentGeoQueryResponse={parentGeoQueryResponse}
                      fips={props.fips}
                      qualifierItems={qualifierItems}
                      qualifierMessage={qualifierMessage}
                      demographicType={demographicType}
                      activeDemographicGroup={activeDemographicGroup}
                    />
                  )}

                {percentRateTooHigh && (
                  <HetNotice
                    title='Percentages Over 100%'
                    kind='data-integrity'
                  >
                    <>
                      In some locations, the <HetTerm>percent rates</HetTerm>{' '}
                      exceed 100%, which can be confusing and may indicate
                      inconsistency in the source data.
                    </>
                    {metricId === 'vaccinated_pct_rate' && (
                      <>
                        {' '}
                        In the case of <HetTerm>COVID-19 vaccinations</HetTerm>,
                        the number of first-dose vaccines administered in a
                        location could have been higher than the population of
                        that location if individuals came from other locations
                        to receive the vaccine, and also if individuals chose to
                        receive more than a single "first-dose" vaccine.
                      </>
                    )}
                  </HetNotice>
                )}
              </div>
            </div>
          </>
        )
      }}
    </CardWrapper>
  )
}
