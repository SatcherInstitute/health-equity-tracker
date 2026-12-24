import { datasourceMetadataAhr } from '../../../data/config/DatasetMetadataAhr'
import { datasourceMetadataBjs } from '../../../data/config/DatasetMetadataBjs'
import { datasourceMetadataChr } from '../../../data/config/DatasetMetadataChr'
import { datasourceMetadataVera } from '../../../data/config/DatasetMetadataVera'
import { dataSourceMetadataMap } from '../../../data/config/MetadataMap'
import { METRIC_CONFIG } from '../../../data/config/MetricConfig'
import { PDOH_CATEGORY_DROPDOWNIDS } from '../../../data/config/MetricConfigPDOH'
import { flag } from '../../../featureFlags'
import HetTopicDemographics from '../../../styles/HetComponents/HetTopicDemographics'
import { urlMap } from '../../../utils/externalUrls'
import {
  DATA_CATALOG_PAGE_LINK,
  PDOH_LINK,
} from '../../../utils/internalRoutes'
import { DATA_SOURCE_PRE_FILTERS } from '../../../utils/urlutils'
import { pageTitle } from '../../pageMeta'
import KeyTermsTopicsAccordion from '../methodologyComponents/KeyTermsTopicsAccordion'
import Resources from '../methodologyComponents/Resources'
import StripedTable from '../methodologyComponents/StripedTable'
import { MissingCAWPData } from '../methodologyContent/missingDataBlurbs'
import { PDOH_RESOURCES } from '../methodologyContent/ResourcesData'
import { buildTopicsString } from './linkUtils'

const pdohDataSources = [
  dataSourceMetadataMap.bjs,
  dataSourceMetadataMap.acs,
  dataSourceMetadataMap.decia_2020_territory_population,
  dataSourceMetadataMap.ahr,
  dataSourceMetadataMap.chr,
  dataSourceMetadataMap.vera,
  dataSourceMetadataMap.cawp,
  dataSourceMetadataMap.the_unitedstates_project,
]

const datatypeConfigs = PDOH_CATEGORY_DROPDOWNIDS.flatMap((dropdownId) => {
  return METRIC_CONFIG[dropdownId]
})

export const pdohTopicsString = buildTopicsString(PDOH_CATEGORY_DROPDOWNIDS)

const PdohLink = () => {
  const showExecutives = flag('VITE_SHOW_WOMEN_EXECUTIVES')

  return (
    <section id='pdoh'>
      <article>
        <title>{pageTitle(PDOH_LINK)}</title>

        <StripedTable
          id='categories-table'
          applyThickBorder={false}
          columns={[
            { header: 'Category', accessor: 'category' },
            { header: 'Topics', accessor: 'topic' },
          ]}
          rows={[
            {
              category: 'Political Determinants of Health',
              topic: pdohTopicsString,
            },
          ]}
        />
        <h2 className='text-title mt-12 font-medium' id='pdoh-data-sourcing'>
          Data Sourcing
        </h2>
        <p>
          We gather our information on incarcerated individuals (including
          children) in the U.S. from trusted sources:
        </p>
        <p className='font-medium italic'>Bureau of Justice Statistic (BJS)</p>
        <p>
          Provides comprehensive reports on people under correctional control.
          Our insights are based on combining data from their “Prisoners in
          2020” and “Census of Jails 2005-2019” reports.
        </p>
        <p className='font-medium italic'>Vera Institute for Justice</p>
        <p>
          Offers detailed research on incarceration trends at the county level.
        </p>
        <h3>Breakdown of Our Reports</h3>
        <h4>By Age</h4>
        <ul className='list-disc pl-4'>
          <li className='font-medium'>
            Nationwide data: From BJS's "Prisoners Table 10"
          </li>
          <li className='font-medium'>
            State-specific data: From BJS's "Prisoners Table 2".
          </li>
        </ul>
        <h4>By Race</h4>
        <ul className='list-disc pl-4'>
          <li className='font-medium'>
            Nationwide & State-specific data: From BJS's "Prisoners Appendix
            Table 2".
          </li>
        </ul>
        <h4>By Sex</h4>
        <ul className='list-disc pl-4'>
          <li className='font-medium'>
            Nationwide & State-specific data: From BJS's "Prisoners Table 2".
          </li>
        </ul>
        <h4>Special Reports</h4>
        <ul className='list-disc pl-4'>
          <li className='font-medium'>
            Information on children in prison: From BJS's "Prisoners Table 13".
          </li>
          <li className='font-medium'>
            Data for all territories: From BJS's "Prisoners Table 23".
          </li>
          <li className='font-medium'>
            County-level data: Sourced from Vera Institute's Incarceration
            Trends.
          </li>
        </ul>
        <h3 className='text-title mt-12 font-medium' id='jails-vs-prisons'>
          Understanding Jails vs. Prisons
        </h3>
        <h3>Jails</h3>
        <p>
          Jails are local facilities that primarily house individuals awaiting
          trial or sentencing, or those sentenced to less than a year. Our data
          on jails doesn't include those under supervised release outside of the
          facility or weekend-only inmates. For county-level data, we focus on
          individuals aged 15-64 using data from the Vera Institute.
        </p>
        <h3>Prisons</h3>

        <p>Prisons generally house individuals sentenced to over a year.</p>
        <p>
          "Jurisdiction" refers to the legal authority over an incarcerated
          person, not necessarily where they're held.
        </p>
        <p>Our data varies slightly based on the location and type:</p>
        <h4>National report</h4>
        <p>
          Includes all under the jurisdiction of a state or federal adult
          prison. Excludes territorial, military, or Indian Country facilities.
        </p>
        <h4>State reports</h4>
        <p>
          Focuses on individuals within a state's prison system. Age-specific
          data is not available.
        </p>
        <h4>Territory reports</h4>
        <p>
          Covers individuals in a territory's adult prison facilities. No
          specific demographic breakdown.
        </p>
        <h4>County reports</h4>
        <p>
          Considers those under state prison systems but charged in a specific
          county.
        </p>

        <h3
          className='text-title mt-12 font-medium'
          id='children-in-adult-facilities'
        >
          Children in Adult Facilities
        </h3>
        <p>
          We highlight the total count of children in adult facilities rather
          than a "per 100k" rate for a few reasons:
        </p>
        <ul className='list-disc pl-4'>
          <li>
            Varying state and federal laws make it challenging to get an
            accurate base population of minors in adult facilities.
          </li>
          <li>
            Using the entire child population for rate calculations dilutes the
            actual rate of incarcerated minors.
          </li>
          <li>
            Our prison data for juveniles includes those confined to a specific
            facility, unlike other reports which consider jurisdictional
            populations.
          </li>
        </ul>
        <h3 className='text-title mt-12 font-medium' id='combined-systems'>
          Combined Systems
        </h3>
        <p>
          Some states, like Alaska, Connecticut, Delaware, Hawaii, Rhode Island,
          and Vermont, integrate both prison and jail systems. For our reports,
          these are categorized as prison facilities only.
        </p>

        <h3 className='text-title mt-12 font-medium' id='political-forces'>
          Political Forces and Incarceration
        </h3>
        <p>
          Incarceration is influenced by a blend of political forces, laws, and
          public opinion. Sentencing policies and the disenfranchisement of
          convicted felons are among the key political forces that determine
          voter participation in the justice-involved population.
        </p>
        <h3 className='font-medium italic'>Voter Disenfranchisement</h3>

        <p>
          The ability to vote is described as the singular most powerful,
          non-violent tool in American democracy. However, as of 2020, an
          estimated 5.17 million people lost this right due to a prior felony
          conviction. Minority populations of voting age are disproportionately
          affected by this disenfranchisement (Sentencing Project).
        </p>
        <h3
          className='text-title mt-12 font-medium'
          id='health-impact-of-incarceration'
        >
          Health Impact of Incarceration
        </h3>
        <h3 className='font-medium italic'>Immediate Health Consequences</h3>
        <p>
          Studies indicate that incarceration heightens the risk of chronic
          health conditions, infectious diseases like HIV/AIDS, mental
          illnesses, and substance use disorders.
        </p>
        <h3 className='font-medium italic'>Life Expectancy</h3>
        <p>
          Each year spent in prison is associated with a reduction of 2 years in
          life expectancy.
        </p>
        <h3 className='font-medium italic'>Post-Incarceration Challenges</h3>
        <p>
          The health impact of incarceration extends beyond the confinement
          period. Upon reentry into society, justice-involved individuals often
          face limited access to healthcare and essential resources such as
          health insurance, housing, and employment. These challenges, coupled
          with limited opportunities for advancement, intensify the health
          inequities experienced by this group.
        </p>

        <h3 className='text-title mt-12 font-medium' id='women-in-gov'>
          {showExecutives
            ? 'Women in Elected Office and Health Impacts'
            : 'Women in Legislative Office and Health Impacts'}
        </h3>

        <p>
          Having women in government has been linked to improvements in
          population health. Women in elected office advocate for vital social
          and political determinants of health, such as education, social
          welfare, reproductive and maternal health, and family life. These
          policies significantly advance health equity.
        </p>

        <h3 className='text-title mt-12 font-medium' id='pdoh-data-metrics'>
          Data Metrics and Methodology
        </h3>
        <p>
          We use data from the Center for American Women in Politics (CAWP) to
          present metrics on the representation of women in{' '}
          {showExecutives
            ? 'legislative and executive roles'
            : 'legislative roles'}
          :
        </p>

        <ul className='list-disc pl-4'>
          <li className='font-sans-title font-medium'>
            Women in State Legislature
          </li>
          <li className='font-sans-title font-medium'>
            {' '}
            Women in U.S. Congress
          </li>
          {showExecutives && (
            <li className='font-sans-title font-medium'>
              Women Governors and Lieutenant Governors
            </li>
          )}
        </ul>

        <p>
          These data types cover state, territory, and national levels. Our
          national level calculations include officeholders from U.S.
          territories, leading to variations from the CAWP website's data. All
          gender and race/ethnicity categorizations are self-reported. An
          officeholder might appear in multiple race groups based on their
          identification, and is also counted in the &quot;Two or more
          races&quot; group, so race groups can add up to more than the total.
        </p>

        {showExecutives && (
          <>
            <h3 className='text-title mt-12 font-medium' id='governors-data'>
              Governors and Lieutenant Governors Data
            </h3>
            <p>
              This data type combines two executive offices: governors and
              lieutenant governors. Each office counts as one seat per state or
              territory per year, so the denominator is the number of these
              seats: 98 nationally in 2026 (55 governors and 43 lieutenant
              governors). A state with both offices has a rate of 0%, 50%, or
              100% in a given year; a place with only a governor has a rate of
              0% or 100%. Because the numbers are this small, a single election
              can move a group's national share sharply. Women officeholders
              come from the{' '}
              <a href={urlMap.cawpDatabase}>
                CAWP Women Elected Officials Database
              </a>
              , statewide executive and territorial levels.
            </p>
            <p>
              <strong>Governors</strong> cover the 50 states and the five
              inhabited U.S. territories. Alaska and Hawaii count from statehood
              in 1959. Each territory counts from the start of its first
              popularly elected governor's term:{' '}
              <a href={urlMap.governorPuertoRico}>Puerto Rico</a> in 1949,{' '}
              <a href={urlMap.governorGuam}>Guam</a> and the{' '}
              <a href={urlMap.governorVirginIslands}>U.S. Virgin Islands</a> in
              1971, and{' '}
              <a href={urlMap.governorAmericanSamoa}>American Samoa</a> and the{' '}
              <a href={urlMap.governorNorthernMarianaIslands}>
                Northern Mariana Islands
              </a>{' '}
              in 1978. D.C. has a mayor rather than a governor and is not
              included.
            </p>
            <p>
              <strong>Lieutenant governors</strong> cover the states that elect
              the office statewide, as listed in The Council of State
              Governments'{' '}
              <a href={urlMap.bookOfStatesLtGov}>
                Book of the States, Table 4.12: The Lieutenant Governors
              </a>
              : 43 states as of 2026. Maine, New Hampshire, Oregon, and Wyoming
              have no lieutenant governor, and in Tennessee and West Virginia
              the title belongs to the state senate president, who is not
              elected statewide. Arizona voters created the office with{' '}
              <a href={urlMap.azLtGovAmendment}>Proposition 131 in 2022</a>, and
              it counts from 2027, when its first lieutenant governor takes
              office. CAWP does not track territorial lieutenant governors, so
              territories are not included. Several states created the office,
              or gave it its current title, after 1915, and each counts from
              that year: <a href={urlMap.ltGovArkansas}>Arkansas</a> (1927),{' '}
              <a href={urlMap.ltGovGeorgia}>Georgia</a> (1947),{' '}
              <a href={urlMap.ltGovHawaii}>Hawaii</a> (1959),{' '}
              <a href={urlMap.ltGovFlorida}>Florida</a> (1969),{' '}
              <a href={urlMap.ltGovAlaska}>Alaska</a> (1970),{' '}
              <a href={urlMap.ltGovMaryland}>Maryland</a> (1971),{' '}
              <a href={urlMap.ltGovUtah}>Utah</a> (1975), and{' '}
              <a href={urlMap.ltGovNewJersey}>New Jersey</a> (2010). The full
              list, with a source for each state, is in our{' '}
              <a href={urlMap.cawpLtGovOfficesFile}>
                lieutenant governor reference file
              </a>
              , which we review every year.
            </p>
            <p>
              The President and Vice President are not included. With only two
              offices nationwide, a rate would not be meaningful. Kamala Harris,
              who served as Vice President from 2021 to 2025, is the only woman
              to have held either office.
            </p>
          </>
        )}

        <h3
          className='text-title mt-12 font-medium'
          id='county-level-congress-data'
        >
          County-Level U.S. Congress Data
        </h3>
        <p>
          Women in U.S. Congress data is also available at the county level.
          Each House member is counted in every county their district overlaps,
          using the district boundaries in effect that year:
        </p>
        <ul className='list-disc pl-4'>
          <li>
            <strong>Boundaries:</strong> U.S. Census Bureau county-to-district
            crosswalks for each Congress since 2009 (
            <a href={urlMap.censusCdCrosswalksLegacy}>2009 to 2022</a>,{' '}
            <a href={urlMap.censusCdCrosswalks2020}>2023 onward</a>). Census
            published none for 2021 to 2022, when{' '}
            <a href={urlMap.census117thCongress}>
              only North Carolina was redrawn
            </a>
            , so those years use the previous Congress's crosswalk with North
            Carolina's counties taken from the state legislature's{' '}
            <a href={urlMap.ncCongressPlan2019}>enacted 2020 plan</a>.
          </li>
          <li>
            <strong>Districts:</strong> CAWP lists each member's most recent
            district for every year she served, so we take each woman's district
            for each year from{' '}
            <a href={urlMap.congressLegislators}>congress-legislators</a>,
            matching her by state, year, and name.
          </li>
        </ul>
        <p>
          Every source file and how to refresh it is listed in our{' '}
          <a href={urlMap.cawpDataReadme}>CAWP data reference</a>.
        </p>
        <p>
          Because each county shares two U.S. senators with every other county
          in its state, the denominator is typically <strong>3 members</strong>{' '}
          (2 senators + 1 representative). This produces only four possible
          percentages: 0%, 33%, 67%, or 100%. Counties that span multiple House
          districts will have a higher denominator and proportionally more
          gradations. Members from multi-county districts are counted once in
          each overlapping county.
        </p>

        <p>
          For each of those data types we calculate and present two metrics to
          study the proportion of women officeholders:
        </p>

        <ol>
          <li>
            <span>
              <strong>Intersectional Representation:</strong>
            </span>{' '}
            For example, the percentage of the entire Georgia State Legislature
            who identify as Black women.
          </li>
          <li>
            <span>
              <strong>
                Race/Ethnicity Distribution Among Women Legislators:
              </strong>
            </span>{' '}
            For instance, the percentage of self-identified women in the Georgia
            State Legislature who also identify as Black.
          </li>
        </ol>

        <h3 className='text-title mt-12 font-medium' id='historical-tracking'>
          Historical Tracking
        </h3>
        <ul>
          <li>
            <span>
              <strong>Historical Intersectional Representation:</strong>
            </span>{' '}
            The percentage of U.S. Congress members identifying as black women
            each year since 1915.
          </li>
          <li>
            <span>
              <strong>Historical Relative Inequity:</strong>
            </span>{' '}
            The over- or under-representation of black women compared to their
            overall representation among female Congress members. This measure
            traces back to 2019, using the 2019 ACS 5-year estimates for
            population comparison.
          </li>
        </ul>
        <p>
          For U.S. Congress, we track data back to before the first woman's
          election in 1917. However, for state legislators, our data reliably
          goes back only to 1983.
        </p>
        <h3
          className='text-title mt-12 font-medium'
          id='race-ethnicity-groupings-and-challenges'
        >
          Race/Ethnicity Groupings and Challenges
        </h3>
        <p>
          The U.S. Census and CAWP use varying race/ethnicity classifications,
          complicating direct comparisons. We've adjusted our methods to address
          these discrepancies:
        </p>
        <ul className='list-disc pl-4'>
          <li>
            Women identifying with multiple races appear in each corresponding
            race visualization, and also in the &quot;Two or more races&quot;
            group.
          </li>
          <li>
            The combined group "American Indian, Alaska Native, Asian & Pacific
            Islander" represents our effort to visualize these under-represented
            groups.
          </li>
          <li>
            The U.S. Census doesn't collect data for Middle Eastern & North
            African (MENA). Currently, MENA individuals are counted as White by
            the ACS.
          </li>
        </ul>
        <div id='pdoh-missing-data'>
          <MissingCAWPData headingLevel='h3' />
        </div>

        <h3
          className='text-title mt-12 font-medium'
          id='demographic-stratification'
        >
          Demographic Stratification
        </h3>
        <HetTopicDemographics
          topicIds={[...PDOH_CATEGORY_DROPDOWNIDS]}
          datasourceMetadata={{
            ...datasourceMetadataChr,
            ...datasourceMetadataVera,
            ...datasourceMetadataAhr,
            ...datasourceMetadataBjs,
          }}
        />

        <h3 className='text-title mt-12 font-medium' id='pdoh-data-resources'>
          Data Sources
        </h3>
        <StripedTable
          applyThickBorder={false}
          columns={[
            { header: 'Source', accessor: 'source' },
            { header: 'Update Frequency', accessor: 'updates' },
          ]}
          rows={pdohDataSources.map((source) => ({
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
          hashId='pdoh-key-terms'
          datatypeConfigs={datatypeConfigs}
        />

        <Resources id='pdoh-resources' resourceGroups={[PDOH_RESOURCES]} />
      </article>
    </section>
  )
}

export default PdohLink
