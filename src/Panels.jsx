import React,{useEffect,useRef,useState} from 'react';
import {ArrowDownToLine,Box,Check,Crosshair,ExternalLink,Image,PackageCheck,QrCode,RotateCcw,ScanLine,Sparkles,Undo2} from 'lucide-react';
import {api,uploadFile,download,makeId} from './api.js';
import {defaultContour,dimensionFields,initialAdjust,initialParameters,parts,viewLabels} from './project.js';
import {asBlob,autoAdjust,clippingDelta,enhance,imageCanvas,photoStats,recommendBackground} from './photo.js';
import GridCalibration from './GridCalibration.jsx';

const standardRenderViews=['front','angle','side','detail'];
const portraitOptions=[['front','模特 · 正面','/portraits/front.jpg'],['angle','模特 · 斜视','/portraits/angle.jpg']];

const mainAdjust = [['warmth','色温',-60,60],['tint','色调',-50,50],['exposure','曝光',-55,55],['brightness','亮度',-70,70],['contrast','对比度',-65,65],['vibrance','自然饱和度',-75,75]];
const moreAdjust = [['sharp','锐化',0,35],['denoise','降噪',0,35],['crop','裁剪',0,75],['rotation','旋转',-180,180]];
const partsLibrary = [
  {id:'short-tip', name:'标准脚套 · 4 mm',part:'tip',mount:'temple-end',offset:0,width:4,unit:'mm'},
  {id:'long-tip', name:'加长脚套 · +8 mm',part:'tip',mount:'temple-end',offset:8,width:4,unit:'mm'},
  {id:'wide-tip', name:'加宽脚套 · 8 mm',part:'tip',mount:'temple-end',offset:4,width:8,unit:'mm'},
];

function Slider({label,value,min,max,step=1,onChange,reset}) {
  return <label className="slider"><span>{label}<output>{Number(value).toFixed(step < 1 ? 2 : 0)}{reset&&<button type="button" onClick={reset} aria-label={'重置'+label}><RotateCcw size={12}/></button>}</output></span><input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={e=>onChange(+e.target.value)}/></label>;
}

export function PhotoPanel({project,image,update,toast,setAlign,setMode,showCompare,setShowCompare,loadPhotoDemo,onPreview}) {
  const edit = image ? project.photoEdits?.[image.id] : null;
  const [params,setParams] = useState(edit?.params || initialAdjust);
  const [report,setReport] = useState('');
  const [pending,setPending] = useState(false);
  const [variantName,setVariantName] = useState('');
  const lastImage = useRef(image?.id);
  lastImage.current = image?.id;
  const revision = useRef(0);
  useEffect(()=>{
    setParams(edit?.params || initialAdjust);
    setReport(edit?.report || '');
    setVariantName('');
    setPending(false);
    revision.current++;
  },[image?.id]);
  useEffect(()=>()=>{revision.current++;lastImage.current=null;},[]);
  if(!image) return <p className="muted">选择照片后可开始美化和对齐。</p>;

  function patch(next) {
    setParams(next);
  }
  async function preview(next, source='手动调整', summary='') {
    const current = ++revision.current;
    const canvas = await enhance(image.url,next,1350);
    const blurred = canvas.toDataURL('image/webp',.84);
    const [before,after] = await Promise.all([photoStats(image.url),photoStats(blurred)]);
    if (lastImage.current!==image.id || current!==revision.current) return;
    const areas = [summary, '亮度 '+before.light.toFixed(0)+' → '+after.light.toFixed(0),
      clippingDelta(before,after) > .05 ? '高光新增超过 5%，建议降低曝光' : '高光增量在阈值内',
      Math.abs(after.cast)>Math.abs(before.cast)+6 ? '中性色偏增大，请复核产品色' : null, next.sharp > 26 ? '请复核边缘和纹理':null].filter(Boolean).join(' · ');
    const at = new Date().toISOString();
    update(p=>({photoEdits:{...p.photoEdits,[image.id]:{params:next,source,report:areas,at}}}));
    onPreview({id:image.id,at,url:blurred});
    setReport(source+' · '+areas);
    setMode('photo');
    setAlign(false);
    setShowCompare(true);
  }
  async function run(kind) {
    setPending(true);
    try {
      if(kind==='ai') {
        const small = await imageCanvas(image.url,900);
        const result = await api('/manage/photo-ai','POST',{storeId:project.storeId,image:small.toDataURL('image/webp',.84)});
        if(lastImage.current !== image.id) return;
        const next = {...initialAdjust,...result.params};
        setParams(next);
        await preview(next,result.model,result.summary);
      } else if(kind==='auto') {
        const next = autoAdjust(await photoStats(image.url));
        setParams(next);
        await preview(next,'本地自动校正','根据亮度与近中性区域建议曝光、白平衡和对比度');
      } else await preview(params);
    } catch(error) {setReport(error.message);toast(error.message);}
    finally {if(lastImage.current===image.id)setPending(false);}
  }
  async function saveVariant(save) {
    try {
      const blob = await asBlob(await enhance(image.url,params,4096));
      const name = (variantName||image.name.replace(/\.[^.]+$/,'')+'-修图')+'.png';
      if (!save) return download(blob,name);
      const result = await uploadFile(new File([blob],name,{type:'image/png'}));
      update(p=>({assets:[...p.assets,{...image,id:makeId(),main:false,prior:image.url,originalUrl:null,url:result.url,name,size:blob.size}]}));
      toast('变体已存入素材库');
    } catch(error){toast(error.message);}
  }
  async function sampleWhite() {
    const stats = await photoStats(image.url);
    const next = {...params,warmth:Math.max(-40,Math.min(40,-Math.round(stats.cast)))};
    setParams(next);
    await preview(next,'白平衡','取样图像的中性区域');
  }

  return <>
    <button className="button button-primary full ai-run" disabled={pending} onClick={()=>run('ai')}><Sparkles size={18}/>{pending?'处理中…':'AI 自动美化'}</button>
    {edit && <div className="small-action-row"><button className="button light" onClick={()=>setShowCompare(!showCompare)}>{showCompare?'只看美化结果':'同倍率对比'}</button></div>}
    {report && <p className="panel-note" role="status">{report}</p>}
    <details className="workspace-details"><summary>自动校正与样例</summary>
      <button className="button light" disabled={pending} onClick={()=>run('auto')}>本地自动校正</button>
      <div className="small-action-row wrap">
      {Object.entries({warm:'偏黄',dim:'曝光不足',dark:'阴影细节不足'}).map(([k,label])=><button key={k} className="button light" onClick={()=>loadPhotoDemo(k)}>{label}</button>)}
    </div></details>
    <details className="workspace-details"><summary>手动调整</summary>
      <button className="button light full" disabled={pending} onClick={()=>sampleWhite().catch(error=>toast(error.message))}><Crosshair size={15}/>自动白平衡</button>
      {mainAdjust.map(([k,label,min,max])=><Slider key={k} label={label} value={params[k]} min={min} max={max} onChange={v=>patch({...params,[k]:v})} reset={()=>patch({...params,[k]:initialAdjust[k]})}/>)}
      <details className="workspace-details"><summary>裁剪与细节</summary>{moreAdjust.map(([k,label,min,max])=><Slider key={k} label={label} value={params[k]} min={min} max={max} onChange={v=>patch({...params,[k]:v})} reset={()=>patch({...params,[k]:initialAdjust[k]})}/>)}</details>
      <div className="small-action-row"><button className="button light" disabled={pending} onClick={()=>{revision.current++;setParams(initialAdjust);update(p=>{const next={...p.photoEdits};delete next[image.id];return {photoEdits:next};});onPreview(null);setReport('');}}><Undo2 size={15}/>还原</button><button className="button button-primary" disabled={pending} onClick={()=>run('manual')}>应用参数</button></div>
      <details className="workspace-details"><summary>导出与保存变体</summary><label>变体名称<input value={variantName} onChange={e=>setVariantName(e.target.value)} placeholder="沿用当前素材名称"/></label><div className="small-action-row"><button className="button light" onClick={()=>saveVariant(false)}><ArrowDownToLine size={15}/>下载</button><button className="button light" onClick={()=>saveVariant(true)}>保存变体</button></div></details>
    </details>
  </>;
}

export function BuildingPanel({project,update,toast,setMode,setThreeView,traceMode,setTraceMode,tracePoints,setTracePoints,selectAsset,viewer,ready}) {
  const projectDefaults = () => project.parameters || {...initialParameters,contour:project.referenceContour || defaultContour};
  const [params,setParams] = useState(projectDefaults);
  const [partChoice,setPartChoice] = useState(project.replacement?.id || '');
  const [autoPart,setAutoPart] = useState('tip');
  const [evidence,setEvidence] = useState(false);
  const [localPart,setLocalPart] = useState('');
  const [localUnit,setLocalUnit] = useState('');
  const [localSide,setLocalSide] = useState('positive');
  const [uploadingPart,setUploadingPart] = useState(false);
  const localInput = useRef(null);
  const undo = project.replacementUndo;
  const appearance = project.appearance || {};
  const photo = project.assets.find(a=>a.kind==='image' && a.view==='front');
  const reference = ['front','side','angle'].map(v=>project.assets.find(a=>a.kind==='image'&&a.view===v));
  const details = project.assets.filter(a=>a.part);
  const partAssets=details.filter(a=>a.kind==='model' && a.part==='tip');
  const canSwap=!!(project.parameters || project.modelMap?.meshNodes?.tipPositiveX?.length);
  useEffect(()=>{setParams(projectDefaults());setPartChoice(project.replacement?.id || '');setEvidence(false);},[project.id]);

  function outline() {
    if(traceMode) {
      setTraceMode(false);
      if(tracePoints.length<6) {toast('至少标记 6 个轮廓点');return;}
      const xs=tracePoints.map(p=>p[0]),ys=tracePoints.map(p=>p[1]);
      const minX=Math.min(...xs),minY=Math.min(...ys),w=Math.max(...xs)-minX,h=Math.max(...ys)-minY;
      if(w<.07 || h<.07){toast('请标记完整单侧镜片轮廓');return;}
      setParams({...params,contour:tracePoints.map(([x,y])=>[(x-minX)/w,(y-minY)/h])});
      return;
    }
    if(!photo){toast('请先上传并归类正面素材');return;}
    selectAsset(photo);
    setMode('photo');
    setTracePoints([]);
    setTraceMode(true);
  }
  function generate() {
    const numeric = Object.fromEntries(Object.entries(params).map(([k,v])=>[k,k==='contour'?v:+v]));
    if(!reference[0] || !['lensWidth','lensHeight','bridge','temple','outer','rim','depth','bend'].every(k=>Number.isFinite(numeric[k])&&numeric[k]>0) || numeric.outer < 2*numeric.lensWidth+numeric.bridge) {
      return toast('请补正面照片，确认标注尺寸且总外宽不小于两镜片和间距。');
    }
    if(!evidence){toast('请确认生成所用的录入尺寸；样例数值可用来演示。');return;}
    const normalized = {...numeric,contour:numeric.contour || defaultContour};
    update({modelKind:'photo',model:null,parameters:normalized,unit:'mm',modelMap:null,modelPreview:null,measured:{},pointNotes:{},replacement:null,replacementUndo:null});
    setMode('3d');setThreeView('angle');
    toast('已生成近似模型，请在校验页面复测');
  }
  function install(part) {
    if (!canSwap) return toast('当前网格缺少独立脚套节点，请拆分或生成参数化模型。');
    if (part.kind!=='upload' && part.width > 5) return toast('脚套口径大于 5 mm，干涉待手动核对');
    if (part.kind==='upload' && !localUnit) return toast('请选择局部 GLB 的单位并复核方向。');
    const patch = {replacement:part,replacementUndo:project.replacement || {none:true}, measured:{},pointNotes:{}};
    update(patch);
    setPartChoice(part.id);
    toast(part.kind==='upload'?'正在对位局部模型，请查看场景结果':'配件已替换，受影响的尺寸需重新测量');
  }
  async function addLocalPart(event) {
    const file=event.target.files?.[0];
    event.target.value='';
    if (!file) return;
    setUploadingPart(true);
    try {
      const result=await uploadFile(file);
      const asset={...result,id:makeId(),kind:'model',part:'tip',view:'model'};
      update(p=>({assets:[...p.assets,asset]}));
      setLocalPart(asset.id);
      toast('局部模型已保存，请选单位与侧别后替换');
    } catch(error) {toast(error.message);}
    finally{setUploadingPart(false);}
  }
  const selected = partsLibrary.find(p=>p.id===partChoice);
  return <>
    <div className="section-title">模型来源</div>
    {project.assets.filter(a=>a.kind==='model' && !a.part).map(a=><button key={a.id} className="button light full in-panel" onClick={()=>selectAsset(a)}><Box size={15}/>{a.name}</button>)}
    {ready && <p className="panel-note">场景范围 {ready.size.map(n=>n.toFixed(2)).join(' × ')} {project.modelMap || project.modelKind==='photo' ? 'mm / 已映射':'场景单位'}</p>}
    <details className="workspace-details" open={!project.model}><summary>照片轮廓生成</summary>
      <p className="muted">正面、侧面和斜视 {reference.filter(Boolean).length}/3。几何按已确认输入生成，细节和缺失视角使用近似。</p>
      <div className="small-action-row"><button className="button light" onClick={outline}><ScanLine size={15}/>{traceMode?'使用描点轮廓':'描绘镜片轮廓'}</button><button className="icon-button border" title="清除轮廓标点" onClick={()=>setTracePoints([])}><RotateCcw size={15}/></button></div>
      <div className="form-grid">
        {[['lensWidth','盒宽 A'],['lensHeight','盒高 B'],['bridge','镜片间距'],['temple','侧视镜腿'],['outer','估计外宽'],['rim','圈口宽度'],['depth','镜框厚度'],['bend','镜腿弯曲']].map(([k, label])=><label key={k}>{label}<input type="number" min=".1" max="250" step=".1" value={params[k]} onChange={e=>setParams({...params,[k]:e.target.value})}/></label>)}
      </div>
      <label className="checkbox"><input type="checkbox" checked={evidence} onChange={e=>setEvidence(e.target.checked)}/>确认当前输入尺寸用于近似生成</label>
      <button className="button button-primary full" onClick={generate}><Box size={16}/>生成可旋转模型</button>
    </details>
    <details className="workspace-details"><summary>节点与配件</summary>
      <p className="muted">{project.parameters?'已分件，单位毫米。':'导入网格沿用来源节点。可分配材质组，网格内一体零件需先拆分。'}</p>
      {details.some(a=>a.kind==='image') && <div className="small-action-row wrap">{details.filter(a=>a.kind==='image').map(a=><button className="button light" key={a.id} onClick={()=>selectAsset(a)}>{parts[a.part]}</button>)}</div>}
      <label>补件类型<select value={autoPart} onChange={e=>setAutoPart(e.target.value)}>{Object.entries(parts).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <div className="small-action-row"><button className="button light" onClick={()=>autoPart==='tip' ? install(partsLibrary[0]) : toast('此部件没有唯一兼容匹配，请补交局部模型或尺寸。')}><PackageCheck size={15}/>自动补齐标准件</button></div>
      <label>接点：镜腿末端<select value={partChoice} onChange={e=>setPartChoice(e.target.value)}><option value="">选择脚套</option>{partsLibrary.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
      <div className="small-action-row"><button className="button light" disabled={!selected} onClick={()=>install(selected)}>预览并更换</button><button className="button light" disabled={!undo} onClick={()=>{update({replacement:undo.none?null:undo,replacementUndo:null,measured:{},pointNotes:{}});setPartChoice(undo.none?'':undo.id);}}><Undo2 size={14}/>撤销</button></div>
      {project.replacement && <p className="panel-note">来源 {project.replacement.kind==='upload'?'局部 GLB':'本地参数化部件库'} · {project.replacement.name}</p>}
      {ready?.partError && <p className="panel-note" role="alert">{ready.partError}</p>}
      {ready && !ready.partError && project.replacement?.kind==='upload' && <p className="panel-note">局部脚套已对位，等待复测镜腿并检查干涉。</p>}
      <details className="workspace-details"><summary>上传局部脚套 GLB</summary>
        <p className="muted">GLB 须为单侧脚套，Y 轴朝上，Z 轴从尾部指向接点。按已标定接点定位后，请旋转查看并复测。</p>
        <input hidden type="file" accept=".glb" ref={localInput} onChange={addLocalPart}/>
        <button className="button light full" disabled={uploadingPart} onClick={()=>localInput.current.click()}>{uploadingPart?'上传中…':'上传脚套 GLB'}</button>
        <label>局部模型<select value={localPart} onChange={event=>setLocalPart(event.target.value)}><option value="">选择已上传 GLB</option>{partAssets.map(asset=><option value={asset.id} key={asset.id}>{asset.name}</option>)}</select></label>
        <div className="form-grid"><label>局部模型单位<select value={localUnit} onChange={event=>setLocalUnit(event.target.value)}><option value="">待确认</option><option value="mm">毫米</option><option value="cm">厘米</option><option value="m">米</option></select></label><label>脚套侧别<select value={localSide} onChange={event=>setLocalSide(event.target.value)}><option value="positive">+X 侧</option><option value="negative">−X 侧</option></select></label></div>
        <button className="button light full" disabled={!localPart || !localUnit || !canSwap} onClick={()=>{
          const item=partAssets.find(asset=>asset.id===localPart);
          if(item) {install({id:item.id,name:item.name,kind:'upload',url:item.url,unit:localUnit,side:localSide});setMode('3d');}
        }}>替换所选侧脚套</button>
      </details>
    </details>
    <details className="workspace-details"><summary>色材与透明度</summary>
      <div className="form-grid color-grid">
        {[['frame','镜框','#18231b'],['temple','镜腿','#18231b'],['lens','镜片','#a1b3a2']].map(([k,label,color])=><label key={k}>{label}<input type="color" value={appearance[k]||color} onChange={e=>update({appearance:{...appearance,[k]:e.target.value}})}/></label>)}
      </div>
      <Slider label="镜片不透明度" min="0" max="1" step=".01" value={appearance.opacity ?? 1} onChange={v=>update({appearance:{...appearance,opacity:v}})}/>
      <label className="checkbox"><input type="checkbox" checked={!!appearance.metal} onChange={e=>update({appearance:{...appearance,metal:e.target.checked}})}/>金属镜架材质</label>
      <button className="button light" onClick={()=>update({appearance:null})}><RotateCcw size={14}/>还原原始材质</button>
    </details>
    <button className="button light full" disabled={!ready} onClick={()=>viewer.current?.exportModel().then(blob=>download(blob,project.sku+'.glb')).catch(error=>toast(error.message))}><ArrowDownToLine size={15}/>导出 GLB</button>
  </>;
}

export function CalibrationPanel({project,update,results,ready,toast,setMode,measure,setMeasure,setMeasurementPoints}) {
  const [current,setCurrent] = useState('a');
  const field = dimensionFields.find(f=>f[0]===current);
  const row = results.find(r=>r.key===current);
  const axes = {a:0,b:1,dbl:0,temple:2,width:0,local:1};
  const notes = project.pointNotes || {};
  function fieldEdit(key,value) {update(p=>({[key]:{...p[key],[current]:value}}));}
  function collectGenerated() {
    if(!ready?.generated) return toast('请打开近似模型，等待场景计算完成。');
    const calculated=Object.entries(ready.generated).filter(([,value])=>Number.isFinite(value));
    const keys=new Set(calculated.map(([key])=>key));
    update(p=>({measured:{...p.measured,...Object.fromEntries(calculated.map(([k,v])=>[k,+v.toFixed(2)]))},
      pointNotes:{...p.pointNotes,...Object.fromEntries(dimensionFields.filter(([k])=>keys.has(k)).map(([k,,label])=>[k,'参数化几何 · '+label]))}}));
    toast('已用生成几何的测点重算');
  }
  return <>
    <GridCalibration key={project.id} project={project} update={update} toast={toast}/>
    <div className="form-grid"><label>导入单位<select value={project.unit||''} onChange={e=>update({unit:e.target.value,measured:{},pointNotes:{}})}><option value="">待确认</option><option value="mm">毫米</option><option value="cm">厘米</option><option value="m">米</option></select></label><label>图纸版次<input value={project.revision||''} placeholder="待确认" onChange={e=>update({revision:e.target.value})}/></label></div>
    <label>标称来源<input value={project.drawingSource||''} onChange={e=>update({drawingSource:e.target.value})} placeholder="归档路径或图纸编号"/></label>
    {project.modelKind==='import' && <details className="workspace-details"><summary>导入轴向与单位比例</summary><label>单位比例（mm / 导入单位）<input type="number" min=".0000001" step="any" value={project.modelMap?.scaleMmPerUnit || project.modelMap?.mmPerUnit || ''} onChange={e=>update({modelMap:{...project.modelMap,scaleMmPerUnit:e.target.value},measured:{},pointNotes:{}})}/></label>
      <div className="form-grid">{['X','Y','Z'].map((axis,i)=><label key={axis}>{axis}°<input type="number" value={project.modelMap?.rotationDegrees?.[i] ?? 0} onChange={e=>{const rotation=[...(project.modelMap?.rotationDegrees||[0,0,0])];rotation[i]=+e.target.value;update({modelMap:{...project.modelMap,rotationDegrees:rotation},measured:{},pointNotes:{}});}}/></label>)}</div>
    </details>}
    <div className="size-list">{results.map(r=><button className={r.key===current?'active':''} key={r.key} onClick={()=>setCurrent(r.key)}><span>{r.title}</span><strong className={r.ok?'valid':''}>{r.ok&&<Check size={13}/>} {r.message}</strong></button>)}</div>
    <div className="form-grid three">{[['nominal','标称 mm'],['measured','模型实测 mm'],['tolerance','容差 mm']].map(([k,label])=><label key={k}>{label}<input type="number" min="0" step=".1" value={project[k]?.[current] ?? ''} onChange={e=>fieldEdit(k,e.target.value)}/></label>)}</div>
    <label>测点记录<input value={notes[current]||''} onChange={e=>fieldEdit('pointNotes',e.target.value)} placeholder={field[2]}/></label>
    <label className="checkbox"><input type="checkbox" checked={!!project.conflicts?.[current]} onChange={e=>fieldEdit('conflicts',e.target.checked)}/>有同字段证据冲突</label>
    <div className="small-action-row wrap">
      <button className="button light" disabled={!project.model&&!project.parameters} onClick={()=>{setMode('3d');setMeasurementPoints([]);setMeasure({key:current,title:row.title,axis:axes[current]});}}><Crosshair size={15}/>{measure?'重新选点':'3D 取两点'}</button>
      {project.parameters && <button className="button light" onClick={collectGenerated}>复测生成几何</button>}
    </div>
    <p className="panel-note">{field[2]}。当前状态：{row.message}。</p>
  </>;
}

export function RenderPanel({project,cover,results,update,storeId,setMode,setView,setPortrait,viewer,toast}) {
  const [pending,setPending] = useState(false);
  const [price,setPrice] = useState(project.price ?? 399);
  const [stock,setStock] = useState(project.stock ?? 12);
  const [fitMin,setFitMin] = useState(project.fitMin ?? '');
  const [fitMax,setFitMax] = useState(project.fitMax ?? '');
  const [newTag,setNewTag] = useState(project.isNew ?? true);
  const [catalogOpen,setCatalogOpen] = useState(project.catalogOpen ?? storeId==='main');
  const [entry,setEntry] = useState('');
  const [transparent,setTransparent] = useState(project.background==='transparent');
  const [renderView,setRenderView] = useState('angle');
  const [modelChoice,setModelChoice] = useState('');
  const [portraitBlob,setPortraitBlob] = useState(null);
  const portraitCache=useRef('');
  const readyToVerify = results.filter(r=>r.key!=='local').every(r=>r.ok)&&project.drawingSource?.trim();
  useEffect(()=>{setPrice(project.price??399);setStock(project.stock??12);setFitMin(project.fitMin??'');setFitMax(project.fitMax??'');setEntry('');setPending(false);},[project.id]);
  useEffect(()=>()=>{
    if (portraitCache.current) URL.revokeObjectURL(portraitCache.current);
  },[]);
  const active=useRef(true);
  useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);

  function resetPortrait() {
    setPortrait(null);
    setPortraitBlob(null);
    if (portraitCache.current) URL.revokeObjectURL(portraitCache.current);
    portraitCache.current='';
  }

  async function automaticBackground() {
    resetPortrait();
    try {
      const color = await recommendBackground(cover?.url,project.appearance?.frame);
      update({background:color});
      setTransparent(false);
    } catch(error) {toast(error.message);}
  }
  async function previewPortrait(choice) {
    if (!viewer.current) {setMode('3d');return toast('请稍候，模型打开后再预览。');}
    setPending(true);
    resetPortrait();
    try {
      const blob=await viewer.current.capture('front',true);
      const {portraitRender}=await import('./studio-portrait.js');
      const source={id:choice[0],label:choice[1],url:choice[2]};
      const result=await portraitRender(source,project,blob,transparent?'transparent':project.background);
      if (!active.current) return;
      portraitCache.current=URL.createObjectURL(result);
      setPortraitBlob(result);
      setPortrait(portraitCache.current);
      setModelChoice(choice[0]);
    } catch(error){toast(error.message);}
    finally{if(active.current)setPending(false);}
  }

  async function capture(action) {
    if(!viewer.current) {setMode('3d');return toast('请稍候，模型打开后再出图。');}
    setPending(true);
    try {
      const key = portraitBlob ? 'portrait-'+modelChoice : renderView;
      const blob = portraitBlob || await viewer.current.capture(renderView,transparent);
      const name = project.sku+'-'+key+(transparent?'-transparent':'')+'.png';
      if (action==='download') download(blob,name);
      else {
        const result = await uploadFile(new File([blob],name,{type:'image/png'}));
        update(p=>({renders:{...p.renders,[key]:result.url}}));
        toast('渲染图已保存到当前草稿');
      }
    } catch(error){toast(error.message);}
    finally{if(active.current)setPending(false);}
  }
  async function publish() {
    if (!cover || !(project.model || project.parameters)) return toast('确认版本前请添加主图与模型。');
    if (!Number.isFinite(+price) || +price<=0 || !Number.isInteger(+stock) || +stock<0) return toast('请核对价格和库存。');
    if ((fitMin || fitMax) && (!(+fitMin > 0) || !(+fitMax >= +fitMin))) return toast('请同时填写有效的面宽区间。');
    setPending(true);
    setEntry('');
    try {
      let model = project.model;
      const modelAsset = project.assets.find(asset=>asset.url===project.model);
      const altered = project.parameters || project.appearance || project.replacement || modelAsset?.bundled;
      if (altered) {
        if (!viewer.current) {setMode('3d');throw new Error('请等待 3D 打开后重新确认。');}
        const blob = await viewer.current.exportModel();
        model = (await uploadFile(new File([blob],project.sku+'.glb',{type:'model/gltf-binary'}))).url;
      }
      const images = standardRenderViews.map(view=>({view,url:project.renders?.[view] || project.assets.find(a=>a.kind==='image'&&a.view===view)?.url})).filter(image=>image.url);
      for(const [key,label] of portraitOptions) {
        if(project.renders?.['portrait-'+key]) images.push({view:label,url:project.renders['portrait-'+key]});
      }
      const dimensions = Object.fromEntries(results.filter(r=>r.nominal!==''&&r.nominal!=null).map(r => [r.key,+r.nominal]));
      const payload = {storeId,sku:project.sku,name:project.name,color:project.color || '默认款色',category:project.category,
        price:+price,stock:+stock,isNew:newTag,catalogOpen,fitMin:fitMin?+fitMin:null,fitMax:fitMax?+fitMax:null,fitPenalty:3,dimensions,
        verified:!!readyToVerify,cover:project.renders?.angle||cover.url,model,images,modelMap:altered?null:project.modelMap,
        modelPreview:altered?null:project.modelPreview || null,
        snapshot:{background:project.background,appearance:project.appearance,parts:project.replacement,view:renderView,portraits:portraitOptions.filter(([key])=>project.renders?.['portrait-'+key]).map(([key])=>key),lighting:'studio-v1',dimensions:results,source:project.drawingSource,revision:project.revision,photoModel:!!project.parameters,
          photoMeasurements:project.photoMeasurements || null,gridCalibrations:project.gridCalibrations || null}};
      const listing = await api('/manage/sku?storeId='+encodeURIComponent(storeId));
      const existing = listing.skus?.find(s=>s.sku===project.sku);
      const skuId = project.skuId || existing?.id;
      const saved = await api('/manage/sku'+(skuId?'/'+skuId:''),skuId?'PUT':'POST',payload);
      const savedId = saved.sku?.id || saved.id || skuId;
      if (!savedId) throw new Error('SKU 服务未返回款式编号');
      const confirmed = await api('/manage/sku/'+savedId+'/confirm','POST',{});
      const versionId = confirmed.version?.id || confirmed.id;
      const published = await api('/manage/versions/'+versionId+'/publish','POST',{channels:['site']});
      if (!published.release) throw new Error('版本已确认，独立站任务请到门店查看。');
      update({release:published.release,skuId:savedId,price:+price,stock:+stock,fitMin,fitMax,isNew:newTag,catalogOpen});
      toast('独立站商品版本已发布');
    } catch(error){setEntry(error.message);toast(error.message);}
    finally{if(active.current)setPending(false);}
  }
  return <>
    <div className="section-title">出图设置</div>
    <label>出图角度<select value={renderView} onChange={e=>{setRenderView(e.target.value);setView(e.target.value);setMode('3d');resetPortrait();}}>{standardRenderViews.map(k=><option value={k} key={k}>{viewLabels[k]}</option>)}</select></label>
    <details className="workspace-details"><summary>背景与透明 PNG</summary>
      <div className="small-action-row wrap"><button className="button light" disabled={pending || !cover} onClick={automaticBackground}>按商品颜色推荐</button><button className="button light" disabled={pending} onClick={()=>{resetPortrait();update({background:'transparent'});setTransparent(true);}}>透明背景</button></div>
      <label>纯色背景<input type="color" value={project.background==='transparent'?'#ffffff':project.background||'#e8ecdf'} onChange={e=>{resetPortrait();update({background:e.target.value});setTransparent(false);}}/></label>
      <label className="checkbox"><input type="checkbox" checked={transparent} onChange={e=>{resetPortrait();setTransparent(e.target.checked);}}/>导出透明 PNG</label>
    </details>
    <details className="workspace-details"><summary>模特试戴</summary>
      <p className="muted">按当前 3D 镜框合成正面或斜视演示图。</p>
      <div className="studio-portrait-options">{portraitOptions.map(choice=><button key={choice[0]} type="button" className="button light" disabled={pending} aria-pressed={!!portraitBlob&&modelChoice===choice[0]} onClick={()=>previewPortrait(choice)}><img src={choice[2]} alt=""/>{choice[1]}</button>)}</div>
      {portraitBlob&&<button className="button light full" onClick={resetPortrait}>返回单品 3D</button>}
    </details>
    <div className="small-action-row wrap"><button className="button light" disabled={pending} onClick={()=>capture('download')}><ArrowDownToLine size={15}/>下载高清图</button><button className="button light" disabled={pending} onClick={()=>capture('save')}><Image size={15}/>保存到版本</button></div>
    <details className="workspace-details"><summary>发布资料与适配尺寸</summary>
    <div className="form-grid"><label>售价（元）<input type="number" min="1" step=".01" value={price} onChange={e=>setPrice(e.target.value)}/></label><label>可售库存<input type="number" min="0" step="1" value={stock} onChange={e=>setStock(e.target.value)}/></label><label>目标面宽下限<input type="number" min="50" value={fitMin} onChange={e=>setFitMin(e.target.value)}/></label><label>目标面宽上限<input type="number" min="50" value={fitMax} onChange={e=>setFitMax(e.target.value)}/></label></div>
    <label className="checkbox"><input type="checkbox" checked={newTag} onChange={e=>setNewTag(e.target.checked)}/>显示新品标签</label>
    <label className="checkbox"><input type="checkbox" checked={catalogOpen} onChange={e=>setCatalogOpen(e.target.checked)}/>向下级开放选品</label>
    </details>
    <p className="panel-note">{readyToVerify?'所需尺寸已核验。':'本版本将显示「展示规格待核验」。'}</p>
    <button className="button button-primary full" disabled={pending} onClick={publish}><QrCode size={16}/>{pending?'正在处理…':'确认并发布独立站'}</button>
    {entry&&<p className="panel-note">{entry}</p>}
    {project.release && <div className="release-box">
      {project.release.qrUrl&&<img src={project.release.qrUrl} alt="扫码打开版本"/>}
      <a href={project.release.url} target="_blank" rel="noreferrer"><ExternalLink size={14}/>查看发布页</a>
      {project.release.qrUrl&&<a href={project.release.qrUrl} download={project.sku+'-qr.png'}><ArrowDownToLine size={14}/>二维码 PNG</a>}
      {project.release.zipUrl&&<a href={project.release.zipUrl} download><ArrowDownToLine size={14}/>下载商品 ZIP</a>}
    </div>}
  </>;
}
