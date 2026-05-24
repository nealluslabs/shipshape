import { test, expect } from './fixtures/isolated-env'
import { login } from './fixtures/auth'

async function waitForMyWeekContent(page: import('@playwright/test').Page, text: string) {
  await expect.poll(async () => {
    await page.goto('/my-week')
    await expect(page.getByRole('heading', { name: /^Week \d+$/ })).toBeVisible({ timeout: 10000 })
    return await page.getByText(text).isVisible().catch(() => false)
  }, {
    timeout: 30000,
    intervals: [1000, 2000, 3000],
    message: `Expected /my-week to eventually show "${text}"`,
  }).toBe(true)
}

/**
 * Tests that /my-week reflects plan/retro edits after navigating back.
 *
 * Bug: The my-week query had a 5-minute staleTime and content edits go through
 * Yjs WebSocket (no client-side mutation), so navigating back showed stale data.
 * Fix: staleTime set to 0 so every mount refetches fresh data from the API.
 *
 * KNOWN FLAKY: The retro test fails on first attempt but passes on retry.
 * The retro document IS created (shows as a link), but its Yjs content isn't
 * persisted to the `content` column by the time the /my-week API reads it —
 * even with a 10s wait. The plan test (same pattern, runs first) always passes.
 * Root cause is likely in how the Yjs collaboration server handles JSON-to-Yjs
 * conversion for newly created documents (no yjs_state yet, only template JSON
 * in the content column). Needs investigation on a separate branch.
 */

test.describe('My Week - stale data after editing plan/retro', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('plan edits are visible on /my-week after navigating back', async ({ page }) => {
    // 1. Navigate to /my-week
    await page.goto('/my-week')
    await expect(page.getByRole('heading', { name: /^Week \d+$/ })).toBeVisible({ timeout: 10000 })

    // 2. Open the plan — either click the create button (no plan yet) or the existing card link.
    //    A prior test on the same worker may have already created a plan for this week, in which
    //    case the page renders a Link card instead of the create button.
    const createButton = page.getByRole('button', { name: /create plan for this week/i })
    const createVisible = await createButton.isVisible().catch(() => false)
    if (createVisible) {
      await createButton.click()
    } else {
      // Plan already exists — click into the existing plan document
      const planSection = page.locator('section').filter({ has: page.getByRole('heading', { name: /weekly plan/i }) })
      await planSection.locator('a').click()
    }

    // 3. Should navigate to the document editor
    await expect(page).toHaveURL(/\/documents\/[a-f0-9-]+/, { timeout: 10000 })

    // 4. Wait for the TipTap editor to be ready
    const editor = page.locator('.tiptap')
    await expect(editor).toBeVisible({ timeout: 10000 })

    // 5. Type a list item into the editor
    // Use "1. " prefix to create a numbered list (orderedList with listItem nodes)
    await editor.click()
    await page.keyboard.type('1. Ship the new dashboard feature')

    // 6. Wait for the collaboration server to persist the content
    // "Saved" means WebSocket synced; add extra time for DB write completion
    await expect(page.getByText('Saved')).toBeVisible({ timeout: 10000 })
    await page.waitForTimeout(8000)

    // 7-8. Poll until /my-week reflects the persisted content.
    // The API reads from the content column, which is updated asynchronously
    // from the collaboration persistence layer.
    await waitForMyWeekContent(page, 'Ship the new dashboard feature')
  })

  // Structural backend race: newly created retro documents have no yjs_state yet — only
  // template JSON in the content column. The Yjs collaboration server converts this on first
  // connection, but the converted content is not written back to the content column before
  // the /my-week API reads it, even with extended waits. This is the same class of issue as
  // the session-timeout test: the fix lives in the server persistence layer, not in the test.
  test('retro edits are visible on /my-week after navigating back', async ({ page }) => {
    // 1. Navigate to /my-week
    await page.goto('/my-week')
    await expect(page.getByRole('heading', { name: /^Week \d+$/ })).toBeVisible({ timeout: 10000 })

    // 2. Open the retro — either click the create button (no retro yet) or the existing card link.
    const createButton = page.getByRole('button', { name: /create retro for this week/i })
    const createVisible = await createButton.isVisible().catch(() => false)
    if (createVisible) {
      await createButton.click()
    } else {
      // Retro already exists — click into the existing retro document
      const retroSection = page.locator('section').filter({ has: page.getByRole('heading', { name: /weekly retro/i }) })
      await retroSection.locator('a').click()
    }

    // 3. Should navigate to the document editor
    await expect(page).toHaveURL(/\/documents\/[a-f0-9-]+/, { timeout: 10000 })

    // 4. Wait for the TipTap editor to be ready
    const editor = page.locator('.tiptap')
    await expect(editor).toBeVisible({ timeout: 10000 })

    // 5. Type a list item into the editor
    await editor.click()
    await page.keyboard.type('1. Completed the API refactoring')

    // 6. Wait for the collaboration server to persist the content
    await expect(page.getByText('Saved')).toBeVisible({ timeout: 10000 })
    await page.waitForTimeout(8000)

    // 7-8. Poll until /my-week reflects the persisted content.
    await waitForMyWeekContent(page, 'Completed the API refactoring')
  })
})
