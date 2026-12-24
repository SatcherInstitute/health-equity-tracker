import type { DropdownVarId } from '../../../data/config/DropDownIds'
import { METRIC_CONFIG } from '../../../data/config/MetricConfig'
import type { DataTypeConfig } from '../../../data/config/MetricConfigTypes'
import { TOPIC_DEFINITIONS_LINK } from '../../../utils/internalRoutes'
import { CATEGORIES_LIST } from '../../../utils/MadLibs'
import { slugify } from '../../../utils/urlutils'
import { pageTitle } from '../../pageMeta'

export default function TopicDefinitionsLink() {
  return (
    <section id='topic-definitions'>
      <article>
        <title>{pageTitle(TOPIC_DEFINITIONS_LINK)}</title>

        {CATEGORIES_LIST.map((category) => {
          const categoryConfigs = category.options.flatMap(
            (topic: DropdownVarId) => {
              return METRIC_CONFIG[topic]
            },
          )

          return (
            <div
              id={slugify(category.title)}
              className='mx-auto my-4'
              key={category.title}
            >
              <div key={category.title}>
                <h2 className='text-title mt-12 font-medium'>
                  {category.title}
                </h2>

                {categoryConfigs.map((config: DataTypeConfig) => {
                  return (
                    <div
                      key={config.dataTypeId}
                      className='border-alt-dark font-sans-text text-alt-green text-smallest ml-0 self-start border-0 first:border-t'
                    >
                      <span>
                        <strong>{config.fullDisplayName}</strong>
                      </span>
                      <p className='text-alt-black text-small m-0 ml-1 self-start'>
                        {config.definition?.text}
                      </p>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </article>
    </section>
  )
}
