import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';
const screenshots = 'docs/screenshots';
const base = process.env.BROWSER_BASE_URL;
if (!base) throw new Error('Set BROWSER_BASE_URL to an isolated demo server. This test creates an order and share.');
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  await mkdir(screenshots, { recursive: true });
  const quickContext = await browser.newContext({ ...devices['iPhone 13'] });
  const quickPage = await quickContext.newPage();
  const quickWrites = [];
  quickPage.on('request', request => {
    if (request.method() === 'POST') quickWrites.push(request.url());
  });
  await quickPage.goto(base);
  await quickPage.getByRole('link', { name: '进入顾客店铺' }).click();
  await quickPage.locator('.cu-product-card').filter({ hasText: '金属款' })
    .getByRole('button', { name: '立即试戴' }).click();
  await quickPage.getByRole('heading', { name: '试戴 金属款' }).waitFor();
  await quickPage.getByText(/同款 3D 试戴/).waitFor({ timeout:30000 });
  await quickPage.locator('input[type=file]').setInputFiles('public/portraits/angle.jpg');
  await quickPage.getByText('已定位面部，可微调镜架', { exact: true }).waitFor({ timeout: 45000 });
  await quickPage.getByRole('button', { name: '加入候选试戴' }).click();
  await quickPage.getByRole('button', { name: '换款试戴' }).click();
  await quickPage.locator('.cu-product-card').filter({ hasText: '板材太阳款' })
    .getByRole('button', { name: '立即试戴' }).click();
  await quickPage.getByRole('heading', { name: '试戴 板材太阳款' }).waitFor();
  await quickPage.getByText(/同款 3D 试戴/).waitFor({ timeout:30000 });
  await quickPage.getByText('已定位面部，可微调镜架', { exact: true }).waitFor({ timeout: 45000 });
  assert.equal(await quickPage.getByRole('button', { name: '上传照片' }).getAttribute('aria-pressed'), 'true');
  await quickPage.getByRole('button', { name: '候选试戴 1/5' }).waitFor();
  assert.deepEqual(quickWrites, []);
  await quickContext.close();
  const fallbackContext = await browser.newContext({ ...devices['iPhone 13'] });
  const fallbackPage = await fallbackContext.newPage();
  let blockedModel = false;
  await fallbackPage.route('**/samples/sun.glb', route => { blockedModel = true; return route.abort(); });
  await fallbackPage.goto(base + '/p/sun-v1');
  await fallbackPage.getByRole('button', {name:'开始试戴'}).click();
  await fallbackPage.getByText('同款正面图试戴', {exact:true}).waitFor();
  await fallbackPage.getByText('已定位面部，可微调镜架', {exact:true}).waitFor({timeout:35000});
  assert.equal(blockedModel,true);
  await fallbackPage.getByRole('button', {name:'加入候选试戴'}).click();
  await fallbackPage.getByRole('button', {name:'候选试戴 1/5'}).waitFor();
  await fallbackContext.close();
  const context = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', error => consoleErrors.push(error.message));
  page.on('requestfailed', request => console.log('REQUEST', request.url(), request.failure()));
  page.on('console', event => { if (event.type() === 'error') console.log('CONSOLE', event.text().slice(0, 220)); });
  await page.goto(base + '/p/metal-v1');
  const [smallModel] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/samples/metal-mobile.glb')),
    page.getByRole('button', { name: '3D 展示' }).click(),
  ]);
  assert.equal(smallModel.status(), 200);
  await page.locator('.model-fallback').waitFor({ state: 'hidden', timeout: 30000 });
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const desktopPage = await desktop.newPage();
  await desktopPage.goto(base + '/p/metal-v1');
  const [originalModel] = await Promise.all([
    desktopPage.waitForResponse(response => response.url().endsWith('/samples/metal.glb')),
    desktopPage.getByRole('button', { name: '3D 展示' }).click(),
  ]);
  assert.equal(originalModel.status(), 200);
  await desktop.close();
  await page.goto(base + '/shop/main');
  await page.getByRole('heading', { name: '选一副合适的镜架' }).waitFor();
  assert.equal(await page.locator('.cu-product-card').count(), 2);
  await page.getByRole('button', { name: /板材太阳款/ }).click();
  await page.getByRole('heading', { name: '板材太阳款', exact: true }).waitFor();
  await page.screenshot({ path: screenshots + '/customer-mobile.png', fullPage: true });
  await page.getByRole('button', { name: '3D 展示' }).click();
  await page.locator('.model-viewer canvas').waitFor();
  await page.getByRole('button', { name: '开始试戴' }).click();
  await page.getByText('已定位面部，可微调镜架', { exact: true }).waitFor({ timeout: 45000 });
  assert.equal(await page.getByRole('button', { name: '硬币校准' }).isVisible(), false);
  await page.screenshot({ path: screenshots + '/tryon-mobile.png', fullPage: true });
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: '加入候选试戴' }).click();
  await page.getByRole('button', { name: '候选试戴 4/5' }).click();
  await page.getByRole('button', { name: '生成五图模卡' }).click();
  await page.getByText('还需 1 张有效试戴照。').waitFor();
  await page.getByRole('button', { name: '添加试戴照' }).click();
  await page.getByRole('button', { name: '斜视示例' }).click();
  await page.getByText('已定位面部，可微调镜架', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByText(/同款 3D 试戴/).waitFor({ timeout:30000 });
  await page.getByRole('button', { name: '加入候选试戴' }).click();
  await page.getByRole('button', { name: '替换候选照片' }).click();
  await page.getByRole('button', { name: '候选试戴 5/5' }).click();
  assert.equal(await page.locator('.cu-card-tile').count(), 5);
  await page.getByRole('button', { name: '生成五图模卡' }).click();
  await page.getByText('已生成 1800 × 2470 模卡。').waitFor();
  const card = page.getByAltText('生成的五图试戴模卡');
  await card.waitFor();
  assert.deepEqual(await card.evaluate(img => [img.naturalWidth, img.naturalHeight]), [1800, 2470]);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载合成图' }).click()]);
  const downloaded = await readFile(await download.path());
  assert.equal(downloaded.subarray(0, 3).toString('hex'), 'ffd8ff');
  await page.screenshot({ path: screenshots + '/card-mobile.png', fullPage: true });
  await page.getByRole('button', { name: '放大模卡' }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: '关闭预览' }).click();
  assert.equal(await page.getByRole('checkbox', { name: /同意上传合成图/ }).isVisible(), false);
  await page.getByRole('button', { name: '分享模卡', exact: true }).click();
  await page.getByRole('checkbox', { name: /同意上传合成图/ }).check();
  await page.getByRole('button', { name: '创建公开链接' }).click();
  await page.getByText(/分享链接已生成/).waitFor();
  const link = await page.getByLabel('分享链接').inputValue();
  const recipient = await browser.newContext({ ...devices['iPhone 13'] });
  const friend = await recipient.newPage();
  await friend.goto(base + new URL(link).pathname + new URL(link).search);
  await friend.getByAltText('分享的五图试戴模卡').waitFor();
  await friend.getByRole('button', { name: '确认访问' }).click();
  await friend.getByText('已记录有效分享访问').waitFor();
  await page.getByRole('button', { name: '撤回公开分享' }).click();
  await page.getByText('分享链接已撤回。').waitFor();
  await friend.reload();
  await friend.getByText('分享已撤回').waitFor();
  await page.getByRole('button', { name: '确认购买', exact: true }).click();
  await page.getByRole('button', { name: /选择 板材太阳款/ }).click();
  await page.getByLabel('收货人').fill('测试顾客');
  await page.getByLabel('手机号码').fill('13800138000');
  await page.getByLabel('收货地址').fill('测试城市样板街道88号');
  await page.getByRole('checkbox', { name: /确认本次购买/ }).check();
  await page.getByRole('button', { name: '创建订单' }).click();
  await page.getByRole('heading', { name: '待支付' }).waitFor();
  await page.getByRole('button', { name: '模拟付款失败' }).click();
  await page.getByRole('heading', { name: '支付失败，可重试' }).waitFor();
  await page.getByRole('button', { name: '完成测试支付' }).click();
  await page.getByRole('heading', { name: '已支付' }).waitFor();
  await page.screenshot({ path: screenshots + '/paid-mobile.png', fullPage: true });
  assert.deepEqual(consoleErrors, []);
  console.log('mobile 390×664 plus desktop: optimized and original GLB, photo landmarks, 4/5/6, JPEG/download, opt-in share + reward + revoke, order failure/retry/paid passed');
} finally {
  await browser.close();
}

