import { expect, test } from '@playwright/test'
import { stubDrive } from './drive-stub'

/**
 * The browser layer: what only a real browser can answer. The parsing, merging and
 * serialising underneath is covered by unit tests that run in a second (AGENTS.md).
 */
const NOTE = [
  '---',
  'tags: [讀書]',
  '---',
  '',
  '# 一本書的筆記',
  '',
  '作者在 *第三章* 提到 **兩個重點**。',
  '',
  '- [ ] 讀第四章',
  '- [x] 做筆記',
  '',
  '| 章節 | 進度 |',
  '| --- | --- |',
  '| 第三章 | 完成 |',
  '',
  '結尾段落。',
  '',
].join('\n')

const LIBRARY = {
  '讀書筆記/一本書.md': NOTE,
  '待辦.md': '# 待辦\n\n- 買菜\n',
  '.obsidian/workspace.json': '{}',
}

test('lists recently modified notes and hides the ones that are not notes', async ({ page }) => {
  await stubDrive(page, LIBRARY)
  await page.goto('./')

  await expect(page.getByRole('heading', { name: 'marten' })).toBeVisible()
  await expect(page.getByRole('link', { name: /一本書/ })).toBeVisible()
  // `.obsidian/workspace.json` changes on every desktop window resize; unfiltered it owns
  // the whole list (ADR-0001).
  await expect(page.getByText('workspace')).toHaveCount(0)
})

test('searches file names by a substring, including in the middle of Chinese', async ({ page }) => {
  await stubDrive(page, LIBRARY)
  await page.goto('./')

  await page.getByLabel('搜尋檔名').fill('一本')
  await expect(page.getByRole('link', { name: /一本書/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /待辦/ })).toHaveCount(0)
})

test('renders a note block by block, with tables and frontmatter sealed', async ({ page }) => {
  await stubDrive(page, LIBRARY)
  await page.goto('./#/note/' + encodeURIComponent('讀書筆記/一本書.md'))

  const editor = page.locator('.editor')
  await expect(editor.locator('h1')).toHaveText('一本書的筆記')

  // Markdown syntax is not in the text: this is full WYSIWYG, not live preview (ADR-0005).
  await expect(editor.locator('.block-paragraph').first()).toHaveText('作者在 第三章 提到 兩個重點。')
  await expect(editor.locator('strong')).toHaveText('兩個重點')

  // A Sealed Block is rendered fully and still cannot be typed into (CONTEXT.md).
  await expect(editor.locator('table td').first()).toHaveText('第三章')
  await expect(editor.locator('.block-table')).toHaveAttribute('contenteditable', 'false')
  await expect(editor.locator('.block-frontmatter')).toHaveAttribute('contenteditable', 'false')

  await expect(editor.locator('.task-checkbox')).toHaveCount(2)
  await expect(editor.locator('.task-checkbox').nth(1)).toBeChecked()
})

test('writes back every byte it did not edit', async ({ page }) => {
  // The test the whole design exists for: edit one paragraph of a real note and the other
  // blocks come back identical, table and frontmatter included.
  const stub = await stubDrive(page, LIBRARY)
  await page.goto('./#/note/' + encodeURIComponent('讀書筆記/一本書.md'))

  const paragraph = page.locator('.editor .block-paragraph').last()
  await expect(paragraph).toHaveText('結尾段落。')
  await paragraph.click()
  await page.keyboard.press('End')
  await page.keyboard.type('補一句。')

  await page.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText('已儲存')).toBeVisible()

  expect(stub.writes).toHaveLength(1)
  expect(stub.writes[0]?.text).toBe(NOTE.replace('結尾段落。', '結尾段落。補一句。'))
  expect(stub.writes[0]?.expected).toBe('1')
})

test('splits a paragraph on Enter and keeps the blank line between the halves', async ({ page }) => {
  const stub = await stubDrive(page, { '待辦.md': '第一段。\n\n第二段。\n' })
  await page.goto('./#/note/' + encodeURIComponent('待辦.md'))

  const first = page.locator('.editor .block-paragraph').first()
  await first.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('插入的一段。')

  await page.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText('已儲存')).toBeVisible()

  expect(stub.writes[0]?.text).toBe('第一段。\n\n插入的一段。\n\n第二段。\n')
})

test('merges the other writer’s change when it is in a different block', async ({ page }) => {
  const stub = await stubDrive(page, { '待辦.md': '第一段。\n\n第二段。\n' })
  await page.goto('./#/note/' + encodeURIComponent('待辦.md'))

  await page.locator('.editor .block-paragraph').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type('（我改的）')

  stub.conflictOnce('第一段。\n\n第二段。（他們改的）\n')
  await page.getByRole('button', { name: '儲存' }).click()

  await expect(page.getByText('已合併對方在其他段落的修改。')).toBeVisible()
  expect(stub.writes.at(-1)?.text).toBe('第一段。（我改的）\n\n第二段。（他們改的）\n')
})

test('keeps both versions when the two writers touched the same block', async ({ page }) => {
  const stub = await stubDrive(page, { '待辦.md': '第一段。\n\n第二段。\n' })
  await page.goto('./#/note/' + encodeURIComponent('待辦.md'))

  await page.locator('.editor .block-paragraph').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type('（我改的）')

  stub.conflictOnce('第一段。（他們改的）\n\n第二段。\n')
  await page.getByRole('button', { name: '儲存' }).click()

  await expect(page.getByText(/衝突副本/)).toBeVisible()
  const copy = stub.writes.at(-1)
  expect(copy?.path).toMatch(/^待辦 \(conflict .+\)\.md$/)
  expect(copy?.text).toBe('第一段。（我改的）\n\n第二段。\n')
  // The original is exactly as the other writer left it.
  expect(stub.files.get('待辦.md')?.text).toBe('第一段。（他們改的）\n\n第二段。\n')
})

test('names a new note after its first line', async ({ page }) => {
  // ADR-0002: path is the only search mechanism, so `untitled-3.md` is a note that can
  // never be found again.
  const stub = await stubDrive(page, LIBRARY)
  await page.goto('./')

  await page.getByRole('button', { name: '新增筆記' }).click()
  await page.locator('.editor').click()
  await page.keyboard.type('# 週五的購物清單')

  await page.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText('已儲存')).toBeVisible()

  expect(stub.writes.at(-1)?.path).toBe('週五的購物清單.md')
})

test('goes read-only on an existing note when the network is gone', async ({ page }) => {
  const stub = await stubDrive(page, LIBRARY)
  await page.goto('./#/note/' + encodeURIComponent('待辦.md'))
  await expect(page.locator('.editor h1')).toBeVisible()

  // Opening it once put it in the offline-readable set.
  await page.goto('./#/')
  stub.setOffline(true)
  await page.goto('./#/note/' + encodeURIComponent('待辦.md'))

  // ADR-0004: an existing File has a second writer to race, and none of the machinery for
  // that race works offline. A new Note is a different matter and stays writable.
  await expect(page.getByText(/離線中，顯示的是快取版本/)).toBeVisible()
  await expect(page.locator('.editor')).toHaveAttribute('contenteditable', 'false')
})
