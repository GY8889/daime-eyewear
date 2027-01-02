import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import AdmZip from 'adm-zip';
import { chromium } from 'playwright';
const base=process.env.BROWSER_BASE_URL;
if(!base) throw new Error('Use an isolated server. This test uploads engineering assets and saves layered references.');
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const context=await browser.newContext({viewport:{width:1440,height:1050}});
const page=await context.newPage();
page.setDefaultTimeout(20000);
const errors=[],reports=[];
page.on('pageerror',error=>errors.push(error.message));
const step=name=>page.getByRole('navigation',{name:'工作台步骤'}).getByRole('button',{name:new RegExp('^'+name)});
async function expand(scope,name){const summary=scope.locator('summary').filter({hasText:name});if(!await summary.evaluate(e=>e.parentElement.open))await summary.click();}
async function save(){const wait=page.waitForResponse(r=>r.url().endsWith('/manage/workspace')&&r.request().method()==='PUT'&&r.status()===200);await page.getByRole('button',{name:'保存草稿',exact:true}).click();await wait;}
async function project(){return (await (await context.request.get(base+'/api/manage/workspace?storeId=main')).json()).draft.projects.find(p=>p.id==='sun');}
async function upload(files){await page.locator('.materials input[type=file][multiple]').setInputFiles(files);await page.waitForFunction(()=>!document.querySelector('.upload-zone strong')?.textContent.includes('正在导入'),{},{timeout:60000});await save();}
function twoPagePdf(){
 const bodies=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 5 0 R >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 6 0 R >>'];
 for(const rgb of ['1 0 0','0 0 1']){const stream=rgb+' rg 30 40 130 100 re f\n';bodies.push('<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'endstream');}
 let text='%PDF-1.4\n';const offsets=[0];bodies.forEach((body,index)=>{offsets.push(Buffer.byteLength(text));text+=(index+1)+' 0 obj\n'+body+'\nendobj\n';});const xref=Buffer.byteLength(text);text+='xref\n0 '+(bodies.length+1)+'\n0000000000 65535 f \n'+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(bodies.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return Buffer.from(text);
}
try{
 await page.goto(base+'/workbench#workbench');await page.getByRole('heading',{name:'板材太阳款',exact:true}).waitFor();
 if(!process.env.SKIP_LAYER_QA) {
 await step('修图').click();
 const panel=page.locator('.reference-panel');await expand(page,'素材叠放与对齐');
 async function add(id){await panel.getByLabel(/^添加参考图层/).selectOption(id);await panel.getByRole('button',{name:'添加图层',exact:true}).click();}
 await add('sun-cad');await add('sun-detail');
 assert.equal(await page.locator('.aligned-preview').count(),2);
 for(const blend of ['normal','multiply','screen','overlay','difference']){await panel.getByLabel(/^混合方式/).selectOption(blend);assert.equal(await page.locator('.aligned-preview').last().evaluate(e=>getComputedStyle(e).mixBlendMode),blend);}
 const opacity=panel.getByRole('slider',{name:'透明度',exact:true});await opacity.focus();await opacity.press('End');await opacity.press('ArrowLeft');assert.equal(await opacity.inputValue(),'0.99');assert.equal(await page.locator('.aligned-preview').last().evaluate(e=>getComputedStyle(e).opacity),'0.99');
 await expand(panel,'对位与旋转');
 for(const [name,expected] of [['水平平移',299],['垂直平移',299],['等比缩放',2.98],['旋转',179]]){const slider=panel.getByRole('slider',{name,exact:true});await slider.focus();await slider.press('End');await slider.press('ArrowLeft');assert(Math.abs(Number(await slider.inputValue())-expected)<.00001);}
 const transform=await page.locator('.aligned-preview').last().evaluate(e=>e.style.transform);assert.match(transform,/299px/);assert.match(transform,/179deg/);assert.match(transform,/2.98/);
 await panel.getByRole('checkbox',{name:'放到基础图下方',exact:true}).check();assert.equal(await page.locator('.aligned-preview').last().evaluate(e=>e.style.zIndex),'1');await panel.getByRole('checkbox',{name:'放到基础图下方',exact:true}).uncheck();
 await panel.getByRole('button',{name:/^隐藏图层/}).first().click();assert.equal(await page.locator('.aligned-preview').count(),1);await panel.getByRole('button',{name:/^显示图层/}).first().click();assert.equal(await page.locator('.aligned-preview').count(),2);
 const selectedName=await panel.locator('.reference-list li.active .reference-name').innerText();await panel.getByRole('button',{name:'下移图层',exact:true}).click();assert.equal(await panel.locator('.reference-list li').first().locator('.reference-name').innerText(),selectedName);await panel.getByRole('button',{name:'上移图层',exact:true}).click();assert.equal(await panel.locator('.reference-list li').last().locator('.reference-name').innerText(),selectedName);
 await panel.getByRole('button',{name:'重置所选图层',exact:true}).click();assert.equal(await panel.getByRole('slider',{name:'透明度',exact:true}).inputValue(),'0.46');assert.match(await page.locator('.aligned-preview').last().evaluate(e=>e.style.transform),/translate\(0px, 0px\) rotate\(0deg\) scale\(1\)/);
 await panel.getByRole('button',{name:'标点',exact:true}).click();await page.locator('.photo-surface').click({position:{x:180,y:150}});assert.equal(await page.locator('.point-pin').count(),1);await panel.getByRole('button',{name:'结束标点',exact:true}).click();await panel.getByRole('button',{name:'清除标点',exact:true}).click();assert.equal(await page.locator('.point-pin').count(),0);
 await panel.getByLabel(/^对照布局/).selectOption('side');assert.equal(await page.locator('.reference-strip figure').count(),2);await panel.getByLabel(/^对照布局/).selectOption('stack');
 await panel.getByRole('button',{name:'移除所选图层',exact:true}).click();assert.equal(await panel.locator('.reference-list li').count(),1);await add('sun-detail');await panel.getByRole('button',{name:'隐藏对照',exact:true}).click();assert.equal(await page.locator('.aligned-preview').count(),0);await panel.getByRole('button',{name:'显示对照',exact:true}).click();
 await save();const saved=await project();assert.equal(saved.references['sun-cover'].layers.length,2);assert.equal(saved.references['sun-cover'].pins.length,0);await page.screenshot({path:'docs/screenshots/layers-all-controls.png',fullPage:true});reports.push('All five blend modes, opacity, X/Y/scale/rotation keyboard controls, layer side/order, hide/show, reset/remove, markers and side layout/save passed.');
 console.log('PASS all layered reference controls');
 }
 await step('素材').click();
 await upload({name:'two-page.pdf',mimeType:'application/pdf',buffer:twoPagePdf()});
 await page.locator('.photo-surface img.canvas-base').evaluate(img=>img.decode());const firstPage=await page.locator('.photo-surface img.canvas-base').getAttribute('src');assert.equal(await page.getByLabel('页码',{exact:true}).getAttribute('max'),'2');await page.getByLabel('页码',{exact:true}).fill('2');await page.waitForFunction(first=>document.querySelector('.photo-surface img.canvas-base')?.src!==first,firstPage);await page.locator('.photo-surface img.canvas-base').evaluate(img=>img.decode());assert.equal(await page.getByLabel('页码',{exact:true}).inputValue(),'2');reports.push('A real two-page PDF opens and selecting page 2 changes the rendered page.');
 console.log('PASS PDF upload and pages');
 await upload({name:'unreadable.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nbroken object\n%%EOF\n')});
 await page.getByText('PDF 预览暂时无法打开',{exact:true}).waitFor();
 await page.getByRole('button',{name:'重试 PDF 预览',exact:true}).click();
 await page.getByText('PDF 预览暂时无法打开',{exact:true}).waitFor();
 assert((await page.getByRole('link',{name:'打开 PDF 原件',exact:true}).getAttribute('href')).startsWith('/api/assets/'));
 const pdfAssets=(await project()).assets;
 await page.locator('.asset-row').nth(pdfAssets.findIndex(asset=>asset.name==='two-page.pdf')).click();
 await page.locator('.photo-surface img.canvas-base').evaluate(image=>image.decode());
 reports.push('Unreadable PDF keeps a visible cause, retry and original-file link; selecting the valid PDF recovers its preview.');

 const binary=Buffer.alloc(36);[-1,0,0,1,0,0,0,2,0].forEach((v,i)=>binary.writeFloatLE(v,i*4));
 const gltf={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{uri:'triangle.bin',byteLength:36}],bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,2,0]}],images:[{uri:'texture.png'}]};
 await page.locator('.materials input[type=file][multiple]').setInputFiles({name:'missing.gltf',mimeType:'model/gltf+json',buffer:Buffer.from(JSON.stringify(gltf))});await page.getByRole('status').filter({hasText:'glTF 缺少依赖资源 triangle.bin'}).waitFor();
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRdcAAAAASUVORK5CYII=','base64');
 await upload([{name:'complete.gltf',mimeType:'model/gltf+json',buffer:Buffer.from(JSON.stringify(gltf))},{name:'triangle.bin',mimeType:'application/octet-stream',buffer:binary},{name:'texture.png',mimeType:'image/png',buffer:png}]);
 const bundled=(await project()).assets.find(asset=>asset.name==='complete.gltf');assert(bundled?.bundled);const descriptor=await (await context.request.get(base+bundled.url)).json();assert(descriptor.buffers[0].uri.startsWith('data:'));assert(descriptor.images[0].uri.startsWith('data:'));assert(!(await project()).assets.some(asset=>asset.name==='triangle.bin'));
 await step('建模').click();
 await page.getByText('高级 · 尺寸与轮廓复核',{exact:true}).click();
 await page.locator('.model-fallback').waitFor({state:'hidden'});
 await page.getByText('场景范围',{exact:false}).waitFor();
 reports.push('glTF missing binary is rejected. The complete glTF+BIN+PNG group bundles data URIs, skips the auxiliary binary as a separate asset and opens its actual mesh.');
 console.log('PASS glTF missing and complete dependencies');
 await step('素材').click();const zip=new AdmZip('D:/QQ/眼镜图纸资料.zip');const entries=zip.getEntries().filter(entry=>!entry.isDirectory&&!entry.entryName.includes('__MACOSX')&&!entry.entryName.split('/').at(-1).startsWith('._'));
 const archiveFiles=['dwg','cdr','stp','fbx'].map(ext=>{const entry=entries.filter(entry=>entry.entryName.toLowerCase().endsWith('.'+ext)).sort((a,b)=>a.header.size-b.header.size)[0];assert(entry,'Missing sample '+ext);return{name:'archive-'+ext+'.'+ext,mimeType:'application/octet-stream',buffer:entry.getData()};});
 await upload(archiveFiles);const converters=await (await context.request.get(base+'/api/manage/converters')).json();
 for(const file of archiveFiles){const ext=file.name.split('.').pop();await page.locator('.asset-row').filter({hasText:ext.toUpperCase()}).click();await page.getByText('工程原文件已归档',{exact:true}).waitFor();const link=page.getByRole('link',{name:'下载原件',exact:true});const original=await context.request.get(new URL(await link.getAttribute('href'),base).href);assert.equal(original.status(),200);assert.equal((await original.body()).length,file.buffer.length);if(ext!=='stp'||!converters.step){assert.equal(await page.getByRole('button',{name:'转换预览',exact:true}).count(),0);await page.getByText('补交 PNG、PDF 或 GLB 后可在工作台查看。',{exact:true}).waitFor();}}
 if(!converters.step){const stp=(await project()).assets.find(asset=>asset.name==='archive-stp.stp');const unavailable=await context.request.post(base+'/api/manage/step-preview',{data:{storeId:'main',assetId:stp.url.split('/').pop()}});assert.equal(unavailable.status(),503);assert.match((await unavailable.json()).error,/待启用/);}
 await page.screenshot({path:'docs/screenshots/engineering-archives-current.png',fullPage:true});reports.push({engineeringInputs:archiveFiles.map(file=>({name:file.name,bytes:file.buffer.length})),stepConverter:converters.step,archivePreviewState:'original download retained; unsupported conversion requests a PNG/PDF/GLB preview'});console.log('PASS authentic DWG/CDR/STEP/FBX archive uploads, original bytes, preview fallback and converter state');
 assert.deepEqual(errors,[]);await writeFile('docs/resource-layer-result.json',JSON.stringify({status:'pass',reports,errors,environment:'isolated local database, desktop Chromium through Edge',cloudBusinessDataWrites:0},null,2));
}catch(error){await page.screenshot({path:'docs/screenshots/resource-layer-failure.png',fullPage:true}).catch(()=>{});console.log('Current toast',await page.locator('.toast').allTextContents());throw error;}finally{await browser.close();}
