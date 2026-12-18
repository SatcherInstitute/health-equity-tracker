import type { DatasetId } from '../../../data/config/DatasetMetadata'
import { useDatasetYears } from '../../../data/react/useDatasetYears'

const ACS_DATASET_ID: DatasetId =
  'acs_population-race_and_ethnicity_national_current'
const SVI_DATASET_ID: DatasetId = 'geo_context-alls_county_current'

export default function DataMethodDefinitionsLink() {
  const datasetYears = useDatasetYears([ACS_DATASET_ID, SVI_DATASET_ID])
  const acsYear = datasetYears[ACS_DATASET_ID]
  const sviYear = datasetYears[SVI_DATASET_ID]
  const acsLabel = acsYear
    ? `the ACS 5-year estimates from ${acsYear}`
    : 'the most recent ACS 5-year estimates'

  return (
    <section id='data-methods'>
      <article>
        <title>Data Methods - Health Equity Tracker</title>

        <h2 className='text-title mt-12 font-medium'>Population</h2>
        <p>
          Unless otherwise noted throughout this methodology, population counts
          and rates are obtained from the American Community Survey (ACS) 5-year
          estimates. Wherever possible, we utilize source data population
          counts, and when those are unavailable we match historical condition
          numerators with population denominators from the same years.
          {acsYear && (
            <>
              {' '}
              For current, single-year reports, we utilize the ACS 5-year
              estimates from {acsYear}.
            </>
          )}
        </p>
        <p>
          Some sources report on a specific sub-population rather than everyone
          living in a place. For measures that describe adults only, such as
          most of those from America's Health Rankings, we use the adult (18+)
          population as the denominator for percent share and relative inequity
          calculations. This keeps the numerator and denominator on the same
          population basis, and avoids overstating disadvantage for groups with
          younger age distributions.
        </p>

        <h3 className='mt-8' id='population-years'>
          When population years differ from the data
        </h3>
        <p>
          Card footers give the years of the health data, not of the population
          estimates it is compared with. These comparisons use population
          estimates from a different year:
        </p>
        <ul>
          <li>
            <strong>Incarceration (BJS):</strong> state and national prison
            counts from 2020 and jail counts from midyear 2019 are compared with
            population from {acsLabel}.
          </li>
          <li>
            <strong>Incarceration (Vera):</strong> county prison and jail counts
            are compared with Vera's population estimates for people ages 15-64
            from the most recent year Vera reports, which can be later than the
            most recent prison or jail year.
          </li>
          <li>
            <strong>COVID-19 vaccinations (KFF):</strong> state vaccinations as
            of July 2022 are compared with KFF's November 2021 population
            distribution, and with population from {acsLabel} for American
            Indian and Alaska Native people and Native Hawaiian and Pacific
            Islander people.
          </li>
          <li>
            <strong>
              America's Health Rankings and County Health Rankings:
            </strong>{' '}
            a measure whose most recent year is older than the source's
            population estimates, such as voter participation, is compared with
            the source's most recent population shares.
          </li>
          <li>
            <strong>Island Areas:</strong> the ACS doesn't cover Guam, American
            Samoa, the Northern Mariana Islands or the U.S. Virgin Islands, so
            their population comes from the 2020 Decennial Census of Island
            Areas (DECIA), even where a footer gives the ACS year.
          </li>
        </ul>

        <h2 className='text-title mt-12 font-medium'>
          Social Vulnerability Index (SVI)
        </h2>
        <p>
          To provide context when viewing county-level reports, SVI rankings are
          obtained from the CDC and incorporated into our alerting system where
          available. We use the most recent SVI data
          {sviYear ? `, which is from ${sviYear}.` : '.'}
        </p>
        <p>
          The Social Vulnerability Index uses percentile ranking values ranging
          from 0 to 1 to assess the resilience of communities when confronted by
          external stresses. Scores between 0-0.33 indicate a low level of
          vulnerability, 0.34-0.66 signify a medium level, and 0.67-1 designate
          a high level of vulnerability. Specifically, areas that fall in the
          top 10%, or at the 90th percentile of values, are marked as highly
          vulnerable, while those below this threshold have comparatively lower
          vulnerability. From a health equity perspective, understanding these
          vulnerability scores is crucial. It enables policymakers and health
          officials to allocate resources effectively, ensuring that the most
          vulnerable communities receive the necessary support during crises,
          thus promoting equitable health outcomes.Identifies long-term trends
          and fluctuations in health disparities or access to healthcare
          services.
        </p>

        <h2 className='text-title mt-12 font-medium'>Visualizations</h2>
        <p>
          Please consider the impact of under-reporting and data gaps when
          exploring the visualizations. These issues may lead to incorrect
          conclusions, e.g. low rates in a given location may be due to
          under-reporting rather than absence of impact.
        </p>
      </article>
    </section>
  )
}
