import { useEffect, useRef, useState } from 'react';
import { Box, Camera, Check, CircleAlert } from 'lucide-react';
import { viewLabels } from './project.js';
import { multiviewPhotoSources, photoModelInputChanged, photoModelIsOutdated, photoModelSources } from './photo-model.js';
import { photoViewForAnalysis } from './photo-views.js';
import './multi-view-build.css';

const views = [
  { key: 'front', label: '正面', matches: ['front'] },
  { key: 'back', label: '背面', matches: ['back'] },
  { key: 'side', label: '侧面', matches: ['side', 'left', 'right'] },
  { key: 'angle', label: '45°', matches: ['angle'] },
  { key: 'top', label: '俯视', matches: ['top'] },
];
const assignable = ['unassigned','front','back','left','right','side','angle','top','folded','detail'];
const usages = { geometry:'几何', outline:'轮廓', scale:'比例', material:'色材', appearance:'外观', check:'核对', rejected:'未采用' };

function modelSourceKey(project) {
  return JSON.stringify([
    project.id,project.nominal,project.photoGeometryEvidence,
    photoModelSources(project).map(({id,name,url,originalUrl,view,part,viewConfirmed,main,modelInputAt})=>
      [id,name,url,originalUrl,view,part,viewConfirmed,main,modelInputAt]),
  ]);
}

export default function MultiViewBuild({ project, update, onModel, onUpload, autoBuild, onAutoBuild, hasModel, busy }) {
  const originals = photoModelSources(project).filter(photo=>!photo.part && !photo.derivedFrom && !photo.id.startsWith('retouch-'));
  const photos = multiviewPhotoSources(project);
  const [phase,setPhase] = useState(null);
  const [error,setError] = useState('');
  const request = useRef(null);
  const signature = modelSourceKey(project);
  const sourceKey = useRef(signature);
  sourceKey.current = signature;

  useEffect(()=>()=>{
    request.current?.abort();
  },[]);

  function cancel() {
    request.current?.abort();
    request.current = null;
    setPhase(null);
  }

  async function generate() {
    if (request.current || busy || !photos.length) return;
    const controller = new AbortController();
    request.current = controller;
    setPhase('正在读取原图');
    setError('');
    try {
      const {buildMultiviewPreview} = await import('./multiview-model.js');
      if (controller.signal.aborted) return;
      const result = await buildMultiviewPreview(project,{
        signal:controller.signal,
        onProgress:value=>{
          if (controller.signal.aborted) return;
          if (value?.name) setPhase(`正在分析 ${value.done+1} / ${value.total} · ${value.name}`);
          else setPhase('正在合成镜框和镜腿');
        },
      });
      if (controller.signal.aborted) return;
      if (sourceKey.current!==signature) throw new Error('照片或角度已更新，请重新生成。');
      onModel(result);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.message || '本次未生成模型，可用清晰正面照重新生成。');
    } finally {
      if (request.current===controller) {
        request.current=null;
        setPhase(null);
      }
    }
  }
  useEffect(()=>{
    if (!autoBuild) return;
    onAutoBuild();
    generate();
  },[autoBuild]);

  const used = project.modelProvenance?.views || [];
  const drift = photoModelIsOutdated(project);
  const details = project.modelProvenance?.quality?.detailApproximation;
  const automatic = new Map(drift ? [] : used.filter(item=>item.inferredView && item.uses?.length)
    .map(item=>[item.assetId,item.inferredView]));
  const viewFor = photo => automatic.get(photo.id) || photoViewForAnalysis(photo);
  const unassigned = photos.filter(photo=>!viewFor(photo) || ['detail','other','unassigned'].includes(viewFor(photo))).length;
  const current = Boolean(project.parameters && used.length);
  const missing = views.filter(view=>!photos.some(photo=>view.matches.includes(viewFor(photo))));
  const assign = (id,view) => {
    setError('');
    update(previous=>({
      assets:previous.assets.map(photo=>photo.id===id ? {...photo,view,viewConfirmed:true} : photo),
      ...photoModelInputChanged(previous),
    }));
  };

  return <section className="multiview-build" aria-labelledby="multiview-title">
    <div className="multiview-heading">
      <span className="multiview-icon"><Box size={18} aria-hidden="true"/></span>
      <div><h3 id="multiview-title">多角度照片建模</h3><p>{photos.length ? `已收到 ${photos.length} 张原图` : '上传同一副眼镜的多角度原图'}</p></div>
    </div>
    {photos.length > 0 && <ul className="multiview-angles" aria-label="照片角度">
      {views.map(view=>{
        const count=photos.filter(photo=>view.matches.includes(viewFor(photo))).length;
        return <li key={view.key} className={count ? 'has-photos' : ''}>
          {count>0 && <Check size={13} aria-hidden="true"/>}<span>{view.label}</span><small>{count || '—'}</small>
        </li>;
      })}
    </ul>}
    {unassigned>0 && <p className="muted">{unassigned} 张待判别角度。自动尝试识别，有需要可在下方更正。</p>}
    {!unassigned && !current && photos.length>0 && missing.length>0 && <p className="muted">补充{missing.map(view=>view.label).join('、')}可核对更多细节。</p>}
    {photos.length>0
      ? <button type="button" className="button button-primary full multiview-generate" disabled={Boolean(phase) || busy} onClick={generate}>
        <Box size={17} aria-hidden="true"/>{phase ? '正在生成 3D…' : hasModel ? '重新生成 3D 模型' : '自动识别并生成 3D'}
      </button>
      : <button type="button" className="button button-primary full multiview-generate" onClick={onUpload}><Camera size={17} aria-hidden="true"/>上传多角度照片</button>}
    {phase && <div className="multiview-feedback"><p role="status">{phase}</p><button type="button" className="button light" onClick={cancel}>取消</button></div>}
    {error && <p className="multiview-error" role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}</p>}
    {current && !phase && <div className="multiview-state" role="status">
      {drift ? <CircleAlert size={16} aria-hidden="true"/> : <Check size={16} aria-hidden="true"/>}
      <p>{drift ? '素材已更新，请重新生成。' : '模型已生成 · 正面来源：'+(project.modelProvenance.sourceName || '当前款式')}</p>
    </div>}
    {current && !drift && project.modelProvenance.quality && <p className="muted">
      {!project.modelProvenance.quality.frontOutline && '镜圈外沿为估算。'}
      {project.modelProvenance.quality.obliqueSides?.length>0 && '已用斜视图补估镜腿尾端下弯。补拍水平侧照可校正弯折。'}
      {!project.modelProvenance.quality.fullProfile && !project.modelProvenance.quality.obliqueSides?.length && '未覆盖的镜腿视角仍为估算。'}
      {details && (details.nose || details.hinges>0) && 
        [details.nose && '鼻托',details.hinges>0 && '铰链接缝'].filter(Boolean).join('、')+'已作外观补充。'}
    </p>}
    {photos.length > 0 && <details className="workspace-details multiview-details">
      <summary>核对照片角度</summary>
      {originals.map(photo=><label className="multiview-photo" key={photo.id}>
        <img src={photo.url} alt="" loading="lazy"/>
        <span>{photo.name}</span>
        <select aria-label={photo.name+'的照片角度'} disabled={Boolean(phase)} value={assignable.includes(photoViewForAnalysis(photo)) ? photoViewForAnalysis(photo) : 'unassigned'}
          onChange={event=>assign(photo.id,event.target.value)}>
          {assignable.map(view=><option value={view} key={view}>
            {view===photoViewForAnalysis(photo) && automatic.has(photo.id) ? '自动 · '+viewLabels[automatic.get(photo.id)] : viewLabels[view] || '未归类'}
          </option>)}
        </select>
      </label>)}
    </details>}
    {used.length>0 && <details className="workspace-details multiview-details">
      <summary>查看各张照片的用途</summary>
      <ul className="multiview-evidence">{used.map((item,index)=><li key={item.assetId || index}>
        <strong>{viewLabels[item.inferredView || item.view] || '待判别'} · {item.name}</strong>
        <span>{item.uses?.length ? item.uses.map(use=>usages[use] || use).join('、') : '未采用'}{item.note && ' · '+item.note}</span>
      </li>)}</ul>
    </details>}
  </section>;
}
