import { expect, test } from './utils/fixtures'

test('Transportation: Georgia county map renders PLACES estimates', async ({
  page,
}) => {
  await page.goto('/exploredata?mls=1.transportation-3.13&group1=All')
  await expect(
    page
      .getByRole('heading', {
        name: /Adults lacking reliable transportation in Georgia/,
      })
      .first(),
  ).toBeVisible()
  await expect
    .poll(() => page.locator('path[aria-label*="Clayton County"]').count(), {
      timeout: 30000,
    })
    .toBeGreaterThan(0)
})

test('Transportation: Georgia race breakdown shows age-adjusted ratios', async ({
  page,
}) => {
  await page.goto(
    '/exploredata?mls=1.transportation-3.13&demo=race_and_ethnicity#age-adjusted-ratios',
  )
  await expect(
    page
      .getByText(/Age-adjusted rate of lacking reliable transportation/)
      .first(),
  ).toBeVisible()
  await expect(
    page.getByText('Ratio compared to White (NH)').first(),
  ).toBeVisible()
})

test('Transportation: national sex breakdown loads from CDI', async ({
  page,
}) => {
  await page.goto('/exploredata?mls=1.transportation-3.00&demo=sex')
  await expect(
    page.getByText('CDC Chronic Disease Indicators').first(),
  ).toBeVisible()
})
