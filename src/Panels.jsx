import React,{useEffect,useRef,useState} from 'react';
import {ArrowDownToLine,Box,Check,Crosshair,ExternalLink,Image,PackageCheck,QrCode,RotateCcw,ScanLine,Sparkles,Undo2} from 'lucide-react';
import {api,uploadFile,download,makeId} from './api.js';
import {dimensionFields,initialAdjust,parts,viewLabels} from './project.js';
import {asBlob,autoAdjust,clippingDelta,enhance,imageCanvas,photoStats,recommendBackground} from './photo.js';
import GridCalibration from './GridCalibration.jsx';
import {syncWorkbenchProject} from './sku-sync.js';
import './sku-sync.css';
import {detectLensContour} from './lens-contour.js';
import {subjectFor} from './subject-photo.js';
import {createPhotoModel,matchesPhotoModelSource,normalizePhotoContour,photoModelDefaults,photoModelSources,suggestPhotoModelDimensions} from './photo-model.js';
import PhotoProfileEditor from './PhotoProfileEditor.jsx';
import PhotoModelCompare from './PhotoModelCompare.jsx';
import {dw5877ProfileEvidence} from './dw5877-profile.js';
import MultiViewBuild from './MultiViewBuild.jsx';

const standardRenderViews=['front','angle','side','back','top','detail'];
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
      update(p=>({assets:[...p.assets,{...image,id:makeId(),main:false,prior:image.url,originalUrl:null,derivedFrom:image.id,url:result.url,name,size:blob.size}]}));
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

export function BuildingPanel({project,update,toast,setMode,setThreeView,traceMode,setTraceMode,tracePoints,setTracePoints,selectAsset,viewer,ready,activeAssetId,onUpload,autoBuild,onAutoBuild}) {
  const sources = photoModelSources(project);
  const preferredSource = () => sources.find(item=>item.id===activeAssetId && item.view==='front') || sources.find(item=>matchesPhotoModelSource(project.photoModelDraft,item)) || sources.find(item=>item.view==='front') || sources[0];
  const [sourceId,setSourceId] = useState(()=>preferredSource()?.id || '');
  const photo = sources.find(item=>item.id===sourceId) || preferredSource();
  const savedDraft = matchesPhotoModelSource(project.photoModelDraft,photo) ? project.photoModelDraft : null;
  const detection = savedDraft?.detection;
  const photoEvidence = project.photoGeometryEvidence || {};
  const sampleEvidence = dw5877ProfileEvidence(project,photo);
  const [params,setParams] = useState(()=>photoModelDefaults(project,photo));
  const [contourMode,setContourMode] = useState(savedDraft?.contourMode || 'standard');
  const [contourPoints,setContourPoints] = useState(savedDraft?.contourPoints || []);
  const [buildError,setBuildError] = useState('');
  const [detecting,setDetecting] = useState(false);
  const [compareModel,setCompareModel] = useState(false);
  const detectionRevision = useRef(0);
  useEffect(()=>()=>{detectionRevision.current++;},[]);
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
  const details = project.assets.filter(a=>a.part);
  const partAssets=details.filter(a=>a.kind==='model' && a.part==='tip');
  const canSwap=!!(project.parameters || project.modelMap?.meshNodes?.tipPositiveX?.length);
  useEffect(()=>{setSourceId(preferredSource()?.id || '');setPartChoice(project.replacement?.id || '');},[project.id]);
  useEffect(()=>{
    if (sources.some(item=>item.id===activeAssetId && item.view==='front')) setSourceId(activeAssetId);
  },[activeAssetId]);
  useEffect(()=>{
    const stored = matchesPhotoModelSource(project.photoModelDraft,photo) ? project.photoModelDraft : null;
    detectionRevision.current++;
    setDetecting(false);
    setParams(photoModelDefaults(project,photo));
    setContourMode(stored?.contourMode || 'standard');
    setContourPoints(stored?.contourPoints || []);
    setEvidence(false);
    setBuildError('');
    setTracePoints([]);
    setTraceMode(false);
  },[project.id,photo?.id,photo?.url]);

  function persistDraft(nextParams=params,nextMode=contourMode,nextPoints=contourPoints,nextDetection=detection) {
    if (!photo) return;
    update({photoModelDraft:{sourceId:photo.id,sourceUrl:photo.url,parameters:nextParams,contourMode:nextMode,contourPoints:nextPoints,detection:nextDetection}});
  }
  function editParameter(key,value) {
    const next = {...params,[key]:value};
    setParams(next);
    setEvidence(false);
    setBuildError('');
    persistDraft(next);
  }
  function reportBuildError(error) {
    const message = error instanceof Error ? error.message : error;
    setBuildError(message);
    toast(message);
  }
  function importDimensions() {
    const imported = photoModelDefaults({...project,photoModelDraft:null,parameters:null},photo);
    const next = {...params};
    for (const [key,field] of [['a','lensWidth'],['b','lensHeight'],['dbl','bridge'],['temple','temple'],['width','outer']]) {
      if (project.nominal?.[key] !== '' && project.nominal?.[key] != null && +project.nominal[key] > 0) next[field] = imported[field];
    }
    if (!project.nominal?.width) next.outer = Math.max(+next.outer,+next.lensWidth*2 + +next.bridge + +next.rim*2);
    setParams(next);
    setEvidence(false);
    setBuildError('');
    persistDraft(next);
    toast('已带入校验中的标称尺寸，请核对剩余生成参数');
  }

  function outline() {
    if(traceMode) {
      try {
        const contour = normalizePhotoContour(tracePoints);
        const next = {...params,contour};
        setParams(next);
        setContourPoints(tracePoints.map(point=>[...point]));
        setContourMode('traced');
        setTraceMode(false);
        setBuildError('');
        persistDraft(next,'traced',tracePoints);
        toast('当前照片的镜片轮廓已保存，可确认尺寸并生成');
      } catch (error) {reportBuildError(error);}
      return;
    }
    if(!photo){reportBuildError('请先上传并选择一张正面照片');return;}
    selectAsset(photo);
    setMode('photo');
    setTracePoints([]);
    setTraceMode(true);
  }
  async function detectContour() {
    if(!photo) return reportBuildError('请先上传并选择正面照片');
    const revision=++detectionRevision.current;
    setDetecting(true);
    setBuildError('');
    try {
      const detected=await detectLensContour(photo.url).catch(error=>{
        const processed = subjectFor(project,photo)?.url;
        if (!processed) throw error;
        return detectLensContour(processed);
      });
      if(revision!==detectionRevision.current) return;
      const contour=normalizePhotoContour(detected.points);
      const next={...(savedDraft ? params : suggestPhotoModelDimensions(project,params,detected)),contour};
      setParams(next);
      setContourMode('subject');
      setContourPoints(detected.points);
      setTracePoints(detected.points);
      selectAsset(photo);
      setMode('photo');
      setTraceMode(true);
      setEvidence(false);
      persistDraft(next,'subject',detected.points,detected);
      toast(detected.outerContour ? '已识别双侧开口与镜框外沿，请复核比例和轮廓' : '已识别双侧开口，可补描镜框外沿后生成');
    } catch(error) {if(revision===detectionRevision.current)reportBuildError(error);}
    finally {if(revision===detectionRevision.current)setDetecting(false);}
  }
  function generate() {
    try {
      if(!evidence) throw new Error('请核对当前八项尺寸，再勾选确认用于近似生成');
      const right = photoEvidence.rightLens;
      const points = traceMode ? tracePoints : right?.assetId===photo?.id && right?.sourceUrl===photo?.url ? right.points : contourPoints;
      const mode = traceMode && contourMode!=='subject' ? 'traced' : contourMode;
      const model = createPhotoModel(project,photo,params,mode,points,{detected:detection,evidence:photoEvidence});
      const method = model.modelProvenance.contourMethod === 'standard-approximation' ? 'standard' : model.modelProvenance.contourMethod;
      setTraceMode(false);
      setBuildError('');
      setContourMode(method);
      setContourPoints(points.map(point=>[...point]));
      setParams(model.parameters);
      update({modelKind:'photo',model:null,...model,unit:'mm',modelMap:null,modelPreview:null,measured:{},pointNotes:{},replacement:null,replacementUndo:null,renders:{},renderSnapshots:{},
        photoModelDraft:{sourceId:photo.id,sourceUrl:photo.url,parameters:model.parameters,contourMode:method,contourPoints:points,detection},
      });
      setMode('3d');setThreeView('angle');
      toast('已生成眼镜模型，请切换正面、侧面和俯视与实物对照');
    } catch (error) {reportBuildError(error);}
  }
  function install(part) {
    if (!canSwap) return toast('当前网格缺少独立脚套节点，请拆分或生成参数化模型。');
    if (part.kind!=='upload' && part.width > 5) return toast('脚套口径大于 5 mm，干涉待手动核对');
    if (part.kind==='upload' && !localUnit) return toast('请选择局部 GLB 的单位并复核方向。');
    const patch = {replacement:part,replacementUndo:project.replacement || {none:true}, measured:{},pointNotes:{},renders:{},renderSnapshots:{}};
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
  const modelPhoto = sources.find(item=>matchesPhotoModelSource(project.modelProvenance,item));
  function showMultiview(result) {
    const image = sources.find(item=>item.id===result.modelProvenance.sourceId);
    if (image) {
      setSourceId(image.id);
      selectAsset(image);
    }
    setParams(result.parameters);
    setContourMode(result.photoModelDraft?.contourMode || 'subject');
    setContourPoints(result.photoModelDraft?.contourPoints || []);
    setEvidence(false);
    setBuildError('');
    setTraceMode(false);
    setTracePoints([]);
    update({ ...result, modelKind:'photo', model:null, modelMap:null, modelPreview:null, unit:'mm',
      measured:{}, pointNotes:{}, renders:{}, renderSnapshots:{}, replacement:null, replacementUndo:null });
    setMode('3d');
    setThreeView('angle');
    toast('多角度模型已生成');
  }
  return <>
    <MultiViewBuild key={project.id} project={project} update={update} onModel={showMultiview} onUpload={onUpload} autoBuild={autoBuild} onAutoBuild={onAutoBuild}/>
    {modelPhoto && <button type="button" className="button light full" disabled={!ready} onClick={()=>setCompareModel(true)}>对照实拍与模型</button>}
    {compareModel && modelPhoto && <PhotoModelCompare photo={modelPhoto} project={project} viewer={viewer} close={()=>setCompareModel(false)}/>}
    {project.assets.some(a=>a.kind==='model' && !a.part) && <details className="workspace-details"><summary>导入的 3D 模型</summary>
      {project.assets.filter(a=>a.kind==='model' && !a.part).map(a=><button key={a.id} className="button light full in-panel" onClick={()=>selectAsset(a)}><Box size={15}/>{a.name}</button>)}
    </details>}
    <details className="workspace-details"><summary>高级 · 尺寸与轮廓复核</summary>
      {ready && <p className="panel-note">场景范围 {ready.size.map(n=>n.toFixed(2)).join(' × ')} {project.modelMap || project.modelKind==='photo' ? 'mm / 已映射':'场景单位'}</p>}
      <label>建模正面照片<select value={photo?.id || ''} onChange={event=>{const item=sources.find(source=>source.id===event.target.value);setSourceId(event.target.value);if(item)selectAsset(item);}}>
        {!sources.length && <option value="">请先上传照片</option>}
        {sources.map(item=><option key={item.id} value={item.id}>{viewLabels[item.view] || '照片'} · {item.name}</option>)}
      </select></label>
      <p className="muted">正面决定双侧开口和镜框外形。展开的镜腿可用侧照标出下弯，用俯照标出内收。优先使用同款正拍和卡尺或图纸尺寸。</p>
      <button className="button light full" onClick={importDimensions}>带入校验标称尺寸</button>
      <label>镜片轮廓<select value={contourMode} onChange={event=>{setContourMode(event.target.value);setBuildError('');persistDraft(params,event.target.value);}}>
        <option value="standard">标准近似轮廓</option><option value="traced">当前照片描点轮廓</option><option value="subject">自动识别轮廓 · 待复核</option>
      </select></label>
      <p className="panel-note">{contourMode==='standard'?'按下方尺寸生成标准近似镜架。描绘当前照片的镜片开口，可进一步贴近这款眼镜。':contourPoints.length?'已绑定当前照片的 '+contourPoints.length+' 个轮廓点。':'请描绘同一侧镜片开口，依次点选至少 6 点，再点击使用。'}</p>
      {contourPoints.length>0 && <button className="button light full" onClick={()=>{selectAsset(photo);setMode('photo');setTracePoints(contourPoints.map(point=>[...point]));setTraceMode(true);}}>复核与拖动照片轮廓</button>}
      <button className="button light full" disabled={!photo || detecting} onClick={detectContour}><ScanLine size={15}/>{detecting?'正在识别镜片轮廓…':'自动识别镜片轮廓'}</button>
      {detection?.lensContours?.length === 2 && <p className="panel-note">双侧镜片已分别识别。{detection.outerContour ? '检测到外沿候选，可对照照片复核。' : '外沿待补描。'}</p>}
      <div className="small-action-row"><button className="button light" disabled={!photo} onClick={outline}><ScanLine size={15}/>{traceMode?'使用描点轮廓':'描绘镜片轮廓'}</button><button className="icon-button border" title="撤销轮廓标点" aria-label="撤销轮廓标点" disabled={!tracePoints.length} onClick={()=>setTracePoints(points=>points.slice(0,-1))}><Undo2 size={15}/></button><button className="icon-button border" title="清除轮廓标点" aria-label="清除轮廓标点" onClick={()=>{setTracePoints([]);setContourPoints([]);persistDraft(params,contourMode,[]);}}><RotateCcw size={15}/></button></div>
      {sampleEvidence && <button type="button" className="button light full" onClick={()=>{
        const profiles = {...sampleEvidence.profiles};
        for (const side of ['Left','Right']) profiles[side] = {...profiles[side],...photoEvidence.profiles?.[side]};
        update({photoGeometryEvidence:{...sampleEvidence,...photoEvidence,profiles},
          appearance:{frame:'#252525',temple:'#7d6846',tip:'#373532',lens:'#dedbd1',opacity:.10,frameOpacity:.93,templeMetal:true,...appearance},
          renders:{},renderSnapshots:{}});
        setEvidence(false);
        toast('已载入 DW5877 外沿、右镜腿侧照及两侧俯照参考，请识别双侧开口并复核');
      }}>载入 DW5877 描点参考</button>}
      <PhotoProfileEditor project={project} front={photo} evidence={photoEvidence} onChange={next=>{
        update({photoGeometryEvidence:next,...(project.modelProvenance ? {
          modelProvenance:{...project.modelProvenance,dimensionStatus:'pending',sourceChanged:true},
          measured:{},pointNotes:{},renders:{},renderSnapshots:{},
        } : {})});
        setEvidence(false);
        setBuildError('');
      }}/>
      {detection && <button type="button" className="button light full" onClick={()=>{
        const next = suggestPhotoModelDimensions(project,params,detection);
        setParams(next);
        persistDraft(next);
        setEvidence(false);
      }}>按照片更新相对比例</button>}
      <div className="form-grid">
        {[['lensWidth','盒宽 A'],['lensHeight','盒高 B'],['bridge','镜片间距'],['temple','侧视镜腿'],['outer','总外宽'],['rim','圈口宽度'],['depth','镜框厚度'],['bend','镜腿弯曲']].map(([k, label])=><label key={k}>{label}（mm）<input type="number" min=".1" max="500" step=".1" value={params[k]} onChange={e=>editParameter(k,e.target.value)}/></label>)}
        {detection?.lensContours?.length === 2 && <label>前框弧深（mm）<input type="number" min="0" max="25" step=".1" value={params.wrap ?? 0} onChange={e=>editParameter('wrap',e.target.value)} title="俯视下，中梁到两侧铰链基准线的深度差，按同平面实测录入"/></label>}
      </div>
      <label className="checkbox"><input type="checkbox" checked={evidence} onChange={e=>setEvidence(e.target.checked)}/>确认当前输入尺寸用于近似生成</label>
      {buildError && <p className="panel-note" role="alert">{buildError}</p>}
      <button className="button button-primary full" disabled={!photo || detecting} onClick={generate}><Box size={16}/>生成可旋转模型</button>
      {project.modelProvenance && <p className="panel-note">{matchesPhotoModelSource(project.modelProvenance,photo)?'模型来源 '+project.modelProvenance.sourceName+' · '+(project.modelProvenance.contourMethod==='standard-approximation'?'标准近似轮廓':project.modelProvenance.contourMethod==='subject'?'照片识别轮廓':'照片描点轮廓'):'已选择其他照片，请核对轮廓和尺寸后重新生成。'}</p>}
      {project.modelProvenance?.frontEvidence && <p className="panel-note">
        当前模型 · {({'reviewed-outline':'描点外沿','detected-outline':'识别外沿','paired-openings':'双开口，外沿估算','single-opening-or-template':'基础预览'})[project.modelProvenance.frontEvidence]}。
        镜腿已用 {Object.values(project.modelProvenance.profileSources || {}).reduce((sum, item)=>sum+Object.keys(item).length,0)} 条视角路径。未测厚度和局部结构需实物尺寸或同款工程模型复核。
      </p>}
      {project.modelProvenance?.sourceChanged && <p className="panel-note" role="status">参考已改动，当前模型需重新生成。</p>}
    </details>
    <details className="workspace-details"><summary>节点与配件</summary>
      <p className="muted">{project.parameters?'已分件，单位毫米。':'导入网格沿用来源节点。可分配材质组，网格内一体零件需先拆分。'}</p>
      {details.some(a=>a.kind==='image') && <div className="small-action-row wrap">{details.filter(a=>a.kind==='image').map(a=><button className="button light" key={a.id} onClick={()=>selectAsset(a)}>{parts[a.part]}</button>)}</div>}
      <label>补件类型<select value={autoPart} onChange={e=>setAutoPart(e.target.value)}>{Object.entries(parts).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <div className="small-action-row"><button className="button light" onClick={()=>autoPart==='tip' ? install(partsLibrary[0]) : toast('此部件没有唯一兼容匹配，请补交局部模型或尺寸。')}><PackageCheck size={15}/>自动补齐标准件</button></div>
      <label>接点：镜腿末端<select value={partChoice} onChange={e=>setPartChoice(e.target.value)}><option value="">选择脚套</option>{partsLibrary.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
      <div className="small-action-row"><button className="button light" disabled={!selected} onClick={()=>install(selected)}>预览并更换</button><button className="button light" disabled={!undo} onClick={()=>{update({replacement:undo.none?null:undo,replacementUndo:null,measured:{},pointNotes:{},renders:{},renderSnapshots:{}});setPartChoice(undo.none?'':undo.id);}}><Undo2 size={14}/>撤销</button></div>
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
        {[['frame','镜框','#18231b'],['temple','镜腿','#18231b'],['lens','镜片','#a1b3a2']].map(([k,label,color])=><label key={k}>{label}<input type="color" value={appearance[k]||color} onChange={e=>update({appearance:{...appearance,[k]:e.target.value},renders:{},renderSnapshots:{}})}/></label>)}
      </div>
      <Slider label="镜片不透明度" min="0" max="1" step=".01" value={appearance.opacity ?? 1} onChange={v=>update({appearance:{...appearance,opacity:v},renders:{},renderSnapshots:{}})}/>
      {project.parameters?.frontGeometry && <>
        <label>脚套<input type="color" value={appearance.tip || appearance.temple || '#252725'} onChange={event=>update({appearance:{...appearance,tip:event.target.value},renders:{},renderSnapshots:{}})}/></label>
        <Slider label="镜框不透明度" min=".1" max="1" step=".01" value={appearance.frameOpacity ?? 1} onChange={v=>update({appearance:{...appearance,frameOpacity:v},renders:{},renderSnapshots:{}})}/>
        <label className="checkbox"><input type="checkbox" checked={appearance.templeMetal ?? !!appearance.metal} onChange={e=>update({appearance:{...appearance,templeMetal:e.target.checked},renders:{},renderSnapshots:{}})}/>金属镜腿材质</label>
      </>}
      <label className="checkbox"><input type="checkbox" checked={!!appearance.metal} onChange={e=>update({appearance:{...appearance,metal:e.target.checked},renders:{},renderSnapshots:{}})}/>金属镜架材质</label>
      <button className="button light" onClick={()=>update({appearance:null,renders:{},renderSnapshots:{}})}><RotateCcw size={14}/>还原原始材质</button>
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

export function RenderPanel({project,cover,results,update,storeId,setMode,setView,setPortrait,viewer,toast,onOpenStore}) {
  const [pending,setPending] = useState(false);
  const [syncing,setSyncing] = useState(false);
  const [syncError,setSyncError] = useState('');
  const syncLock=useRef(false);
  const [transparent,setTransparent] = useState(project.renderSettings?.transparent ?? project.background==='transparent');
  const [renderView,setRenderView] = useState(project.renderSettings?.view || 'angle');
  const [modelChoice,setModelChoice] = useState('');
  const [portraitBlob,setPortraitBlob] = useState(null);
  const portraitCache = useRef('');
  const active = useRef(true);
  useEffect(()=>{active.current=true;return ()=>{
    active.current=false;
    if(portraitCache.current) URL.revokeObjectURL(portraitCache.current);
    setPortrait(null);
  };},[]);

  function resetPortrait() {
    setPortrait(null);
    setPortraitBlob(null);
    if(portraitCache.current) URL.revokeObjectURL(portraitCache.current);
    portraitCache.current='';
  }
  function settings(patch) {
    update(p=>({renderSettings:{...p.renderSettings,view:renderView,transparent,...patch}}));
  }
  async function automaticBackground() {
    resetPortrait();
    try {
      const color=await recommendBackground(cover?.url,project.appearance?.frame);
      if(!active.current) return;
      update(p=>({background:color,renderSettings:{...p.renderSettings,transparent:false}}));
      setTransparent(false);
    } catch(error) {toast(error.message);}
  }
  async function previewPortrait(choice) {
    if(!viewer.current) {setMode('3d');return toast('请稍候，模型打开后再预览。');}
    setPending(true);
    resetPortrait();
    try {
      const blob=await viewer.current.capture('front',true);
      const {portraitRender}=await import('./studio-portrait.js');
      const result=await portraitRender({id:choice[0],label:choice[1],url:choice[2]},project,blob,transparent?'transparent':project.background);
      if(!active.current) return;
      portraitCache.current=URL.createObjectURL(result);
      setPortraitBlob(result);
      setPortrait(portraitCache.current);
      setModelChoice(choice[0]);
    } catch(error) {if(active.current)toast(error.message);}
    finally {if(active.current)setPending(false);}
  }
  async function capture(action) {
    if(!viewer.current) {setMode('3d');return toast('请稍候，模型打开后再出图。');}
    setPending(true);
    try {
      const key=portraitBlob?'portrait-'+modelChoice:renderView;
      const blob=portraitBlob || await viewer.current.capture(renderView,transparent);
      if(!active.current) return;
      const name=project.sku+'-'+key+(transparent?'-transparent':'')+'.png';
      if(action==='download') download(blob,name);
      else {
        const result=await uploadFile(new File([blob],name,{type:'image/png'}));
        if(!active.current) return;
        update(p=>({renders:{...p.renders,[key]:result.url},renderSettings:{...p.renderSettings,view:renderView,transparent},
          renderSnapshots:{...p.renderSnapshots,[key]:{url:result.url,background:project.background,appearance:project.appearance,
            parts:project.replacement,parameters:project.parameters,model:project.model,view:renderView,transparent,lighting:'studio-v1',createdAt:new Date().toISOString()}}}));
        toast('渲染图已保存，可进入发布环节');
      }
    } catch(error) {if(active.current)toast(error.message);}
    finally {if(active.current)setPending(false);}
  }
  async function saveToStore() {
    if(syncLock.current) return;
    syncLock.current=true;
    setSyncing(true);
    setSyncError('');
    try {
      const result=await syncWorkbenchProject({project,cover,results,storeId,viewer,isActive:()=>active.current});
      if(!result || !active.current) return;
      update({skuId:result.sku.id,storeSync:result.sync});
      toast('已保存到门店 SKU 草稿');
    } catch(error) {if(active.current){setSyncError(error.message);toast(error.message);}}
    finally {syncLock.current=false;if(active.current)setSyncing(false);}
  }
  const hasModel=!!(project.model || project.parameters);
  return <fieldset className="workbench-operation-fields" disabled={pending || syncing} aria-busy={pending || syncing}>
    <div className="section-title">单品出图</div>
    {!hasModel&&<p className="panel-note">先在建模环节导入或生成眼镜模型，再选择角度出图。</p>}
    <label>出图角度<select value={renderView} onChange={e=>{setRenderView(e.target.value);settings({view:e.target.value});setView(e.target.value);setMode('3d');resetPortrait();}}>{standardRenderViews.map(k=><option value={k} key={k}>{viewLabels[k]}</option>)}</select></label>
    <details className="workspace-details" open><summary>背景与透明 PNG</summary>
      <div className="small-action-row wrap"><button className="button light" disabled={pending || !cover} onClick={automaticBackground}>按商品颜色推荐</button><button className="button light" disabled={pending} onClick={()=>{resetPortrait();update({background:'transparent'});setTransparent(true);settings({transparent:true});}}>透明背景</button></div>
      <label>纯色背景<input type="color" value={project.background==='transparent'?'#ffffff':project.background||'#e8ecdf'} onChange={e=>{resetPortrait();update({background:e.target.value});setTransparent(false);settings({transparent:false});}}/></label>
      <label className="checkbox"><input type="checkbox" checked={transparent} onChange={e=>{resetPortrait();setTransparent(e.target.checked);settings({transparent:e.target.checked});}}/>导出透明 PNG</label>
    </details>
    <details className="workspace-details"><summary>模特试戴</summary>
      <div className="studio-portrait-options">{portraitOptions.map(choice=><button key={choice[0]} type="button" className="button light" disabled={pending || !hasModel} aria-pressed={!!portraitBlob&&modelChoice===choice[0]} onClick={()=>previewPortrait(choice)}><img src={choice[2]} alt=""/>{choice[1]}</button>)}</div>
      {portraitBlob&&<button className="button light full" onClick={resetPortrait}>返回单品 3D</button>}
    </details>
    <div className="small-action-row wrap"><button className="button light" disabled={pending || !hasModel} onClick={()=>capture('download')}><ArrowDownToLine size={15}/>下载高清图</button><button className="button button-primary" disabled={pending || !hasModel} onClick={()=>capture('save')}><Image size={15}/>{pending?'正在出图…':'保存渲染图'}</button></div>
    <button className="button button-primary full" disabled={pending || syncing} onClick={saveToStore}><PackageCheck size={16}/>{syncing?'正在同步门店…':'保存到门店'}</button>
    {syncError&&<p className="panel-note" role="alert">{syncError}，可以重试保存。</p>}
    {project.storeSync?.storeId===storeId&&<p className="panel-note">已保存到所属门店 SKU 草稿。<a href={'/workbench?sku='+encodeURIComponent(project.storeSync.skuId)+'#stores'} onClick={event=>{if(onOpenStore){event.preventDefault();onOpenStore(project.storeSync.skuId);}}}>查看门店 SKU</a></p>}
    <details className="workspace-details" open><summary>已保存渲染图</summary>
      {Object.keys(project.renders || {}).length?<div className="render-gallery">{Object.entries(project.renders).map(([key,url])=><a key={key} href={url} target="_blank" rel="noreferrer"><img src={url} alt={viewLabels[key] || key.replace('portrait-','模特 · ')}/><span>{viewLabels[key] || key.replace('portrait-','模特 · ')}</span></a>)}</div>:<p className="muted">选择角度后保存渲染图，发布时会使用这些图片。</p>}
    </details>
  </fieldset>;
}

export function PublishPanel({project,cover,results,update,storeId,setMode,viewer,toast,onOpenStore}) {
  const [pending,setPending]=useState(false);
  const [entry,setEntry]=useState('');
  const [storeSku,setStoreSku]=useState(null);
  const [storeLoaded,setStoreLoaded]=useState(false);
  const active=useRef(true);
  const operation=useRef(false);
  useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  useEffect(()=>{
    let current=true;
    setStoreLoaded(false);
    api('/manage/sku?storeId='+encodeURIComponent(storeId)).then(result=>{
      if(!current) return;
      setStoreSku(result.skus?.find(sku=>sku.id===project.skuId || sku.sku===project.sku) || null);
      setStoreLoaded(true);
    }).catch(error=>{if(current){setEntry(error.message);setStoreLoaded(true);}});
    return ()=>{current=false;};
  },[project.id,storeId]);
  const dirty=project.storeCommerceEdits || {};
  const commerceValue=(key,fallback)=>Object.hasOwn(dirty,key) ? dirty[key] : storeSku ? storeSku[key] ?? fallback : project[key] ?? fallback;
  const price=commerceValue('price','');
  const stock=commerceValue('stock',0);
  const fitMin=commerceValue('fitMin','');
  const fitMax=commerceValue('fitMax','');
  const newTag=commerceValue('isNew',true);
  const catalogOpen=commerceValue('catalogOpen',storeId==='main');
  const readyToVerify=project.modelProvenance?.dimensionStatus!=='pending'&&results.filter(result=>result.key!=='local').every(result=>result.ok)&&project.drawingSource?.trim();
  function changeCommerce(key,value) {
    update(previous=>({storeCommerceEdits:{...previous.storeCommerceEdits,[key]:value}}));
  }
  async function performSync(publishVersion) {
    if(operation.current) return;
    if(publishVersion) {
      if(!cover || !(project.model || project.parameters)) return toast('确认版本前请添加主图与模型。');
      if(!Number.isFinite(+price) || +price<=0 || !Number.isInteger(+stock) || +stock<0) return toast('请核对价格和库存。');
      if((fitMin || fitMax) && (!(+fitMin>0) || !(+fitMax>=+fitMin))) return toast('请同时填写有效的面宽区间。');
    }
    operation.current=true;
    setPending(true);
    setEntry('');
    try {
      const initialCommerce=publishVersion ? {price:+price,stock:+stock,fitMin:fitMin?+fitMin:null,fitMax:fitMax?+fitMax:null,isNew:newTag,catalogOpen} : {};
      const saved=await syncWorkbenchProject({project,cover,results,storeId,viewer,commerce:dirty,initialCommerce,isActive:()=>active.current});
      if(!saved || !active.current) return;
      setStoreSku(saved.sku);
      update({skuId:saved.sku.id,storeSync:saved.sync,storeCommerceEdits:{}});
      if(!publishVersion) return toast('已保存到门店 SKU 草稿');
      const confirmed=await api('/manage/sku/'+saved.sku.id+'/confirm','POST',{});
      const versionId=confirmed.version?.id || confirmed.id;
      const published=await api('/manage/versions/'+versionId+'/publish','POST',{channels:['site']});
      if(!published.release) throw new Error('版本已确认，独立站任务请到门店查看。');
      if(!active.current) return;
      update({release:published.release});
      toast('独立站商品版本已发布');
    } catch(error) {if(active.current){setEntry(error.message);toast(error.message);}}
    finally {operation.current=false;if(active.current)setPending(false);}
  }
  return <fieldset className="workbench-operation-fields" disabled={pending} aria-busy={pending}>
    <div className="section-title">门店商品资料</div>
    <div className="form-grid"><label>售价（元）<input type="number" min="1" step=".01" value={price} onChange={event=>changeCommerce('price',event.target.value)}/></label><label>可售库存<input type="number" min="0" step="1" value={stock} onChange={event=>changeCommerce('stock',event.target.value)}/></label><label>目标面宽下限<input type="number" min="50" value={fitMin} onChange={event=>changeCommerce('fitMin',event.target.value)}/></label><label>目标面宽上限<input type="number" min="50" value={fitMax} onChange={event=>changeCommerce('fitMax',event.target.value)}/></label></div>
    <label className="checkbox"><input type="checkbox" checked={Boolean(newTag)} onChange={event=>changeCommerce('isNew',event.target.checked)}/>显示新品标签</label>
    <label className="checkbox"><input type="checkbox" checked={Boolean(catalogOpen)} onChange={event=>changeCommerce('catalogOpen',event.target.checked)}/>向下级开放选品</label>
    <button className="button light full" disabled={pending || !storeLoaded} onClick={()=>performSync(false)}><PackageCheck size={16}/>{pending?'正在处理…':'保存到门店'}</button>
    {project.storeSync?.storeId===storeId&&<p className="panel-note">已同步门店 SKU 草稿。<a href={'/workbench?sku='+encodeURIComponent(project.storeSync.skuId)+'#stores'} onClick={event=>{if(onOpenStore){event.preventDefault();onOpenStore(project.storeSync.skuId);}}}>查看门店 SKU</a></p>}
    <div className="section-title">版本检查</div>
    <p className="panel-note">{project.model || project.parameters?'眼镜模型已准备。':'请先导入或生成眼镜模型。'} 已保存 {Object.keys(project.renders || {}).length} 张渲染图。</p>
    <p className="panel-note">{readyToVerify?'所需尺寸已核验。':'本版本将显示「展示规格待核验」。'}</p>
    <button className="button button-primary full" disabled={pending || !storeLoaded} onClick={()=>performSync(true)}><QrCode size={16}/>{pending?'正在处理…':'确认版本并发布独立站'}</button>
    {entry&&<p className="panel-note" role="alert">{entry}</p>}
    {project.release&&<div className="release-box">
      {project.release.qrUrl&&<img src={project.release.qrUrl} alt="扫码打开版本"/>}
      <a href={project.release.url} target="_blank" rel="noreferrer"><ExternalLink size={14}/>查看发布页</a>
      {project.release.qrUrl&&<a href={project.release.qrUrl} download={project.sku+'-qr.png'}><ArrowDownToLine size={14}/>二维码 PNG</a>}
      {project.release.zipUrl&&<a href={project.release.zipUrl} download><ArrowDownToLine size={14}/>下载商品 ZIP</a>}
    </div>}
    <p className="muted">保存后可在门店继续维护商品。确认发布后，顾客可查看当前商品版本。</p>
  </fieldset>;
}
