import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.env.BROWSER_BASE_URL;
if (!base) throw new Error('Use tests/run-browser.mjs to provide an isolated workbench.');
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const screenshots = 'docs/screenshots';
await mkdir(screenshots,{recursive:true});
try {
  const page = await browser.newPage({ viewport: {width:1440,height:900},acceptDownloads:true });
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/workbench#workbench');
  await page.getByRole('button',{name:'切换款式',exact:true}).click();
  await page.getByRole('button',{name:/DW5877 实拍资料/}).click();
  const step = name=>page.getByRole('navigation',{name:'工作台步骤'}).getByRole('button',{name});
  await step('建模').click();
  await page.getByLabel('建模正面照片').selectOption('dw5877-grid-06');
  await page.getByRole('button',{name:'载入 DW5877 描点参考'}).click();
  await page.getByRole('button',{name:'自动识别镜片轮廓',exact:true}).click();
  await page.getByText(/双侧镜片已分别识别/).waitFor({timeout:20000});
  await page.getByRole('button',{name:'按照片更新相对比例'}).click();
  await page.getByRole('checkbox',{name:'确认当前输入尺寸用于近似生成'}).check();
  await page.getByRole('button',{name:'生成可旋转模型'}).click();
  await page.getByText(/当前模型 · 描点外沿/).waitFor({timeout:20000});
  await page.getByText(/镜腿已用 3 条视角路径/).waitFor();
  await page.getByRole('button',{name:'对照实拍与模型'}).click();
  const dialog = page.getByRole('dialog',{name:'实拍与模型对照'});
  for (const [key, label] of [['front','正面'],['side','右侧'],['top','俯视']]) {
    await dialog.getByRole('button',{name:label,exact:true}).click();
    const model = dialog.getByAltText('同角度 3D 模型');
    await model.waitFor();
    await model.evaluate(image=>image.decode());
    await dialog.getByAltText('同款眼镜实拍').evaluate(image=>image.decode());
    assert.equal(await model.evaluate(image=>image.naturalWidth),1920);
    await page.screenshot({path:screenshots+'/dw5877-comparison-'+key+'.png'});
    if (key==='top') {
      await dialog.getByRole('button',{name:'旋转实拍'}).click();
      assert.match(await dialog.getByAltText('同款眼镜实拍').getAttribute('style'),/rotate\(0deg\)/);
    }
  }
  await dialog.getByRole('button',{name:'关闭对照'}).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'导出 GLB'}).click();
  const bytes = await readFile(await (await download).path());
  assert.equal(bytes.toString('ascii',0,4),'glTF');
  const gltf = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
  for (const name of ['Frame_Silhouette','Lens_Left','Lens_Right','Temple_Left','Temple_Right','Tip_Right']) {
    assert.ok(gltf.nodes.some(node=>node.name===name),name);
  }
  assert.ok(!gltf.nodes.some(node=>/Logo|Pad|Hinge/.test(node.name || '')));
  assert.ok(gltf.materials.some(material=>material.alphaMode==='BLEND'));
  const snapshot = await page.evaluate(async ()=>{
    const response = await fetch('/api/manage/workspace?storeId=main');
    return (await response.json()).draft;
  });
  assert.equal(snapshot?.projects.find(project=>project.id==='dw5877-capture')?.photoGeometryEvidence?.profiles?.Right?.top?.tipStart,.63);
  assert.deepEqual(errors,[]);
  await page.close();

  const phone = await browser.newPage({...devices['iPhone 13']});
  await phone.goto(base+'/workbench#workbench');
  await phone.getByRole('button',{name:'新建款式',exact:true}).click();
  await phone.getByLabel('款式名称').fill('自有多视图照片测试');
  await phone.getByRole('button',{name:'创建草稿',exact:true}).click();
  const pictures = await Promise.all(['grid-preview-03.webp','grid-preview-06.webp']
    .map(name=>readFile('public/samples/dw5877/'+name)));
  await phone.locator('input[type=file]').first().setInputFiles([
    {name:'先上传侧面.webp',mimeType:'image/webp',buffer:pictures[0]},
    {name:'随后上传正面.webp',mimeType:'image/webp',buffer:pictures[1]},
  ]);
  await phone.getByText(/已按照片识别双侧开口并生成眼镜预览/).waitFor({timeout:45000});
  await phone.getByText(/模型来源 随后上传正面\.webp/).waitFor();
  await phone.getByRole('button',{name:'对照实拍与模型'}).click({timeout:35000});
  await phone.getByRole('dialog',{name:'实拍与模型对照'}).getByAltText('同角度 3D 模型').waitFor();
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await phone.screenshot({path:screenshots+'/dw5877-comparison-phone.png'});
  console.log('DW5877 actual photographs: editable front/side/top evidence, paired contours, separate materials, orthographic comparison, GLB export and phone batch priority verified.');
} finally {
  await browser.close();
}
