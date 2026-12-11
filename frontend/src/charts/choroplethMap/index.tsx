import { select } from 'd3'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Topology } from 'topojson-specification'
import { CAWP_METRICS } from '../../data/config/MetricConfigPDOH'
import { PHRMA_METRICS } from '../../data/config/MetricConfigPhrma'
import { DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE } from '../../data/query/Breakdowns'
import { useIsBreakpointAndUp } from '../../utils/hooks/useIsBreakpointAndUp'
import { useResponsiveWidth } from '../../utils/hooks/useResponsiveWidth'
import { HetChartHoverTooltip } from '../HetChartHoverTooltip'
import { INVISIBLE_PRELOAD_WIDTH } from '../mapGlobals'
import { embedHighestLowestGroups, getCountyAddOn } from '../mapHelperFunctions'
import { useChartTooltip } from '../useChartTooltip'
import { HEIGHT_WIDTH_RATIO } from '../utils'
import { getMapA11ySummary } from './a11yUtils'
import { MapTooltipContent } from './MapTooltipContent'
import {
  createFeatures,
  createProjection,
  extractTerritoryPolygonFeatures,
  processPhrmaData,
} from './mapHelpers'
import { renderMap } from './renderMap'
import TerritoryCircles from './TerritoryCircles'
import type { ChoroplethMapProps, DataPoint, MapTooltipData } from './types'

const ChoroplethMap = ({
  data,
  metricConfig,
  highestLowestGroupsByFips,
  showCounties,
  fips,
  geoData,
  activeDemographicGroup,
  demographicType,
  countColsMap,
  isUnknownsMap = false,
  isMulti,
  isExtremesMode,
  mapConfig,
  signalListeners,
  filename,
  isPhrmaAdherence,
  cityRegion,
  isSummaryLegend,
  updateFipsCallback,
  colorScale,
}: ChoroplethMapProps) => {
  const isMobile = !useIsBreakpointAndUp('md')
  const [ref, width] = useResponsiveWidth()
  const svgRef = useRef<SVGSVGElement | null>(null)
  const isCoarsePointer =
    window.matchMedia?.('(pointer: coarse)').matches ?? false
  const mapInitializedRef = useRef(false)

  const {
    tooltipData: mapTooltipData,
    tooltipPos: mapTooltipPos,
    showTooltip,
    hideTooltip,
    hideTooltipDelayed,
  } = useChartTooltip<MapTooltipData>()

  // State to store the dataMap created during map rendering
  const [renderResult, setRenderResult] = useState<{
    dataMap: Map<string, any>
    mapHeight: number
  } | null>(null)

  const territoryPolygonFeatures = useMemo(
    () =>
      fips.isUsa() && geoData
        ? extractTerritoryPolygonFeatures(geoData)
        : new Map(),
    [fips, geoData],
  )

  const isCawp = CAWP_METRICS.includes(metricConfig.metricId)
  const isPhrma = PHRMA_METRICS.includes(metricConfig.metricId)

  const suppressedData = useMemo(
    () => (isPhrma ? processPhrmaData(data, countColsMap) : data),
    [data, isPhrma, countColsMap],
  )

  const dataWithHighestLowest: DataPoint[] = useMemo(
    () =>
      !isUnknownsMap && !isMulti
        ? embedHighestLowestGroups(suppressedData, highestLowestGroupsByFips)
        : suppressedData,
    [suppressedData, highestLowestGroupsByFips, isUnknownsMap, isMulti],
  )

  const a11ySummaryId = useId()
  const a11ySummary = useMemo(
    () =>
      getMapA11ySummary(
        dataWithHighestLowest,
        metricConfig,
        fips,
        isUnknownsMap,
        DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE[demographicType],
      ),
    [dataWithHighestLowest, metricConfig, fips, isUnknownsMap, demographicType],
  )

  const dimensions = useMemo(() => {
    const heightWidthRatio = HEIGHT_WIDTH_RATIO
    return {
      height: width * heightWidthRatio,
      ratio: heightWidthRatio,
    }
  }, [width])

  // scroll+wheel are handled by useChartTooltip; click-outside and touchmove are map-specific.
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (
        svgRef.current &&
        !svgRef.current.contains(target) &&
        !target?.closest('[role="tooltip"]')
      ) {
        hideTooltip()
      }
    }
    window.addEventListener('click', handleOutsideClick)
    window.addEventListener('touchmove', hideTooltip, { passive: true })
    return () => {
      window.removeEventListener('click', handleOutsideClick)
      window.removeEventListener('touchmove', hideTooltip)
    }
  }, [hideTooltip])

  const cleanup = () => {
    hideTooltip()

    // Clean up SVG
    if (svgRef.current) {
      const svg = select(svgRef.current)
      svg.selectAll('*').remove()
      svg.on('.', null)
    }

    mapInitializedRef.current = false
    setRenderResult(null)
  }

  useEffect(() => {
    if (!data?.length || !svgRef.current || !width) {
      return
    }

    const initializeMap = async () => {
      if (mapInitializedRef.current) {
        return
      }

      const features = await createFeatures(
        showCounties,
        fips.code,
        geoData,
        cityRegion?.countyFips,
      )

      const projection = createProjection(
        fips,
        width,
        dimensions.height,
        features,
      )

      const result = renderMap({
        svgRef,
        geoData: { features, projection },
        topology: geoData as Topology | undefined,
        dataWithHighestLowest,
        metricConfig,
        width,
        height: isMulti ? dimensions.height + 100 : dimensions.height,
        showTooltip,
        hideTooltip: hideTooltipDelayed,
        showCounties,
        colorScale,
        fips,
        isMobile,
        activeDemographicGroup,
        demographicType,
        isCawp,
        countColsMap,
        isUnknownsMap,
        isExtremesMode,
        mapConfig,
        signalListeners,
        isMulti,
        isSummaryLegend,
        updateFipsCallback,
      })

      setRenderResult({
        dataMap: result.dataMap,
        mapHeight: result.mapHeight,
      })

      mapInitializedRef.current = true
    }

    cleanup()
    initializeMap().catch((error) => {
      console.error('Error initializing map:', error)
    })

    return cleanup
  }, [
    data,
    geoData,
    width,
    dimensions.height,
    showCounties,
    metricConfig,
    dataWithHighestLowest,
    mapConfig,
    fips,
    isMobile,
    activeDemographicGroup,
    demographicType,
    isCawp,
    countColsMap,
    isUnknownsMap,
    signalListeners,
    isExtremesMode,
    isSummaryLegend,
  ])

  return (
    <div
      className={`mx-2 justify-center ${width === INVISIBLE_PRELOAD_WIDTH ? 'hidden' : 'block'}`}
      ref={ref}
    >
      <p id={a11ySummaryId} className='sr-only'>
        {a11ySummary}
      </p>
      <svg
        ref={svgRef}
        style={{ width: '100%' }}
        aria-label={`Map showing ${filename}`}
        aria-describedby={a11ySummaryId}
      />

      {renderResult && fips.isUsa() && (
        <TerritoryCircles
          svgRef={svgRef}
          width={width}
          mapHeight={renderResult.mapHeight}
          fips={fips}
          dataWithHighestLowest={dataWithHighestLowest}
          colorScale={colorScale}
          metricConfig={metricConfig}
          dataMap={renderResult.dataMap}
          showTooltip={showTooltip}
          hideTooltip={hideTooltipDelayed}
          geographyType={getCountyAddOn(fips, showCounties)}
          isExtremesMode={isExtremesMode}
          mapConfig={mapConfig}
          signalListeners={signalListeners}
          isMobile={isMobile}
          isMulti={isMulti}
          isPhrmaAdherence={isPhrmaAdherence}
          isSummaryLegend={isSummaryLegend}
          updateFipsCallback={updateFipsCallback}
          territoryPolygonFeatures={territoryPolygonFeatures}
        />
      )}

      <HetChartHoverTooltip
        x={mapTooltipData && mapTooltipPos ? mapTooltipPos.x : null}
        y={mapTooltipData && mapTooltipPos ? mapTooltipPos.y : null}
        interactive={isCoarsePointer}
        inModal={isMulti}
      >
        {mapTooltipData && (
          <MapTooltipContent
            data={mapTooltipData}
            onExplore={updateFipsCallback}
            isTouch={isCoarsePointer}
          />
        )}
      </HetChartHoverTooltip>
    </div>
  )
}

export default ChoroplethMap
