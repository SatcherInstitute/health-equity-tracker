import { expect, test } from '@playwright/test'

test('Voter Participation Flow', async ({ page }) => {
  await page.goto('/exploredata?mls=1.voter_participation-3.00&group1=All')
  await page.getByText('“The vote is precious. It is').click()
  await page
    .getByRole('button', { name: 'Check your voter registration' })
    .click()
  // Only our modal and its embed: what vote.org serves inside it is theirs,
  // and an outage swaps in a fallback page.
  await expect(page.getByTitle('Vote.org Registration Checker')).toBeVisible()
  await page.getByLabel('close dialog').click()
  await page
    .locator('#rate-map')
    .getByRole('heading', { name: 'Voter participation in the' })
    .click()
  await page
    .locator('#rate-map')
    .getByRole('heading', { name: 'U.S. citizens, Ages 18+' })
    .click()
  await page
    .locator('#rate-chart')
    .getByRole('heading', { name: 'U.S. citizens, Ages 18+' })
    .click()
  // await page.getByLabel('Bar Chart showing Voter').click() // CANT SHOW BY RACE RIGHT NOW FOR VOTING
  await page.getByRole('heading', { name: 'Summary for voter' }).click()
  await page.getByRole('columnheader', { name: 'Race/Ethnicity' }).click()
  await page.getByRole('rowheader', { name: 'Asian (NH)' }).click()
  await page
    .getByRole('rowheader', { name: 'Black or African American (NH)' })
    .click()
})
