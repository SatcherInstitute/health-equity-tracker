// Each shareable page's name and a one-line description. The page's browser
// title reads its name here (pageTitle), and the server's link preview for
// the page reads both from share-meta.json, which the build writes from this
// map (scripts/share-meta/build-share-meta.ts). A route with no entry of its
// own previews as its nearest listed parent, so a methodology or policy
// section shares its page's preview. Explore Data and the home page are left
// out: reports get previews of their own, and home uses the site's card.
import {
  ABOUT_SEED_LINK,
  ABOUT_US_PAGE_LINK,
  AGE_ADJUSTMENT_LINK,
  AI_INSIGHTS_LINK,
  BEHAVIORAL_HEALTH_LINK,
  CANCER_LINK,
  CHRONIC_DISEASE_LINK,
  COMMUNITY_SAFETY_LINK,
  COVID_19_LINK,
  CRISIS_OVERVIEW_TAB,
  CURRENT_EFFORTS_TAB,
  DATA_CATALOG_PAGE_LINK,
  DATA_COLLECTION_TAB,
  DATA_METHOD_DEFINITIONS_LINK,
  FAQS_TAB,
  FULL_FAQS_LINK,
  GLOSSARY_LINK,
  HIV_LINK,
  HOW_TO_USE_THE_DATA_TAB,
  LIMITATIONS_LINK,
  MATERNAL_HEALTH_LINK,
  MEDICATION_UTILIZATION_LINK,
  METHODOLOGY_PAGE_LINK,
  METRICS_LINK,
  OUR_FINDINGS_TAB,
  PDOH_LINK,
  POLICY_PAGE_LINK,
  RACES_AND_ETHNICITIES_LINK,
  RECOMMENDED_CITATION_LINK,
  REFORM_OPPORTUNITIES_TAB,
  SDOH_LINK,
  SHARE_YOUR_STORY_PATH,
  SOURCES_LINK,
  TERMS_OF_USE_PAGE_LINK,
  TOPIC_CATEGORIES_LINK,
  TOPIC_DEFINITIONS_LINK,
  WHAT_IS_HEALTH_EQUITY_PAGE_LINK,
} from '../utils/internalRoutes'

type PageMeta = { title: string; description: string }

const methodologyFor = (topic: string) =>
  `How the Health Equity Tracker sources and defines its ${topic} data.`

export const PAGE_META = {
  [ABOUT_US_PAGE_LINK]: {
    title: 'About Us',
    description:
      'The team, partners and mission behind the Health Equity Tracker.',
  },
  [ABOUT_SEED_LINK]: {
    title: 'About the SEED Program',
    description:
      'The SEED program at the Satcher Health Leadership Institute, Morehouse School of Medicine.',
  },
  [DATA_CATALOG_PAGE_LINK]: {
    title: 'Data Downloads',
    description:
      'Download the datasets behind the Health Equity Tracker, by source.',
  },
  [FULL_FAQS_LINK]: {
    title: 'Frequently Asked Questions',
    description:
      'Answers to common questions about the Health Equity Tracker and its data.',
  },
  [TERMS_OF_USE_PAGE_LINK]: {
    title: 'Terms of Use',
    description: 'The terms for using the Health Equity Tracker and its data.',
  },
  [WHAT_IS_HEALTH_EQUITY_PAGE_LINK]: {
    title: 'What is Health Equity?',
    description:
      'What health equity means, with guides and resources for using health equity data.',
  },
  [`/${SHARE_YOUR_STORY_PATH}`]: {
    title: 'Share Your Story',
    description:
      'Tell us how you have used the Health Equity Tracker in your work.',
  },

  [METHODOLOGY_PAGE_LINK]: {
    title: 'Methodology',
    description:
      'How the Health Equity Tracker sources, processes and presents its data.',
  },
  [SOURCES_LINK]: {
    title: 'Data Sources',
    description:
      'The sources behind the Health Equity Tracker and how their data is collected and processed.',
  },
  [TOPIC_CATEGORIES_LINK]: {
    title: 'Topics by Category',
    description:
      'The health topics the Health Equity Tracker covers, by category.',
  },
  [BEHAVIORAL_HEALTH_LINK]: {
    title: 'Behavioral Health',
    description: methodologyFor('behavioral and mental health'),
  },
  [CHRONIC_DISEASE_LINK]: {
    title: 'Chronic Diseases',
    description: methodologyFor('chronic disease'),
  },
  [COMMUNITY_SAFETY_LINK]: {
    title: 'Community Safety',
    description: methodologyFor('community safety'),
  },
  [MATERNAL_HEALTH_LINK]: {
    title: 'Maternal and Infant Health',
    description: methodologyFor('maternal and infant health'),
  },
  [COVID_19_LINK]: {
    title: 'COVID-19',
    description: methodologyFor('COVID-19'),
  },
  [HIV_LINK]: { title: 'HIV', description: methodologyFor('HIV') },
  [PDOH_LINK]: {
    title: 'Political Determinants of Health',
    description: methodologyFor('political determinants of health'),
  },
  [SDOH_LINK]: {
    title: 'Social Determinants of Health',
    description: methodologyFor('social determinants of health'),
  },
  [CANCER_LINK]: {
    title: 'Cancer and Cancer Screenings',
    description: methodologyFor('cancer and cancer screening'),
  },
  [MEDICATION_UTILIZATION_LINK]: {
    title: 'Medication Utilization',
    description: methodologyFor('medication utilization'),
  },
  [AGE_ADJUSTMENT_LINK]: {
    title: 'Age-Adjustment',
    description:
      'How and why the Health Equity Tracker age-adjusts some rates.',
  },
  [LIMITATIONS_LINK]: {
    title: 'Limitations and Missing Data',
    description:
      "Known limitations and missing data in the tracker's sources, and how it handles them.",
  },
  [GLOSSARY_LINK]: {
    title: 'Glossary',
    description:
      'Definitions of the terms used across the Health Equity Tracker.',
  },
  [DATA_METHOD_DEFINITIONS_LINK]: {
    title: 'Data Methods',
    description:
      'Definitions of the data methods the Health Equity Tracker uses.',
  },
  [METRICS_LINK]: {
    title: 'Metrics',
    description:
      'Definitions of the metrics the tracker reports, such as rates, shares and relative inequity.',
  },
  [TOPIC_DEFINITIONS_LINK]: {
    title: 'Topic Definitions',
    description:
      'Definitions of each health topic the Health Equity Tracker reports.',
  },
  [RACES_AND_ETHNICITIES_LINK]: {
    title: 'Races and Ethnicities',
    description:
      'How the Health Equity Tracker names and groups races and ethnicities across its sources.',
  },
  [RECOMMENDED_CITATION_LINK]: {
    title: 'Recommended Citation',
    description: 'How to cite the Health Equity Tracker.',
  },
  [AI_INSIGHTS_LINK]: {
    title: 'AI-Generated Insights',
    description:
      "How the Health Equity Tracker's AI-generated insights are written, and their limits.",
  },

  [POLICY_PAGE_LINK]: {
    title: 'Policy Context',
    description:
      'Data and policy context on gun violence in Atlanta and Georgia.',
  },
  [CRISIS_OVERVIEW_TAB]: {
    title: 'Crisis Overview',
    description: 'An overview of the crisis of gun violence in Atlanta.',
  },
  [DATA_COLLECTION_TAB]: {
    title: 'Data Collection',
    description:
      "How gun violence data is collected, from CDC's WISQARS, and its limitations.",
  },
  [OUR_FINDINGS_TAB]: {
    title: 'Addressing Inequities',
    description:
      'What the data shows about gun deaths in Georgia, including among young people and Black men.',
  },
  [CURRENT_EFFORTS_TAB]: {
    title: 'Current Efforts',
    description:
      'Current efforts in Atlanta to reduce gun violence and its inequities.',
  },
  [REFORM_OPPORTUNITIES_TAB]: {
    title: 'Reform Opportunities',
    description: 'Policy opportunities to reduce gun violence in Atlanta.',
  },
  [HOW_TO_USE_THE_DATA_TAB]: {
    title: 'How To Use The Data',
    description:
      "How to use the tracker's gun violence data in advocacy and policy work.",
  },
  [FAQS_TAB]: {
    title: 'FAQs',
    description:
      'Common questions about gun violence data and policy in Atlanta.',
  },
} satisfies Record<string, PageMeta>

export type PagePath = keyof typeof PAGE_META

// The browser title for a page: "Glossary - Health Equity Tracker".
export function pageTitle(path: PagePath): string {
  return `${PAGE_META[path].title} - Health Equity Tracker`
}
