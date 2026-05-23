import { expect, Page } from '@playwright/test';

export async function login(
  page: Page,
  email: string = 'dev@ship.local',
  password: string = 'admin123'
) {
  await page.context().clearCookies();
  await page.goto('/login', { waitUntil: 'domcontentloaded', timeout: 60000 });

  const setupButton = page.getByRole('button', { name: /create admin account/i });
  const signInButton = page.getByRole('button', { name: 'Sign in', exact: true });

  // The app may briefly redirect through setup or remain on login while it checks status.
  await expect(setupButton.or(signInButton)).toBeVisible({ timeout: 15000 });

  if (await setupButton.isVisible()) {
    await expect(page.locator('#name')).toBeVisible({ timeout: 10000 });
    await page.locator('#name').fill('Dev User');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(password);
    await page.locator('#confirmPassword').fill(password);
    await setupButton.click();
    await expect(page).not.toHaveURL(/\/setup$/, { timeout: 15000 });
    return;
  }

  await expect(page.locator('#email')).toBeVisible({ timeout: 10000 });
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await signInButton.click();
  await expect(page).not.toHaveURL(/\/login$/, { timeout: 15000 });
}

export async function getCsrfToken(page: Page, apiUrl: string): Promise<string> {
  const response = await page.request.get(`${apiUrl}/api/csrf-token`);
  expect(response.ok()).toBe(true);
  const { token } = await response.json();
  return token;
}

export async function loginAndGetContext(page: Page, apiUrl: string) {
  await login(page);

  const csrfToken = await getCsrfToken(page, apiUrl);
  const meResponse = await page.request.get(`${apiUrl}/api/auth/me`);
  expect(meResponse.ok()).toBe(true);
  const meData = await meResponse.json();

  return {
    csrfToken,
    userId: meData.data.user.id as string,
  };
}

export async function getPersonIdForUser(
  page: Page,
  apiUrl: string,
  userId: string
): Promise<string> {
  const response = await page.request.get(`${apiUrl}/api/documents?document_type=person`);
  expect(response.ok()).toBe(true);
  const docs = await response.json();
  const person = docs.find(
    (d: { properties?: { user_id?: string } }) => d.properties?.user_id === userId
  );
  expect(person, 'User should have an associated person document').toBeTruthy();
  return person.id as string;
}
