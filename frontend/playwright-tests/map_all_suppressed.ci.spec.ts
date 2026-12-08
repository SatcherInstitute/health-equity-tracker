import { expect, test } from './utils/fixtures'

// When every county is suppressed, the map keeps each county's shape (grey)
// instead of collapsing to one state outline, and states the parent rate.
// Relies on CDC suppressing every Alaska county for HIV prevalence, and every
// Vermont county for Native Hawaiian and Pacific Islander (NH) residents.

test('all-suppressed state keeps grey county shapes and the state rate', async ({
  page,
}) => {
  await page.goto('/exploredata?mls=1.hiv-3.02&dt1=hiv_prevalence', {
    waitUntil: 'domcontentloaded',
  })

  const rateMap = page.locator('#rate-map')
  await expect(rateMap.getByText('Suppressed').first()).toBeVisible()
  await expect(
    rateMap.getByText(/No counties in Alaska have a reported rate/),
  ).toBeVisible()
  await expect
    .poll(() => rateMap.locator('svg path').count())
    .toBeGreaterThan(20)
  await expect(page.getByText('Expand county rate extremes')).toHaveCount(0)
})

test('a group whose counties are all suppressed stays selected and states the state rate', async ({
  page,
}) => {
  await page.goto(
    '/exploredata?mls=1.hiv-3.50&dt1=hiv_prevalence&group1=Native%20Hawaiian%20and%20Pacific%20Islander%20(NH)',
    { waitUntil: 'domcontentloaded' },
  )

  const rateMap = page.locator('#rate-map')
  await expect(
    rateMap.getByText(/No counties in Vermont have a reported rate/),
  ).toBeVisible()
  await expect(
    rateMap.locator('button[aria-haspopup="true"]').first(),
  ).toContainText('Native Hawaiian and Pacific Islander (NH)')
})
