import HetAccordion from '../../../styles/HetComponents/HetAccordion'
import { FAQS_TAB } from '../../../utils/internalRoutes'
import { pageTitle } from '../../pageMeta'
import { communitySafetyFaqs } from '../policyContent/CommunitySafetyFaqsContent'

export default function CommunitySafetyFaqsTab() {
  return (
    <>
      <title>{pageTitle(FAQS_TAB)}</title>

      <HetAccordion
        accordionData={communitySafetyFaqs}
        headingLevelOverride='h2'
      />
    </>
  )
}
