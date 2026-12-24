import AttachMoneyRounded from '@mui/icons-material/AttachMoneyRounded'
import Diversity3Rounded from '@mui/icons-material/Diversity3Rounded'
import GavelRounded from '@mui/icons-material/GavelRounded'
import PsychologyRounded from '@mui/icons-material/PsychologyRounded'
import SchoolRounded from '@mui/icons-material/SchoolRounded'
import HetHighlightSpan from '../../../styles/HetComponents/HetHighlightSpan'
import { HetOverline } from '../../../styles/HetComponents/HetOverline'
import HetTerm from '../../../styles/HetComponents/HetTerm'
import { CURRENT_EFFORTS_TAB } from '../../../utils/internalRoutes'
import { pageTitle } from '../../pageMeta'
import ResourceSection from '../policyComponents/ResourceSection'
import {
  communityResources,
  economicResources,
  educationalResources,
  justiceResources,
  mentalHealthResources,
} from '../policyContent/CurrentEffortsContent'

export default function CurrentEffortsTab() {
  return (
    <>
      <title>{pageTitle(CURRENT_EFFORTS_TAB)}</title>

      <p className='my-2'>
        We identify and analyze current intervention policies in Atlanta,
        examining their effectiveness and areas for improvement. This includes
        legislation, community programs, and law enforcement strategies aimed at
        reducing gun violence.
      </p>

      <section id='health-inequities-definition'>
        <p>
          This approach advocates for holistic solutions that address the root
          causes of gun violence, which are often found in the systemic
          inequities plaguing these communities. The patterns observed in
          Atlanta reflect a broader narrative of health inequity, where the
          determinants of health unfairly disadvantage certain groups, leading
          to disparities in violence exposure.
        </p>
        <article className='group fade-in-up-blur border-methodology-green bg-alt-white shadow-raised-tighter my-0 rounded-md border border-solid p-4'>
          <p>
            <HetTerm>Health inequities</HetTerm> <em>(noun)</em>:{' '}
            <HetHighlightSpan>Unfair and avoidable</HetHighlightSpan>{' '}
            differences in health status across various groups, influenced by
            social, economic, and environmental factors.
          </p>
        </article>
      </section>
      <HetOverline text='Atlanta’s Support Initiatives' />
      <ResourceSection
        id='economic-inequality'
        icon={<AttachMoneyRounded />}
        title='Economic Inequality'
        description='Organizations focusing on reducing economic inequality are crucial in the fight against gun violence, as poverty and lack of opportunities can contribute to crime.'
        resources={economicResources}
      />
      <ResourceSection
        id='educational-opportunities'
        icon={<SchoolRounded />}
        title='Educational Opportunities'
        description='Improving access to education is a vital step in preventing gun violence.'
        resources={educationalResources}
      />
      <ResourceSection
        id='racial-and-social-justice'
        icon={<GavelRounded />}
        title='Racial and Social Justice'
        description='Tackling systemic racial and social injustice is a fundamental aspect of addressing the root causes of gun violence.'
        resources={justiceResources}
      />
      <ResourceSection
        id='mental-health-services'
        icon={<PsychologyRounded />}
        title='Mental Health Services'
        description='Expanded access to mental health services is essential in addressing the trauma and stress that can lead to violence.'
        resources={mentalHealthResources}
      />
      <ResourceSection
        id='community-engagement'
        icon={<Diversity3Rounded />}
        title='Community Engagement'
        description='Organizations that encourage community involvement in safety and prevention initiatives are key players.'
        resources={communityResources}
      />
    </>
  )
}
