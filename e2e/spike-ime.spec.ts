import { expect, test } from '@playwright/test'

// These only check that the spike page works. IME behaviour cannot be tested in a
// container — that needs a real device. Delete this file when the spike goes.

test('app shell loads', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'marten' })).toBeVisible()
})

test('spike page loads and the editor is editable', async ({ page }) => {
  await page.goto('./spike/ime/')
  await expect(page.getByRole('heading', { name: /IME spike/ })).toBeVisible()

  const editor = page.locator('#editor')
  await expect(editor).toHaveAttribute('contenteditable', 'true')
  await expect(editor.locator('.block')).toHaveCount(3)
})

test('decoration leaves textContent alone and the caret does not drift between redraws', async ({ page }) => {
  await page.goto('./spike/ime/')
  const block = page.locator('#editor .block').first()

  const before = (await block.textContent()) ?? ''
  await block.click()
  await page.keyboard.type('abc')
  const after = (await block.textContent()) ?? ''

  // Every keystroke triggers a redraw (innerHTML replaced, then caret restored).
  // Syntax markers get wrapped in spans, but that must not leak into textContent.
  expect(after).not.toContain('<span')
  expect(after).not.toContain('&amp;')
  expect(after.length).toBe(before.length + 3)

  // 'abc' must be contiguous and in order — a broken caret restore yields 'cba' or scatter.
  expect(after).toContain('abc')
  expect(after.replace('abc', '')).toBe(before)
})

test('counters start at zero', async ({ page }) => {
  await page.goto('./spike/ime/')
  await expect(page.locator('#counters .counter.hit')).toHaveCount(0)
})
