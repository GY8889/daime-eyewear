import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';

const base = process.env.BROWSER_BASE_URL;
if(!base) throw new Error('Set BROWSER_BASE_URL to an isolated test server. This test writes workspace, SKU and release data.');
const browser = await chromium.launch({
  channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true,
  args:['--enable-unsafe-swiftshader','--use-angle=swiftshader'],
});
const web = await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
const page = await web.newPage();
const screenshots = 'docs/screenshots';
const errors = [];
page.on('pageerror',error=>errors.push(error.message));
await mkdir(screenshots,{recursive:true});
const step = name => page.getByRole('navigation',{name:'工作台步骤'}).getByRole('button',{name,exact:false});
const note = text => page.getByRole('status').filter({hasText:text});
const assertText = async text => page.getByText(text,{exact:false}).first().waitFor({timeout:20000});
const switchProject = async text => {
  await page.getByRole('button',{name:'切换款式'}).click();
  await page.getByRole('dialog',{name:'工作台款式'}).getByRole('button',{name:text}).click();
};
function localTipGlb() {
  const vertices=Buffer.alloc(48);
  [-2,-2,0, 2,-2,0, 0,2,0, 0,0,-22].forEach((value,index)=>vertices.writeFloatLE(value,index*4));
  const indices=Buffer.from([0,2,1,0,1,3,1,2,3,2,0,3]);
  const binary=Buffer.concat([vertices,indices]);
  const descriptor=Buffer.from(JSON.stringify({
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],
    accessors:[
      {bufferView:0,componentType:5126,count:4,type:'VEC3',min:[-2,-2,-22],max:[2,2,0]},
      {bufferView:1,componentType:5121,count:12,type:'SCALAR'},
    ],
    bufferViews:[{buffer:0,byteLength:48,target:34962},{buffer:0,byteOffset:48,byteLength:12,target:34963}],
    buffers:[{byteLength:60}],
  }));
  const json=Buffer.concat([descriptor,Buffer.alloc((4-descriptor.length%4)%4,32)]);
  const header=Buffer.alloc(28);
  header.write('glTF'); header.writeUInt32LE(2,4); header.writeUInt32LE(28+json.length+binary.length,8);
  header.writeUInt32LE(json.length,12); header.write('JSON',16);
  header.writeUInt32LE(binary.length,20); header.writeUInt32LE(0x004e4942,24);
  return Buffer.concat([header.subarray(0,20),json,header.subarray(20),binary]);
}
try {
  await page.goto(base+'/workbench#workbench');
  await page.getByRole('heading',{name:'板材太阳款'}).waitFor();
  const switchButton = page.getByRole('button',{name:'切换款式',exact:true});
  await page.locator('.asset-tabs').getByRole('button',{name:'3D',exact:true}).click();
  await switchButton.click();
  const picker = page.getByRole('dialog',{name:'工作台款式'});
  const search = picker.getByRole('searchbox',{name:'搜索款名或款号'});
  assert.equal(await picker.getByRole('button',{name:/板材太阳款/}).getAttribute('aria-current'),'true');
  await search.fill('不存在的镜架');
  await picker.getByRole('status').getByText('没有找到匹配的款式').waitFor();
  await picker.getByRole('button',{name:'清除搜索'}).click();
  await search.fill('ｄｗ５８７７');
  await picker.getByRole('button',{name:/DW5877 实拍资料.*17 项素材.*工作台草稿/}).click();
  await page.getByRole('heading',{name:'DW5877 实拍资料'}).waitFor();
  assert.equal(await page.locator('.asset-row').count(),17);
  await switchButton.click();
  await search.fill('xinadu');
  await picker.getByRole('button',{name:/XINADU-2.*外部参考/}).waitFor();
  await search.press('Escape');
  await picker.waitFor({state:'hidden'});
  assert.equal(await switchButton.evaluate(button=>button===document.activeElement),true);
  await switchProject('板材太阳款');
  await page.locator('.photo-surface img.canvas-base').evaluate(img=>img.decode());
  await page.screenshot({path:screenshots+'/workbench.png',fullPage:true});
  await page.getByRole('button',{name:'3D 模型',exact:true}).click();
  await page.locator('.model-viewer canvas').waitFor();
  await page.locator('.model-fallback').waitFor({state:'hidden',timeout:25000});
  await page.screenshot({path:screenshots+'/sun-3d.png',fullPage:true});
  await step('校验').click();
  await assertText('同字段证据冲突');

  await step('修图').click();
  for (const sample of ['偏黄','曝光不足','阴影细节不足']) {
    const summary=page.getByText('自动校正与样例',{exact:true});
    if (!(await summary.evaluate(element=>element.parentElement.open))) await summary.click();
    await page.getByRole('button',{name:sample,exact:true}).click();
    const [response]=await Promise.all([
      page.waitForResponse(response=>response.url().endsWith('/manage/photo-ai')&&response.request().method()==='POST'),
      page.getByRole('button',{name:'AI 自动美化',exact:true}).click(),
    ]);
    assert.equal(response.status(),200,await response.text());
    const payload = await response.json();
    assert.ok(payload.model);
    await page.locator('.comparison-preview').waitFor();
  }
  await page.getByRole('slider',{name:'原图与修图对比比例'}).waitFor();
  await page.screenshot({path:screenshots+'/retouch.png',fullPage:true});
  console.log('Studio passed real automatic processing of three photo problems.');
  await page.getByText('手动调整',{exact:true}).click();
  await page.getByRole('button',{name:'还原',exact:true}).click();
  await page.locator('.comparison-preview').waitFor({state:'hidden'});

  await page.getByRole('button',{name:'展开素材',exact:true}).click();
  await page.locator('.asset-row').filter({hasText:'主图'}).click();
  await page.getByText('素材叠放与对齐',{exact:false}).click();
  const add=async id=>{
    await page.getByLabel('添加参考图层').selectOption(id);
    await page.getByRole('button',{name:'添加图层',exact:true}).click();
  };
  await add('sun-cad');
  await add('sun-detail');
  assert.equal(await page.locator('.aligned-preview').count(),2);
  await page.getByLabel('混合方式').selectOption('difference');
  assert.equal(await page.locator('.aligned-preview').last().evaluate(img=>getComputedStyle(img).mixBlendMode),'difference');
  await page.getByLabel('混合方式').selectOption('normal');
  await page.getByRole('button',{name:'标点',exact:true}).click();
  await page.locator('.photo-surface').click({position:{x:140,y:130}});
  await page.locator('.point-pin').waitFor();
  await page.getByRole('button',{name:'结束标点'}).click();
  await page.screenshot({path:screenshots+'/workbench-layers.png',fullPage:true});
  await page.getByLabel('对照布局').selectOption('side');
  assert.equal(await page.locator('.reference-strip figure').count(),2);
  await page.getByRole('button',{name:'保存草稿'}).click();
  await note('草稿已保存').waitFor();
  await page.reload();
  await step('修图').click();
  await page.getByText('素材叠放与对齐',{exact:false}).click();
  assert.equal(await page.getByLabel('对照布局').inputValue(),'side');
  await page.getByRole('button',{name:'显示对照',exact:true}).click();
  assert.equal(await page.locator('.reference-strip figure').count(),2);

  console.log('Studio passed layered reference controls and saved draft restore.');
  await switchProject('金属款');
  await step('建模').click();
  await page.locator('.model-fallback').waitFor({state:'hidden',timeout:28000});
  await page.getByText('高级 · 尺寸与轮廓复核',{exact:true}).click();
  await assertText('场景范围');
  await page.getByText('节点与配件',{exact:true}).click();
  if (await page.getByRole('button',{name:'撤销',exact:true}).isEnabled()) {
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    await page.getByText('场景范围',{exact:false}).waitFor();
  }
  const before = await page.getByText('场景范围',{exact:false}).innerText();
  await page.getByLabel(/接点/).selectOption('long-tip');
  await page.getByRole('button',{name:'预览并更换'}).click();
  await note('配件已替换').waitFor();
  await page.waitForFunction(original=>[...document.querySelectorAll('.inspector .panel-note')].find(element=>element.textContent.startsWith('场景范围'))?.textContent!==original,before);
  await assertText('来源 本地参数化部件库');
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  await page.waitForFunction(original=>[...document.querySelectorAll('.inspector .panel-note')].find(element=>element.textContent.startsWith('场景范围'))?.textContent===original,before);
  await page.getByText('上传局部脚套 GLB',{exact:true}).click();
  await page.locator('.inspector input[type="file"]').setInputFiles({
    name:'qa-tip.glb',mimeType:'model/gltf-binary',buffer:localTipGlb(),
  });
  await note('局部模型已保存').waitFor();
  await page.getByLabel('局部模型单位').selectOption('m');
  await page.getByRole('button',{name:'替换所选侧脚套'}).click();
  await page.getByRole('alert').filter({hasText:'局部脚套尺寸超出预览范围'}).waitFor();
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  await page.getByLabel('局部模型单位').selectOption('mm');
  await page.getByRole('button',{name:'替换所选侧脚套'}).click();
  await assertText('局部脚套已对位');
  await step('素材').click();
  await page.getByRole('button',{name:'3D 模型',exact:true}).click();
  const [partModel]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出 GLB'}).click()]);
  const partBytes=await readFile(await partModel.path());
  const partScene=JSON.parse(partBytes.subarray(20,20+partBytes.readUInt32LE(12)).toString());
  assert.ok(partScene.nodes.some(node=>node.name==='Tip_Right_Imported'));
  await step('建模').click();
  await page.getByText('节点与配件',{exact:true}).click();
  await page.getByRole('button',{name:'撤销',exact:true}).click();

  console.log('Studio passed real model part replacement, unit rejection, undo and export.');
  await switchProject('黑框照片参考');
  await step('建模').click();
  await page.getByText('高级 · 尺寸与轮廓复核',{exact:true}).click();
  await page.getByText('确认当前输入尺寸用于近似生成',{exact:false}).click();
  await page.getByRole('button',{name:'生成可旋转模型'}).click();
  await page.locator('.model-fallback').waitFor({state:'hidden',timeout:25000});
  await assertText('场景范围');
  await step('素材').click();
  await page.getByRole('button',{name:'3D 模型',exact:true}).click();
  const [model] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出 GLB'}).click()]);
  assert.equal((await readFile(await model.path())).subarray(0,4).toString(),'glTF');
  await step('校验').click();
  await page.getByRole('button',{name:'复测生成几何'}).click();
  await note('已用生成几何').waitFor();
  await page.getByLabel('标称 mm').fill('54');
  await page.getByLabel('容差 mm').fill('1');
  await assertText('通过');
  await page.getByLabel('导入单位').selectOption('cm');
  await assertText('单位与来源不符');
  await page.getByLabel('导入单位').selectOption('mm');
  await page.getByRole('button',{name:'复测生成几何'}).click();
  await page.getByLabel('标称 mm').fill('54');
  await page.getByLabel('容差 mm').fill('0');
  await page.getByLabel('模型实测 mm').fill('56');
  await assertText('实测超差');

  await step('渲染').click();
  await page.getByRole('checkbox',{name:'导出透明 PNG',exact:true}).check();
  const [png] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'下载高清图'}).click()]);
  const photo = await readFile(await png.path());
  assert.equal(photo.subarray(1,4).toString(),'PNG');
  assert.equal(photo.readUInt32BE(16),1920);
  assert.equal(photo.readUInt32BE(20),1280);
  assert.equal(photo.readUInt8(25),6);
  await page.getByRole('button',{name:'保存渲染图'}).click();
  await note('渲染图已保存').waitFor();
  await page.getByText('模特试戴',{exact:true}).click();
  await page.getByRole('button',{name:'模特 · 正面'}).click();
  await page.locator('.studio-portrait').evaluate(img=>img.decode(),{},{timeout:30000});
  await page.screenshot({path:screenshots+'/workbench-portrait.png',fullPage:true});
  const [portrait] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'下载高清图'}).click()]);
  assert.ok(portrait.suggestedFilename().includes('portrait-front'));
  const portraitBytes=await readFile(await portrait.path());
  assert.equal(portraitBytes.readUInt32BE(16),1920);
  assert.ok(portraitBytes.length>80000);
  await page.getByRole('button',{name:'保存渲染图'}).click();
  await note('渲染图已保存').waitFor();
  await page.getByRole('button',{name:'返回单品 3D'}).click();
  await page.locator('.studio-portrait').waitFor({state:'hidden'});
  const [syncedResponse]=await Promise.all([
    page.waitForResponse(response=>response.url().endsWith('/manage/workbench-sync')&&response.request().method()==='POST'),
    page.getByRole('button',{name:'保存到门店',exact:true}).click(),
  ]);
  assert.equal(syncedResponse.status(),200);
  const firstSync=await syncedResponse.json();
  const storeLink=page.getByRole('link',{name:'查看门店 SKU',exact:true});
  await storeLink.waitFor();
  const skuPage=await web.newPage();
  await skuPage.goto(new URL(await storeLink.getAttribute('href'),base).href);
  const skuEditor=skuPage.getByRole('dialog',{name:'编辑 SKU',exact:true});
  await skuEditor.waitFor();
  assert.equal(await skuEditor.getByLabel('SKU 编码',{exact:true}).inputValue(),'DM-P01');
  await skuPage.screenshot({path:screenshots+'/workbench-store-sync.png',fullPage:true});
  await skuPage.close();
  const [duplicateResponse]=await Promise.all([
    page.waitForResponse(response=>response.url().endsWith('/manage/workbench-sync')&&response.request().method()==='POST'),
    page.getByRole('button',{name:'保存到门店',exact:true}).click(),
  ]);
  assert.equal((await duplicateResponse.json()).sku.id,firstSync.sku.id);
  await step('发布').click();
  await page.getByLabel('售价（元）',{exact:true}).fill('399');
  await page.getByLabel('可售库存',{exact:true}).fill('12');
  await page.getByRole('button',{name:'确认版本并发布独立站'}).click();
  await page.getByRole('link',{name:'查看发布页'}).waitFor({timeout:25000});
  const url = await page.getByRole('link',{name:'查看发布页'}).getAttribute('href');
  const publicPage = await web.newPage();
  await publicPage.goto(new URL(url,base).href);
  await publicPage.getByRole('heading',{name:'黑框照片参考'}).waitFor();
  const version=await publicPage.evaluate(async()=>fetch('/api/public/releases/'+location.pathname.split('/').pop()).then(r=>r.json()));
  assert.ok(version.product.images.some(image=>image.view==='模特 · 正面'));
  assert.ok(version.product.tryOnOverlay);
  const overlay=await web.request.get(new URL(version.product.tryOnOverlay,base).href);
  assert.equal(overlay.status(),200);
  assert.equal((await overlay.body()).subarray(1,4).toString(),'PNG');
  await page.screenshot({path:screenshots+'/workbench-publish.png',fullPage:true});
  await page.getByRole('button',{name:'多级门店'}).click();
  await assertText('板材太阳款');
  await page.screenshot({path:screenshots+'/store-admin.png',fullPage:true});
  assert.deepEqual(errors,[]);
  const mobile = await browser.newPage({viewport:{width:390,height:760},isMobile:true,hasTouch:true});
  await mobile.goto(base+'/workbench#workbench');
  await mobile.getByRole('button',{name:'切换款式',exact:true}).tap();
  const mobilePicker = mobile.getByRole('dialog',{name:'工作台款式'});
  assert.equal(await mobilePicker.evaluate(dialog=>dialog.getBoundingClientRect().right<=innerWidth),true);
  await mobilePicker.getByRole('button',{name:/XINADU-2.*外部参考/}).tap();
  await mobile.getByRole('heading',{name:'XINADU-2 · 外部 3D'}).waitFor();
  assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth===innerWidth),true);
  await mobile.getByRole('button',{name:'新建款式',exact:true}).tap();
  await mobile.getByLabel('款式名称',{exact:true}).waitFor();
  await mobile.close();
  console.log('Workbench project picker passed search, asset state, keyboard dismissal and mobile selection.');
  console.log('Studio browser acceptance passed.');
} catch(error) {
  await page.screenshot({path:screenshots+'/studio-current-failure.png',fullPage:true}).catch(()=>{});
  console.log('Current toast',await page.locator('.toast').allTextContents());
  throw error;
} finally { await browser.close(); }
