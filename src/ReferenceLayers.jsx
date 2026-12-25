import React,{useEffect,useId,useState} from 'react';
import {ArrowDown,ArrowUp,Eye,EyeOff,Layers2,LocateFixed,Plus,RotateCcw,Trash2} from 'lucide-react';
import {makeId} from './api.js';
import {emptyLayer,parts,viewLabels} from './project.js';

export const blends = {
  normal:'透明叠放',multiply:'正片叠底',screen:'滤色',overlay:'叠加',difference:'差值',
};
const initial = {layers:[],layout:'stack',pins:[]};

export function referenceFor(project,source) {
  if (!source) return initial;
  const saved = project.references?.[source.id];
  if (saved) return {...initial,...saved};
  const usable = project.overlayId && project.overlayId!==source.id && project.assets.some(a=>a.id===project.overlayId);
  if (usable && source.main) return {
    layers:[{...emptyLayer,...project.layer,id:'original-pair',assetId:project.overlayId,blend:'normal',behind:!!project.overlayBehind}],
    layout:project.overlaySide?'side':'stack', pins:project.pins || [],
  };
  return initial;
}

export function editReference(project,source,edit) {
  return {references:{...project.references,[source.id]:edit(referenceFor(project,source))}};
}

export async function pdfPage(url, page) {
  const [{getDocument,GlobalWorkerOptions}, {default:worker}] = await Promise.all([
    import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  GlobalWorkerOptions.workerSrc = worker;
  const loading = getDocument({url,withCredentials:true});
  try {
    const pdf = await loading.promise;
    const pageNo = Math.min(pdf.numPages,Math.max(1,+page||1));
    const sheet = await pdf.getPage(pageNo);
    const viewport = sheet.getViewport({scale:1.45});
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await sheet.render({canvas,viewport,canvasContext:canvas.getContext('2d')}).promise;
    return {url:canvas.toDataURL('image/png'),pages:pdf.numPages};
  } finally { await loading.destroy(); }
}

export function ReferenceImage({asset,style,className}) {
  const [pdf,setPdf] = useState(null);
  useEffect(()=>{
    if (asset.kind!=='pdf') return;
    let active = true;
    setPdf(null);
    pdfPage(asset.url,asset.page).then(result=>{if(active)setPdf(result.url);})
      .catch(()=>{if(active)setPdf('error');});
    return ()=>{active=false;};
  },[asset.kind,asset.url,asset.page]);
  if (asset.kind==='pdf' && (!pdf || pdf==='error')) {
    return <span className="reference-loading" style={style}>{pdf==='error'?'PDF 图层无法打开':'正在打开 PDF 图层…'}</span>;
  }
  return <img className={className} style={style} src={asset.kind==='pdf' ? pdf : asset.url} alt={asset.name} draggable={false}/>;
}

function labelAsset(asset) {
  return [viewLabels[asset.view],parts[asset.part],asset.name].filter(Boolean).join(' · ');
}

export function ReferenceLayers({project,source,update,shown,setShown,pinned,setPinned,showPhoto}) {
  const [newSource,setNewSource] = useState('');
  const [selected,setSelected] = useState('');
  const sectionId = useId();
  const reference = referenceFor(project,source);
  const {layers,layout,pins} = reference;
  const selectedLayer = layers.find(layer=>layer.id===selected) || layers.at(-1);
  const candidates = project.assets.filter(a=>a.id!==source.id && ['image','pdf'].includes(a.kind) && !layers.some(layer=>layer.assetId===a.id));
  const edit = fn => update(p=>editReference(p,source,fn));
  const updateLayers = fn => edit(before=>({...before,layers:fn(before.layers)}));
  const patchLayer = change => updateLayers(items=>items.map(item=>item.id===selectedLayer?.id?{...item,...change}:item));
  const assetById = id => project.assets.find(a=>a.id===id);
  const add = () => {
    const asset = candidates.find(a=>a.id===newSource);
    if (!asset) return;
    const item = {...emptyLayer,id:makeId(),assetId:asset.id,blend:'normal'};
    const different = !['cad','detail'].includes(asset.view) && !['cad','detail'].includes(source.view) && asset.view!==source.view;
    edit(before=>({...before,layers:[...before.layers,item],layout:before.layers.length===0 && different?'side':before.layout}));
    setSelected(item.id);
    setNewSource('');
    setShown(true);
    showPhoto();
  };
  const move = (index,delta) => updateLayers(items=>{
    const position = index+delta;
    if (position<0 || position>=items.length) return items;
    const next=[...items];
    [next[index],next[position]]=[next[position],next[index]];
    return next;
  });
  const range = (key,title,min,max,step=1) => <label className="slider" key={key}><span>{title}<output>{selectedLayer[key]}</output></span>
    <input aria-label={title} type="range" min={min} max={max} step={step} value={selectedLayer[key]} onChange={event=>patchLayer({[key]:+event.target.value})}/></label>;
  return <details className="workspace-details reference-panel">
    <summary>素材叠放与对齐 <small>{layers.length ? layers.length+' 层' : ''}</small></summary>
    <p className="muted">基础素材为当前画布。可加入全图、局部照片和图纸。</p>
    <div className="reference-add">
      <label htmlFor={sectionId}>添加参考图层<select id={sectionId} value={newSource} onChange={event=>setNewSource(event.target.value)}>
        <option value="">选择照片或图纸</option>{candidates.map(a=><option key={a.id} value={a.id}>{labelAsset(a)}</option>)}
      </select></label>
      <button className="button light" disabled={!newSource} onClick={add} aria-label="添加图层"><Plus size={16}/></button>
    </div>
    {layers.length>0 && <>
      <div className="small-action-row wrap">
        <button className="button light" aria-pressed={shown} onClick={()=>{setShown(!shown);showPhoto();}}><Layers2 size={15}/>{shown?'隐藏对照':'显示对照'}</button>
        <button className="button light" aria-pressed={pinned} onClick={()=>{setPinned(!pinned);setShown(true);showPhoto();}}><LocateFixed size={15}/>{pinned?'结束标点':'标点'}</button>
      </div>
      <label>对照布局<select value={layout} onChange={event=>{edit(before=>({...before,layout:event.target.value}));setShown(true);}}>
        <option value="stack">多图叠放</option><option value="side">分图对照</option>
      </select></label>
      <ol className="reference-list" aria-label="参考图层">
        {layers.map((layer,index)=>{
          const asset=assetById(layer.assetId);
          const name=asset ? labelAsset(asset) : '素材已移出';
          return <li key={layer.id} className={selectedLayer?.id===layer.id?'active':''}>
            <button className="reference-name" title={name} onClick={()=>setSelected(layer.id)}>{name}</button>
            <button className="icon-button" title={layer.hidden?'显示图层':'隐藏图层'} aria-label={(layer.hidden?'显示图层 ':'隐藏图层 ')+name} onClick={()=>updateLayers(items=>items.map(item=>item.id===layer.id?{...item,hidden:!item.hidden}:item))}>{layer.hidden?<EyeOff size={14}/>:<Eye size={14}/>}</button>
          </li>;
        })}
      </ol>
      {selectedLayer && <details className="workspace-details layer-settings" open>
        <summary>所选图层设置</summary>
        {layout==='stack' && <>
          <label>混合方式<select value={selectedLayer.blend} onChange={event=>patchLayer({blend:event.target.value})}>{Object.entries(blends).map(([k,value])=><option key={k} value={k}>{value}</option>)}</select></label>
          {range('alpha','透明度',0,1,.01)}
          <details className="workspace-details"><summary>对位与旋转</summary>{range('x','水平平移',-300,300)}{range('y','垂直平移',-300,300)}{range('scale','等比缩放',.3,3,.02)}{range('rotation','旋转',-180,180)}</details>
          <label className="checkbox"><input type="checkbox" checked={!!selectedLayer.behind} onChange={event=>patchLayer({behind:event.target.checked})}/>放到基础图下方</label>
        </>}
        <div className="small-action-row">
          <button className="icon-button border" title="下移图层" aria-label="下移图层" onClick={()=>move(layers.indexOf(selectedLayer),-1)} disabled={layers.indexOf(selectedLayer)===0}><ArrowDown size={15}/></button>
          <button className="icon-button border" title="上移图层" aria-label="上移图层" onClick={()=>move(layers.indexOf(selectedLayer),1)} disabled={layers.at(-1)===selectedLayer}><ArrowUp size={15}/></button>
          <button className="icon-button border" title="重置所选图层" aria-label="重置所选图层" onClick={()=>patchLayer({...emptyLayer,blend:'normal',behind:false})}><RotateCcw size={15}/></button>
          <button className="icon-button border" title="移除所选图层" aria-label="移除所选图层" onClick={()=>updateLayers(items=>items.filter(item=>item.id!==selectedLayer.id))}><Trash2 size={15}/></button>
          {pins.length>0 && <button className="button light" onClick={()=>edit(before=>({...before,pins:[]}))}>清除标点</button>}
        </div>
      </details>}
    </>}
  </details>;
}
