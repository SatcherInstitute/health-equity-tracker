import {
  AIAN_API,
  NON_HISPANIC,
  UNKNOWN,
  UNKNOWN_RACE,
} from '../../data/utils/Constants'

const Y_AXIS_LABEL_HEIGHT = 20
const BAR_PADDING = 0.2
const LABEL_SWAP_CUTOFF_PERCENT = 66
const MAX_LABEL_WIDTH_BIG = 100
const MAX_LABEL_WIDTH_SMALL = 50
const NORMAL_MARGIN_HEIGHT = 20
const MARGIN = {
  top: NORMAL_MARGIN_HEIGHT,
  right: NORMAL_MARGIN_HEIGHT,
  bottom: NORMAL_MARGIN_HEIGHT + 30,
  left: NORMAL_MARGIN_HEIGHT,
}
const RATE_BAR_HEIGHT = 60
const EXTRA_SPACE_AFTER_ALL = 10
// Groups the rate bar chart's query leaves out, and the group it drops from
// the rows that come back (some sources report a rate for Unknown). The share
// image server draws the same groups through share-meta.json.
const RATE_BAR_EXCLUDED_GROUPS = [NON_HISPANIC, AIAN_API, UNKNOWN_RACE]
const RATE_BAR_DROPPED_GROUP = UNKNOWN

export {
  BAR_PADDING,
  EXTRA_SPACE_AFTER_ALL,
  LABEL_SWAP_CUTOFF_PERCENT,
  MARGIN,
  MAX_LABEL_WIDTH_BIG,
  MAX_LABEL_WIDTH_SMALL,
  NORMAL_MARGIN_HEIGHT,
  RATE_BAR_DROPPED_GROUP,
  RATE_BAR_EXCLUDED_GROUPS,
  RATE_BAR_HEIGHT as BAR_HEIGHT,
  Y_AXIS_LABEL_HEIGHT,
}
