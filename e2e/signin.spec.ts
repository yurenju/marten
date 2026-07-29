import { expect, test } from '@playwright/test'
import { DEVICE, stubDrive } from './drive-stub'

/**
 * The device flow's browser half (ADR-0010). Worth a browser test even though the protocol
 * itself is covered by unit tests, because the two things that can go wrong here only
 * exist in a browser: the code has to reach the screen while polling continues in the
 * background, and the app has to move on by itself when approval lands — there is no page
 * load to carry it.
 */
const LIBRARY = { '待辦.md': '# 待辦\n\n- 買菜\n' }

test('shows the user code and signs in once the code is approved', async ({ page }) => {
  const stub = await stubDrive(page, LIBRARY, { signedIn: false })
  await page.goto('./')

  await page.getByRole('button', { name: '以 wspc 帳號登入' }).click()

  await expect(page.getByText(DEVICE.userCode)).toBeVisible()
  // The link carries the code, so the user never has to type it on a phone keyboard.
  await expect(page.getByRole('link', { name: '開啟授權頁面' })).toHaveAttribute(
    'href',
    DEVICE.verificationUriComplete,
  )

  stub.approveDevice()

  // No reload and no redirect: the polling promise alone moves the app on.
  await expect(page.getByRole('link', { name: /待辦/ })).toBeVisible()
})

test('lets the user give up without leaving the login screen stuck', async ({ page }) => {
  await stubDrive(page, LIBRARY, { signedIn: false })
  await page.goto('./')

  await page.getByRole('button', { name: '以 wspc 帳號登入' }).click()
  await expect(page.getByText(DEVICE.userCode)).toBeVisible()

  await page.getByRole('button', { name: '取消' }).click()
  await expect(page.getByRole('button', { name: '以 wspc 帳號登入' })).toBeVisible()
})

test('capture sign-in', async ({ page }) => {
  await stubDrive(page, LIBRARY, { signedIn: false })
  await page.goto('./')

  await page.getByRole('button', { name: '以 wspc 帳號登入' }).click()
  await expect(page.getByText(DEVICE.userCode)).toBeVisible()

  await page.screenshot({ path: 'artifacts/signin.png', fullPage: true })
})
