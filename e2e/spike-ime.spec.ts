import { expect, test } from '@playwright/test'

// 這些測試只驗證 spike 頁面本身可用。IME 行為無法在容器裡測——那必須用實機。
// spike 刪掉時，這個檔案一起刪。

test('app shell 載入', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'marten' })).toBeVisible()
})

test('spike 頁面載入且編輯區可編輯', async ({ page }) => {
  await page.goto('./spike/ime/')
  await expect(page.getByRole('heading', { name: /IME spike/ })).toBeVisible()

  const editor = page.locator('#editor')
  await expect(editor).toHaveAttribute('contenteditable', 'true')
  await expect(editor.locator('.block')).toHaveCount(3)
})

test('decoration 不改變 textContent，且重繪之間游標不漂移', async ({ page }) => {
  await page.goto('./spike/ime/')
  const block = page.locator('#editor .block').first()

  const before = (await block.textContent()) ?? ''
  await block.click()
  await page.keyboard.type('abc')
  const after = (await block.textContent()) ?? ''

  // 每一次按鍵都會觸發一次重繪（innerHTML 整個換掉再還原游標）。
  // 語法符號被包進 span，但那不能污染 textContent。
  expect(after).not.toContain('<span')
  expect(after).not.toContain('&amp;')
  expect(after.length).toBe(before.length + 3)

  // 'abc' 必須是連續且順序正確的——游標還原若失敗，會變成 'cba' 或散在各處。
  expect(after).toContain('abc')
  expect(after.replace('abc', '')).toBe(before)
})

test('統計列初始為零', async ({ page }) => {
  await page.goto('./spike/ime/')
  await expect(page.locator('#counters .counter.hit')).toHaveCount(0)
})
