import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'e2e password 123';
/** From the page after login to a table. */
async function openGame(page: Page) {
  await expect(page).toHaveURL(/menu$/);
  await page.getByRole('button', { name: 'Fun Target' }).click();
  await expect(page).toHaveURL(/play\/./);
}
async function register(page: Page) {
  const name = `e2e_${Math.random().toString(36).slice(2, 10)}`;
  await page.goto('/register');
  await page.getByLabel('Email').fill(`${name}@test.local`);
  await page.getByLabel('Username').fill(name);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await openGame(page);
  return name;
}
const joinRoom = async (page: Page, room: string) => {
  await page.goto('/lobby');
  await page.getByRole('main').getByRole('listitem').filter({ hasText: room }).getByRole('button', { name: /Join|Return/ }).click();
};
const score = (page: Page) => page.getByLabel(/^Score /).textContent().then(Number);
const status = (page: Page) => page.locator('.table [role=status]');

test('a full round: two players, one result, bet, cancel, take', async ({ browser }) => {
  test.setTimeout(200_000);
  const [a, b] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
  // Notes the length of every recording that is played.
  await a.addInitScript(() => {
    const play = AudioBufferSourceNode.prototype.start;
    (window as any).played = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      (window as any).played.push(this.buffer!.duration);
      if (Math.abs(this.buffer!.duration - 2.11) < 0.02) (window as any).playedAt = performance.now();
      return play.apply(this, args);
    };
  });
  await Promise.all([register(a), register(b)]);
  await Promise.all([joinRoom(a, 'Gold Wheel'), joinRoom(b, 'Gold Wheel')]);
  // Start from a fresh betting window so there is time to act.
  await expect(status(a)).toHaveText('Please Bet to Start Game. Minimum Bet=1', { timeout: 70_000 });
  await expect(a.getByRole('timer')).toHaveText(/0 : 4[1-5]/, { timeout: 70_000 });

  await expect(a.getByRole('button', { name: 'Prev Bet' })).toBeVisible();
  await a.getByRole('radio', { name: '100 coin chip', exact: true }).click();
  await expect(status(a)).toHaveText('You can either make Bet or Press BETOK Button');
  for (let n = 0; n < 10; n++) await a.getByRole('button', { name: new RegExp(`^Number ${n},`) }).click();
  await expect.poll(() => score(a)).toBe(49_000);
  await a.getByRole('button', { name: 'Cancel Specific Bet' }).click();
  await a.getByRole('button', { name: /^Number 4,/ }).click();
  await expect.poll(() => score(a)).toBe(49_100);
  await expect(a.getByTestId(/^knob-/)).toHaveCount(9);
  expect(await a.getByTestId('knob-1').evaluate((el) => getComputedStyle(el).animationName)).toBe('none'); // steady dark green
  await a.getByRole('button', { name: 'Cancel Bet', exact: true }).click();
  await expect.poll(() => score(a)).toBe(50_000);
  for (let n = 0; n < 10; n++) await a.getByRole('button', { name: new RegExp(`^Number ${n},`) }).click();
  await expect.poll(() => score(a)).toBe(49_000);
  await a.getByRole('button', { name: 'Bet Ok' }).click();
  await expect(a.getByRole('button', { name: 'Bet Ok' })).toHaveClass(/flash/);
  await expect(a.getByRole('button', { name: 'Bet Ok' })).not.toHaveClass(/flash|blink/); // it stops by itself
  await expect(status(a)).toHaveText('Your Bet Has Been Accepted.');

  await expect(status(b)).toHaveText('Please Bet to Start Game. Minimum Bet=1');
  await expect(b.getByRole('timer')).toHaveText(/0 : 3\d/, { timeout: 15_000 });
  await expect(a.getByRole('button', { name: /^Number 1,/ })).toBeDisabled({ timeout: 45_000 });
  await expect(a.getByRole('timer')).toHaveText('0 : 10');
  for (const name of ['Cancel Bet', 'Cancel Specific Bet', 'Bet Ok']) await expect(a.getByRole('button', { name, exact: true })).toBeDisabled();
  await expect(status(a)).toHaveText('Your Bet Has Been Accepted.');
  await expect(status(b)).toHaveText('Betting closed'); // nothing was bet here
  await expect(a.getByRole('button', { name: /^Number 1,/ })).toBeDisabled();
  for (const page of [a, b]) await expect(status(page)).toHaveText('For amusement only no cash value.', { timeout: 15_000 });
  await expect(status(a)).toHaveText('Congratulations!!! You Win.', { timeout: 40_000 });
  const reward = Number(await a.getByLabel(/^Winner /).textContent());
  expect([900, 1800]).toContain(reward); // 1800 if the ball stopped on the double bonus
  const number = (await a.getByLabel(/^Last ten/).getByRole('listitem').last().textContent())!;
  await expect(status(b)).toHaveText(`Number ${number}`);
  const take = a.getByRole('button', { name: 'Take' });
  await expect(b.getByTestId(/^knob-/)).toHaveText(number); // only the winning knob blinks
  const blinks = (page: Page) => page.getByTestId(`knob-${number}`).evaluate((el) => getComputedStyle(el).animationName === 'none' ? 'no' : getComputedStyle(el).animationIterationCount);
  const stone = (page: Page) => page.getByTestId('stone'); // red, at the top of the wheel
  for (const page of [a, b]) {
    expect(await blinks(page)).toBe('infinite'); // its own colour and dark green
    await expect(stone(page)).toBeVisible();
  }
  await expect(b.getByRole('button', { name: 'Prev Bet' })).toHaveClass(/blink/);
  await expect(a.getByRole('button', { name: 'Prev Bet' })).not.toHaveClass(/blink/); // only Take blinks after a win
  // The other nine numbers lose their green and their amounts as soon as the wheel stops.
  await expect(a.getByTestId(/^knob-/)).toHaveText(number);
  await expect(a.locator('.table span.serif')).toHaveText('100');
  await expect(take).toHaveClass(/blink/); // blinking
  // Not taken: nothing is paid, and both keep blinking in the next round.
  await expect(status(a)).toHaveText('Please press Take to collect your win first.', { timeout: 15_000 });
  // No number takes a bet until the win is taken, by touch, by key or with Prev Bet.
  await a.getByRole('button', { name: /^Number 1,/ }).click();
  await a.keyboard.press('2');
  await expect(a.getByRole('button', { name: 'Prev Bet' })).not.toHaveClass(/blink/);
  await a.getByRole('button', { name: 'Prev Bet' }).click();
  await a.waitForTimeout(1000);
  expect(await score(a)).toBe(49_000);
  await expect(a.getByLabel('Total bet 0', { exact: true })).toBeVisible();
  await expect(take).toHaveClass(/blink/);
  expect(await blinks(a)).toBe('infinite');
  // A bet stops the winning number, Prev Bet and the stone.
  await expect(stone(b)).toBeVisible();
  await b.getByRole('button', { name: new RegExp(`^Number ${number},`) }).click();
  await expect(stone(b)).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'Bet Ok' })).toHaveClass(/blink/); // until it is pressed
  expect(await blinks(b)).toBe('no');
  await expect.poll(() => score(b)).toBe(49_999);
  await b.getByRole('button', { name: 'Cancel Bet', exact: true }).click();
  await a.reload();
  await expect(take).toHaveClass(/blink/, { timeout: 15_000 });
  const takeSounds = () => a.evaluate(() => (window as any).played.filter((s: number) => Math.abs(s - 2.11) < 0.02).length);
  expect(await takeSounds()).toBe(0);
  // Notes every score and winner shown from here on.
  await a.evaluate(() => {
    const shown: string[] = ((window as any).shown = []);
    (window as any).times = [];
    const look = () => {
      const now = ['Score', 'Winner'].map((l) => Number(document.querySelector(`[aria-label^="${l} "]`)!.textContent)).join();
      if (now !== shown.at(-1)) {
        shown.push(now);
        (window as any).times.push(performance.now() - (window as any).playedAt);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await take.click();
  await expect.poll(takeSounds).toBe(1); // the chime and the coins being counted
  await expect(take).not.toHaveClass(/blink/);
  await expect(a.getByRole('button', { name: 'Prev Bet' })).toHaveClass(/blink/);
  await expect(a.getByTestId(/^knob-/)).toHaveText(number);
  await expect.poll(() => score(a)).toBe(49_000 + reward);
  // The win moved from Winner to Score in nine equal steps, one for each coin in the sound.
  expect(await a.evaluate(() => (window as any).shown)).toEqual(Array.from({ length: 10 }, (_, i) => `${49_000 + (reward / 9) * i},${reward - (reward / 9) * i}`));
  const late = await a.evaluate(() => (window as any).times.slice(1).map((t: number, i: number) => t - [681, 840, 999, 1159, 1321, 1479, 1641, 1799, 1961][i]!));
  for (const ms of late) expect(Math.abs(ms)).toBeLessThan(80); // each step is on its coin
  await expect.poll(() => score(b)).toBe(50_000);
  await a.getByRole('button', { name: /^Number 1,/ }).click(); // taken: bets are open again
  await expect.poll(() => score(a)).toBe(49_000 + reward - 1);
  await a.getByRole('button', { name: 'Cancel Bet', exact: true }).click();
  await expect.poll(() => score(a)).toBe(49_000 + reward);

  await a.reload();
  await expect.poll(() => score(a), { timeout: 15_000 }).toBe(49_000 + reward);
  await a.goto('/dashboard/history');
  await expect(a.getByRole('cell', { name: reward === 1800 ? '+800' : '-100', exact: true })).toBeVisible();
  await a.getByRole('table').getByRole('link').first().click();
  await expect(a.getByText(/Verified in your browser/)).toBeVisible({ timeout: 20_000 });
});

test('the table is horizontal on a phone held upright', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await register(page);
  await joinRoom(page, 'Gold Wheel');
  const stage = page.locator('.stage');
  await expect(page.getByLabel(/^Score /)).toBeVisible();
  expect(await stage.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight])).toEqual([844, 390]);
  const box = (await stage.boundingBox())!;
  expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([0, 0, 390, 844]);
  // Touches must land on the turned controls.
  await expect(status(page)).toHaveText(/^Please Bet/, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Number 7,/ }).tap();
  await expect(page.getByRole('button', { name: /^Number 7,.*1 on it/ })).toBeVisible();
});

test('the wheel turns and stops on the winning number', async ({ page }) => {
  test.setTimeout(120_000);
  await register(page);
  await joinRoom(page, 'Gold Wheel');
  // The turning ring must sit exactly in the pictured rim: its centre is at (478.6, 203.9) of 960x540.
  const [ring, table] = [(await page.getByTestId('wheel').locator('..').boundingBox())!, (await page.locator('.table').boundingBox())!];
  expect(Math.abs(((ring.x + ring.width / 2 - table.x) / table.width) * 960 - 478.6)).toBeLessThan(1);
  expect(Math.abs(((ring.y + ring.height / 2 - table.y) / table.height) * 540 - 203.9)).toBeLessThan(1);
  const angle = () => page.getByTestId('wheel').evaluate((el) => {
    const m = new DOMMatrix(getComputedStyle(el).transform);
    return (Math.atan2(m.b, m.a) * 180) / Math.PI;
  });
  await expect(status(page)).not.toHaveText('For amusement only no cash value.', { timeout: 15_000 }); // a spin seen from its start
  await expect(status(page)).toHaveText('For amusement only no cash value.', { timeout: 60_000 });
  await page.waitForTimeout(1500);
  // About 33 degrees in 100 ms at full speed, clockwise.
  const turnedBy = await page.getByTestId('wheel').evaluate(async (el) => {
    const angle = () => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return [(Math.atan2(m.b, m.a) * 180) / Math.PI, Number(document.timeline.currentTime)] as const;
    };
    const [from, start] = angle();
    await new Promise((done) => setTimeout(done, 200));
    const [to, end] = angle();
    return ((((to - from) % 360) + 360) % 360) / (end - start);
  });
  expect(turnedBy).toBeGreaterThan(0.28);
  expect(turnedBy).toBeLessThan(0.4);
  const ball = () => page.getByTestId('ball').getAttribute('data-angle').then(Number);
  const turned = await ball();
  await expect(page.locator('.stone, .knob, .right.blink')).toHaveCount(0); // nothing blinks while it turns
  await page.waitForTimeout(200);
  expect(await ball()).not.toBe(turned); // the centre ball turns by itself
  await expect(status(page)).toHaveText(/^Number \d$/, { timeout: 15_000 });
  await page.waitForTimeout(200);
  expect((await ball()) % 120).toBe(0); // one of the four pictures faces the player
  const number = Number((await status(page).textContent())!.match(/\d/)![0]);
  expect(((Math.round(-(await angle())) % 360) + 360) % 360).toBe(number * 36);
});

test('one clock runs from 59 to 0: it ticks, flashes from 14 to 10, and the wheel runs from 0 to 52', async ({ page }) => {
  test.setTimeout(200_000);
  // Counts the clock's ticks: each plays a short recording.
  await page.addInitScript(() => {
    (window as any).sounds = 0;
    // The wheel's own sound is one recording: 8 seconds of turning, then a chime.
    const play = AudioBufferSourceNode.prototype.start;
    (window as any).spins = [];
    AudioBufferSourceNode.prototype.start = function (...a) {
      if (this.buffer!.duration < 1) {
        (window as any).sounds++;
        return play.apply(this, a);
      }
      const data = this.buffer!.getChannelData(0);
      (window as any).spins.push({ seconds: this.buffer!.duration, peak: data.reduce((m, v) => Math.max(m, Math.abs(v)), 0) });
      return play.apply(this, a);
    };
  });
  await register(page);
  await joinRoom(page, 'Gold Wheel');
  await page.getByRole('radio', { name: '100 coin chip', exact: true }).click();
  const log = await page.evaluate(
    () =>
      new Promise<{ s: number; at: number; hurry: boolean; moved: boolean; sounds: number }[]>((done) => {
        const out: { s: number; at: number; hurry: boolean; moved: boolean; sounds: number }[] = [];
        const wheel = document.querySelector<HTMLElement>('[data-testid=wheel]')!;
        let last = -1;
        let angle = '';
        const look = () => {
          const s = Number(document.querySelector('[role=timer]')!.textContent!.split(':')[1]);
          if (s !== last) out.push({ s, at: performance.now(), hurry: !!document.querySelector('[data-testid=hurry]'), moved: false, sounds: (window as any).sounds });
          // Skip the edges of a second, where the last frame of a spin may fall.
          else if (performance.now() - out.at(-1)!.at > 150 && getComputedStyle(wheel).transform !== angle) out.at(-1)!.moved = true;
          last = s;
          angle = getComputedStyle(wheel).transform;
          if (out.length > 66) done(out);
          else requestAnimationFrame(look);
        };
        look();
      }),
  );
  const full = log.slice(1, -1); // the first and last were seen only in part
  for (let i = 1; i < full.length; i++) {
    expect(full[i]!.s).toBe((full[i - 1]!.s + 59) % 60);
    expect(Math.abs(full[i]!.at - full[i - 1]!.at - 1000), `second ${full[i]!.s}, number ${i} seen`).toBeLessThan(400);
    expect(full[i]!.sounds).toBeGreaterThan(full[i - 1]!.sounds);
  }
  const spins = await page.evaluate(() => (window as any).spins as { seconds: number; peak: number }[]);
  expect(spins.length).toBeGreaterThan(0);
  expect(spins.length).toBeLessThan(4);
  for (const s of spins) {
    expect(s.seconds).toBeGreaterThan(8);
    expect(s.seconds).toBeLessThan(9);
    expect(s.peak).toBeGreaterThan(0.2);
    expect(s.peak).toBeLessThan(1); // not distorted
  }
  expect(new Set(full.filter((x) => x.hurry).map((x) => x.s))).toEqual(new Set([14, 13, 12, 11, 10]));
  expect(new Set(full.filter((x) => x.moved).map((x) => x.s))).toEqual(new Set([0, 59, 58, 57, 56, 55, 54, 53]));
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
  await expect(page).toHaveURL(/menu$/);
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/login$/);
  await expect(page.getByRole('status')).toHaveText('Logged out successfully!');
  expect(await page.evaluate(() => history.state?.usr ?? null)).toBeNull(); // the next player is not sent to this table
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

test('Enter looks the same under the pointer and while the login is checked', async ({ page }) => {
  await page.route('**/api/**/login', () => {}); // never answered, so the button stays as it is after the click
  await page.goto('/home');
  await page.goto('/login');
  const enter = page.getByRole('button', { name: 'Enter' });
  await page.locator('.login input').first().fill('12345');
  await page.locator('.login input').nth(1).fill('password 123');
  await page.waitForTimeout(700); // the page fades in
  const area = (await enter.boundingBox())!;
  const look = () => page.screenshot({ clip: area });
  const before = await look();
  await enter.hover();
  await page.waitForTimeout(300);
  expect((await look()).equals(before)).toBe(true);
  await enter.click();
  await expect(enter).toBeDisabled();
  await page.waitForTimeout(300);
  expect((await look()).equals(before)).toBe(true);
});

test('CLOSE lights up, turns red and leaves the website', async ({ page, context }) => {
  await context.route('https://www.google.com/**', (r) => r.fulfill({ body: 'outside' }));
  await page.goto('/home');
  await page.goto('/login');
  const close = page.getByRole('button', { name: 'Close' });
  await expect(close.locator('.red')).toHaveCSS('opacity', '0');
  await close.hover();
  await expect(close.locator('.red')).toHaveCSS('opacity', '1');
  await expect(close.locator('.light')).toHaveCSS('opacity', '1');
  await close.click();
  await expect.poll(() => page.isClosed() || !page.url().includes('localhost')).toBe(true);
});

test('the menu and the table open at once, with no loading text or lobby link', async ({ page, browser }) => {
  const name = await register(page);
  const player = await (await browser.newContext()).newPage();
  await player.routeWebSocket(/socket\.io/, () => {}); // the server never answers, so the opening picture stays
  await player.goto('/login');
  await player.evaluate(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = []) as string[];
    new MutationObserver(() => seen.push(document.body.innerText)).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await player.getByLabel('Account').fill(`${name}@test.local`);
  await player.getByLabel('Password').fill(PASSWORD);
  await player.getByRole('button', { name: 'Enter' }).click();
  await openGame(player);
  await expect(player.locator('.table')).toBeVisible();
  const seen = await player.evaluate(() => (window as unknown as { seen: string[] }).seen.join('\n'));
  expect(seen).not.toMatch(/loading|opening|seat|signing|lobby/i);
  await expect(player.getByRole('link')).toHaveCount(0);
  await player.reload();
  await expect(player.locator('.table')).toBeVisible();
  await expect(player.getByRole('link')).toHaveCount(0);
});

test('the page after login: points, only Fun Target, point transfer form, settings, logout', async ({ page }) => {
  const name = await register(page);
  await page.getByRole('button', { name: 'Exit' }).click();
  await expect(page.getByLabel('Logged ID')).toHaveText(name);
  await expect(page.getByLabel('Points', { exact: true })).toHaveText('50000.00');
  await expect(page.locator('.game')).toHaveText(['Fun Target']);

  await page.getByRole('button', { name: 'Point Transfer' }).click();
  const form = page.getByRole('dialog', { name: 'Point transfer' });
  await form.getByLabel('To account number').fill('00230615');
  await form.getByLabel('PIN').fill('1234');
  await form.getByLabel('Amount').fill('10');
  await form.getByRole('button', { name: 'Transfer' }).click();
  await expect(form.getByRole('status')).toHaveText('You have no PIN yet. Ask the administrator for one.');
  await form.getByRole('button', { name: 'Close' }).click();
  await expect(form).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByRole('combobox')).toHaveValue('en');
  await expect(settings.getByRole('option')).toHaveText(['Marathi', 'Hindi', 'English', 'Gujarati']);
  await settings.getByRole('combobox').selectOption('hi');
  await expect(settings.getByRole('heading')).toHaveText('सेटिंग्स');
  await settings.getByRole('button', { name: 'ठीक है' }).click();
  await page.reload(); // the choice is kept
  await expect(page.getByRole('button', { name: 'प्रामाणिकता जांचें' })).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await settings.getByRole('combobox').selectOption('en');
  await settings.getByRole('button', { name: 'Ok' }).click();
  await expect(settings).toHaveCount(0);

  await page.getByRole('button', { name: 'Check Authenticity' }).click();
  await expect(page).toHaveURL(/fairness$/);
  await page.getByRole('link', { name: 'Back to games' }).click();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('.result')).toHaveText('Please Wait...');
  await expect(page.locator('.glow')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'OK' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Logged ID')).toHaveText(name);
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/login$/);
  await expect(page.getByRole('status')).toHaveText('Logged out successfully!');
});

test('Settings, Refresh and Logout work on a phone, also when the finger lands beside the text', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })).newPage();
  await register(page);
  await page.getByRole('button', { name: 'Exit' }).click();
  await expect(page.getByLabel('Logged ID')).toBeVisible();
  const tapAbove = async (name: string, by: number) => {
    const r = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    await page.touchscreen.tap(r.x + r.width / 2, r.y - by);
  };
  await tapAbove('Settings', 7);
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Ok' }).tap();
  await tapAbove('Refresh', 20);
  await expect(page.locator('.result')).toHaveText('Please Wait...');
  await expect(page.locator('.result')).toHaveText('OK');
  await tapAbove('Logout', 20);
  await expect(page).toHaveURL(/login$/);
});

test('holding a number adds chips until it is let go', async ({ page }) => {
  test.setTimeout(100_000);
  await register(page);
  await page.getByRole('radio', { name: '1 coin chip', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveText(/0 : (2[7-9]|[34]\d)/, { timeout: 70_000 });
  const total = async () => Number(await page.getByLabel(/^Total bet/).textContent());
  const three = page.getByRole('button', { name: /^Number 3,/ });
  for (let n = 1; n <= 5; n++) {
    await three.click();
    await expect(page.locator('.table span.serif')).toHaveText(String(n)); // every press shows on the number
  }
  expect(await total()).toBe(5);
  const seven = page.getByRole('button', { name: /^Number 7,/ });
  await seven.hover();
  await page.mouse.down();
  await page.waitForTimeout(700);
  const early = await total();
  expect(early).toBeGreaterThan(8);
  await page.waitForTimeout(700);
  expect(await total()).toBeGreaterThan(early + 3);
  // No light on the number while it is pressed, nor a ring around it when a key is used.
  const look = () => seven.evaluate((el) => [getComputedStyle(el).backgroundImage, getComputedStyle(el).outlineStyle]);
  expect(await look()).toEqual(['none', 'none']);
  await page.mouse.up();
  const end = await total();
  await expect(status(page)).toHaveText(/BETOK/);
  await page.waitForTimeout(1500);
  expect(await total()).toBe(end); // let go: no more, and the server took them all
  await expect(page.getByLabel(/^Score/)).toHaveText(`${50000 - end}.00`);
  await page.getByRole('button', { name: /^Number 7,/ }).click(); // a tap still adds one
  expect(await total()).toBe(end + 1);
  await page.keyboard.press('7');
  expect(await total()).toBe(end + 2);
  // A key held down adds chips until it is let go, like a finger.
  await page.keyboard.down('9');
  await page.waitForTimeout(1000);
  const some = await total();
  expect(some).toBeGreaterThan(end + 5);
  await page.keyboard.up('9');
  const all = await total();
  await page.waitForTimeout(500);
  expect(await total()).toBe(all);
  await expect(page.getByRole('button', { name: /^Number 9,/ })).toHaveAccessibleName(new RegExp(` ${all - end - 2} on it`));
  expect(await look()).toEqual(['none', 'none']);
});

test('the app is called FunGame, and the logo shows only for a moment before the login', async ({ page, request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect([manifest.name, manifest.short_name]).toEqual(['FunGame', 'FunGame']);
  for (const icon of manifest.icons) expect((await request.get(icon.src)).headers()['content-type']).toBe('image/png');
  await page.goto('/');
  await expect(page).toHaveTitle('FunGame');
  await page.getByAltText('Funrep').waitFor();
  const shown = Date.now();
  await expect(page.getByLabel('Account')).toBeVisible();
  expect(Date.now() - shown).toBeLessThan(1500);
  await expect(page.getByLabel('Account')).not.toHaveAttribute('placeholder');
});

test('closing the website ends the login, reloading does not', async ({ page, context }) => {
  await register(page);
  await page.reload();
  await expect(page.locator('.table')).toBeVisible();
  expect((await context.cookies()).find((c) => c.name === 'ft_refresh')!.expires).toBe(-1); // gone when the browser closes
  await page.close();
  const again = await context.newPage();
  await again.goto('/menu');
  await expect(again).toHaveURL(/login$/);
  await expect(again.getByText('Please Now Login')).toBeVisible();
});

test('three spins without a bet log the player out', async ({ page }) => {
  // The rounds are sent by the test, as three real ones take three minutes.
  let send = (_: string) => {};
  let round: { id: string } | undefined;
  await page.routeWebSocket(/socket\.io/, (ws) => {
    const server = ws.connectToServer();
    send = (m) => ws.send(m);
    server.onMessage((m) => {
      if (typeof m === 'string' && m.startsWith('42["room:state"')) round = JSON.parse(m.slice(2))[1].round;
      ws.send(m);
    });
  });
  await register(page);
  await expect(page.getByRole('timer')).toBeVisible();
  await expect.poll(() => round).toBeTruthy();
  const spin = (id: string) => {
    for (const event of ['game:betting-closed', 'game:round-completed']) send(`42${JSON.stringify([event, { round: { ...round, id }, serverTime: Date.now() }])}`);
  };
  spin('one');
  spin('two');
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/play/);
  spin('three');
  await expect(page).toHaveURL(/login$/);
  await expect(page.getByRole('status')).toHaveText('Logged out successfully!');
  await page.goto('/menu');
  await expect(page).toHaveURL(/login$/);
});

test('points go from one account to another: receive, reject and cancel', async ({ browser, request }) => {
  test.skip(!process.env.ADMIN_EMAIL, 'ADMIN_EMAIL and ADMIN_PASSWORD are needed');
  const api = async (path: string, data: object, token = '') => {
    const res = await request.post(`/api/v1${path}`, { data, headers: { Authorization: `Bearer ${token}`, Origin: 'http://localhost:5173' } });
    expect(res.ok()).toBe(true);
    return (await res.json()).data;
  };
  const { accessToken } = await api('/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  const signIn = async () => {
    const made = await api('/admin/users', {}, accessToken);
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 738 } })).newPage();
    await page.goto('/login');
    await page.getByLabel('Account').fill(made.account);
    await page.getByLabel('Password').fill(made.password);
    await page.getByRole('button', { name: 'Enter' }).click();
    await expect(page.getByLabel('Logged ID')).toHaveText(`GK${made.account}`);
    return { ...made, page } as { account: string; pin: string; page: Page };
  };
  const [a, b] = await Promise.all([signIn(), signIn()]);
  const points = (p: Page) => p.getByLabel('Points', { exact: true });
  const [incoming, outgoing] = [b.page.getByRole('list', { name: 'Receivables' }).getByRole('listitem'), a.page.getByRole('list', { name: 'Transferables' }).getByRole('listitem')];
  const answer = (p: Page) => p.locator('.result');

  await a.page.getByRole('button', { name: 'Point Transfer' }).click();
  const form = a.page.getByRole('dialog', { name: 'Point transfer' });
  const send = async (amount: number, pin = a.pin) => {
    await form.getByLabel('To account number').fill(b.account);
    await form.getByLabel('PIN').fill(pin);
    await form.getByLabel('Amount').fill(String(amount));
    await form.getByRole('button', { name: 'Transfer' }).click();
  };
  await send(100, a.pin === '0000' ? '1111' : '0000');
  await expect(form.getByRole('status')).toHaveText('The PIN is not right.');
  for (const amount of [100, 200, 300]) {
    await send(amount);
    await expect(form.getByRole('status')).toHaveText(`${amount} points sent to GK${b.account}`);
  }
  await form.getByRole('button', { name: 'Close' }).click();
  await expect(points(a.page)).toHaveText('49400.00');
  await expect(outgoing).toHaveCount(3);
  await expect(incoming).toHaveCount(3, { timeout: 10_000 }); // appears by itself
  await expect(points(b.page)).toHaveText('50000.00');

  await b.page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(answer(b.page)).toHaveText('Select a transfer first');
  await incoming.filter({ hasText: '100' }).getByRole('checkbox').check();
  await b.page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(answer(b.page)).toHaveText('Points received');
  await expect(points(b.page)).toHaveText('50100.00');
  await incoming.filter({ hasText: '200' }).getByRole('checkbox').check();
  await b.page.getByRole('button', { name: 'Reject receivables' }).click();
  await expect(answer(b.page)).toHaveText('Points sent back');
  await expect(points(a.page)).toHaveText('49600.00', { timeout: 10_000 });
  await a.page.getByLabel('Select all transferables').check();
  await a.page.getByRole('button', { name: 'Reject transferables' }).click();
  await expect(answer(a.page)).toHaveText('Transfer cancelled');
  await expect(points(a.page)).toHaveText('49900.00');
  await expect(incoming).toHaveCount(0, { timeout: 10_000 });
});

test('signing in, guarding pages and signing out', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/login/);
  const name = await register(page);
  await page.goto('/admin');
  await expect(page).toHaveURL(/lobby/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByAltText('Funrep')).toBeVisible(); // the logo opens first
  await expect(page.getByRole('status')).toHaveText('Logged out successfully!');
  await expect(page.getByRole('link')).toHaveCount(0);
  await page.getByLabel('Account').fill(name);
  await page.getByLabel('Password').fill('wrong password');
  await page.getByRole('button', { name: 'Enter' }).click();
  await expect(page.getByRole('alert')).toHaveText('Account or password is incorrect.');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Enter' }).click();
  await openGame(page);
});

test('after a loss: Game Over, Prev Bet blinks until an amount is picked, and repeats the bet', async ({ page, request }) => {
  test.setTimeout(150_000);
  test.skip(!process.env.ADMIN_EMAIL, 'ADMIN_EMAIL and ADMIN_PASSWORD are needed');
  // A private room with short rounds, where the number is chosen so that the player loses.
  const api = async (method: string, path: string, data: object, token = '') => {
    const res = await request.fetch(`/api/v1${path}`, { method, data, headers: { Authorization: `Bearer ${token}`, Origin: 'http://localhost:5173' } });
    expect(res.ok()).toBe(true);
    return (await res.json()).data;
  };
  const { accessToken } = await api('POST', '/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  const name = await register(page);
  const room = await api('POST', '/admin/rooms', { name: `Loss ${name.slice(4)}`, category: 'PRIVATE', capacity: 5, config: { bettingMs: 10_000, lockMs: 2_000, spinMs: 3_000 } }, accessToken);
  await joinRoom(page, room.name);
  await page.getByRole('textbox', { name: 'Access code' }).fill(room.accessCode);
  await page.getByRole('button', { name: 'Join room' }).last().click();
  await expect(page).toHaveURL(new RegExp(room.id));
  await expect(page.getByRole('heading', { name: room.name })).toBeAttached();
  const lose = async () => {
    const rooms = await (await request.get('/api/v1/admin/control', { headers: { Authorization: `Bearer ${accessToken}` } })).json();
    const { round } = rooms.data.find((r: { id: string }) => r.id === room.id);
    await api('PATCH', `/admin/control/${round.id}`, { number: 3 }, accessToken);
  };
  const prev = page.getByRole('button', { name: 'Prev Bet' });
  const seven = page.getByRole('button', { name: /^Number 7,/ });
  await page.getByRole('radio', { name: '5 coin chip', exact: true }).click();
  await seven.click();
  await lose();

  // Pressed as soon as the wheel stops: the same bet is placed when betting opens.
  await expect(status(page)).toHaveText(/^Game Over\. Press PrevBetOK Button or Make Bet/, { timeout: 30_000 });
  await expect(prev).toHaveClass(/blink/);
  await prev.click();
  await expect(status(page)).toHaveText('Your previous bet will be placed when betting opens.');
  await expect(seven).toHaveAccessibleName(/ 5 on it/, { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Bet Ok' })).toBeEnabled({ timeout: 15_000 });
  await expect.poll(() => score(page)).toBe(49_990);
  await lose();

  // Left alone, it keeps blinking into the next round until an amount is picked.
  await expect(status(page)).toHaveText(/^Game Over/, { timeout: 30_000 });
  await expect(seven).toBeEnabled({ timeout: 15_000 });
  await expect(status(page)).toHaveText('Game Over. Press PrevBetOK Button or Make Bet');
  await expect(prev).toHaveClass(/blink/);
  await page.getByRole('radio', { name: '10 coin chip', exact: true }).click();
  await expect(status(page)).toHaveText('You can either make Bet or Press BETOK Button');
  await expect(page.getByRole('button', { name: 'Bet Ok' })).not.toHaveClass(/blink/);
  await api('PATCH', `/admin/rooms/${room.id}`, { status: 'CLOSED' }, accessToken);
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

  // A room of its own, so choosing its number does not disturb the other tests.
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
  await expect(playerPage.getByLabel(/^Score /)).toHaveText('50000.00');

  // The player bets on 7, the admin sees it, chooses 4, and changes that to 7 while the wheel turns. The picture is the double bonus.
  await page.goto('/admin/control');
  await expect(page.getByRole('region', { name: 'Gold Wheel' })).toBeVisible();
  await expect(page.getByRole('region', { name: /First Spin|High Tower/ })).toHaveCount(0);
  await expect(status(playerPage)).toHaveText(/^Please Bet/, { timeout: 60_000 });
  await expect(playerPage.getByRole('timer')).toHaveText(/0 : (2[5-9]|[34]\d)/, { timeout: 60_000 });
  await playerPage.getByRole('button', { name: /^Number 7,/ }).click();
  const control = page.getByRole('region', { name: room });
  await expect(control.getByRole('button', { name: /^Stop on 7\. [1-9]/ })).toBeVisible({ timeout: 10_000 });
  await control.getByRole('button', { name: /^Stop on 4/ }).click();
  await expect(control.getByRole('status')).toHaveText('The wheel will stop on 4.');
  await control.getByRole('button', { name: 'Show Double Bonus' }).click();
  await expect(control.getByText('The ball will stop on Double Bonus.')).toBeVisible();
  await expect(control.getByRole('status')).toHaveText(/^Number 4, chosen by admin\. You can still change it for \d s\.$/, { timeout: 70_000 });
  await control.getByRole('button', { name: /^Stop on 7/ }).click();
  await expect(control.getByRole('status')).toHaveText(/^Number 7, chosen by admin\./);
  await expect(control.getByRole('button', { name: /^Stop on 5/ })).toBeDisabled({ timeout: 6_000 }); // the wheel is slowing down
  await expect(status(playerPage)).toHaveText('Congratulations!!! You Win. Chosen by admin.', { timeout: 70_000 });
  expect(await playerPage.getByTestId('wheel').evaluate((el) => {
    const m = new DOMMatrix(getComputedStyle(el).transform);
    return (Math.round((-Math.atan2(m.b, m.a) * 180) / Math.PI) + 360) % 360;
  })).toBe(7 * 36); // the wheel went there too
  await playerPage.getByRole('button', { name: 'Take' }).click();
  await expect.poll(() => score(playerPage)).toBe(50_017); // 18 for the coin

  await page.goto('/admin/players');
  await page.getByRole('button', { name: 'New player account' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Account 00\d{6} Password [A-Z]{8}/ })).toBeVisible();
  await page.getByLabel('Search').fill(name);
  await page.getByRole('button', { name, exact: true }).click();
  await page.getByLabel('Add coins').fill('500');
  await page.getByRole('button', { name: 'Add coins' }).click();
  await expect(page.getByText('50,517 coins.')).toBeVisible();
  await page.getByLabel('Deduct coins').fill('17');
  await page.getByRole('button', { name: 'Deduct coins' }).click();
  await expect(page.getByText('50,500 coins.')).toBeVisible();

  await page.goto('/admin/rooms');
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
