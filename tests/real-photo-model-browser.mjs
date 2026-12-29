import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.env.BROWSER_BASE_URL;
if (!base) throw new Error('Use tests/run-browser.mjs to provide an isolated workbench.');
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const screenshots = 'docs/screenshots';
await mkdir(screenshots,{recursive:true});

async function activeProject(page) {
  const value = await page.evaluate(async ()=>{
    const response = await fetch('/api/manage/workspace?storeId=main');
    return (await response.json()).draft;
  });
  return value?.projects.find(item=>item.id===value.active);
}

async function verifyCleanup(page) {
  const cleanup = page.getByRole('button',{name:'智能去背',exact:true});
  assert.equal(await cleanup.count(),1);
  assert.equal(await page.getByRole('button',{name:'提取眼镜主体'}).count(),0);
  const original = page.locator('.photo-surface img.canvas-base');
  await original.evaluate(image=>image.decode());
  const source = await original.getAttribute('src');
  assert.match(await page.locator('.canvas-corner-label').textContent(),/原图/);
  await page.screenshot({path:screenshots+'/multiview-original.png'});
  await cleanup.click();
  await page.locator('.subject-display').waitFor({timeout:30000});
  const masked = await page.locator('.subject-display image').getAttribute('href');
  assert.notEqual(masked,source);
  const pixels = await page.evaluate(async url=>{
    const image = new Image();
    image.src=url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width=400;
    canvas.height=Math.round(400*image.height/image.width);
    const ctx=canvas.getContext('2d');
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const {data}=ctx.getImageData(0,0,canvas.width,canvas.height);
    let solid=0, lower=0;
    for(let i=3;i<data.length;i+=4) {
      if(data[i]<80) continue;
      solid++;
      if ((i-3)/4 > canvas.width*canvas.height*.82) lower++;
    }
    return {corner:data[3],solid:solid/(canvas.width*canvas.height),lower};
  },masked);
  assert.equal(pixels.corner,0);
  assert.ok(pixels.solid>.002 && pixels.solid<.25,JSON.stringify(pixels));
  assert.equal(pixels.lower,0,JSON.stringify(pixels));
  await page.screenshot({path:screenshots+'/multiview-clean.png'});
  await page.getByRole('button',{name:'查看原图',exact:true}).click();
  assert.equal(await original.getAttribute('src'),source);
  return {source,masked};
}

try {
  const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/workbench#workbench');
  await page.getByRole('button',{name:'切换款式',exact:true}).click();
  await page.getByRole('button',{name:/DW5877 实拍资料/}).click();
  const cleaned=await verifyCleanup(page);

  await page.getByRole('button',{name:'3D 模型',exact:true}).click();
  await page.getByText('模型已生成，可旋转查看并与原图对照。').waitFor({timeout:60000});
  assert.match(await page.locator('.step-nav [aria-current=step]').innerText(),/素材/);
  await page.locator('.asset-tabs').getByRole('button',{name:'3D',exact:true}).click();
  await page.getByRole('button',{name:/生成的 3D 模型/}).click();
  await page.getByRole('heading',{name:'模型素材',exact:true}).waitFor();
  await page.locator('.view-toggle').getByRole('button',{name:'照片',exact:true}).click();
  await page.getByRole('button',{name:'3D 模型',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'3D 模型',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByRole('button',{name:'正在生成 3D…'}).count(),0);
  assert.equal(await page.getByLabel('盒宽 A（mm）').isVisible(),false,'Advanced measurement controls should start collapsed');
  await page.screenshot({path:screenshots+'/multiview-build-desktop.png'});
  await page.getByText('查看各张照片的用途',{exact:true}).click();
  await page.getByText(/双侧镜腿内收/).first().waitFor();
  await page.getByText(/校正镜片开口/).first().waitFor();

  await page.getByRole('button',{name:'对照实拍与模型'}).click();
  const dialog=page.getByRole('dialog',{name:'实拍与模型对照'});
  for (const [key,label] of [['front','正面'],['back','背面'],['side','右侧'],['angle','45°'],['top','俯视']]) {
    await dialog.getByRole('button',{name:label,exact:true}).click();
    const model=dialog.getByAltText('同角度 3D 模型');
    await model.waitFor();
    await model.evaluate(image=>image.decode());
    await dialog.getByAltText('同款眼镜实拍').evaluate(image=>image.decode());
    assert.equal(await model.evaluate(image=>image.naturalWidth),1920);
    await page.screenshot({path:screenshots+'/multiview-compare-'+key+'.png'});
  }
  await dialog.getByRole('button',{name:'关闭对照'}).click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'导出 GLB'}).click();
  const bytes=await readFile(await (await download).path());
  assert.equal(bytes.toString('ascii',0,4),'glTF');
  const gltf=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
  for (const name of ['Lens_Left','Lens_Right','Temple_Left','Temple_Right','Tip_Right']) {
    assert.ok(gltf.nodes.some(node=>node.name===name),name);
  }
  for (const name of ['NosePad_Left','NosePad_Right','JointExterior_Left','JointExterior_Right']) {
    assert.ok(gltf.nodes.some(node=>node.name===name),name);
  }
  assert.ok(!gltf.nodes.some(node=>node.name==='NosePadArm_Right'),'DW5877 reference does not support an exposed metal pad arm');
  assert.ok(!gltf.nodes.some(node=>/floor|room|grid|background/i.test(node.name || '')));
  const project=await activeProject(page);
  assert.match(project.modelProvenance.methodVersion,/photo-multiview/);
  assert.equal(project.modelProvenance.dimensionStatus,'pending');
  assert.equal(project.modelProvenance.quality.fullProfile,true);
  assert.equal(project.modelProvenance.quality.detailApproximation.nose,'smoke-separate');
  assert.ok(project.modelProvenance.views.some(item=>item.view==='angle' && item.uses.length));
  assert.ok(project.parameters.templeProfiles.Left.side.length>2 && project.parameters.templeProfiles.Right.top.length>2);
  assert.ok(Object.values(project.subjects).some(item=>item.url===cleaned.masked && item.sourceUrl!==item.url));
  await page.getByRole('navigation',{name:'工作台步骤'}).getByRole('button',{name:'发布'}).click();
  await page.getByLabel('售价（元）').fill('399');
  await page.getByLabel('可售库存').fill('2');
  await page.getByRole('button',{name:'确认版本并发布独立站'}).click();
  const productPage=page.getByRole('link',{name:'查看发布页'});
  await productPage.waitFor({timeout:30000});
  const releaseUrl=await productPage.getAttribute('href');
  const customer=await browser.newPage({...devices['iPhone 13']});
  const released=await customer.request.get(base+'/api/public/releases/'+new URL(releaseUrl,base).pathname.split('/').at(-1));
  const {product}=await released.json();
  assert.equal(product.snapshot.photoModel,true);
  assert.equal(product.snapshot.modelProvenance.views,undefined,'Original photo details belong to the workbench');
  assert.ok(product.images.some(image=>image.view==='back'));
  await customer.goto(releaseUrl);
  await customer.getByRole('button',{name:'开始试戴',exact:true}).click();
  await customer.getByText(/同款 3D 试戴/).waitFor({timeout:30000});
  await customer.getByRole('button',{name:'斜视示例'}).click();
  await customer.getByText('已定位面部，可微调镜架',{exact:true}).waitFor({timeout:45000});
  await customer.getByLabel('试戴画布').screenshot({path:screenshots+'/multiview-tryon-phone.png'});
  await customer.close();
  assert.deepEqual(errors,[]);
  await page.close();

  const phone=await browser.newPage({...devices['iPhone 13']});
  await phone.goto(base+'/workbench#workbench');
  await phone.getByRole('button',{name:'新建款式',exact:true}).click();
  await phone.getByLabel('款式名称').fill('自有多角度原图');
  await phone.getByRole('button',{name:'创建草稿',exact:true}).click();
  const images=[
    ['DSC_11.jpg','03'],['frame-01845b4b73a918ce.jpg','06'],['DSC_13.jpg','07'],
    ['眼镜-背面.jpg','02'],['眼镜-45度.jpg','04'],
  ];
  await phone.locator('.materials input[type=file][multiple]').setInputFiles(await Promise.all(images.map(async ([name,number])=>({
    name,mimeType:'image/jpeg',buffer:await readFile('public/samples/dw5877/grid-original-'+number+'.jpg'),
  }))));
  await phone.getByText(/5 个原始文件已保存/).waitFor({timeout:45000});
  assert.match(await phone.locator('.canvas-corner-label').textContent(),/原图/);
  assert.equal(await phone.locator('.model-viewer canvas').count(),0);
  await phone.getByRole('button',{name:'3D 模型',exact:true}).click();
  await phone.getByText('模型已生成，可旋转查看并与原图对照。').waitFor({timeout:60000});
  assert.match(await phone.locator('.step-nav [aria-current=step]').innerText(),/素材/);
  await phone.getByRole('button',{name:'对照实拍与模型'}).click({timeout:35000});
  await phone.getByRole('dialog',{name:'实拍与模型对照'}).getByAltText('同角度 3D 模型').waitFor();
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  const uploaded=await activeProject(phone);
  const chosen=uploaded.modelProvenance.views.find(item=>item.assetId===uploaded.modelProvenance.sourceId);
  assert.equal(chosen.name,'frame-01845b4b73a918ce.jpg');
  assert.equal(chosen.inferredView,'front');
  assert.ok(uploaded.modelProvenance.views.some(item=>item.name==='DSC_13.jpg' && item.inferredView==='top'));
  assert.equal(Object.keys(uploaded.subjects || {}).length,0,'Model must not require manual cleanup or a prior derivative');
  await phone.screenshot({path:screenshots+'/multiview-compare-phone.png'});
  console.log('DW5877 native browser test passed: original photos, automatic cleanup, multi-angle geometry, exported glasses-only GLB, SKU publish-to-3D-try-on, and mobile unlabeled capture.');
} finally {
  await browser.close();
}
