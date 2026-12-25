import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { projectionMm, evaluateMeasurement, fitScore } from '../src/customer-fit.js';
assert.equal(projectionMm(25, 50, 280), 140);
assert.equal(projectionMm(25, 25, 140), 140);
const valid = {
  points: [{x:20,y:300},{x:300,y:300},{x:140,y:186},{x:190,y:186},{x:165,y:161},{x:165,y:211}],
  face: {yaw:0,roll:0,brow:{x:165,y:222},eyeWidth:160},
  diameter:25, confirmed:true, manualFrontal:false, imageWidth:330, imageHeight:430,
};
const result = evaluateMeasurement(valid);
assert.equal(result.width, 140);
assert.equal(fitScore({verified:true,fitMin:130,fitMax:140,fitPenalty:4}, result).score, 100);
assert.deepEqual(fitScore({verified:true,fitMin:126,fitMax:136,fitPenalty:4}, result), {score:84, reason:'镜框可能偏窄'});
assert.equal(fitScore({verified:false,fitMin:130,fitMax:145,fitPenalty:4}, result).score, null);
assert.match(evaluateMeasurement({...valid,face:{...valid.face,yaw:0.2}}).reason, /偏转/);
assert.match(evaluateMeasurement({...valid,confirmed:false}).reason, /确认/);
assert.match(evaluateMeasurement({...valid,points:valid.points.slice(0,4)}).reason, /端点/);
assert.match(evaluateMeasurement({...valid,points:valid.points.map((point,i) => i === 5 ? {...point,y:199}:point)}).reason, /形变/);
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const base = process.env.BROWSER_BASE_URL || 'http://localhost:5173';
try {
  let context = await browser.newContext({...devices['iPhone 13'],permissions:['camera']});
  await context.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const picture = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = '/portraits/front.jpg';
      });
      const frames = document.createElement('canvas');
      frames.width = 800;
      frames.height = 840;
      const ctx = frames.getContext('2d');
      const draw = () => {
        ctx.fillStyle = '#e7e6e4';
        ctx.fillRect(0, 0, frames.width, frames.height);
        ctx.drawImage(picture, 120 + 90 * Math.sin(performance.now() / 700), 0, 560, 840);
      };
      draw();
      const stream = frames.captureStream(24);
      const track = stream.getVideoTracks()[0];
      const tick = setInterval(() => track.readyState === 'live' ? draw() : clearInterval(tick), 41);
      return stream;
    } });
  });
  let page = await context.newPage();
  await page.goto(base + '/p/metal-v1');
  await page.getByRole('button',{name:'开始试戴'}).click();
  await page.getByRole('button',{name:'实时试戴'}).click();
  await page.getByText('相机已开启，请正视屏幕。').waitFor({timeout:30000});
  assert.equal(await page.locator('video').evaluate(v => v.srcObject.getVideoTracks()[0].readyState), 'live');
  const first = await page.locator('.cu-try-canvas').evaluate(canvas => canvas.toDataURL('image/jpeg', .5).slice(-5000));
  await page.waitForFunction(sample => document.querySelector('.cu-try-canvas').toDataURL('image/jpeg', .5).slice(-5000) !== sample, first);
  await page.getByRole('button',{name:'关相机'}).click();
  assert.equal(await page.locator('video').evaluate(v => v.srcObject.getVideoTracks()[0].readyState), 'ended');
  await context.close();
  context = await browser.newContext({...devices['iPhone 13']});
  await context.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {value:() => Promise.reject(new DOMException('denied','NotAllowedError'))});
  });
  page = await context.newPage();
  await page.goto(base + '/p/metal-v1');
  await page.getByRole('button',{name:'开始试戴'}).click();
  await page.getByRole('button',{name:'实时试戴'}).click();
  await page.getByText('相机无法开启。可检查浏览器相机权限或上传照片。').waitFor();
  await page.locator('input[type=file]').setInputFiles('public/portraits/front.jpg');
  await page.getByText('已定位面部，可微调镜架').waitFor({timeout:30000});
  await page.getByText('调整与尺码', { exact: true }).click();
  await page.getByRole('button',{name:'硬币校准'}).click();
  await page.getByRole('button',{name:'确认并估测'}).click();
  await page.getByText(/请先确认币种直径/).waitFor();
  await page.getByLabel('直径（mm）').fill('25');
  await page.getByRole('checkbox',{name:/我已确认版别/}).check();
  await page.getByRole('button',{name:'确认并估测'}).click();
  await page.getByText(/请确认面宽、硬币横径/).waitFor();
  await page.getByRole('button',{name:'重新标点'}).click();
  await page.getByRole('button',{name:'硬币纵径终点'}).click();
  await page.locator('.cu-calibration-canvas').click({position:{x:120,y:130}});
  await page.getByRole('button',{name:'确认并估测'}).click();
  await page.getByText(/请确认面宽、硬币横径/).waitFor();
  console.log('Projection scaling, boundary scoring and quality blocks passed. Virtual device camera opens and closes, permission rejection falls back to real uploaded portrait. No coin and sparse marker positions blocked.');
} finally {
  await browser.close();
}

