import { PAGE_META } from './pageMeta'

describe('PAGE_META', () => {
  // The link preview draws the description under the title in two lines at
  // most; longer text is cut off with an ellipsis.
  it.each(Object.entries(PAGE_META))('%s fits its preview card', (_, page) => {
    expect(page.title).not.toBe('')
    expect(page.description.length).toBeLessThanOrEqual(100)
  })
})
