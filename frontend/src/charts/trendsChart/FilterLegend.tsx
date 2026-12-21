/**
 * A Filter component styled as a legend which allows user to filter data
 * @param {object[]} data array of timeseries data objects
 * @param {string[]} selectedGroups array of strings which correspond to groups that have been selected by user
 * @param {boolean} isSkinny a flag to determine whether user is viewing app below the mobile breakpoint or with resulting card column in compare mode below mobile breakpoint
 * @param {*} handleClick function that handles user button click
 * @param {*} handleMinMaxClick function that handles user click of MinMax button
 * returns jsx of a div of divs
 */

/* External Imports */

import type { DemographicType } from '../../data/query/Breakdowns'
import {
  AGE,
  ALL,
  type DemographicGroup,
  UNKNOWN_W,
} from '../../data/utils/Constants'
import { getMinMaxGroups } from '../../data/utils/DatasetTimeUtils'
import { colors } from '../../styles/tokens/colors'
import { useGroupColor } from './groupColors'
/* Constants */
import type { TrendsData } from './types'

/* Define type interface */
interface FilterLegendProps {
  data: TrendsData
  selectedGroups: string[]
  handleClick: (group: DemographicGroup | null) => void
  handleMinMaxClick: (arg: any) => void
  groupLabel: string
  isSkinny: boolean
  chartWidth: number
  demographicType: DemographicType
  legendId: string
}

/* Render component */
export function FilterLegend({
  data,
  selectedGroups,
  handleClick,
  handleMinMaxClick,
  demographicType,
  legendId,
}: FilterLegendProps) {
  const groupColor = useGroupColor()
  const isComparing = window.location.href.includes('compare')

  const groupsAreMinMax =
    JSON.stringify(selectedGroups) === JSON.stringify(getMinMaxGroups(data))

  const noGroupsAreFiltered = selectedGroups.length === 0

  // An aria-label must contain a button's visible text (WCAG 2.5.3, Label in Name)
  // so speech-input users can activate it by saying what they see.
  const minMaxButtonText = groupsAreMinMax
    ? 'Showing highest / lowest averages'
    : 'Show highest / lowest averages'

  return (
    // Legend Wrapper
    <div className='font-sans-text text-small mt-4 font-normal'>
      {/* Legend Title & Clear Button */}
      <div className='hide-on-screenshot remove-height-on-screenshot font-sans-text mb-5 flex items-center text-left font-medium'>
        <p id={legendId}>Select groups:</p>
        {/* Reset to Highest Lowest Averages */}
        <div className='border-alt-green mx-4 flex items-center justify-center rounded-sm border-none'>
          <button
            type='button'
            aria-disabled={groupsAreMinMax}
            className={`border-alt-black text-alt-black rounded-l-sm border p-4 ${
              groupsAreMinMax
                ? 'bg-methodology-green cursor-default font-bold'
                : 'bg-alt-white hover:bg-methodology-green cursor-pointer'
            }`}
            aria-label={`${minMaxButtonText}: highlight groups with lowest and highest average values over time`}
            onClick={() => {
              handleMinMaxClick(null)
            }} // clear selected groups on click
          >
            {minMaxButtonText}
          </button>

          {/* Remove Filters / Show All Button */}
          <button
            type='button'
            aria-disabled={noGroupsAreFiltered}
            className={`border-alt-black text-alt-black rounded-r-sm border p-4 ${
              noGroupsAreFiltered
                ? 'bg-methodology-green cursor-default font-bold'
                : 'bg-alt-white hover:bg-methodology-green cursor-pointer'
            }`}
            onClick={() => {
              handleClick(null)
            }} // clear selected groups on click
          >
            {noGroupsAreFiltered ? 'Showing all groups' : 'Show all groups'}
          </button>
        </div>
        {/* Options for the "Close" x-character:  ✕×⨯✖× */}
      </div>
      {/* Legend Items Wrapper */}
      <menu
        aria-labelledby={legendId}
        className={`grid auto-cols-auto grid-cols-1 sm:grid-cols-2 ${
          isComparing ? 'md:grid-cols-1 lg:grid-cols-2' : 'lg:grid-cols-3'
        } `}
      >
        {/* Map over groups and create Legend Item for each */}
        {data?.map(([group]) => {
          const groupEnabled = selectedGroups.includes(group)

          const groupLabel =
            demographicType === AGE && group !== ALL ? `Ages ${group}` : group
          const isUnknown = group === UNKNOWN_W
          const gradient = `linear-gradient(30deg, ${colors.unknownMapMost}, ${colors.unknownMapMid}, ${colors.unknownMapMost})`
          // Legend Item Filter Button
          return (
            <button
              type='button'
              key={`legendItem-${group}`}
              aria-label={`Include ${groupLabel}`}
              aria-pressed={groupEnabled}
              className='text-alt-black mr-5 mb-1.5 flex cursor-pointer items-center border-0 bg-transparent p-0 text-start transition-opacity duration-300 ease-in-out'
              onClick={() => {
                handleClick(group)
              }} // send group name to parent on click
              // If there are selected groups, and the group is not selected, fade out, otherwise full opacity
              style={{
                opacity: !selectedGroups?.length || groupEnabled ? 1 : 0.5, // failing a11y; need minimum opacity .55 ?
              }}
            >
              {/* Legend Item color swatch */}
              <div
                className='mr-1.5 h-6 w-6 shrink-0 rounded-xs border-2 border-dashed border-transparent text-start'
                aria-hidden={true}
                style={{
                  backgroundImage: isUnknown ? gradient : undefined,
                  backgroundColor: isUnknown ? undefined : groupColor(group),
                }}
              />
              {/* Legend Item Label */}
              <div>{groupLabel}</div>
            </button>
          )
        })}
      </menu>
    </div>
  )
}
