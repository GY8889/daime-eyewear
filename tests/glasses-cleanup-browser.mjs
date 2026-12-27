import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium,devices} from 'playwright';

if (!process.env.BROWSER_BASE_URL) throw new Error('Run on an isolated workbench with tests/run-browser.mjs');
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'});
try {
  await mkdir('docs/screenshots',{recursive:true});
  for (const [profile,options] of [['desktop',{viewport:{width:1440,height:920}}],['phone',devices['iPhone 13']]]) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto(process.env.BROWSER_BASE_URL+'/workbench#workbench');
    await page.getByRole('button',{name:'新建款式',exact:true}).click();
    await page.getByLabel('款式名称').fill('原图自动整理 · '+profile);
    await page.getByRole('button',{name:'创建草稿',exact:true}).click();
    const generate = page.getByRole('button',{name:'3D 模型',exact:true});
    assert.ok(await generate.isDisabled());
    const uploads = [];
    page.on('request',request=>{
      if (request.method()==='POST' && request.url().endsWith('/manage/uploads')) uploads.push(request);
    });

    const input = page.locator('.materials input[type=file][multiple]');
    const photographs = [
      ['产品正面.jpg','original-04.jpg','front'],
      ['产品右侧.jpg','grid-original-03.jpg','right'],
      ['产品俯视.jpg','grid-original-07.jpg','top'],
      ['产品背面.jpg','grid-original-02.jpg','back'],
      ['产品45度.jpg','grid-original-04.jpg','angle'],
    ];
    await input.setInputFiles(await Promise.all(photographs.map(async ([name,file])=>({
      name,mimeType:'image/jpeg',buffer:await readFile('public/samples/dw5877/'+file),
    }))));
    await page.getByText('5 个原始文件已保存',{exact:true}).waitFor();
    assert.equal(uploads.length,5,'batch upload must only save the untouched originals');
    await generate.waitFor();
    assert.equal(await generate.count(),1);
    assert.equal(await generate.isEnabled(),true);
    assert.equal(await page.getByRole('button',{name:'用多角度照片生成 3D',exact:true}).count(),0);
    assert.ok(await generate.evaluate(button=>Boolean(button.closest('.canvas-header'))),'generation is accessible in the main canvas header');
    const cleanup = page.getByRole('button',{name:'智能去背',exact:true});
    assert.equal(await cleanup.count(),1);
    assert.equal(await page.getByRole('button',{name:/提取眼镜主体/}).count(),0);
    const firstPhoto = page.locator('.canvas-base').first();
    const original = await firstPhoto.getAttribute('src');
    assert.match(original,/^\/api\/assets\//);
    assert.equal(await page.locator('.canvas-corner-label').textContent(),'原图');
    const exactOriginal = await page.evaluate(async(url)=>{
      const bytes = await (await fetch(url)).arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256',bytes);
      return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
    },original);
    assert.equal(exactOriginal,createHash('sha256').update(await readFile('public/samples/dw5877/original-04.jpg')).digest('hex'));
    const frontSamples = [[.5,.72],[.63,.70],[.15,.66],[.53,.83],[.5,.12],[.5,.37],[.44,.56],[.267,.466],[.728,.452]];
    const tested = [];
    for (const [label, samplePoints] of [
      ['正面',frontSamples],
      ['右侧',[[.5,.78],[.5,.82],[.18,.78],[.5,.1],[.5,.42]]],
      ['俯视',[[.17,.21],[.43,.48],[.24,.52],[.80,.52]]],
      ['背面',[[.55,.7],[.5,.83],[.5,.1]]],
      ['45° 斜视',[[.54,.68],[.5,.85],[.18,.78],[.5,.3]]],
    ]) {
      const card = page.locator('.asset-row').filter({has:page.getByText(label,{exact:true})});
      await card.click();
      const raw = await page.locator('.canvas-base').first().getAttribute('src');
      const dismiss = page.getByRole('button',{name:'关闭提示',exact:true});
      if (await dismiss.isVisible()) await dismiss.click();
      await cleanup.click();
      const message = page.locator('.toast').last();
      await message.waitFor();
      assert.match(await message.textContent(),/已生成纯净图/,label);
      const preview = page.locator('svg.subject-display image');
      const transparent = await preview.getAttribute('href');
      assert.ok(transparent && transparent!==raw);
      const metrics = await page.evaluate(async ([url,points])=>{
        const im = document.createElement('img');
        im.src = url;
        await im.decode();
        const canvas = document.createElement('canvas');
        canvas.width = im.width; canvas.height = im.height;
        const context = canvas.getContext('2d',{willReadFrequently:true});context.drawImage(im,0,0);
        const values = context.getImageData(0,0,im.width,im.height).data;
        let preserved = 0;
        for (let i=3;i<values.length;i+=4) if (values[i]>180) preserved++;
        const alpha = points.map(([x,y])=>values[4*(Math.round(y*im.height)*im.width+Math.round(x*im.width))+3]);
        return {fraction:preserved/(im.width*im.height),alpha};
      },[transparent,samplePoints]);
      assert.ok(metrics.fraction>.005 && metrics.fraction<.14,label+' should retain frame area without background: '+JSON.stringify(metrics));
      assert.ok(metrics.alpha.slice(0,3).every(value=>value<30),label+' canvas floor or environment should be transparent: '+JSON.stringify(metrics));
      if (label==='正面') assert.ok(metrics.alpha.slice(-2).every(value=>value>180),'original left and right hinges should remain opaque');
      if (label==='正面') await page.screenshot({path:'docs/screenshots/clean-original-front-'+profile+'.png',fullPage:true});
      await page.getByRole('button',{name:'查看原图',exact:true}).click();
      assert.equal(await page.locator('.canvas-base').first().getAttribute('src'),raw);
      const before = uploads.length;
      await cleanup.click();
      await preview.waitFor();
      assert.equal(uploads.length,before,'reuses the saved cleanup variant');
      tested.push({label,...metrics});
    }
    assert.equal(uploads.length,10);
    if (profile==='desktop') {
      const empty = await page.evaluate(()=>{
        const canvas = document.createElement('canvas');
        canvas.width = 600; canvas.height = 400;
        const context = canvas.getContext('2d'); context.fillStyle = '#dfddd4';
        context.fillRect(0,0,600,400);
        return canvas.toDataURL('image/png').split(',')[1];
      });
      await input.setInputFiles({name:'无眼镜图片.png',mimeType:'image/png',buffer:Buffer.from(empty,'base64')});
      await page.getByText('1 个原始文件已保存',{exact:true}).waitFor();
      const raw = await page.locator('.canvas-base').first().getAttribute('src');
      await cleanup.click();
      await page.getByText(/未能可靠区分眼镜和背景/).waitFor();
      assert.equal(await page.locator('.canvas-base').first().getAttribute('src'),raw);
      assert.equal(uploads.length,11,'failed recognition keeps the original without saving a false result');
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    console.log(profile+' '+JSON.stringify(tested));
    await context.close();
  }
} finally {
  await browser.close();
}
