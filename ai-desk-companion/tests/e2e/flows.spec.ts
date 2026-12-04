import { expect, test, type Page } from '@playwright/test';

const ENG = 'http://localhost:5390';
const USER = 'http://localhost:5391';
const state = async (page: Page) => (await page.request.get(`${ENG}/api/state`)).json();

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('welcomed', 'yes'));
  await page.request.post(`${ENG}/api/hardware/privacy-switch`, { data: { on: false } });
  await page.request.post(`${ENG}/api/simulation/reset`, { data: { scenario: 'default' } });
});

test('3D robot renders and WASD moves it only when the viewport has focus', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(ENG);
  await expect(page.locator('canvas')).toBeVisible();
  const before = (await state(page)).robot.position.z;
  await page.keyboard.press('w');
  await page.waitForTimeout(300);
  expect((await state(page)).robot.position.z).toBe(before);
  await page.getByTestId('viewport').focus();
  await page.keyboard.down('w');
  await page.waitForTimeout(600);
  await page.keyboard.up('w');
  await expect.poll(async () => (await state(page)).robot.position.z).toBeGreaterThan(before + 0.02);
  expect(errors).toEqual([]);
});

test('gestures, emergency stop and logs', async ({ page }) => {
  await page.goto(`${ENG}/control`);
  await page.getByRole('button', { name: 'Close hands' }).click();
  await expect.poll(async () => (await state(page)).joints.find((j: { id: string }) => j.id === 'left_gripper').current).toBeLessThan(1);
  await page.getByRole('button', { name: 'Emergency stop' }).click();
  await expect(page.getByRole('button', { name: 'Release emergency stop' })).toBeVisible();
  await page.getByRole('button', { name: 'Release emergency stop' }).click();
  await page.goto(`${ENG}/logs`);
  await expect(page.getByText('EMERGENCY STOP latched').first()).toBeVisible();
});

test('sensors stream and faults display', async ({ page }) => {
  await page.goto(`${ENG}/sensors`);
  const reading = page.getByTestId('sensor-imu.accel_z');
  const first = await reading.textContent();
  await expect.poll(() => reading.textContent()).not.toBe(first);
  await page.getByRole('button', { name: 'Configure Accelerometer Z' }).click();
  await page.getByLabel('Fault injection').selectOption('offline');
  await expect(page.getByText('offline').first()).toBeVisible();
});

test('simulated and real microphone, camera capture and mock AI', async ({ page }) => {
  await page.goto(`${ENG}/audio`);
  await page.getByText('Virtual microphone', { exact: true }).click();
  await page.getByRole('button', { name: 'Speak (simulated)' }).click();
  await expect(page.getByText(/confidence \d+%/)).toBeVisible({ timeout: 15000 });
  await page.getByRole('tab', { name: 'Computer microphone' }).click();
  await page.getByRole('button', { name: 'Allow microphone' }).click();
  await expect(page.getByText('Computer microphone ACTIVE')).toBeVisible();
  await page.getByRole('button', { name: 'Disable microphone' }).click();
  await expect(page.getByText('Computer microphone ACTIVE')).toBeHidden();
  await page.goto(`${ENG}/vision`);
  await page.getByRole('button', { name: 'Capture image' }).click();
  await expect(page.getByTestId('vision-result')).toContainText('mock analysis');
  await page.goto(`${ENG}/ai`);
  await page.getByLabel('Message').fill('wave with your left arm');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(/run_gesture/).first()).toBeVisible();
});

test('every engineering screen loads without runtime errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const path of ['/', '/control', '/sensors', '/audio', '/vision', '/physics', '/telemetry', '/ai', '/device', '/logs', '/safety']) {
    await page.goto(ENG + path);
    await expect(page.locator('main h2').first()).toBeVisible();
  }
  const csv = await page.request.get(`${ENG}/api/telemetry/export?format=csv`);
  expect(await csv.text()).toContain('sensor.proximity.front');
  expect(errors).toEqual([]);
});

test('user app works on its own on a phone-sized screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${USER}/workspace`);
  await page.getByLabel('Project name').fill('E2E project');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('E2E project')).toBeVisible();
  await page.goto(`${USER}/planner`);
  await page.getByLabel('New task').fill('E2E task');
  await page.getByRole('button', { name: 'Add' }).first().click();
  await expect(page.getByText('E2E task').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('E2E task').first()).toBeVisible();
  await page.goto(`${USER}/companion`);
  await page.getByLabel('Message').fill('hello');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(/offline mock mode|local model/i).first()).toBeVisible();
  for (const path of ['/', '/robot', '/settings']) {
    await page.goto(USER + path);
    await expect(page.locator('main h2').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  expect(errors).toEqual([]);
});

test('break reminder reaches the user app and the privacy switch blocks the camera', async ({ page }) => {
  await page.goto(`${ENG}/safety`);
  await page.getByRole('button', { name: 'Fast-forward 90 min' }).click();
  await expect(page.getByText(/at your desk for 90 minutes/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Send a stale command (should be rejected)' }).click();
  await expect(page.getByText(/command expired/).first()).toBeVisible();
  await page.goto(USER);
  await page.getByRole('button', { name: "I'm taking a break" }).click();
  await expect(page.getByText('0 min since your last break')).toBeVisible();
  await page.goto(`${ENG}/safety`);
  await page.getByText('Switch ON (cuts camera and microphone)').click();
  await expect.poll(async () => (await state(page)).camera.live).toBe(false);
  const refused = await page.request.post(`${ENG}/api/camera/config`, { data: { changes: { shutter_closed: false } } });
  expect(refused.status()).toBe(409);
  await page.getByText('Switch ON (cuts camera and microphone)').click();
});

test('robot picks up a small object and puts it back on the desk', async ({ page }) => {
  await page.goto(ENG);
  await page.getByRole('button', { name: 'Wooden cube' }).click();
  await expect.poll(async () => (await state(page)).holding?.id, { timeout: 30000 }).toBe('cube');
  await expect(page.getByRole('button', { name: 'Put down' })).toBeEnabled({ timeout: 15000 });
  await page.getByRole('button', { name: 'Put down' }).click();
  await expect.poll(async () => { const s = await state(page); return !s.holding && !s.task; }, { timeout: 30000 }).toBe(true);
});

test('first visit shows the welcome screen once, and an emergency stop explains itself', async ({ browser, page }) => {
  const fresh = await browser.newPage();
  await fresh.goto(USER);
  await fresh.getByRole('button', { name: 'Get started' }).click();
  await expect(fresh.getByRole('heading', { name: 'Robot status' })).toBeVisible();
  await fresh.reload();
  await expect(fresh.getByRole('heading', { name: 'Robot status' })).toBeVisible();
  await fresh.close();
  await page.goto(ENG);
  await page.getByRole('button', { name: 'Emergency stop' }).click();
  await expect(page.getByText('Emergency stop is latched.')).toBeVisible();
  await page.getByRole('button', { name: 'Release', exact: true }).click();
  await expect(page.getByText('Emergency stop is latched.')).toBeHidden();
});
