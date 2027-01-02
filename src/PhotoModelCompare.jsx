import {useEffect,useRef,useState} from 'react';
import {RotateCcw,X} from 'lucide-react';

const views = {front:'正面',back:'背面',side:'右侧',left:'左侧',angle:'45°',top:'俯视'};
function topRotation(project) {
  const profiles = project.photoGeometryEvidence?.profiles;
  const record = profiles?.Right?.top || profiles?.Left?.top;
  if (!record?.points?.length) return 0;
  const first = record.points[0], last = record.points.at(-1);
  const x = (last[0]-first[0])*record.imageWidth, y = (last[1]-first[1])*record.imageHeight;
  return Math.abs(x)>Math.abs(y) ? (x>0 ? 90 : 270) : (y>0 ? 180 : 0);
}

export default function PhotoModelCompare({photo, project, viewer, close}) {
  const dialog = useRef(null);
  const [view,setView] = useState('front');
  const frontRotation=project.modelProvenance?.frontRotation || 0;
  const [rotation,setRotation] = useState(frontRotation);
  const [result,setResult] = useState(null);
  const [error,setError] = useState('');
  const tagged = (id, fallback) => project.assets.find(item=>item.id===id && item.kind==='image') ||
    project.assets.find(item=>fallback.includes(item.view) && item.kind==='image' && !item.referenceOnly);
  const sources = project.modelProvenance?.profileSources;
  const directSide = side => sources?.[side]?.side?.projection==='oblique' ? undefined : sources?.[side]?.side?.assetId;
  const analyzedPhoto = view => project.modelProvenance?.views?.find(item=>(item.inferredView || item.view)===view && item.uses?.length)?.assetId;
  const photos = {
    front:photo,
    back:tagged(analyzedPhoto('back'),['back']),
    side:tagged(directSide('Right') || analyzedPhoto('side'),['right','side']),
    left:tagged(directSide('Left'),['left']),
    angle:tagged(analyzedPhoto('angle'),['angle']),
    top:tagged(sources?.Right?.top?.assetId || sources?.Left?.top?.assetId,['top']),
  };
  useEffect(()=>{
    const element = dialog.current;
    element.showModal();
    return ()=>{if (element.open) element.close();};
  },[]);
  useEffect(()=>{
    let canceled = false, url;
    setResult(null);
    setError('');
    Promise.resolve().then(()=>{
      if (!viewer.current) throw new Error('请先打开 3D 模型，再进行对照');
      return viewer.current.capture(view,true,true);
    }).then(blob=>{
      if (canceled) return;
      url = URL.createObjectURL(blob);
      setResult({view,url});
    }).catch(reason=>{if (!canceled) setError(reason.message);});
    return ()=>{canceled=true; if (url) URL.revokeObjectURL(url);};
  },[view,viewer]);

  return <dialog ref={dialog} className="photo-profile-dialog photo-model-compare" aria-label="实拍与模型对照" onCancel={event=>{event.preventDefault();close();}}>
    <header className="photo-profile-dialog-heading"><h2>实拍与模型对照</h2>
      <button className="icon-button" type="button" aria-label="关闭对照" onClick={close}><X size={20}/></button>
    </header>
    <div className="photo-model-compare-controls">
      <div className="small-action-row" role="group" aria-label="对照角度">
        {Object.entries(views).map(([key,label])=>photos[key] && <button type="button" className={'button '+(view===key?'button-primary':'light')} key={key} aria-pressed={view===key} onClick={()=>{setView(key);setRotation(key==='top' ? topRotation(project) : key==='front' ? frontRotation : 0);}}>{label}</button>)}
      </div>
      <button className="button light" type="button" onClick={()=>setRotation(value=>(value+90)%360)}><RotateCcw size={15}/>旋转实拍</button>
    </div>
    <div className="photo-model-compared">
      <figure><figcaption>实拍 · {photos[view]?.name}</figcaption>
        {photos[view] && <div><img src={photos[view].url} alt="同款眼镜实拍" style={{transform:'rotate('+rotation+'deg) scale('+(Math.abs(Math.sin(rotation*Math.PI/180))>.8 ? .71 : 1)+')'}}/></div>}
      </figure>
      <figure><figcaption>3D 正投影 · {views[view]}</figcaption>
        <div>{result?.view===view ? <img src={result.url} alt="同角度 3D 模型"/> : <p role="status">{error || '正在生成对照图…'}</p>}</div>
      </figure>
    </div>
    <p className="photo-model-compare-note">先检查轮廓、镜腿走向与部件位置。照片和正投影各自适应画面，毫米偏差以同平面标尺或实物测点为准。</p>
  </dialog>;
}
