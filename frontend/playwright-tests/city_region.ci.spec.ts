import { expect, test } from './utils/fixtures'

test('Atlanta Region mode shows the region total population', async ({
  page,
}) => {
  await page.goto('/exploredata?mls=1.gun_violence-3.13&mlp=disparity&city=atl')
  const map = page.locator('#rate-map')
  await expect(map.getByText('Return to all counties')).toBeVisible()
  await expect(
    map.getByText(/Total population of the Atlanta Region: [\d,]+ \(from ACS\)/),
  ).toBeVisible()
  await expect(map.getByText(/Unavailable/)).toHaveCount(0)
})

test('legacy atl=true links still open the Atlanta Region', async ({
  page,
}) => {
  await page.goto('/exploredata?mls=1.gun_violence-3.13&mlp=disparity&atl=true')
  const map = page.locator('#rate-map')
  await map.getByText('Return to all counties').click()
  await expect(page).not.toHaveURL(/[?&](atl|city)=/)
  await map.getByText('Highlight 11-county Atlanta Region').click()
  await expect(page).toHaveURL(/[?&]city=atl/)
})
