import { Link } from 'react-router'
import { datasourceMetadataAcs } from '../../../data/config/DatasetMetadataAcs'
import { datasourceMetadataAhr } from '../../../data/config/DatasetMetadataAhr'
import { datasourceMetadataChr } from '../../../data/config/DatasetMetadataChr'
import { dataSourceMetadataMap } from '../../../data/config/MetadataMap'
import { METRIC_CONFIG } from '../../../data/config/MetricConfig'
import { SDOH_CATEGORY_DROPDOWNIDS as ALL_SDOH_DROPDOWNIDS } from '../../../data/config/MetricConfigSDOH'
import { flag } from '../../../featureFlags'
import HetNotice from '../../../styles/HetComponents/HetNotice'
import HetTerm from '../../../styles/HetComponents/HetTerm'
import HetTopicDemographics from '../../../styles/HetComponents/HetTopicDemographics'
import { urlMap } from '../../../utils/externalUrls'
import {
  AGE_ADJUSTMENT_LINK,
  DATA_CATALOG_PAGE_LINK,
} from '../../../utils/internalRoutes'
import { DATA_SOURCE_PRE_FILTERS } from '../../../utils/urlutils'
import AhrMetrics from '../methodologyComponents/AhrMetrics'
import KeyTermsTopicsAccordion from '../methodologyComponents/KeyTermsTopicsAccordion'
import NoteBrfss from '../methodologyComponents/NoteBrfss'
import Resources from '../methodologyComponents/Resources'
import StripedTable from '../methodologyComponents/StripedTable'
import { PDOH_RESOURCES } from '../methodologyContent/ResourcesData'
import { buildTopicsString } from './linkUtils'

const ACS_CONDITION_EARLIEST_YEAR = '2012'
// Reflects the vintage actually served today, not merge_utils.ACS_CURRENT_YEAR.
// Bump this only once dagAcsCondition.yml/dagAcsPopulation.yml have run successfully
// against real 2024 data (blocked on Census requiring an API key — see #5138).
const ACS_CONDITION_CURRENT_YEAR = '2022'
const ACS_CONDITION_CURRENT_YEAR_RANGE_START = '2018'

// Transportation is previewable before launch; delete the flag checks to launch
const SHOW_TRANSPORTATION = flag('VITE_SHOW_TRANSPORTATION')

const SDOH_CATEGORY_DROPDOWNIDS = ALL_SDOH_DROPDOWNIDS.filter(
  (id) => id !== 'transportation' || SHOW_TRANSPORTATION,
)

const sdohDataSources = [
  dataSourceMetadataMap.acs,
  dataSourceMetadataMap.ahr,
  dataSourceMetadataMap.chr,
  ...(SHOW_TRANSPORTATION
    ? [dataSourceMetadataMap.cdc_places, dataSourceMetadataMap.cdc_cdi]
    : []),
  dataSourceMetadataMap.geo_context,
]

const datatypeConfigs = SDOH_CATEGORY_DROPDOWNIDS.flatMap((dropdownId) => {
  return METRIC_CONFIG[dropdownId]
})

export const sdohTopicsString = buildTopicsString(SDOH_CATEGORY_DROPDOWNIDS)

function SdohLink() {
  return (
    <section id='sdoh'>
      <article>
        <title>Social Determinants of Health - Health Equity Tracker</title>

        <StripedTable
          id='categories-table'
          applyThickBorder={false}
          columns={[
            { header: 'Category', accessor: 'category' },
            { header: 'Topics', accessor: 'topic' },
          ]}
          rows={[
            {
              category: 'Social Determinants of Health',
              topic: sdohTopicsString,
            },
          ]}
        />
        <h2 className='text-title mt-12 font-medium' id='sdoh-data-sourcing'>
          Data Sourcing
        </h2>
        <p>
          Our tracker's data on some social determinants of health including{' '}
          <HetTerm>preventable hospitalizations</HetTerm> are sourced from{' '}
          <a href={urlMap.ahr}>America’s Health Rankings (AHR)</a> and{' '}
          <a href={urlMap.chr}>County Health Rankings (CHR)</a>, both of which
          primarily rely on the{' '}
          <a href={urlMap.cdcBrfss}>
            Behavioral Risk Factor Surveillance System (BRFSS)
          </a>{' '}
          survey run by the CDC, augmented by{' '}
          <a href={urlMap.cdcWonder}>CDC WONDER</a> and the{' '}
          <a href={urlMap.censusVoting}>U.S. Census</a>.
        </p>
        <NoteBrfss />
        <AhrMetrics category='social-determinants' />

        <h3
          className='text-title mt-12 font-medium'
          id='sdoh-acs-data-sourcing'
        >
          Poverty, Uninsurance, and Unemployment: American Community Survey
        </h3>
        <p>
          Data on <HetTerm>poverty</HetTerm>,{' '}
          <HetTerm>uninsured people</HetTerm>, and{' '}
          <HetTerm>unemployment</HetTerm> comes directly from the{' '}
          <a href={urlMap.acs5}>
            American Community Survey (ACS) 5-year estimates
          </a>
          , a continuous survey conducted by the U.S. Census Bureau and
          collected annually, then pooled into 5-year rolling estimates to
          provide reliable data at the national, state, and county levels. For
          example, the {ACS_CONDITION_CURRENT_YEAR} release covers data pooled
          from {ACS_CONDITION_CURRENT_YEAR_RANGE_START}–
          {ACS_CONDITION_CURRENT_YEAR}, not calendar year{' '}
          {ACS_CONDITION_CURRENT_YEAR} alone.
        </p>
        <p>
          <strong>Poverty</strong> is measured using ACS table series B17001
          (Poverty Status in the Past 12 Months by Sex by Age), which identifies
          individuals whose income in the past 12 months was below the federal
          poverty level. Race-stratified counts are drawn from race-specific
          variants of this table (e.g., B17001A for White alone, B17001B for
          Black or African American alone).
        </p>
        <p>
          <strong>Health insurance coverage</strong> is measured using ACS table
          series B27001 (Health Insurance Coverage Status by Sex by Age) for the
          overall, sex-, and age-stratified breakdowns, and C27001A–I (Health
          Insurance Coverage Status by Age, by race) for race-stratified counts
          (e.g., C27001A for White alone, C27001B for Black or African American
          alone). Both series identify individuals without any comprehensive
          health insurance plan. The ACS definition excludes plans that cover
          only specific conditions (e.g., cancer policies, long-term care) and
          does not count dental, vision, life, or disability insurance as
          comprehensive coverage.
        </p>
        <p>
          <strong>Unemployment</strong> is measured using ACS table series
          B23001 (Sex by Age by Employment Status for the Population 16 Years
          and Over) for the overall, sex-, and age-stratified breakdowns, and
          C23002A–I (the race-iterated equivalent) for race-stratified counts
          (e.g., C23002A for White alone, C23002B for Black or African American
          alone). Following the Census Bureau's definition, the denominator is
          the civilian labor force, the sum of employed and unemployed people
          ages 16 and over; members of the Armed Forces and people not in the
          labor force are excluded from both the numerator and the denominator.
          Because the race-iterated C23002 tables collapse age into a single
          16-and-over band while B23001 reports finer age brackets, the
          age-stratified view groups those brackets into standard working-age
          ranges (16–24, 25–34, 35–44, 45–54, 55–64, and 65+).
        </p>
        <p>
          For each of these tables, rates are calculated using the table's own
          population universe as the denominator, the sum of everyone with and
          without the condition in that specific table, rather than the ACS's
          general population totals. This is why the tracker exposes{' '}
          <HetTerm>poverty_pop_estimated_total</HetTerm>,{' '}
          <HetTerm>uninsured_pop_estimated_total</HetTerm>, and{' '}
          <HetTerm>unemployment_pop_estimated_total</HetTerm> as separate
          denominators from overall population figures.
        </p>
        <p>
          The tracker uses ACS 5-year estimates from{' '}
          {ACS_CONDITION_EARLIEST_YEAR} through {ACS_CONDITION_CURRENT_YEAR},
          covering national, state, and county geographies broken down by
          race/ethnicity, age, and sex.
        </p>

        {SHOW_TRANSPORTATION && <TransportationMethodology />}

        <h3
          className='text-title mt-12 font-medium'
          id='demographic-stratification'
        >
          Demographic Stratification
        </h3>
        <HetTopicDemographics
          topicIds={[...SDOH_CATEGORY_DROPDOWNIDS]}
          datasourceMetadata={{
            ...datasourceMetadataChr,
            ...datasourceMetadataAhr,
            ...datasourceMetadataAcs,
          }}
        />

        <h3 className='text-title mt-12 font-medium' id='sdoh-data-sources'>
          Data Sources
        </h3>
        <StripedTable
          applyThickBorder={false}
          columns={[
            { header: 'Source', accessor: 'source' },
            { header: 'Update Frequency', accessor: 'updates' },
          ]}
          rows={sdohDataSources.map((source) => ({
            source: (
              <a
                key={source.data_source_name}
                href={`${DATA_CATALOG_PAGE_LINK}?${DATA_SOURCE_PRE_FILTERS}=${source.id}`}
              >
                {source.data_source_name}
              </a>
            ),
            updates: source.update_frequency,
          }))}
        />

        <KeyTermsTopicsAccordion
          hashId='sdoh-key-terms'
          datatypeConfigs={datatypeConfigs}
        />

        <Resources id='sdoh-resources' resourceGroups={[PDOH_RESOURCES]} />
      </article>
    </section>
  )
}

// Update these when the CDC PLACES and CDC CDI transportation CSVs are refreshed
// (python/datasources/cdc_places.py, cdc_cdi.py): the copy below is not derived from the data
const TRANSPORTATION_SKIPPED_2023_STATES = [
  'Florida',
  'Kentucky',
  'Tennessee',
  'Texas',
  'Vermont',
  'Washington',
  'Wyoming',
]
const TRANSPORTATION_NEVER_FIELDED = [
  'Colorado',
  'Oregon',
  'Pennsylvania',
  'South Dakota',
  'Guam',
]
const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
]
const PLACES_STATES_PER_RELEASE = 39
const listFormat = new Intl.ListFormat('en', {
  style: 'long',
  type: 'conjunction',
})

function TransportationMethodology() {
  return (
    <>
      <h3
        className='text-title mt-12 font-medium'
        id='sdoh-transportation-data-sourcing'
      >
        Transportation: CDC PLACES and CDC Chronic Disease Indicators
      </h3>
      <p>
        <strong>Lack of reliable transportation</strong> is the percentage of
        adults who answered yes to this question in the{' '}
        <a href={urlMap.cdcBrfss}>
          Behavioral Risk Factor Surveillance System (BRFSS)
        </a>
        : "In the past 12 months, has lack of reliable transportation kept you
        from medical appointments, meetings, work, or from getting things needed
        for daily living?" The question measures whether people can get where
        they need to go. It does not ask whether they own a car, so a person who
        gets around reliably by transit, walking, or rides from others is not
        counted as lacking transportation.
      </p>
      <p>
        The question is part of the BRFSS Social Determinants and Health Equity
        module, which states began fielding in 2022. There is no earlier data.
        The module is optional, and states rotate it: some asked it in 2022 but
        not 2023, and others the reverse. To show as many states as possible,
        the current view uses each state's most recent year.{' '}
        {listFormat.format(TRANSPORTATION_SKIPPED_2023_STATES)} skipped the
        module in 2023, so their current values, for both the state and its
        counties, are from 2022, as are the U.S. Virgin Islands' (which has no
        county data); every other place's are from 2023. The sources listed
        under each chart give the year of the data shown.{' '}
        {listFormat.format(TRANSPORTATION_NEVER_FIELDED)} did not field the
        module in either year and show as "No data."
      </p>
      <p>
        Because of this, a map can show 2022 values for some states next to 2023
        values for others. The two years were measured the same way, but a
        difference between a 2022 state and a 2023 state can partly reflect the
        year.
      </p>
      <h4 className='mt-8 font-medium'>State and national data</h4>
      <p>
        State and national rates, by race and ethnicity, sex, and age, come from
        the{' '}
        <a href={urlMap.cdcCdi}>CDC U.S. Chronic Disease Indicators (CDI)</a>,
        which publishes BRFSS estimates for each state and the nation. The
        tracker shows crude prevalence, the share of adults in each group who
        answered yes, without adjusting for age. The over-time view shows every
        year a state has.
      </p>
      <p>
        The national rate is CDI's estimate for the United States. Because the
        module is optional, it reflects only the states that asked the question
        that year, so it does not cover every adult in the country. The
        participating states differ between 2022 and 2023, so part of a change
        in the national over-time view can come from which states took part
        rather than from a change in access to transportation.
      </p>
      <p>
        CDI suppresses an estimate when fewer than 50 people in a group answered
        the question or when the estimate's relative standard error is above
        30%. The tracker shows these as "Suppressed," which is distinct from "No
        data." The tracker uses CDI's rule in place of a respondent-count
        threshold of its own: CDI publishes each estimate with its suppression
        flag but not the number of respondents behind it, and its rule also
        removes estimates too imprecise to show, however many people answered.
        Smaller groups, including Asian, American Indian and Alaska Native, and
        Native Hawaiian and Pacific Islander adults, and adults of Two or more
        races, are suppressed in many states. When CDI reports an estimate of
        exactly 0.0% because no respondents in a group answered yes, the tracker
        shows 0%.
      </p>
      <h4 className='mt-8 font-medium'>Age-adjusted ratios</h4>
      <p>
        Older and younger adults report lacking reliable transportation at
        different rates, and racial and ethnic groups have different age
        distributions. To compare groups without that difference in age mix, the
        tracker divides each group's age-adjusted prevalence, as published by
        CDI, by the age-adjusted prevalence for White (non-Hispanic) adults in
        the same place. A ratio of 2.0 means the group's age-adjusted rate is
        twice the White (non-Hispanic) rate. CDI age-adjusts to the 2000 U.S.
        standard population, which differs from the method the tracker uses for
        topics where it calculates age adjustment itself (see our{' '}
        <Link to={AGE_ADJUSTMENT_LINK}>age-adjustment methodology</Link>). No
        ratio is shown for a group whose crude rate is suppressed.
      </p>
      <h4 className='mt-8 font-medium'>Shares by sex and age</h4>
      <p>
        CDI publishes percentages, not counts. To show each group's share of the
        adults lacking reliable transportation, the tracker estimates a count
        for each group: the group's rate multiplied by its adult population from
        the American Community Survey (ACS). Each group's share is its estimated
        count divided by the sum of all groups' estimated counts, and it is
        compared with the group's share of the adult population. Age groups use
        the ACS population for the same year as the data. Sex groups use the
        most recent ACS adult population, because ACS does not publish adult
        populations by sex for each year. These are estimates, not reported
        counts. BRFSS surveys adults outside institutions, while the ACS adult
        population also includes people living in institutions such as nursing
        homes and prisons.
      </p>
      <p>
        Shares are shown only where every group in the breakdown has an
        estimate. If one group's estimate is suppressed, the remaining groups'
        shares would still add up to 100% and overstate each group's part, so
        the tracker shows no shares for that place.
      </p>
      <p>
        Shares are not shown by race and ethnicity. CDI reports race groups
        other than Hispanic as non-Hispanic, but the ACS reports adult
        populations by race only for groups that include Hispanic people, except
        White. Using those populations would overstate the number of adults of
        Two or more races, and of American Indian and Alaska Native adults, by a
        large margin.
      </p>
      <h4 className='mt-8 font-medium'>County data</h4>
      <p>
        County rates come from <a href={urlMap.cdcPlaces}>CDC PLACES</a>, which
        produces model-based estimates. PLACES does not survey each county
        directly. It combines state BRFSS responses with each county's Census
        population by age, sex, race and ethnicity, and poverty level to predict
        the county's rate. County values therefore mostly reflect a county's
        demographic and income mix. They do not measure local transit service,
        road access, or other features of the county itself.
      </p>
      <p>
        PLACES only models counties in states that fielded the module. Its 2025
        release (2023 data) and 2024 release (2022 data) each cover{' '}
        {PLACES_STATES_PER_RELEASE} states and the District of Columbia, but not
        the same states. Each state's counties all come from the newest release
        that covers that state, so counties in the{' '}
        {NUMBER_WORDS[TRANSPORTATION_SKIPPED_2023_STATES.length]} states listed
        above show 2022 estimates. A state's counties never mix the two
        releases. PLACES publishes county estimates for all adults only, with no
        breakdowns by race and ethnicity, sex, or age. PLACES releases use
        different survey years and model inputs, so values from different
        releases should not be compared as a trend, and the tracker shows no
        county history.
      </p>
      <HetNotice>
        Viewing transportation alongside another topic, such as a health
        outcome, places the two side by side. A pattern shared by the two does
        not show that one causes the other. Both can reflect the same underlying
        conditions, such as poverty, in the same communities.
      </HetNotice>
    </>
  )
}

export default SdohLink
