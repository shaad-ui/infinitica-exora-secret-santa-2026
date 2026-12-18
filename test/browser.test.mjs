import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { fixture, adminEmail } from './harness.mjs';

test('desktop and mobile landing, email sign-in and accessible gift reveal', async t => {
  const app = await fixture();
  t.after(() => app.close());
  const paths = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  ];
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || paths.find(existsSync) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.goto(app.base);
  await page.getByRole('heading', { level: 1, name: /Secret Santa\?/ }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.fonts.check('700 32px "Libre Baskerville"')));
  assert.ok(await page.evaluate(() => document.fonts.check('400 22px "Petit Formal Script"')));
  const brand = page.getByRole('link', { name: 'Secret Santa home, hosted by EXORA and INFINITICA' });
  await brand.getByText('SECRET SANTA', { exact: true }).waitFor();
  await brand.getByText('Hosted by EXORA × INFINITICA', { exact: true }).waitFor();
  const snow = page.locator('.poster-snow');
  await snow.waitFor();
  await page.waitForFunction(() => document.querySelector('.poster-snow').dataset.running === 'true');
  const firstTransform = await snow.locator('span').first().evaluate(node => getComputedStyle(node).transform);
  await page.waitForFunction(previous => getComputedStyle(document.querySelector('.poster-snow span')).transform !== previous, firstTransform);
  await page.getByRole('button', { name: 'Pause snowfall' }).click();
  assert.equal(await snow.locator('span').first().evaluate(node => getComputedStyle(node).animationPlayState), 'paused');
  await page.reload();
  await page.getByRole('button', { name: 'Resume snowfall' }).click();
  await page.waitForFunction(() => document.querySelector('.poster-snow').dataset.running === 'true');
  await page.getByRole('button', { name: 'Try the envelope' }).click();
  await page.getByText('For your eyes only').waitFor();
  await page.getByRole('button', { name: 'Close the envelope' }).click();
  await page.getByText('What’s the gift budget?', { exact: true }).click();
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, 'desktop.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('link', { name: 'How it works', exact: true }).last().click();
  assert.equal(new URL(page.url()).hash, '#how');
  await page.waitForFunction(() => document.querySelector('.poster-snow').dataset.running === 'false');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1, reducedMotion: 'reduce', hasTouch: true });
  await mobile.goto(app.base);
  await mobile.getByRole('heading', { level: 1, name: /Secret Santa\?/ }).waitFor();
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(await mobile.locator('.poster-snow').isHidden());
  assert.ok(await mobile.getByRole('button', { name: 'Pause snowfall', includeHidden: true }).isHidden());
  if (process.env.SCREENSHOT_DIR) await mobile.screenshot({ path: join(process.env.SCREENSHOT_DIR, 'mobile.png'), fullPage: true, animations: 'disabled' });

  await mobile.getByRole('link', { name: /Find my match/ }).click();
  await mobile.waitForURL(app.base + '/login');
  await mobile.getByRole('heading', { name: 'Log in' }).waitFor();
  assert.equal(await mobile.locator('.login-transition').count(), 0);
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SCREENSHOT_DIR) await mobile.screenshot({ path: join(process.env.SCREENSHOT_DIR, 'login-mobile.png'), fullPage: true });

  const organizer = (await app.auth(adminEmail)).cookie;
  const employeeA = 'browser-a@example.test';
  await app.api('admin/participant', { name: 'Browser Tester A', email: employeeA }, organizer);
  const signupEmail = 'browser-b@example.test';
  await mobile.getByRole('link', { name: 'Sign up for gifts', exact: true }).click();
  await mobile.getByRole('heading', { name: 'Sign up for gifts', exact: true }).waitFor();
  await mobile.getByLabel('Full name').fill('Browser Tester B');
  await mobile.getByLabel('Email address for your code').fill(signupEmail);
  await mobile.getByRole('button', { name: 'Email me a code', exact: true }).click();
  await mobile.getByLabel('Eight-digit code').fill(await app.codeFor(signupEmail));
  await mobile.getByRole('button', { name: 'Verify and sign in' }).click();
  await mobile.getByRole('heading', { name: /Ho Ho Ho, Browser Tester B/ }).waitFor();
  await mobile.getByLabel('Preferred gifts').fill('A pocket sketchbook');
  await mobile.getByRole('button', { name: 'Save wishlist' }).click();
  await mobile.getByText('Wishlist saved.', { exact: true }).waitFor();
  assert.equal((await app.api('admin/launch', { confirm: 'LAUNCH' }, organizer)).status, 200);
  await Promise.all([
    page.locator('.login-transition-scene').waitFor(),
    page.getByRole('link', { name: /Find my match/ }).click()
  ]);
  await page.waitForURL(app.base + '/login');
  await page.getByRole('heading', { name: 'Log in' }).waitFor();
  await page.locator('.login-transition').waitFor({ state: 'detached' });
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, 'login-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Set up or change email' }).click();
  await page.getByLabel('Full name').fill('Browser Tester A');
  await page.getByLabel('Email address on the roster').fill(employeeA);
  await page.getByRole('button', { name: 'Email me a setup key' }).click();
  await page.getByLabel('Setup key').fill(await app.setupKeyFor(employeeA));
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const newInbox = 'browser-personal@outlook.com';
  await page.getByLabel('Full name').fill('Browser Tester A');
  await page.getByLabel('Email address for your code').fill('browser@bad-domain');
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByRole('alert').getByText(/Enter a valid email address/).waitFor();
  await page.getByLabel('Email address for your code').fill(newInbox);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByText('We sent an eight-digit code to ' + newInbox, { exact: false }).waitFor();
  await page.getByLabel('Eight-digit code').fill(await app.codeFor(newInbox));
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await page.getByRole('heading', { name: /Ho Ho Ho/ }).waitFor();
  assert.equal(await page.locator('#recipient-name').count(), 0);
  assert.equal(await page.getByText('Gift suggestion', { exact: true }).count(), 0);
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, 'unwrap.png'), fullPage: true });
  await page.getByRole('button', { name: 'Open My Match' }).last().focus();
  await page.keyboard.press('Enter');
  await page.locator('#recipient-name').waitFor();
  await page.locator('.recipient-card').getByText(/A pocket sketchbook/).waitFor({ timeout: 3000 });
  assert.ok(await page.locator('#recipient-name').evaluate(node => node === document.activeElement));
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, 'opened.png'), fullPage: true });
  await page.reload();
  await page.locator('#recipient-name').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Open My Match' }).count(), 0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(app.base + '/');
  assert.deepEqual(errors, []);
});
