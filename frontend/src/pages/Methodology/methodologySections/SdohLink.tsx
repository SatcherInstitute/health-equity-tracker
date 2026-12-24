import { Link } from 'react-router'
import { datasourceMetadataAcs } from '../../../data/config/DatasetMetadataAcs'
import { datasourceMetadataAhr } from '../../../data/config/DatasetMetadataAhr'
import { datasourceMetadataChr } from '../../../data/config/DatasetMetadataChr'
import { dataSourceMetadataMap } from '../../../data/config/MetadataMap'
import { METRIC_CONFIG } from '../../../data/config/MetricConfig'
import { SDOH_CATEGORY_DROPDOWNIDS as ALL_SDOH_DROPDOWNIDS } from '../../../data/config/MetricConfigSDOH'
import { flag } from '../../../featureFlags'
import HetTerm from '../../../styles/HetComponents/HetTerm'
import HetTopicDemographics from '../../../styles/HetComponents/HetTopicDemographics'
import { urlMap } from '../../../utils/externalUrls'
import {
  AGE_ADJUSTMENT_LINK,
  DATA_CATALOG_PAGE_LINK,
  SDOH_LINK,
} from '../../../utils/internalRoutes'
import { DATA_SOURCE_PRE_FILTERS } from '../../../utils/urlutils'
import { pageTitle } from '../../pageMeta'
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
        <title>{pageTitle(SDOH_LINK)}</title>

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
        <p>
          Preventable hospitalization data from both AHR and CHR is counted from
          Medicare claims, which switched from ICD-9 to ICD-10 diagnosis codes
          on October 1, 2015, so the change in rates between 2015 and 2016 may
          partly reflect the new codes rather than a change in hospitalizations.
          County data starts in 2016, since earlier CHR releases used a
          different measure.
        </p>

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
        adults who answered yes in the{' '}
        <a href={urlMap.cdcBrfss}>
          Behavioral Risk Factor Surveillance System (BRFSS)
        </a>
        : "In the past 12 months, has lack of reliable transportation kept you
        from medical appointments, meetings, work, or from getting things needed
        for daily living?" It measures access, not car ownership, so someone who
        gets around reliably by transit, walking, or rides is not counted.
      </p>
      <p>
        The question is part of an optional BRFSS module that began in 2022, and
        states rotate it. The current view uses each place's most recent year:{' '}
        {listFormat.format(TRANSPORTATION_SKIPPED_2023_STATES)} and the U.S.
        Virgin Islands show 2022; every other place shows 2023, so a map can mix
        the two years. {listFormat.format(TRANSPORTATION_NEVER_FIELDED)} never
        fielded the module and show "No data."
      </p>
      <h4 className='mt-8 font-medium'>State and national data</h4>
      <p>
        State and national rates by race and ethnicity, sex, and age come from
        the{' '}
        <a href={urlMap.cdcCdi}>CDC U.S. Chronic Disease Indicators (CDI)</a> as
        crude prevalence. The national rate covers only the states that fielded
        the module that year, so part of any change over time reflects which
        states took part.
      </p>
      <p>
        CDI suppresses an estimate when fewer than 50 people answered or its
        relative standard error is above 30%; the tracker shows these as
        "Suppressed," distinct from "No data." Asian, American Indian and Alaska
        Native, Native Hawaiian and Pacific Islander, and multiracial adults are
        suppressed in many states. A CDI estimate of 0.0% shows as 0%.
      </p>
      <p>
        <strong>Age-adjusted ratios</strong> divide each race group's
        age-adjusted prevalence, as published by CDI, by the White
        (non-Hispanic) value in the same place, so groups with different age
        mixes can be compared. CDI adjusts to the 2000 U.S. standard population,
        unlike the tracker's own{' '}
        <Link to={AGE_ADJUSTMENT_LINK}>age-adjustment method</Link>. No ratio is
        shown beside a suppressed rate.
      </p>
      <p>
        <strong>Shares by sex and age</strong> use estimated counts: each
        group's rate times its adult population from the American Community
        Survey (ACS), for the data's year for age and the most recent year for
        sex. BRFSS excludes people living in institutions such as nursing homes
        and prisons, while ACS includes them. National shares apply the rate
        from participating states to all U.S. adults. Shares appear only where
        every group has an estimate, since dropping a suppressed group would
        inflate the others. There are no shares by race and ethnicity: ACS adult
        populations by race include Hispanic people for every group but White,
        which would overstate the non-Hispanic groups CDI reports.
      </p>
      <h4 className='mt-8 font-medium'>County data</h4>
      <p>
        County rates are model-based estimates from{' '}
        <a href={urlMap.cdcPlaces}>CDC PLACES</a>, which predicts each county's
        rate from state BRFSS responses and the county's age, sex, race and
        ethnicity, and poverty mix. They mostly reflect who lives in a county,
        not its transit or roads. Each PLACES release covers{' '}
        {PLACES_STATES_PER_RELEASE} states and the District of Columbia; a
        state's counties all come from the newest release covering it, so
        counties in the states listed above show 2022. PLACES has no breakdowns
        by race and ethnicity, sex, or age, and its releases use different
        inputs, so the tracker shows no county history.
      </p>
    </>
  )
}

export default SdohLink
