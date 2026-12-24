import Card from '@mui/material/Card'
import { CITATION_APA } from '../../../cards/ui/SourcesHelpers'
import { RECOMMENDED_CITATION_LINK } from '../../../utils/internalRoutes'
import { pageTitle } from '../../pageMeta'

export default function RecommendedCitationLink() {
  return (
    <>
      <title>{pageTitle(RECOMMENDED_CITATION_LINK)}</title>
      <article id='recommended-citation'>
        <p>
          The Health Equity Tracker is a testament to Morehouse School of
          Medicine's commitment to promoting data democratization, health
          equity, and justice.
        </p>
        <p className='text-title mt-12 font-medium'>
          APA (American Psychological Association) Format
        </p>
        <div className='font-sans-text text-alt-black text-small text-left'>
          <Card elevation={3}>
            <p className='mx-0 my-4 pr-4 pl-12 first-of-type:-indent-8'>
              {CITATION_APA}
            </p>
          </Card>
        </div>
      </article>
    </>
  )
}
