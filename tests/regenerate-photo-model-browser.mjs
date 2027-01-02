import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { captureProjects, initialParameters } from '../src/project.js';

const base = process.env.BROWSER_BASE_URL;
if (!base || new URL(base).hostname !== '127.0.0.1') {
  throw new Error('Use tests/run-browser.mjs to provide an isolated workbench.');
}
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

const olderFront = {...captureProjects[0].assets.find(asset=>asset.id==='dw5877-04'),viewConfirmed:true};
const originalAt = '2026-12-01T09:00:00.000Z';
const priorParameters = {...initialParameters,temple:180,depth:15,wrap:18};
const priorSource = {sourceId:olderFront.id,sourceUrl:olderFront.url,sourceName:olderFront.name};
const saved = {
  id:'regen-saved', sku:'REGEN-SAVED', name:'回归测试 · 已有模型', category:'镜架', color:'灰色', unit:'mm',
  assets:[olderFront], modelKind:'photo', status:'draft', nominal:{a:50}, parameters:priorParameters,
  photoModelDraft:{...priorSource,parameters:priorParameters},
  modelProvenance:{...priorSource,createdAt:originalAt,dimensionStatus:'pending',methodVersion:'photo-multiview-v2',
    views:[{assetId:olderFront.id,sourceUrl:olderFront.url,originalUrl:olderFront.originalUrl,
      view:olderFront.view,name:olderFront.name,uses:['左右镜片开口']}]},
};
const fresh = {
  id:'regen-fresh',sku:'REGEN-FRESH',name:'回归测试 · 待建模',category:'镜架',color:'灰色',
  assets:[{...olderFront,id:'regen-fresh-front'}],modelKind:'photo',status:'draft',nominal:{},
};
const uploadName = '最新正面.jpg';

try {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  const errors = [];
  page.on('pageerror', error=>errors.push(error.message));
  await page.goto(base+'/workbench#workbench');
  const chooseStyle = page.getByRole('button',{name:'切换款式',exact:true});
  await chooseStyle.waitFor();
  const workspace = base + '/api/manage/workspace?storeId=main';
  const seeded = await page.request.put(workspace,{headers:{Origin:base},data:{storeId:'main',
    draft:{active:fresh.id,projects:[fresh,saved]}}});
  assert.equal(seeded.status(),200);
  await page.reload();
  await page.getByRole('heading',{name:fresh.name,exact:true}).waitFor();

  async function waitForDraft(id, {upload, generated, after}) {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const response = await page.request.get(workspace);
      assert.equal(response.status(),200);
      const {draft} = await response.json();
      const project = draft?.projects.find(item=>item.id===id);
      const hasUpload = !upload || project?.assets.some(asset=>asset.name===upload);
      const hasGeneration = !generated || (project?.parameters && project.modelProvenance?.createdAt && project.modelProvenance.createdAt!==after);
      if (project && hasUpload && hasGeneration) return project;
      await delay(250);
    }
    throw new Error('工作台草稿保存超时：'+id);
  }
  const pickStyle = async item=>{
    await chooseStyle.click();
    await page.getByRole('dialog').getByRole('button',{name:new RegExp(item.sku+' ·')}).click();
    await page.getByRole('heading',{name:item.name,exact:true}).waitFor();
  };
  const modelTab = page.getByRole('button',{name:'3D 模型',exact:true});
  const photosTab = page.locator('.view-toggle').getByRole('button',{name:'照片',exact:true});
  const regenerate = page.getByRole('button',{name:'重新生成 3D 模型',exact:true});
  const generate = page.getByRole('button',{name:'自动识别并生成 3D',exact:true});

  await generate.waitFor();
  await pickStyle(saved);
  assert.equal(await photosTab.getAttribute('aria-pressed'),'true');
  await regenerate.waitFor();
  await modelTab.click();
  assert.equal(await modelTab.getAttribute('aria-pressed'),'true');
  await page.locator('.studio-model-source').waitFor();
  assert.equal((await waitForDraft(saved.id,{})).modelProvenance.createdAt,originalAt);
  await photosTab.click();
  await regenerate.waitFor();
  await page.locator('.materials input[type=file][multiple]').setInputFiles({
    name:uploadName,mimeType:'image/jpeg',buffer:await readFile('public/samples/dw5877/original-06.jpg'),
  });
  const uploaded = await waitForDraft(saved.id,{upload:uploadName});
  const newFront = uploaded.assets.find(asset=>asset.name===uploadName);
  assert.equal(newFront.view,'front');
  assert.equal(uploaded.modelProvenance.sourceChanged,true);
  await page.getByText('素材已更新，请重新生成。',{exact:true}).waitFor();
  await regenerate.click();
  await page.getByText('模型已生成 · 正面来源：'+uploadName,{exact:true}).waitFor({timeout:60000});
  const rebuilt = await waitForDraft(saved.id,{generated:true,after:originalAt});
  assert.equal(rebuilt.modelProvenance.sourceId,newFront.id);
  assert.equal(rebuilt.modelProvenance.sourceUrl,newFront.url);
  assert.ok(rebuilt.modelProvenance.views.some(view=>view.assetId===newFront.id && view.uses?.length));
  assert.ok(rebuilt.modelProvenance.views.every(view=>rebuilt.assets.some(asset=>asset.id===view.assetId)));
  assert.equal(Boolean(rebuilt.modelProvenance.sourceChanged),false);
  assert.equal(rebuilt.parameters.lensWidth,saved.nominal.a);
  for (const key of ['temple','depth','wrap']) assert.notEqual(rebuilt.parameters[key],priorParameters[key],key);
  assert.match(await page.locator('.step-nav [aria-current=step]').innerText(),/素材/);
  assert.equal(await modelTab.getAttribute('aria-pressed'),'true');
  assert.equal((await waitForDraft(fresh.id,{})).parameters,undefined);

  const invalidName = '看不清的正面.png';
  const emptyImage = await page.evaluate(()=>document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await page.locator('.materials input[type=file][multiple]').setInputFiles({
    name:invalidName,mimeType:'image/png',buffer:Buffer.from(emptyImage,'base64'),
  });
  await waitForDraft(saved.id,{upload:invalidName});
  await regenerate.click();
  await page.locator('.multiview-build').getByRole('alert').filter({hasText:/最新的正面照片未识别出/}).waitFor({timeout:60000});
  await page.getByText('素材已更新，请重新生成。',{exact:true}).waitFor();
  const afterFailedBuild = await waitForDraft(saved.id,{});
  assert.equal(afterFailedBuild.modelProvenance.createdAt,rebuilt.modelProvenance.createdAt);
  assert.equal(afterFailedBuild.modelProvenance.sourceChanged,true);

  await pickStyle(fresh);
  assert.equal(await photosTab.getAttribute('aria-pressed'),'true');
  await generate.click();
  const first = await waitForDraft(fresh.id,{generated:true});
  assert.equal(first.modelProvenance.sourceId,fresh.assets[0].id);
  assert.equal((await waitForDraft(saved.id,{})).modelProvenance.createdAt,rebuilt.modelProvenance.createdAt);
  assert.equal(await modelTab.getAttribute('aria-pressed'),'true');
  assert.deepEqual(errors,[]);
  console.log('PASS individual styles use their own photos, stage-one regeneration uses the uploaded original with fresh parameters, and a new style still builds its first model.');
} finally {
  await browser.close();
}
