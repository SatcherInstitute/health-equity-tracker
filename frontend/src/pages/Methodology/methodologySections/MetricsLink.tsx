import HetNotice from '../../../styles/HetComponents/HetNotice'
import HetTerm from '../../../styles/HetComponents/HetTerm'
import { METRICS_LINK } from '../../../utils/internalRoutes'
import { pageTitle } from '../../pageMeta'
import FormulaFormat from '../methodologyComponents/FormulaFormat'
import ConditionVariable from '../methodologyContent/ConditionVariable'
import { metricDefinitions } from '../methodologyContent/MetricsDefinitions'

export default function MetricsLink() {
  const firstHalf = ['Age-adjusted ratios', 'Percent rate', 'Percent share']

  const secondHalf = [
    'Population share',
    'Relative inequity',
    'Share of total cases',
    'Share of total cases with unknown races',
    'Social Vulnerability Index',
    'Time-series',
    'Total cases per 100k people',
  ]

  const firstHalfDefinitions = firstHalf.reduce(
    (acc, key) => {
      if (metricDefinitions[key]) {
        acc[key] = metricDefinitions[key]
      }
      return acc
    },
    {} as Record<string, (typeof metricDefinitions)[string]>,
  )

  const secondHalfDefinitions = secondHalf.reduce(
    (acc, key) => {
      if (metricDefinitions[key]) {
        acc[key] = metricDefinitions[key]
      }
      return acc
    },
    {} as Record<string, (typeof metricDefinitions)[string]>,
  )

  return (
    <section id='metrics'>
      <article>
        <title>{pageTitle(METRICS_LINK)}</title>

        <ConditionVariable definitions={firstHalfDefinitions} />

        <h2 className='text-title mt-12 font-medium' id='percent-share-example'>
          Percent Share Example: COVID-19 Cases
        </h2>
        <HetNotice>
          In the example below, we use <HetTerm>COVID-19 cases</HetTerm> as the
          variable, and <HetTerm>race and ethnicity</HetTerm> as the demographic
          breakdown for simplicity; the definitions apply to all topics and
          demographic breakdowns.
        </HetNotice>
        <div className='pl-10'>
          <p>
            As an example, if in a certain month,{' '}
            <strong>White (Non-Hispanic) people</strong> in Georgia had 65.7%
            share of all <strong>COVID-19 deaths</strong>, but only 52.7% share
            of their population, their disproportionate percent share would be{' '}
            <strong>+13%</strong>:
          </p>
          <FormulaFormat leftSide='65.7% - 52.7%' rightSide={['+13.0%']} />
          This value is then divided by the population percent share to give a{' '}
          <HetTerm>percent relative inequity</HetTerm> of{' '}
          <strong>+24.7%</strong>:
          <FormulaFormat
            leftSide={{
              numerator: '+13%',
              denominator: '52.7%',
            }}
            rightSide={['+24.7%']}
          />
          In plain language, this would be interpreted as,{' '}
          <div className='bg-standard-info px-8 py-4'>
            <em>
              "<strong>Deaths</strong> of individuals identifying as White (Non
              Hispanic) in Georgia{' '}
              <strong>
                from COVID-19 were almost 25% higher than expected
              </strong>
              , based on their share of Georgia's overall population."
            </em>
          </div>
        </div>

        <ConditionVariable definitions={secondHalfDefinitions} />
      </article>
    </section>
  )
}
