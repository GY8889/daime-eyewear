import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
const projectRoot=fileURLToPath(new URL('../',import.meta.url));
const req=createRequire(new URL('../package.json',import.meta.url));const {chromium}=req('playwright');
const evidence=new URL('../docs/editor-controls/',import.meta.url);await mkdir(evidence,{recursive:true});
const dataDir=await mkdtemp(path.join(tmpdir(),'daime-editor-controls-'));const password=randomBytes(24).toString('base64url');
const socket=net.createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['server/index.mjs'],{cwd:projectRoot,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'production',DEMO_MODE:'0',SEED_SAMPLE_DATA:'1',PAYMENT_MODE:'unconfigured',DATA_DIR:dataDir,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:origin,ADMIN_PASSWORD:password}});
let browser,page,context,logs='';server.stdout.on('data',v=>logs+=v);server.stderr.on('data',v=>logs+=v);
const reports=[],errors=[];const phase=process.env.QA_PHASE||'all';
async function saved(){const done=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/manage/workspace'&&r.request().method()==='PUT'&&r.status()===200);await page.getByRole('button',{name:'保存草稿',exact:true}).click();await done;}
async function workspace(){return(await(await context.request.get(origin+'/api/manage/workspace?storeId=main')).json()).draft;}
async function project(id){return(await workspace()).projects.find(p=>p.id===id);}
async function create(name){await page.getByRole('button',{name:'新建款式',exact:true}).click();await page.getByLabel('款式名称',{exact:true}).fill(name);await page.getByRole('button',{name:'创建草稿',exact:true}).click();await page.getByRole('heading',{name,exact:true}).waitFor();await saved();return(await workspace()).projects.find(p=>p.name===name);}
async function select(name){await page.getByRole('button',{name:/切换款式/}).click();await page.getByRole('dialog',{name:'工作台款式'}).getByRole('button',{name:new RegExp(name)}).click();await page.getByRole('heading',{name,exact:true}).waitFor();}
async function details(label){const item=page.locator('summary').filter({hasText:new RegExp('^'+label+'$')});if(!await item.evaluate(e=>e.parentElement.open))await item.click();}
async function ready(){await page.locator('.model-viewer canvas').waitFor();await page.waitForFunction(()=>!document.querySelector('.model-viewer .model-fallback'));}
async function upload(files){await page.locator('.materials input[type=file][multiple]').setInputFiles(files);await page.waitForFunction(()=>!document.querySelector('.upload-zone strong')?.textContent.includes('正在导入'));await saved();}
try{
 for(let n=0;n<80;n++){try{if((await fetch(origin+'/api/health')).ok)break;}catch{}if(server.exitCode!==null)throw Error(logs);await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
 assert.equal((await context.request.post(origin+'/api/manage/login',{data:{id:'admin-main',password},headers:{Origin:origin}})).status(),200);
 page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/workbench#workbench',{waitUntil:'networkidle'});await page.getByRole('button',{name:'保存草稿',exact:true}).waitFor();
 const square=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=160;c.height=120;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,160,120);x.fillStyle='#234';x.fillRect(35,25,90,70);return c.toDataURL('image/png').split(',')[1];}),'base64');
 if(phase==='all'||phase==='materials'){
  const target=await create('素材移动接收款');const own=await create('素材控件验收');
  await upload([{name:'第一张-front.png',mimeType:'image/png',buffer:square},{name:'第二张-side.png',mimeType:'image/png',buffer:square}]);let p=await project(own.id);assert.equal(p.assets.length,2);assert.equal(p.assets.filter(a=>a.main).length,1);
  const dt=await page.evaluateHandle(({bytes})=>{const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(bytes)],'第三张-angle.png',{type:'image/png'}));return dt;},{bytes:[...square]});await page.locator('.upload-zone').dispatchEvent('drop',{dataTransfer:dt});await page.waitForFunction(()=>!document.querySelector('.upload-zone strong')?.textContent.includes('正在导入'));await saved();p=await project(own.id);assert.equal(p.assets.length,3);const moved=p.assets.find(a=>a.name==='第三张-angle.png');
  await page.getByRole('button',{name:'设主图',exact:true}).click();await saved();p=await project(own.id);assert.equal(p.assets.find(a=>a.main).id,moved.id);
  await page.getByRole('button',{name:'前移素材',exact:true}).click();await saved();assert.equal((await project(own.id)).assets.findIndex(a=>a.id===moved.id),1);
  await page.getByRole('button',{name:'后移素材',exact:true}).click();await saved();assert.equal((await project(own.id)).assets.findIndex(a=>a.id===moved.id),2);
  await page.getByLabel('颜色',{exact:true}).fill('曜石黑');await page.getByLabel(/^视角/).selectOption('detail');await page.getByLabel(/^归属部件/).selectOption('hinge');await saved();p=await project(own.id);let selected=p.assets.find(a=>a.id===moved.id);assert.equal(selected.color,'曜石黑');assert.equal(selected.view,'detail');assert.equal(selected.part,'hinge');
  await page.locator('.materials input[type=file]:not([multiple])').setInputFiles({name:'替换新照片.webp',mimeType:'image/webp',buffer:Buffer.from(await readFile(path.join(projectRoot,'public/samples/retouch-warm.webp')))});
  await page.waitForFunction(()=>!document.querySelector('.upload-zone strong')?.textContent.includes('正在导入'));await saved();p=await project(own.id);selected=p.assets.find(a=>a.id===moved.id);assert.equal(p.assets.length,3);assert.notEqual(selected.url,moved.url);assert.equal(selected.prior,moved.url);assert.equal(selected.color,'曜石黑');assert.equal(selected.part,'hinge');assert(selected.main);
  await details('移动或查看原件');const link=page.getByRole('link',{name:'打开原始文件',exact:true});assert.equal(await link.getAttribute('href'),moved.url);const popupWait=page.waitForEvent('popup');await link.click();const popup=await popupWait;await popup.waitForLoadState('domcontentloaded');assert.equal(new URL(popup.url()).pathname,moved.url);await popup.close();
  await page.getByLabel('目标款式',{exact:true}).selectOption(target.id);await page.getByRole('button',{name:'移动',exact:true}).click();await saved();assert.equal((await project(own.id)).assets.length,2);assert((await project(target.id)).assets.some(a=>a.id===moved.id));
  await page.screenshot({path:fileURLToPath(new URL('./materials-controls.png',evidence)),fullPage:false});reports.push('Materials UI passed multi-file selection, true DataTransfer drop, primary image, front/back ordering, color/view/part classification, same-id replacement, original popup and cross-style move.');
 }
 if(phase==='all'||phase==='photo'){
  const own=await create('修图全部控件验收');await upload([{name:'真实照片-front.jpg',mimeType:'image/jpeg',buffer:await readFile(path.join(projectRoot,'public/samples/dw5877/grid-original-06.jpg'))}]);
  await page.locator('.step-nav button').nth(1).click();await details('手动调整');await details('裁剪与细节');
  const labels=['色温','色调','曝光','亮度','对比度','自然饱和度','锐化','降噪','裁剪','旋转'];
  for(const label of labels){const slider=page.getByRole('slider',{name:label,exact:true});await slider.focus();await slider.press('ArrowRight');assert.equal(await slider.inputValue(),'1');await page.getByRole('button',{name:'重置'+label,exact:true}).click();assert.equal(await slider.inputValue(),'0');await slider.focus();await slider.press('ArrowRight');}
  await page.getByRole('button',{name:'应用参数',exact:true}).click();await page.locator('.comparison-preview').waitFor();await saved();let p=await project(own.id);const source=p.assets.find(a=>a.name==='真实照片-front.jpg');for(const key of['warmth','tint','exposure','brightness','contrast','vibrance','sharp','denoise','crop','rotation'])assert.equal(p.photoEdits[source.id].params[key],1);
  await page.getByRole('button',{name:'自动白平衡',exact:true}).click();await page.getByRole('status').filter({hasText:'取样图像的中性区域'}).waitFor();await saved();assert.equal((await project(own.id)).photoEdits[source.id].source,'白平衡');
  await page.getByRole('button',{name:'只看美化结果',exact:true}).click();assert.equal(await page.locator('.comparison-preview').count(),1,'Processed photo must remain visible when selecting result-only mode');
  await page.getByRole('button',{name:'同倍率对比',exact:true}).click();assert.equal(await page.getByRole('slider',{name:'原图与修图对比比例',exact:true}).count(),1);
  await details('导出与保存变体');await page.getByLabel('变体名称',{exact:true}).fill('手动参数验收变体');const downloadWait=page.waitForEvent('download');await page.getByRole('button',{name:'下载',exact:true}).click();const download=await downloadWait;const bytes=await readFile(await download.path());assert.equal(bytes.toString('hex',0,8),'89504e470d0a1a0a');
  await page.getByRole('button',{name:'保存变体',exact:true}).click();await page.getByRole('status').filter({hasText:'变体已存入素材库'}).waitFor();await saved();p=await project(own.id);const variant=p.assets.find(a=>a.name==='手动参数验收变体.png');assert(variant);assert.equal(variant.prior,source.url);assert.equal(variant.originalUrl,null);assert(p.assets.some(a=>a.id===source.id&&a.url===source.url));
  await page.getByRole('button',{name:'还原',exact:true}).click();await saved();p=await project(own.id);assert.equal(p.photoEdits[source.id],undefined);for(const label of labels)assert.equal(await page.getByRole('slider',{name:label,exact:true}).inputValue(),'0');
  await details('自动校正与样例');await page.getByRole('button',{name:'本地自动校正',exact:true}).click();await page.getByRole('status').filter({hasText:'根据亮度与近中性区域'}).waitFor();await saved();assert.equal((await project(own.id)).photoEdits[source.id].source,'本地自动校正');
  await page.screenshot({path:fileURLToPath(new URL('./photo-controls.png',evidence)),fullPage:false});reports.push('Photo UI passed all six common and four advanced sliders, all individual resets, apply, white balance, result-only and comparison, PNG download, preserved-original variant saving, restore and local automatic correction.');
 }
 if(phase==='all'||phase==='subject'){
  const own=await create('自动去除杂乱环境验收');
  await upload([{name:'现场眼镜-front.jpg',mimeType:'image/jpeg',buffer:await readFile(path.join(projectRoot,'public/samples/dw5877/grid-original-06.jpg'))}]);
  const original=page.locator('.photo-surface img.canvas-base');
  await original.evaluate(image=>image.decode());
  const url=await original.getAttribute('src');
  assert.equal(await page.getByRole('button',{name:'提取眼镜主体'}).count(),0);
  const clean=page.getByRole('button',{name:'去除杂乱环境',exact:true});
  assert.equal(await clean.count(),1);
  await clean.click();
  await page.locator('.subject-display').waitFor();
  await saved();
  const p=await project(own.id), source=p.assets.find(a=>a.name==='现场眼镜-front.jpg'), subject=p.subjects[source.id];
  assert.equal(subject.sourceUrl,source.url);
  assert.equal(subject.originalUrl,source.url);
  assert.notEqual(subject.url,source.url);
  assert.equal((await context.request.get(origin+subject.url)).status(),200);
  await page.getByRole('button',{name:'查看原图',exact:true}).click();
  assert.equal(await original.getAttribute('src'),url);
  await clean.click();
  await page.locator('.subject-display').waitFor();
  await page.screenshot({path:fileURLToPath(new URL('./subject-clean.png',evidence)),fullPage:false});
  reports.push('Work canvas preserved the uploaded original, removed surroundings automatically with a single button, and reused the saved transparent result.');
 } if(phase==='all'||phase==='appearance'){
  await select('板材太阳款');await page.locator('.step-nav button').nth(3).click();await ready();
  async function render(){await page.locator('.step-nav button').nth(4).click();await ready();await page.getByRole('button',{name:'保存渲染图',exact:true}).click();await page.locator('.render-gallery img').waitFor();await page.locator('.step-nav button').nth(3).click();await ready();await details('色材与透明度');}
  for(const [title,key,color]of[['镜框','frame','#b92f32'],['镜腿','temple','#2742b9'],['镜片','lens','#36b94b']]){await render();const input=page.getByLabel(title,{exact:true});await input.evaluate((element,color)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,color);element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));},color);await ready();await saved();const p=(await workspace()).projects.find(p=>p.id==='sun');assert.equal(p.appearance[key],color);assert.equal(Object.keys(p.renders||{}).length,0);}
  await render();const opacity=page.getByRole('slider',{name:'镜片不透明度',exact:true});await opacity.focus();await opacity.press('Home');await opacity.press('ArrowRight');await ready();await saved();let p=(await workspace()).projects.find(p=>p.id==='sun');assert.equal(p.appearance.opacity,.01);assert.equal(Object.keys(p.renders||{}).length,0);
  await render();await page.getByRole('checkbox',{name:'金属镜架材质',exact:true}).check();await ready();await saved();p=(await workspace()).projects.find(p=>p.id==='sun');assert.equal(p.appearance.metal,true);assert.equal(Object.keys(p.renders||{}).length,0);
  await render();await page.getByRole('button',{name:'还原原始材质',exact:true}).click();await ready();await saved();p=(await workspace()).projects.find(p=>p.id==='sun');assert.equal(p.appearance,null);assert.equal(Object.keys(p.renders||{}).length,0);await page.screenshot({path:fileURLToPath(new URL('./appearance-restored.png',evidence)),fullPage:false});reports.push('Real GLB UI passed separate frame/temple/lens colors, transparency, metal setting and original-material restore. Each operation was preceded by a saved render and invalidated that render, then rebuilt the visible WebGL model.');
 }
 assert.deepEqual(errors,[]);const result={status:'pass',phase,reports,errors,scope:'isolated local database and browser UI controls; real grid photo and authorized real GLB',cloudBusinessDataWrites:0};await writeFile(new URL('./result-'+phase+'.json',evidence),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}catch(error){if(page)await page.screenshot({path:fileURLToPath(new URL('./failure-'+phase+'.png',evidence)),fullPage:true}).catch(()=>{});await writeFile(new URL('./result-'+phase+'.json',evidence),JSON.stringify({status:'failed',phase,reports,errors,error:error.stack||String(error),cloudBusinessDataWrites:0},null,2));console.error(error.stack||error);process.exitCode=1;}finally{await browser?.close();server.kill();}

