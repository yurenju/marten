import { expect, test } from '@playwright/test'

/**
 * Produces the screenshots that AGENTS.md requires on any PR touching the UI.
 * Output lands in artifacts/ (gitignored); attach them to the PR by hand.
 *
 * Caveat: form controls in the Playwright container fall back to a font with poor CJK
 * metrics, so Chinese glyphs inside <button> overlap. That is a container artifact, not
 * a layout bug — see AGENTS.md.
 */
test('capture app shell', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'marten' })).toBeVisible()
  await page.screenshot({ path: 'artifacts/app-shell.png', fullPage: true })
})

test('capture IME spike', async ({ page }) => {
  await page.goto('./spike/ime/')
  await expect(page.getByRole('heading', { name: /IME spike/ })).toBeVisible()
  await page.screenshot({ path: 'artifacts/spike-ime.png', fullPage: true })
})

test('capture IME spike with instructions expanded', async ({ page }) => {
  await page.goto('./spike/ime/')
  await page.getByRole('group').first().scrollIntoViewIfNeeded()
  await page.locator('details').evaluate((el: HTMLDetailsElement) => {
    el.open = true
  })
  await page.screenshot({ path: 'artifacts/spike-ime-instructions.png', fullPage: true })
})
