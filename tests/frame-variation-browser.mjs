import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {buildGlasses,generatedMeasurements} from '../src/geometry.js';

const base=process.env.BROWSER_BASE_URL;
if (!base) throw Error('Use tests/run-browser.mjs with an isolated database.');
const baseline=process.env.FRAME_BASELINE==='1';
const target=process.env.FRAME_REPORT_DIR || 'docs/frame-variation';
await mkdir(target,{recursive:true});
const prefix=baseline ? 'before' : 'after';
const archiveDir=process.env.FRAME_ARCHIVE_DIR;
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const sets=[
  {key:'dw5877',name:'DW5877 转台实拍',kind:'实拍原图',files:[
    ['front','dw5877/grid-original-06.jpg'],['back','dw5877/grid-original-02.jpg'],
    ['right','dw5877/grid-original-03.jpg'],['left','dw5877/original-07.jpg'],
    ['top','dw5877/grid-original-07.jpg'],['angle','dw5877/grid-original-04.jpg'],
  ]},
  {key:'black',name:'黑色板材方框',kind:'实拍裁图',files:[
    ['front','black-front.webp'],['side','black-side.webp'],['angle','black-angle.webp'],
  ]},
  {key:'metal',name:'金属细框',kind:'同款工程渲染',files:[
    ['front','metal-front.webp'],['side','metal-side.webp'],['top','metal-top.webp'],['angle','metal-angle.webp'],
  ]},
  {key:'sun',name:'宽镜腿太阳镜',kind:'同款工程渲染',files:[
    ['front','sun-front.webp'],['side','sun-side.webp'],['top','sun-top.webp'],['angle','sun-cover.webp'],['angle','sun-angle.webp'],
  ]},
  {key:'rotated',name:'黑框倾斜低曝光',kind:'实拍裁图的受控变体',rotation:8,files:[
    ['front','black-front.webp'],['side','black-side.webp'],['angle','black-angle.webp'],
  ]},
  {key:'blank',name:'只有底盘',kind:'实拍反例',files:[['front','dw5877/grid-original-08.jpg']]},
  ...(archiveDir ? Object.entries({sport:'儿童运动镜',mixed:'混合架',metalsun:'双梁金属太阳镜'}).map(([key,name])=>({
    key,name,kind:'原归档同款工程渲染',dir:archiveDir,
    files:[['front',key+'-1.png'],['top',key+'-2.png'],['side',key+'-3.png'],['angle',key+'-4.png']],
  })) : []),
];
const labels={front:'正面',back:'背面',side:'侧面',left:'左侧',right:'右侧',top:'俯视',angle:'45°'};
const sourceDir='public/samples';
const angleLabels={front:'正面',side:'右侧',top:'俯视',angle:'45°'};
const drawingRatios={ metal:{ height:38.3/52,gap:17/52 },sun:{ height:36.9/47,gap:23/47 } };
const reports=[];
const errors=[];

async function alter(page,bytes,degrees) {
  const result=await page.evaluate(async ({png,degrees})=>{
    const image=new Image();
    image.src='data:image/webp;base64,'+png;
    await image.decode();
    const canvas=document.createElement('canvas');
    canvas.width=image.width+70;
    canvas.height=image.height+70;
    const context=canvas.getContext('2d');
    context.fillStyle='#cacaca';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.translate(canvas.width/2,canvas.height/2);
    context.rotate(degrees*Math.PI/180);
    context.filter='brightness(79%)';
    context.drawImage(image,-image.width/2,-image.height/2);
    return canvas.toDataURL('image/png').split(',')[1];
  },{png:bytes.toString('base64'),degrees});
  return Buffer.from(result,'base64');
}

async function activeDraft(page) {
  return page.evaluate(async ()=>{
    const result=await fetch('/api/manage/workspace?storeId=main');
    const {draft}=await result.json();
    return draft?.projects.find(project=>project.id===draft.active);
  });
}

async function capture(page,setting,angles) {
  await page.getByRole('button',{name:'对照实拍与模型'}).click({timeout:30000});
  const dialog=page.getByRole('dialog',{name:'实拍与模型对照'});
  for (const [view,label] of Object.entries(angleLabels)) {
    if (!angles.includes(view)) continue;
    const button=dialog.getByRole('button',{name:label,exact:true});
    if (!await button.count()) continue;
    await button.click();
    await dialog.getByAltText('同角度 3D 模型').evaluate(node=>node.decode());
    await dialog.getByAltText('同款眼镜实拍').evaluate(node=>node.decode());
    await dialog.screenshot({path:path.join(target,prefix+'-'+setting.key+'-'+view+'.png')});
  }
  await dialog.getByRole('button',{name:'关闭对照'}).click();
}

try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/workbench#workbench');
  for (const setting of sets) {
    await page.getByRole('button',{name:'新建款式',exact:true}).click();
    await page.getByLabel('款式名称').fill(setting.name+' · '+prefix);
    await page.getByRole('button',{name:'创建草稿',exact:true}).click();
    const files=await Promise.all(setting.files.map(async ([view,filename],index)=>{
      let bytes=await readFile(path.join(setting.dir || sourceDir,filename));
      const rotate=view==='front' && setting.rotation;
      if (rotate) bytes=await alter(page,bytes,setting.rotation);
      const ext=rotate ? 'png' : filename.split('.').at(-1);
      return {name:labels[view]+'-'+index+'.'+ext,mimeType:ext==='jpg' ? 'image/jpeg' : 'image/'+ext,buffer:bytes};
    }));
    await page.locator('.materials input[type=file][multiple]').setInputFiles(files);
    await page.getByText(setting.files.length+' 个原始文件已保存',{exact:true}).waitFor({timeout:50000});
    await page.getByRole('button',{name:'3D 模型',exact:true}).click();
    const output=page.locator('.multiview-state,.multiview-error');
    await output.waitFor({timeout:85000});
    if (await output.getAttribute('role')==='alert') {
      reports.push({type:setting.kind,key:setting.key,photos:files.length,error:await output.innerText()});
      console.log(setting.key+': '+await output.innerText());
      if (!baseline) assert.equal(setting.key,'blank');
      continue;
    }
    assert.notEqual(setting.key,'blank','Empty platform should never create an eyewear model');
    const saved=page.waitForResponse(response=>response.url().includes('/api/manage/workspace') && response.request().method()==='PUT');
    await page.getByRole('button',{name:'保存草稿',exact:true}).click();
    await saved;
    const project=await activeDraft(page);
    assert.ok(project?.parameters?.frontGeometry?.lenses?.length===2);
    const mesh=buildGlasses(project.parameters,project.appearance);
    const measures=generatedMeasurements(project.parameters,null,mesh);
    const outcome={
      type:setting.kind,key:setting.key,photos:files.length,appearance:project.appearance,
      method:project.modelProvenance.contourDetection,
      frontRotation:project.modelProvenance.frontRotation,
      quality:project.modelProvenance.quality,
      model:measures,
      lensSections:project.parameters.frontGeometry.lenses.map(points=>points.length),
      bridges:project.parameters.frontGeometry.bridges?.length ?? 0,
      tracedBrow:project.parameters.frontGeometry.bridges?.some(bridge=>bridge.path?.length>8) || false,
      used:project.modelProvenance.views.map(({view,uses,note})=>({view,uses,note})),
    };
    if (drawingRatios[setting.key]) {
      const reference=drawingRatios[setting.key];
      outcome.frontProportionCheck={
        reference,model:{height:measures.b/measures.a,gap:measures.dbl/measures.a},
        difference:{height:measures.b/measures.a-reference.height,gap:measures.dbl/measures.a-reference.gap},
      };
    }
    mesh.traverse(object=>{object.geometry?.dispose();object.material?.dispose();});
    reports.push(outcome);
    console.log(setting.key+': '+JSON.stringify({appearance:outcome.appearance,quality:outcome.quality,model:outcome.model}));
    await capture(page,setting,setting.files.map(([view])=>view));
    if (!baseline) {
      if (['dw5877','black','sun'].includes(setting.key)) assert.equal(outcome.quality.frontOutline,true);
      if (setting.key==='rotated') assert.ok(Math.abs(outcome.frontRotation+setting.rotation)<=2);
      if (setting.key==='sun') assert.ok(project.appearance.opacity>.45);
      if (setting.key==='metalsun') {
        assert.ok(project.appearance.opacity>.45);
        assert.equal(outcome.bridges,2);
        assert.ok(outcome.tracedBrow);
      }
      if (['sun','metal'].includes(setting.key)) {
        assert.ok(outcome.quality.coverage.Right.side && outcome.quality.coverage.Left.top && outcome.quality.coverage.Right.top);
        assert.ok(Math.abs(outcome.frontProportionCheck.difference.height)<.06);
      }
      if (['dw5877','black'].includes(setting.key)) assert.ok(project.appearance.opacity<.28);
      if (setting.key==='metal') {
        const step=page.getByRole('navigation',{name:'工作台步骤'});
        await step.getByRole('button',{name:'校验'}).click();
        for (const [name,value] of [['单镜片盒宽 A','52'],['单镜片盒高 B','38.3'],['镜片间距 DBL','17']]) {
          await page.getByRole('button',{name:new RegExp(name)}).click();
          await page.getByLabel('标称 mm').fill(value);
        }
        await step.getByRole('button',{name:'素材'}).click();
        await page.getByRole('button',{name:'3D 模型',exact:true}).click();
        await page.getByRole('button',{name:'重新生成 3D 模型'}).click();
        await page.getByRole('button',{name:'正在生成 3D…'}).waitFor({state:'hidden'});
        assert.equal(await page.locator('.multiview-error').count(),0);
        const save=page.waitForResponse(response=>response.url().includes('/api/manage/workspace') && response.request().method()==='PUT');
        await page.getByRole('button',{name:'保存草稿',exact:true}).click();
        await save;
        const calibrated=await activeDraft(page);
        const {lensWidth,lensHeight,bridge}=calibrated.parameters;
        assert.deepEqual([lensWidth,lensHeight,bridge],[52,38.3,17]);
        assert.equal(calibrated.modelProvenance.dimensionStatus,'pending');
        outcome.knownDimensionsRegeneration={lensWidth,lensHeight,bridge};
      }
    }
  }
  assert.deepEqual(errors,[]);
} finally {
  await writeFile(path.join(target,prefix+'-result.json'),JSON.stringify({reports,errors},null,2));
  await browser.close();
}
