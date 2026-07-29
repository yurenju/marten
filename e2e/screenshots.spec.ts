import { expect, test } from '@playwright/test'
import { stubDrive } from './drive-stub'

/**
 * Produces the screenshots AGENTS.md requires on any PR that touches the UI. They land in
 * artifacts/ (gitignored); the ones going into a PR are copied to docs/screenshots/ and
 * referenced by a raw URL pinned to a commit SHA.
 *
 * The device descriptor matters: marten is mobile-first, and a desktop viewport would not
 * show what the app actually looks like.
 *
 * Caveat from AGENTS.md: form controls in the Playwright container fall back to a font
 * with poor CJK metrics. app.css names the font stack on buttons and inputs explicitly so
 * that does not wreck the screenshots.
 */
const NOTE = [
  '---',
  'tags: [讀書, 2026]',
  '---',
  '',
  '# 一本書的筆記',
  '',
  '作者在 *第三章* 提到 **兩個重點**，跟 [[另一篇筆記|之前那篇]] 講的一樣。',
  '',
  '## 待辦',
  '',
  '- [ ] 讀第四章',
  '- [x] 做筆記',
  '',
  '| 章節 | 進度 |',
  '| --- | --- |',
  '| 第三章 | 完成 |',
  '| 第四章 | 進行中 |',
  '',
  '> 這段引用是 Sealed Block：看得到、改不了、位元組原封不動。',
  '',
  '```js',
  "const fidelity = '未編輯的區段一個位元組都不會變'",
  '```',
  '',
  '結尾段落。',
  '',
].join('\n')

const LIBRARY = {
  '讀書筆記/一本書.md': NOTE,
  '讀書筆記/2026 讀書清單.md': '# 2026 讀書清單\n\n- 一本書\n',
  '會議/2026-07-29 產品會議.md': '# 產品會議\n\n討論了搜尋的缺口。\n',
  '待辦.md': '# 待辦\n\n- [ ] 買菜\n- [x] 繳費\n',
  '.obsidian/workspace.json': '{}',
}

test('capture home', async ({ page }) => {
  await stubDrive(page, LIBRARY)
  await page.goto('./')
  await expect(page.getByRole('link', { name: /一本書/ })).toBeVisible()
  await page.screenshot({ path: 'artifacts/home.png', fullPage: true })
})

test('capture note', async ({ page }) => {
  await stubDrive(page, LIBRARY)
  await page.goto('./#/note/' + encodeURIComponent('讀書筆記/一本書.md'))
  await expect(page.locator('.editor h1')).toBeVisible()
  await page.screenshot({ path: 'artifacts/note.png', fullPage: true })
})

test('capture search', async ({ page }) => {
  await stubDrive(page, LIBRARY)
  await page.goto('./')
  await page.getByLabel('搜尋檔名').fill('讀書')
  await expect(page.getByRole('link', { name: /讀書清單/ })).toBeVisible()
  await page.screenshot({ path: 'artifacts/search.png', fullPage: true })
})

test('capture browse', async ({ page }) => {
  await stubDrive(page, LIBRARY)
  await page.goto('./#/browse/')
  await expect(page.getByRole('link', { name: /讀書筆記/ })).toBeVisible()
  await page.screenshot({ path: 'artifacts/browse.png', fullPage: true })
})

test('capture the conflict copy notice', async ({ page }) => {
  const stub = await stubDrive(page, LIBRARY)
  await page.goto('./#/note/' + encodeURIComponent('待辦.md'))
  await expect(page.locator('.editor h1')).toBeVisible()

  await page.locator('.editor .block-list li').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type('（手機上加的）')

  stub.conflictOnce('# 待辦\n\n- [ ] 買菜（電腦上加的）\n- [x] 繳費\n')
  await page.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText(/衝突副本/)).toBeVisible()

  await page.screenshot({ path: 'artifacts/conflict.png', fullPage: true })
})

test('capture the IME spike', async ({ page }) => {
  await page.goto('./spike/ime/')
  await expect(page.getByRole('heading', { name: /IME spike/ })).toBeVisible()
  await page.screenshot({ path: 'artifacts/spike-ime.png', fullPage: true })
})
