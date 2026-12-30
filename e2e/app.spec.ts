import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'e2e password 123';
async function register(page: Page) {
  const name = `e2e_${Math.random().toString(36).slice(2, 10)}`;
  await page.goto('/register');
  await page.getByLabel('Email').fill(`${name}@test.local`);
  await page.getByLabel('Username').fill(name);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/play\/./); // straight to a table
  return name;
}
const joinRoom = async (page: Page, room: string) => {
  await page.goto('/lobby');
  await page.getByRole('main').getByRole('listitem').filter({ hasText: room }).getByRole('button', { name: /Join|Return/ }).click();
};
const score = (page: Page) => page.getByLabel(/^Score /).textContent().then(Number);
const status = (page: Page) => page.locator('.table [role=status]');

test('a full round: two players, one result, bet, cancel, take', async ({ browser }) => {
  test.setTimeout(120_000);
  const [a, b] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
  await Promise.all([register(a), register(b)]);
  await Promise.all([joinRoom(a, 'High Tower'), joinRoom(b, 'High Tower')]);
  // Start from a fresh betting window so there is time to act.
  await expect(status(a)).toHaveText(/^Place your chips/, { timeout: 40_000 });
  await expect(a.getByRole('timer')).toHaveText(/0 : (1[2-9]|20)/, { timeout: 40_000 });

  await a.getByRole('radio', { name: '100 coin chip', exact: true }).click();
  for (let n = 0; n < 10; n++) await a.getByRole('button', { name: new RegExp(`^Number ${n},`) }).click();
  await expect.poll(() => score(a)).toBe(9_000);
  await a.getByRole('button', { name: 'Cancel Specific Bet' }).click();
  await a.getByRole('button', { name: /^Number 4,/ }).click();
  await expect.poll(() => score(a)).toBe(9_100);
  await a.getByRole('button', { name: 'Cancel Bet', exact: true }).click();
  await expect.poll(() => score(a)).toBe(10_000);
  for (let n = 0; n < 10; n++) await a.getByRole('button', { name: new RegExp(`^Number ${n},`) }).click();
  await expect.poll(() => score(a)).toBe(9_000);

  await expect(status(a)).toHaveText('Betting closed', { timeout: 25_000 });
  await expect(a.getByRole('button', { name: /^Number 1,/ })).toBeDisabled();
  await expect(status(a)).toHaveText('Congratulations!!! You Win.', { timeout: 15_000 });
  await expect(a.getByLabel('Winner 900')).toBeVisible();
  const number = (await a.getByLabel(/^Last ten/).getByRole('listitem').last().textContent())!;
  await expect(status(b)).toHaveText(`Number ${number}`);
  await a.getByRole('button', { name: 'Take' }).click();
  await expect.poll(() => score(a)).toBe(9_900);
  await expect.poll(() => score(b)).toBe(10_000);

  await a.reload();
  await expect.poll(() => score(a), { timeout: 15_000 }).toBe(9_900);
  await a.goto('/dashboard/history');
  await expect(a.getByRole('cell', { name: '-100', exact: true })).toBeVisible();
  await a.getByRole('table').getByRole('link').first().click();
  await expect(a.getByText(/Verified in your browser/)).toBeVisible({ timeout: 20_000 });
});

test('the table is horizontal on a phone held upright', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await register(page);
  await joinRoom(page, 'First Spin');
  const stage = page.locator('.stage');
  await expect(page.getByLabel(/^Score /)).toBeVisible();
  expect(await stage.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight])).toEqual([844, 390]);
  const box = (await stage.boundingBox())!;
  expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([0, 0, 390, 844]);
  // Touches must land on the turned controls.
  await expect(status(page)).toHaveText(/^Place your chips/, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Number 7,/ }).tap();
  await expect(page.getByRole('button', { name: /^Number 7,.*1 on it/ })).toBeVisible();
});

test('the wheel turns and stops on the winning number', async ({ page }) => {
  test.setTimeout(120_000);
  await register(page);
  await joinRoom(page, 'High Tower');
  // The turning ring must sit exactly in the pictured rim: its centre is at (478.6, 203.9) of 960x540.
  const [ring, table] = [(await page.getByTestId('wheel').locator('..').boundingBox())!, (await page.locator('.table').boundingBox())!];
  expect(Math.abs(((ring.x + ring.width / 2 - table.x) / table.width) * 960 - 478.6)).toBeLessThan(1);
  expect(Math.abs(((ring.y + ring.height / 2 - table.y) / table.height) * 540 - 203.9)).toBeLessThan(1);
  const angle = () => page.getByTestId('wheel').evaluate((el) => Number(el.style.transform.match(/-?[\d.]+/)?.[0] ?? 0));
  await expect(status(page)).toHaveText('Wheel spinning', { timeout: 60_000 });
  const before = await angle();
  await page.waitForTimeout(1500);
  expect(Math.abs((await angle()) - before)).toBeGreaterThan(90);
  // The centre adds the same turn again on top of the ring's.
  const [ring2, hub] = await page.getByTestId('wheel').evaluate((el) => [el.style.transform, el.querySelector<HTMLElement>('.hub')!.style.transform]);
  expect(hub).toBe(ring2);
  await expect(status(page)).toHaveText(/^Number \d$/, { timeout: 15_000 });
  await page.waitForTimeout(200);
  const number = Number((await status(page).textContent())!.match(/\d/)![0]);
  expect(Math.round(-(await angle())) % 360).toBe(number * 36);
});

test('the table fills the screen and goes full screen on the first click', async ({ page }) => {
  await register(page);
  await expect(page.getByLabel(/^Score /)).toBeVisible();
  for (const [width, height] of [[1536, 730], [1920, 1080], [844, 390], [1280, 960]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => Object.values((await page.locator('.table').boundingBox())!).map(Math.round)).toEqual([0, height === 960 ? 53 : 0, width, height === 960 ? 853 : height]);
  }
  await page.getByRole('radio', { name: '1 coin chip', exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await page.getByRole('button', { name: 'Exit' }).click();
  await expect(page).toHaveURL(/login$/);
  await expect(page.getByAltText('Please Now Login')).toBeVisible();
  expect(await page.evaluate(() => history.state?.usr ?? null)).toBeNull(); // the next player is not sent to this table
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

test('CLOSE lights up, turns red and leaves the website', async ({ page, context }) => {
  await context.route('https://www.google.com/**', (r) => r.fulfill({ body: 'outside' }));
  await page.goto('/home');
  await page.goto('/login');
  const close = page.getByRole('button', { name: 'Close' });
  await expect(close.locator('.red')).toHaveCSS('opacity', '0');
  await close.hover();
  await expect(close.locator('.red')).toHaveCSS('opacity', '1');
  await expect(close.locator('.emblem')).toHaveCSS('filter', /drop-shadow/);
  await close.click();
  await expect.poll(() => page.isClosed() || !page.url().includes('localhost')).toBe(true);
});

test('signing in, guarding pages and signing out', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/login/);
  const name = await register(page);
  await page.goto('/admin');
  await expect(page).toHaveURL(/lobby/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByAltText('Funrep')).toBeVisible(); // the logo opens first
  await expect(page.getByAltText('Please Now Login')).toBeVisible();
  await expect(page.getByRole('link')).toHaveCount(0);
  await page.getByLabel('Account').fill(name);
  await page.getByLabel('Password').fill('wrong password');
  await page.getByRole('button', { name: 'Enter' }).click();
  await expect(page.getByRole('alert')).toHaveText('Account or password is incorrect.');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Enter' }).click();
  await expect(page).toHaveURL(/play\/./);
});

test('an administrator can manage players and rooms', async ({ browser }) => {
  test.setTimeout(200_000);
  test.skip(!process.env.ADMIN_EMAIL, 'ADMIN_EMAIL and ADMIN_PASSWORD are needed');
  const [playerPage, page] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
  const name = await register(playerPage);
  await page.goto('/login');
  await page.getByLabel('Account').fill(process.env.ADMIN_EMAIL!);
  await page.getByLabel('Password').fill(process.env.ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Enter' }).click();
  await expect(page).toHaveURL(/admin$/); // administrators go to their page, not a table

  // The player bets on 7, the admin sees it and stops the wheel there.
  await joinRoom(playerPage, 'First Spin');
  await expect(status(playerPage)).toHaveText(/^Place your chips/, { timeout: 60_000 });
  await expect(playerPage.getByRole('timer')).toHaveText(/0 : ([1-4]\d)/, { timeout: 60_000 });
  await playerPage.getByRole('button', { name: /^Number 7,/ }).click();
  const control = page.getByRole('region', { name: 'First Spin' });
  await expect(control.getByRole('button', { name: /^Stop on 7\. [1-9]/ })).toBeVisible({ timeout: 10_000 });
  await control.getByRole('button', { name: /^Stop on 7/ }).click();
  await expect(control.getByRole('status')).toHaveText('The wheel will stop on 7.');
  await expect(status(playerPage)).toHaveText('Congratulations!!! You Win. Chosen by admin.', { timeout: 70_000 });
  await playerPage.getByRole('button', { name: 'Take' }).click();
  await expect.poll(() => score(playerPage)).toBe(10_008);

  await page.goto('/admin/players');
  await page.getByRole('button', { name: 'New player account' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Account 00\d{6} Password [A-Z]{8}/ })).toBeVisible();
  await page.getByLabel('Search').fill(name);
  await page.getByRole('button', { name, exact: true }).click();
  await page.getByLabel('Test coins to add').fill('500');
  await page.getByLabel('Reason', { exact: true }).fill('e2e');
  await page.getByRole('button', { name: 'Apply coins' }).click();
  await expect(page.getByText('10,508 coins.')).toBeVisible();

  await page.goto('/admin/rooms');
  await page.getByRole('button', { name: 'Create room' }).click();
  const room = `Private ${name.slice(4)}`;
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(room);
  await dialog.getByLabel('Type').selectOption('PRIVATE');
  await dialog.getByRole('button', { name: 'Create room' }).click();
  const code = (await page.getByRole('row').filter({ hasText: room }).locator('.font-mono').textContent())!;
  await joinRoom(playerPage, room);
  await playerPage.getByRole('textbox', { name: 'Access code' }).fill(code);
  await playerPage.getByRole('button', { name: 'Join room' }).last().click();
  await expect(playerPage.getByLabel(/^Score /)).toHaveText('10508.00');

  await page.getByRole('button', { name: room }).click();
  await dialog.getByLabel('Status').selectOption('CLOSED');
  await dialog.getByRole('button', { name: 'Save room' }).click();
  await expect(page.getByRole('row').filter({ hasText: room })).toContainText('Closed');
  for (const tab of ['', '/rounds', '/wallet', '/reports', '/logs', '/settings']) {
    await page.goto(`/admin${tab}`);
    await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  }
});
