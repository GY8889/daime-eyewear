import React, {useEffect,useRef,useState,lazy,Suspense} from 'react';
import {Aperture, Archive, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, Box, Check, CheckCircle2, ChevronDown, ChevronRight, CircleHelp, CloudUpload, Expand, Focus, Glasses, House, Image, Images, LayoutGrid, ListChecks, Menu, Plus, QrCode, RotateCcw, ScanLine, Sparkles, Store, Upload, X} from 'lucide-react';
import {api, download, uploadFile, makeId} from './api.js';
import {captureProjects,defaultProjects,dimensionFields,exampleDrawings,identifyFile,inspection,parts,timeText,viewLabels} from './project.js';
import {BuildingPanel,CalibrationPanel,ModelMaterialPanel,PhotoPanel,PublishPanel,RenderPanel} from './Panels.jsx';
import {editReference,pdfPage,referenceFor,ReferenceImage,ReferenceLayers} from './ReferenceLayers.jsx';
import {asBlob,enhance} from './photo.js';
import {glassesCleanupMethod,subjectFor} from './subject-photo.js';
import {extractGlassesPhoto} from './glasses-cleanup.js';
import {multiviewPhotoSources,photoModelUsesAsset} from './photo-model.js';
import {inferredPhotoView,photoViewForAnalysis} from './photo-views.js';
import ProjectPicker from './ProjectPicker.jsx';
import BackgroundPicker,{PhotoBackgroundPicker} from './BackgroundPicker.jsx';
import {backgroundPresets,backgroundSelection,backgroundValue,recommendedBackground} from './backgrounds.js';
import {composePhotoBackdrop,validateBackdrop} from './photo-backdrop.js';

const ModelViewer = lazy(() => import('./ModelViewer.jsx'));
const StoreAdmin = lazy(() => import('./StoreAdmin.jsx'));
const stages = [
  {name:'素材', icon:Images, sub:'导入与归类'},
  {name:'修图', icon:Sparkles, sub:'美化与对齐'},
  {name:'校验', icon:ListChecks, sub:'尺寸与检查'},
  {name:'建模', icon:Box, sub:'主体与补件'},
  {name:'渲染', icon:Aperture, sub:'视角与出图'},
  {name:'发布', icon:QrCode, sub:'确认与扫码'},
];
const materialViews = ['front','angle','side','back','top','detail','cad'];
const threeViews = ['front','angle','side','back','top','detail'];
const required = [['front','正面'],['angle','45° 斜视'],['side','侧面']];
const tabs = ['全部','照片','图纸','3D'];
const getKind = a => ['model','external-model'].includes(a.kind) ? '3D' : ['cad','grid'].includes(a.view) || ['pdf','archive'].includes(a.kind) ? '图纸' : '照片';
const inputAccept = '.jpg,.jpeg,.png,.webp,.pdf,.glb,.gltf,.bin,.dwg,.dxf,.cdr,.step,.stp,.fbx,.xls,.docx';
const isOfficeArchive = name => /\.(xls|docx)$/i.test(name);
const fitText = { '素材': '素材编辑', '修图': '修图与对齐', '建模': '建模与补件', '校验': '尺寸与测点', '渲染': '渲染出图', '发布': '确认与发布' };
const photoViewLabels = {unassigned:'待识别',...viewLabels};
const productPhoto = asset => asset?.kind==='image' && !asset.referenceOnly && !['cad','grid'].includes(asset.view) && !asset.id?.startsWith('retouch-');

function stalePhotoModel(project, assetId) {
  if (!photoModelUsesAsset(project.modelProvenance,assetId)) return {};
  const verification = {measured:{},pointNotes:{},renders:{},renderSnapshots:{}};
  return project.modelProvenance.sourceId===assetId
    ? {...verification,parameters:null,model:null,modelProvenance:null,photoModelDraft:null}
    : {...verification,modelProvenance:{...project.modelProvenance,dimensionStatus:'pending',sourceChanged:true}};
}

function Help({close}) {
  return <div className="modal-backdrop" onClick={close}><section className="dialog" role="dialog" aria-modal="true" aria-label="工作台帮助" onClick={e=>e.stopPropagation()}>
    <div className="dialog-heading"><h2>工作台帮助</h2><button className="icon-button" aria-label="关闭" onClick={close}><X size={19}/></button></div>
    <p>批量上传同一款的正面、背面、左右侧、俯视和 45° 照片。主画布可查看原图，或用「智能去背」生成透明背景图。</p>
    <p>在「素材」主画布点击「3D 模型」生成或查看模型，再核对尺寸、渲染商品图并发布。</p>
    <p>本地使用示例门店。店铺公开访问、微信扫码和支付等状态以当前环境为准。</p>
  </section></div>;
}

export default function App() {
  const [top,setTop] = useState(location.hash === '#stores' ? 'store' : 'work');
  const [stage,setStage] = useState(0);
  const [autoBuild,setAutoBuild] = useState(false);
  const [projects,setProjects] = useState([...defaultProjects]);
  const [projectId,setProjectId] = useState('sun');
  const [selected,setSelected] = useState('sun-cover');
  const [filter,setFilter] = useState('全部');
  const [assetMenu,setAssetMenu] = useState(false);
  const [materialsOpen,setMaterialsOpen] = useState(true);
  const [cleanPreview,setCleanPreview] = useState(null);
  const [cleanupPending,setCleanupPending] = useState(false);
  const [photoBackdropPending,setPhotoBackdropPending] = useState(false);
  const cleanupContext = useRef(null);
  const [projectMenu,setProjectMenu] = useState(false);
  const [mode,setMode] = useState('photo');
  const [threeView,setThreeView] = useState('angle');
  const [resetSignal,setReset] = useState(0);
  const [externalRetry,setExternalRetry] = useState(0);
  const [externalOpen,setExternalOpen] = useState(false);
  const [zoom,setZoom] = useState(100);
  const [expanded,setExpanded] = useState(false);
  const [align,setAlign] = useState(false);
  const [portrait,setPortrait] = useState(null);
  const [pinMode,setPinMode] = useState(false);
  const [traceMode,setTraceMode] = useState(false);
  const [tracePoints,setTracePoints] = useState([]);
  const [measure,setMeasure] = useState(null);
  const [measurementPoints,setMeasurementPoints] = useState([]);
  const [ready,setReady] = useState(null);
  const [actor,setActor] = useState(null);
  const [storeId,setStoreId] = useState('main');
  const [draftState,setDraftState] = useState(false);
  const [workbenchAccess,setWorkbenchAccess] = useState('checking');
  const [accessAttempt,setAccessAttempt] = useState(0);
  const returnToWorkbench = useRef(false);
  const [saved,setSaved] = useState('');
  const [saveStatus,setSaveStatus] = useState('');
  const [busy,setBusy] = useState(false);
  const [leavingHome,setLeavingHome] = useState(false);
  const [changingTab,setChangingTab] = useState(false);
  const [toast,setToast] = useState('');
  const [help,setHelp] = useState(false);
  const [pdf,setPdf] = useState(null);
  const [pdfError,setPdfError] = useState('');
  const [pdfRetry,setPdfRetry] = useState(0);
  const [stepAvailable,setStepAvailable] = useState(false);
  const [newName,setNewName] = useState('');
  const [showNew,setShowNew] = useState(false);
  const [compare,setCompare] = useState(55);
  const [showCompare,setShowCompare] = useState(false);
  const [showProcessed,setShowProcessed] = useState(false);
  const [photoPreview,setPhotoPreview] = useState(null);
  const [pan,setPan] = useState({x:0,y:0});
  const drag = useRef(null);
  const traceDrag = useRef(null);
  const [fileDrag,setFileDrag] = useState(false);
  const input = useRef(null);
  const replace = useRef(null);
  const cropInput = useRef(null);
  const viewer = useRef(null);
  const restore = useRef(false);
  const autoSaveTimer = useRef(null);
  const pendingSave = useRef(Promise.resolve());

  useEffect(() => {
    const syncTab = () => setTop(location.hash === '#stores' ? 'store' : 'work');
    addEventListener('hashchange',syncTab);
    return () => removeEventListener('hashchange',syncTab);
  },[]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''),4800);
    return () => clearTimeout(timer);
  },[toast]);
  useEffect(() => {
    if (top !== 'work') return;
    let stop = false;
    async function initialize() {
      try {
        const { actor: current } = await api('/manage/context');
        if (stop) return;
        if (!current || !['admin','staff'].includes(current.role)) {
          setActor(current);
          setProjects([...defaultProjects]);
          selectProject(defaultProjects[0]);
          setReady(null);
          setSaved('');
          setWorkbenchAccess(current ? 'forbidden' : 'signed-out');
          return;
        }
        const scope = current.storeId;
        const work = await api('/manage/workspace?storeId='+encodeURIComponent(scope));
        if (stop) return;
        const savedProjects = Array.isArray(work.draft?.projects) && work.draft.projects.length ? work.draft.projects : [...defaultProjects];
        const restored = [...savedProjects.map(savedProject => {
          const sample = captureProjects.find(item => item.id === savedProject.id);
          if (!sample) return savedProject;
          const assets = Array.isArray(savedProject.assets) ? savedProject.assets : [];
          return { ...savedProject, externalViewer: savedProject.externalViewer || sample.externalViewer,
            assets: [...assets, ...sample.assets.filter(item => !assets.some(asset => asset.id === item.id))] };
        }), ...captureProjects.filter(sample => !savedProjects.some(item => item.id === sample.id))];
        const active = restored.find(p => p.id === work.draft?.active) || restored[0];
        restore.current = true;
        setActor(current);
        setStoreId(scope);
        setProjects(restored);
        if (actor?.id !== current.id) {
          selectProject(active);
          setReady(null);
        } else {
          setProjectId(active.id);
          setSelected(active.assets.find(a=>a.main)?.id || active.assets[0]?.id || '');
        }
        setSaved(work.savedAt || '');
        setSaveStatus('');
        setWorkbenchAccess('ready');
        setDraftState(true);
        api('/manage/converters').then(value=>{if(!stop)setStepAvailable(value.step===true);}).catch(()=>{});
      } catch(error) {
        if (!stop) {
          setWorkbenchAccess('error');
          setSaveStatus(error.message);
        }
      }
    }
    initialize();
    return () => {
      stop = true;
      setDraftState(false);
      setWorkbenchAccess('checking');
      setStepAvailable(false);
      setShowNew(false);
      setProjectMenu(false);
      setHelp(false);
      setToast('');
    };
  },[top,accessAttempt]);
  useEffect(() => {
    if (!draftState || leavingHome) return;
    if (restore.current) {restore.current=false;return;}
    autoSaveTimer.current = setTimeout(() => saveDraft(false),750);
    return () => clearTimeout(autoSaveTimer.current);
  },[projects,projectId,draftState,storeId,leavingHome]);
  useEffect(() => {
    if (!draftState) return;
    let active = true;
    fetch('/samples/manifest.json').then(r=>r.ok ? r.json() : null).then(manifest=>{
      if (active && manifest) mergeManifest(manifest);
    }).catch(()=>{});
    return ()=>{active=false;};
  },[draftState]);

  const project = projects.find(p=>p.id===projectId) || projects[0];
  const asset = project.assets.find(a=>a.id===selected);
  const cover = project.assets.find(a=>a.main) || project.assets.find(a=>a.kind==='image'&&a.view==='angle');
  const imageList = project.assets.filter(a=>a.kind==='image');
  const displayedImage = asset?.kind === 'image' ? asset : cover;
  const subject = displayedImage ? subjectFor(project,displayedImage) : null;
  const subjectEligible = (!asset || asset.kind==='image') && productPhoto(displayedImage);
  cleanupContext.current = {storeId,projectId,assetId:displayedImage?.id,sourceUrl:displayedImage?.url,originalUrl:displayedImage?.originalUrl || displayedImage?.url,mode,stage};
  const referenceSource = asset?.kind==='archive' ? null : asset?.kind==='pdf' ? asset : displayedImage;
  const photo = stage===1 && referenceSource?.kind==='image' ? project.photoEdits?.[referenceSource.id] : null;
  const shownPhoto = photo && ((photoPreview?.id===referenceSource.id && photoPreview.at===photo.at && photoPreview.url) || photo.preview);
  const reference = referenceFor(project,referenceSource);
  const referenceLayers = align ? reference.layers.map((layer,index)=>({
    ...layer,index, asset:project.assets.find(a=>a.id===layer.assetId),
  })).filter(layer=>layer.asset && !layer.hidden) : [];
  const splitReferences = reference.layout==='side' && referenceLayers.length>0;
  const usePortrait = stage===4 && !!portrait;
  const results = inspection(project);
  const okCount = results.filter(r=>r.ok).length;
  const cleanPhoto = subject?.methodVersion===glassesCleanupMethod ? subject : null;
  const storedBackdrop = project.photoBackgrounds?.[displayedImage?.id];
  const photoBackdrop = storedBackdrop?.sourceUrl===displayedImage?.url && storedBackdrop?.originalUrl===(displayedImage?.originalUrl || displayedImage?.url) ? storedBackdrop : null;
  const photoBackdropImage = photoBackdrop?.choice==='image' ? photoBackdrop.image?.url : null;
  const photoBackdropColor = backgroundPresets.find(item=>item.id===photoBackdrop?.choice)?.color;
  const photoBackdropSelected = stage===0 && Boolean(photoBackdropImage || photoBackdropColor);
  const cleanVisible = Boolean(subjectEligible && cleanPhoto && (photoBackdropSelected || cleanPreview===cleanPhoto.sourceUrl) && !align && !pinMode && !traceMode && !showCompare && !showProcessed);
  const photoBackdropVisible = mode==='photo' && cleanVisible && photoBackdropSelected;
  const activePicture = asset?.kind === 'pdf' ? pdf?.url : cleanVisible ? cleanPhoto.url : displayedImage?.url;
  const missing = required.filter(([key])=>!project.assets.some(a=>a.view===key || (key==='side'&&['left','right'].includes(a.view))));
  const sceneParams = project.modelKind==='photo' ? project.parameters : null;
  const recommendation = recommendedBackground(project,ready?.frameColors);
  const sceneBackground = backgroundValue(project,recommendation);
  const backgroundPicker = {selection:backgroundSelection(project),background:sceneBackground,recommendation,onChange:changeBackground};
  const hasLocalModel = !!(project.model || sceneParams);
  const externalViewer = !hasLocalModel ? project.externalViewer : null;
  const hasModel = hasLocalModel || !!externalViewer;
  const canBuildPhotos = !hasModel && multiviewPhotoSources(project).length>0;
  const subjectBounds = subject?.bounds;
  const subjectFrame = Array.isArray(subjectBounds) && subjectBounds.length===4 && subjectBounds.every(Number.isFinite) && subjectBounds[2]>0 && subjectBounds[3]>0 && subject.imageWidth>0 && subject.imageHeight>0
    ? [subjectBounds[0]*subject.imageWidth,subjectBounds[1]*subject.imageHeight,subjectBounds[2]*subject.imageWidth,subjectBounds[3]*subject.imageHeight] : null;

  useEffect(()=>{
    if (!photo?.params || shownPhoto) return;
    let current = true;
    enhance(referenceSource.url,photo.params,1350).then(canvas=>{
      if (current) setPhotoPreview({id:referenceSource.id,at:photo.at,url:canvas.toDataURL('image/webp',.84)});
    }).catch(error=>{if(current)setToast(error.message);});
    return ()=>{current=false;};
  },[referenceSource?.id,referenceSource?.url,photo,shownPhoto]);

  useEffect(()=>{
    setPdf(null);
    setPdfError('');
    if (!asset || asset.kind!=='pdf') return;
    let live = true;
    pdfPage(asset.url,asset.page || 1).then(data=>{if(live)setPdf(data);}).catch(error=>{if(live){setPdfError(error.message);setToast('PDF 预览失败：'+error.message);}});
    return ()=>{live=false;};
  },[asset?.id,asset?.page,asset?.url,pdfRetry]);

  function mergeManifest(manifest) {
    const entries = manifest.models || {};
    setProjects(current => current.map(p => {
      if (p.sampleReady || (p.id!=='black' && p.model!=='/samples/'+p.id+'.glb')) return p;
      const found = entries[p.id];
      if (!found) return p;
      if (p.id==='black') {
        const outline = found.alignment?.front?.lensRightOuter || [];
        const xs = outline.map(([x])=>x), ys = outline.map(([,y])=>y);
        const contour = outline.length ? outline.map(([x,y])=>[
          (x-Math.min(...xs))/(Math.max(...xs)-Math.min(...xs)),
          1-(y-Math.min(...ys))/(Math.max(...ys)-Math.min(...ys)),
        ]) : undefined;
        return {...p,sampleReady:true,referenceContour:contour,referenceAlignment:found.alignment,drawingSource:p.drawingSource||found.sourceAttachment};
      }
      const annotate = found.files?.annotated && !p.assets.some(a=>a.id===p.id+'-annotated') ?
        [{id:p.id+'-annotated',name:'产品标注图.jpg',url:found.files.annotated,view:'cad',kind:'image'}] : [];
      const measured = {...found.measurements,width:found.measurements?.frame,...p.measured};
      const pointNotes = Object.fromEntries(dimensionFields.filter(([k])=>measured[k]!=null).map(([k])=>[k,found.measurementStatus?.[k==='width'?'frame':k] || '归档测点']));
      return {...p,sampleReady:true,assets:[...p.assets,...annotate],unit:p.unit || (found.scaleConfirmed?'mm':''),
        modelPreview:found.files.mobileGlb || null,
        modelMap:p.modelMap || {scaleMmPerUnit:found.millimetresPerUnit,rotationDegrees:[-(found.removeRootEulerXDeg || 0),0,0],meshNodes:found.meshNodes,confirmedUnit:found.scaleConfirmed?'mm':null,tryOnOverlay:found.files.tryon},
        nominal:{...p.nominal,...found.specificationMm},measured,pointNotes:{...pointNotes,...p.pointNotes},
        conflicts:{...(p.id==='sun'?{dbl:true}:{}),...p.conflicts},
        drawingSource:p.drawingSource || found.origin?.annotated};
    }));
  }

  async function tab(next) {
    if (changingTab || busy) return;
    if (top==='work' && next==='store' && draftState && workbenchAccess==='ready') {
      setChangingTab(true);
      const success = await saveDraft(false);
      setChangingTab(false);
      if (!success) return setToast('草稿保存失败，请重试后打开门店');
    }
    location.hash = next === 'store' ? 'stores' : 'workbench';
    setTop(next);
  }
  function update(patch) {
    const id = project.id;
    setProjects(items=>items.map(p=>p.id===id ? {...p,...(typeof patch==='function' ? patch(p) : patch)} : p));
  }
  function changeBackground(backgroundPreset, background) {
    update(p=>({backgroundPreset,background,renderSettings:{...p.renderSettings,transparent:background==='transparent'}}));
  }
  function selectProject(p) {
    setProjectId(p.id);
    setReady(null);
    setExternalOpen(false);
    setSelected(p.assets.find(a=>a.main)?.id || p.assets[0]?.id || '');
    setFilter('全部');
    setAssetMenu(false);
    setStage(0);
    setAutoBuild(false);
    setMaterialsOpen(true);
    setCleanPreview(null);
    setPortrait(null);
    setMode(p.externalViewer && !p.model && !p.parameters ? '3d' : 'photo');
    setProjectMenu(false);
    setAlign(false);
    setPinMode(false);
    setTraceMode(false);
    setMeasure(null);
    setZoom(100);
    setPan({x:0,y:0});
  }
  function addProject(event) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    const id = makeId();
    const p = {id,name,sku:'DM-'+id.slice(0,6).toUpperCase(),category:'板材',color:'',assets:[],modelKind:'photo',status:'draft',background:'#e8ecdf',nominal:{}};
    setProjects(items=>[...items,p]);
    selectProject(p);
    setNewName('');
    setShowNew(false);
  }
  function addExample(example) {
    if (!projects.some(p=>p.id===example.id)) setProjects(items=>[...items,example]);
    selectProject(projects.find(p=>p.id===example.id)||example);
    setStage(2);
    setMaterialsOpen(false);
  }
  function openStep(next) {
    setStage(next);
    setAutoBuild(false);
    setMaterialsOpen(next===0);
    setCleanPreview(null);
    setShowProcessed(false);
    setAlign(false);
    setTraceMode(false);
    setMeasure(null);
    setPinMode(false);
    setShowCompare(false);
    if (next===4) setPortrait(null);
    if (next===0 || next===1) setMode('photo');
    else if (project.model || project.parameters || project.externalViewer) setMode('3d');
    else setMode('photo');
  }
  function openModelView() {
    if (hasModel) {
      setMode('3d');
    } else if (canBuildPhotos) {
      if (stage!==0) openStep(0);
      setMode('3d');
      setAutoBuild(true);
    }
  }
  function showMultiview(result) {
    setSelected(result.modelProvenance.sourceId);
    setReady(null);
    setTraceMode(false);
    setTracePoints([]);
    update(p=>({...result,assets:p.assets.map(asset=>{
      const labeledView=photoViewForAnalysis(asset);
      if (asset.view!=='angle' || labeledView==='angle') return asset;
      const evidence=result.modelProvenance.views.find(view=>view.assetId===asset.id);
      return {...asset,view:evidence?.inferredView || labeledView};
    }),modelKind:'photo',model:null,modelMap:null,modelPreview:null,unit:'mm',
      measured:{},pointNotes:{},renders:{},renderSnapshots:{},replacement:null,replacementUndo:null}));
    setMode('3d');
    setThreeView('angle');
    setToast('多角度模型已生成');
  }
  function selectAsset(a) {
    setSelected(a.id);
    setZoom(100);
    setPan({x:0,y:0});
    setPinMode(false);
    setShowCompare(false);
    setCleanPreview(null);
    setShowProcessed(false);
    if (a.kind==='external-model') {
      setMode('3d');
    } else if (a.kind==='model' && a.part) {
      setMode('3d');
      setToast('局部模型可在「建模 → 节点与配件」预览和更换');
    } else if (a.kind==='model') {
      if (project.model!==a.url) update({model:a.url,modelKind:'import',parameters:null,modelProvenance:null,measured:{},pointNotes:{},modelMap:null,modelPreview:null,unit:'',renders:{},renderSnapshots:{}});
      setMode('3d');
    } else setMode('photo');
  }
  function patchAsset(patch) {
    update(p=>{
      const current = p.assets.find(item=>item.id===selected);
      const changesEvidence = current && (('view' in patch && patch.view!==current.view) || ('part' in patch && patch.part!==current.part));
      const affected = changesEvidence && photoModelUsesAsset(p.modelProvenance,selected);
      return {assets:p.assets.map(a=>a.id===selected ? {...a,...patch} : a),...(affected ? {
        modelProvenance:{...p.modelProvenance,sourceChanged:true,dimensionStatus:'pending'},
        measured:{},pointNotes:{},renders:{},renderSnapshots:{},
      } : {})};
    });
  }
  function saveDraft(show=true) {
    if (!actor) {
      if (show) setToast('请先在多级门店登录后保存草稿');
      return Promise.resolve(false);
    }
    const payload = {storeId,draft:{projects,active:projectId}};
    const request = pendingSave.current.then(async () => {
      setSaveStatus('保存中…');
      try {
        const data = await api('/manage/workspace','PUT',payload);
        setSaved(data.savedAt || new Date().toISOString());
        setSaveStatus('');
        if (show) setToast('草稿已保存');
        return true;
      } catch(error) {
        setSaveStatus(error.message);
        if (show) setToast(error.message);
        return false;
      }
    });
    pendingSave.current = request;
    return request;
  }
  async function returnHome() {
    if (leavingHome || busy) return;
    setLeavingHome(true);
    clearTimeout(autoSaveTimer.current);
    if (top==='work' && draftState && workbenchAccess==='ready') {
      const success = await saveDraft(false);
      if (!success) {
        setLeavingHome(false);
        setToast('草稿保存失败，请重试后返回首页');
        return;
      }
    }
    location.assign('/');
  }
  async function openStoreSku(skuId) {
    if(changingTab || busy) return;
    setChangingTab(true);
    const success=await saveDraft(false);
    if(!success) {setChangingTab(false);return setToast('草稿保存失败，请重试后查看门店 SKU');}
    location.assign('/workbench?sku='+encodeURIComponent(skuId)+'#stores');
  }
  async function importFiles(items,replacementId=null) {
    if (!items.length || busy) return;
    setBusy(true);
    const errors = [];
    const added = [];
    const batch = [...items];
    try {
      for (const raw of batch) {
        const type = identifyFile(raw);
        if (type.ext==='bin' && batch.some(file=>identifyFile(file).ext==='gltf')) continue;
        if (type.kind==='unsupported') { errors.push(raw.name+' 暂不支持'); continue; }
        try {
          if (raw.size > 80*1024*1024) throw new Error('文件超过 80 MB');
          const file = type.ext === 'gltf' ? await (await import('./geometry.js')).bundleGltf(raw,batch) : raw;
          const upload = await uploadFile(file);
          const old = replacementId && project.assets.find(a=>a.id===replacementId);
          const inferred = inferredPhotoView(file.name);
          const view = type.kind==='model' ? 'model' : type.kind==='archive' ? 'source' : type.kind==='pdf' ? 'cad' : inferred;
          const retainedView = old?.kind===type.kind ? photoViewForAnalysis(old) : undefined;
          const next = {id:makeId(),name:upload.name || file.name,url:upload.url,size:upload.size || file.size,kind:type.kind,view:retainedView || view,viewConfirmed:old?.viewConfirmed,part:old?.part || '',color:old?.color || project.color,main:!!old?.main,prior:old?.url || null};
          if (type.kind==='image') next.originalUrl = upload.url;
          if(type.ext==='gltf') { next.bundled = true; next.prior = (await uploadFile(raw)).url; }
          added.push(next);
        } catch (error) { errors.push(raw.name+' '+error.message); }
        if (replacementId) break;
      }
      if (added.length) {
        const hasMain = project.assets.some(a=>a.main);
        const firstImage = added.find(a=>productPhoto(a) && a.view==='front') || added.find(productPhoto);
        if (!hasMain && firstImage) firstImage.main = true;
        update(p=>{
          const assets = replacementId ? p.assets.map(a=>a.id===replacementId ? {...added[0],id:replacementId} : a) : [...p.assets,...added];
          const edits = {...p.photoEdits};
          if (replacementId) delete edits[replacementId];
          const subjects={...p.subjects};
          if(replacementId) delete subjects[replacementId];
          const staleModel=stalePhotoModel(p,replacementId);
          const model = added.find(a=>a.kind==='model');
          return model ? {assets,subjects,photoEdits:edits,model:model.url,modelKind:'import',parameters:null,modelProvenance:null,measured:{},pointNotes:{},modelMap:null,modelPreview:null,unit:'',renders:{},renderSnapshots:{}} : {assets,subjects,photoEdits:edits,...staleModel};
        });
        const initial = firstImage || added[0];
        setSelected(replacementId || initial.id);
        setReady(null);
        setMode(initial.kind==='model' ? '3d' : 'photo');
        setCleanPreview(null);
        setShowProcessed(false);
        setShowCompare(false);
        setAlign(false);
        setPinMode(false);
        setTraceMode(false);
        setZoom(100);
        setPan({x:0,y:0});
        setFilter('全部');
      }
      setToast(errors.length ? errors.join(' · ') : (added.length+' 个原始文件已保存'));
    } finally {setBusy(false);}
  }
  async function convertStep() {
    if (busy || !asset || !/\.st(?:e)?p$/i.test(asset.name)) return;
    setBusy(true);
    try {
      const output = await api('/manage/step-preview','POST',{storeId,assetId:asset.url.split('/').pop()});
      const preview = {...output,id:makeId(),kind:'model',view:'model',prior:asset.url,sourceUnit:'m'};
      update(p=>({assets:[...p.assets,preview],model:output.url,modelKind:'import',parameters:null,measured:{},pointNotes:{},unit:'m',
        modelMap:{scaleMmPerUnit:1000,confirmedUnit:'m'},modelPreview:null}));
      setSelected(preview.id);
      setMode('3d');
      setToast('STEP 已转换为独立 GLB 预览，工程源文件已保留。');
    } catch(error) {setToast(error.message);}
    finally {setBusy(false);}
  }
  function setMain() {
    update(p=>({assets:p.assets.map(a=>({...a,main:a.id===selected}))}));
    setToast('已设为主图');
  }
  function shiftAsset(dir) {
    const assets = [...project.assets];
    const i = assets.findIndex(a=>a.id===selected);
    if (i+dir < 0 || i+dir >= assets.length) return;
    [assets[i],assets[i+dir]]=[assets[i+dir],assets[i]];
    update({assets});
  }
  function moveAsset() {
    const target = projects.find(p=>p.id===cropInput.current?.value);
    if (!asset || !target || target.id===project.id) return;
    setProjects(items=>items.map(p => p.id===target.id ? {...p,assets:[...p.assets,{...asset,main:false}]} : p.id===project.id ? {...p,...stalePhotoModel(p,asset.id),assets:p.assets.filter(a=>a.id!==asset.id)} : p));
    setSelected(cover?.id===asset.id ? '' : cover?.id);
    setToast('素材已移动到 '+target.name);
  }
  function moveContourPoint(event) {
    if(traceDrag.current==null) return;
    const rect=event.currentTarget.parentElement.getBoundingClientRect();
    const point=[Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),1-Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height))];
    setTracePoints(points=>points.map((previous,index)=>index===traceDrag.current?point:previous));
  }
  function canvasClick(e) {
    const rect = e.currentTarget.querySelector('.photo-surface')?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
    if (traceMode || pinMode) {
      if (e.clientX<rect.left || e.clientX>rect.right || e.clientY<rect.top || e.clientY>rect.bottom) return;
      const x = Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
      const y = Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height));
      if (traceMode) setTracePoints(points=>[...points,[x,1-y]]);
      else if (referenceSource) update(p=>editReference(p,referenceSource,before=>({...before,pins:[...before.pins,[x,y]]})));
    }
    if (measure && mode === '3d') {
      const point = viewer.current?.pointAt(e.clientX,e.clientY);
      if (!point) {setToast('请在模型表面取点');return;}
      const next = [...measurementPoints,point];
      setMeasurementPoints(next);
      if (next.length<2)return;
      const value = viewer.current.measurePoints(next[0],next[1],measure.axis);
      const factor = (project.modelMap?.scaleMmPerUnit || project.modelMap?.mmPerUnit || project.modelKind==='photo') ? 1 : ({mm:1,cm:10,m:1000}[project.unit] || 1);
      update(p=>({measured:{...p.measured,[measure.key]:+(value*factor).toFixed(2)},pointNotes:{...p.pointNotes,[measure.key]:next.map(q=>q.map(n=>n.toFixed(3)).join(', ')).join(' → ')}}));
      setToast('两点测量已保存');
      setMeasure(null);
    }
  }

  const setPhotoMode = () => {setMode('photo');if(asset?.kind==='model')setSelected(cover?.id || '');};
  function showCleanPhoto(source) {
    setShowProcessed(false);
    setShowCompare(false);
    setAlign(false);
    setPinMode(false);
    setTraceMode(false);
    setCleanPreview(source);
  }

  function restoreOriginalPhoto() {
    if (photoBackdropSelected) {
      update(p=>({photoBackgrounds:{...p.photoBackgrounds,[displayedImage.id]:{...photoBackdrop,choice:'original'}}}));
    }
    showCleanPhoto(null);
  }

  async function cleanEnvironment() {
    if (cleanupPending || busy || !subjectEligible) return;
    const source = displayedImage;
    if (cleanPhoto) {
      showCleanPhoto(source.url);
      return true;
    }
    setCleanupPending(true);
    try {
      const original = source.originalUrl || source.url;
      const result = await extractGlassesPhoto(original,{view:source.view});
      const blob = await asBlob(result.canvas);
      const uploaded = await uploadFile(new File([blob],source.name.replace(/\.[^.]+$/,'')+'-纯净图.png',{type:'image/png'}));
      if (cleanupContext.current.storeId !== storeId) return;
      update(p=>{
        if (!p.assets.some(item=>item.id===source.id && item.url===source.url && (item.originalUrl || item.url)===original)) return {};
        return {subjects:{...p.subjects,[source.id]:{
          sourceUrl:source.url,originalUrl:original,url:uploaded.url,bounds:result.bounds,
          imageWidth:result.imageWidth,imageHeight:result.imageHeight,methodVersion:result.methodVersion,createdAt:new Date().toISOString(),
        }}};
      });
      const current = cleanupContext.current;
      if (current.projectId===projectId && current.assetId===source.id && current.sourceUrl===source.url && current.originalUrl===original && current.mode==='photo' && current.stage===stage) showCleanPhoto(source.url);
      setToast('已生成纯净图，可随时返回原图');
      return true;
    } catch(error) {
      setToast(error.message);
    } finally {
      setCleanupPending(false);
    }
  }

  async function applyPhotoBackdrop(choice,file) {
    if (choice==='original') { restoreOriginalPhoto(); return; }
    if (photoBackdropPending || cleanupPending || busy || !subjectEligible) return;
    const source=displayedImage;
    const originalUrl=source.originalUrl || source.url;
    const samePhoto=()=>{
      const current=cleanupContext.current;
      return current.projectId===projectId && current.storeId===storeId && current.assetId===source.id && current.sourceUrl===source.url && current.originalUrl===originalUrl && current.mode==='photo' && current.stage===0;
    };
    setPhotoBackdropPending(true);
    try {
      if (file) await validateBackdrop(file);
      if (!samePhoto() || !(await cleanEnvironment()) || !samePhoto()) return;
      const image=file ? {url:(await uploadFile(file)).url} : photoBackdrop?.image;
      if (!samePhoto()) return;
      update(p=>({photoBackgrounds:{...p.photoBackgrounds,[source.id]:{choice,sourceUrl:source.url,originalUrl,image}}}));
      setToast('已更换照片背景');
    } catch(error) {
      setToast(error.message);
    } finally {
      setPhotoBackdropPending(false);
    }
  }

  async function downloadPhotoBackdrop() {
    setPhotoBackdropPending(true);
    try {
      const file=await composePhotoBackdrop(cleanPhoto.url,subjectFrame,{color:photoBackdropColor,image:photoBackdropImage});
      download(file,displayedImage.name.replace(/\.[^.]+$/,'')+'-换底.png');
    } catch {
      setToast('合成图未能下载，请重试');
    } finally {
      setPhotoBackdropPending(false);
    }
  }
  const photoSurfaceStyle = {transform:'translate('+pan.x+'px,'+pan.y+'px) scale('+zoom/100+')'};
  const popupTitle = project.name + ' / ' + (asset ? photoViewLabels[asset.view] || asset.view : '主图');
  const internalReference = project.referenceOnly === true;
  const quoteLines = asset?.quoteLines || (asset?.kind==='archive' && /\.xls$/i.test(asset.name) ? project.quoteLines : null);
  const showStagePhoto = displayedImage && (asset?.kind!=='archive');
  const assets = project.assets.filter(a=>filter==='全部'||getKind(a)===filter);

  const canvas = <div className={'work-canvas '+(mode==='3d'&&!usePortrait?'canvas-three':'')+(traceMode||pinMode||measure?' canvas-picking':'')+(referenceLayers.length&&!splitReferences?' canvas-layered':'')} onClick={canvasClick} onPointerDown={e=>{
    if(mode==='photo'&&showCompare&&zoom>100&&!pinMode&&!traceMode){e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX-pan.x,y:e.clientY-pan.y};}
  }} onPointerMove={e=>{if(drag.current)setPan({x:e.clientX-drag.current.x,y:e.clientY-drag.current.y});}} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
    <div className="canvas-corner-label"><span className="green-dot"/>{internalReference?'内部资料':mode==='3d' && project.modelProvenance?.dimensionStatus==='pending'?'眼镜模型 · 比例待确认':usePortrait?'模特试戴预览':mode==='3d'?'3D 场景':align&&referenceLayers.length?(splitReferences?'分图对照':referenceLayers.length+' 层参考素材'):asset?.kind==='pdf'?'PDF 工程图':asset?.kind==='archive' || ['cad','grid'].includes(asset?.view)?'工程参考':traceMode?'按顺序点选镜片开口':photoBackdropVisible?'照片换底':cleanVisible?'纯净图':showProcessed&&shownPhoto?'修图预览':'原图'}</div>
    {mode==='3d' && hasLocalModel && !usePortrait && stage!==4 && <div className="canvas-background-control" onClick={event=>event.stopPropagation()}><BackgroundPicker {...backgroundPicker} compact/></div>}
    {mode==='photo' && stage===0 && subjectEligible && <div className="canvas-background-control" onClick={event=>event.stopPropagation()}><PhotoBackgroundPicker choice={photoBackdrop?.choice || 'original'} image={photoBackdrop?.image} disabled={busy || cleanupPending || photoBackdropPending} onChange={applyPhotoBackdrop} onUpload={file=>applyPhotoBackdrop('image',file)}/></div>}
    {photoBackdropVisible && (photoBackdropImage ? <img className="photo-backdrop-layer" src={photoBackdropImage} alt=""/>
      : <div aria-hidden="true" className={'photo-backdrop-layer'+(photoBackdropColor==='transparent'?' checker-background':'')} style={photoBackdropColor==='transparent'?undefined:{backgroundColor:photoBackdropColor}}/>)}
    {mode==='3d' && externalViewer && <div className="external-model-viewer">{externalOpen?<iframe key={project.id+externalRetry} title={project.name+' 三维模型'} src={externalViewer.embedUrl || externalViewer.url} allow="fullscreen" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerPolicy="no-referrer"/>:<div className="external-model-intro"><img src={cover?.url} alt={project.name}/><strong>{project.name}</strong><p>来自二维码的三维分享，点击打开可旋转查看。</p><a className="button button-primary" href={externalViewer.url} target="_blank" rel="noreferrer">打开原 3D 分享 ↗</a><small>模型编辑与本地渲染需要该款原始 GLB。</small></div>}<div className="external-model-actions"><button className="button light" onClick={()=>{setExternalOpen(true);setExternalRetry(value=>value+1);}}>{externalOpen?'重新加载':'尝试站内预览'}</button><a className="button light" href={externalViewer.url} target="_blank" rel="noreferrer">打开原 3D 页面 ↗</a></div></div>}
    {mode==='3d' && hasLocalModel && <div className={usePortrait?'portrait-model-source':'studio-model-source'}><Suspense fallback={<span className="canvas-empty">正在准备 3D…</span>}><ModelViewer key={project.id} ref={viewer} src={project.model} poster={subject?.url} background={sceneBackground} view={threeView} resetSignal={resetSignal} parameters={sceneParams} appearance={project.appearance} replacement={project.replacement} modelMap={project.modelMap} onReady={setReady} studioPreview={stage===0}/></Suspense></div>}
    {usePortrait ? <img className="studio-portrait" src={portrait} alt="选定模特的试戴渲染"/> : mode==='3d' ? null
      : asset?.kind==='archive' ? <div className="canvas-empty"><Archive size={38}/><strong>{isOfficeArchive(asset.name)?asset.name:'工程原文件已归档'}</strong>
        {Array.isArray(quoteLines) && quoteLines.length>0
          ? <table className="reference-quote"><thead><tr><th scope="col">制作项目</th><th scope="col">报价</th></tr></thead><tbody>{quoteLines.map(([item,rate],index)=><tr key={index}><td>{item}</td><td>{rate}</td></tr>)}</tbody></table>
          : <span>{isOfficeArchive(asset.name)?'下载原件查看完整内容。':stepAvailable&&/\.st(?:e)?p$/i.test(asset.name)?'可生成 STEP 的 GLB 预览。':'补交 PNG、PDF 或 GLB 后可在工作台查看。'}</span>}
        <div className="small-action-row"><a className="button" href={asset.url} download={asset.name}><ArrowDownToLine size={15}/>下载原件</a>{stepAvailable&&/\.st(?:e)?p$/i.test(asset.name)&&<button className="button button-primary" disabled={busy} onClick={e=>{e.stopPropagation();convertStep();}}><Box size={15}/>{busy?'转换中…':'转换预览'}</button>}</div></div>
      : showStagePhoto || asset?.kind==='pdf' ? <div className={'photo-surface '+(asset?.view==='cad'?' drawing-photo':'')} style={photoSurfaceStyle}>
        {cleanVisible && subjectFrame ? <svg className="canvas-base subject-display" viewBox={subjectFrame.join(' ')} role="img" aria-label={popupTitle+'纯净图'}>
          <defs><clipPath id={'subject-'+displayedImage.id}><rect x={subjectFrame[0]} y={subjectFrame[1]} width={subjectFrame[2]} height={subjectFrame[3]}/></clipPath></defs>
          <image href={subject.url} width={subject.imageWidth} height={subject.imageHeight} clipPath={'url(#subject-'+displayedImage.id+')'}/>
        </svg> : activePicture ? <img className="canvas-base" style={{zIndex:reference.layers.length+1}} src={activePicture} alt={popupTitle}/> : pdfError ? <div className="canvas-empty"><strong>PDF 预览暂时无法打开</strong><span role="alert">{pdfError}</span><button className="button" onClick={()=>setPdfRetry(value=>value+1)}>重试 PDF 预览</button><a href={asset?.url} target="_blank" rel="noreferrer">打开 PDF 原件</a></div> : <span>PDF 预览加载中…</span>}
        {shownPhoto && showProcessed && !align && !cleanVisible && <img className="comparison-preview" style={{zIndex:reference.layers.length+2,clipPath:showCompare?'inset(0 0 0 '+compare+'%)':undefined}} src={shownPhoto} alt="修图预览"/>}
        {shownPhoto && showCompare && !align && <span className="comparison-line" style={{zIndex:reference.layers.length+3,left:compare+'%'}}/>}
        {!splitReferences && referenceLayers.map(layer=><ReferenceImage key={layer.id} asset={layer.asset} className="aligned-preview" style={{
          opacity:layer.alpha,mixBlendMode:layer.blend,zIndex:layer.behind?layer.index:reference.layers.length+layer.index+2,
          transform:'translate('+layer.x+'px,'+layer.y+'px) rotate('+layer.rotation+'deg) scale('+layer.scale+')',
        }}/>)}
        {(pinMode || align) && reference.pins.map(([x,y],i)=><span className="point-pin" key={i} style={{left:(x*100)+'%',top:(y*100)+'%',zIndex:reference.layers.length*2+6}}>{i+1}</span>)}
        {traceMode && tracePoints.length>1 && <svg className="trace-contour-lines" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><polygon points={tracePoints.map(([x,y])=>x+','+(1-y)).join(' ')} fill="none" stroke="#397245" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/></svg>}
        {traceMode && tracePoints.map(([x,y],i)=><span className="point-pin trace-marker" key={i} title={'拖动轮廓点 '+(i+1)} style={{left:(x*100)+'%',top:((1-y)*100)+'%'}} onClick={event=>event.stopPropagation()} onPointerDown={event=>{event.preventDefault();event.stopPropagation();traceDrag.current=i;event.currentTarget.setPointerCapture(event.pointerId);}} onPointerMove={moveContourPoint} onPointerUp={()=>{traceDrag.current=null;}} onPointerCancel={()=>{traceDrag.current=null;}}>{tracePoints.length<16 || i%5===0?i+1:''}</span>)}
      </div> : <div className="canvas-empty"><Glasses size={42}/><strong>添加同款商品素材</strong><button className="button" onClick={()=>input.current.click()}><Upload size={15}/>上传文件</button></div>}
    {mode==='3d' && !hasModel && <div className="canvas-empty"><Box size={42}/><strong>模型预览</strong><span>生成完成后可在此旋转查看。</span></div>}
    {measure && <div className="canvas-note">{measure.title} · 请选择第 {measurementPoints.length+1} 个测点</div>}
    {!usePortrait && !externalViewer && (mode==='3d' || asset?.kind!=='archive') && <div className="canvas-tools" onClick={e=>e.stopPropagation()}>
      {mode==='photo' && <><button disabled={zoom<=50} aria-label="缩小" onClick={()=>setZoom(n=>Math.max(50,n-25))}>−</button><button className="zoom-value" onClick={()=>{setZoom(100);setPan({x:0,y:0});}}>{zoom}%</button><button disabled={zoom>=225} aria-label="放大" onClick={()=>setZoom(n=>Math.min(225,n+25))}>+</button></>}
      <button title="复位视角" aria-label="复位视角" onClick={()=>{setZoom(100);setPan({x:0,y:0});setReset(n=>n+1);}}><RotateCcw size={15}/></button>
      <button title="放大查看" aria-label="放大查看" onClick={()=>setExpanded(n=>!n)}>{expanded?<X size={17}/>:<Expand size={16}/>}</button>
      {photoBackdropVisible && <button type="button" title="下载换底 PNG" aria-label="下载换底 PNG" disabled={photoBackdropPending} onClick={downloadPhotoBackdrop}><ArrowDownToLine size={15}/></button>}
    </div>}
  </div>;

  return <div className="app-shell">
    <header className="shell-header">
      <a href="#workbench" className="brand" onClick={()=>tab('work')}><span className="brand-mark"><Glasses size={24} strokeWidth={2.2}/></span><span><strong>戴么眼镜</strong><small>DAIME STUDIO</small></span></a>
      <nav className="main-nav" aria-label="主导航">
        <button className={top==='work'?'active':''} disabled={leavingHome || changingTab || busy} onClick={()=>tab('work')}><Aperture size={18}/>照片建模试戴</button>
        <button className={top==='store'?'active':''} disabled={leavingHome || changingTab || busy} onClick={()=>tab('store')}><Store size={17}/>多级门店</button>
      </nav>
      <div className="shell-actions">
        <button className="button shell-home" aria-label="返回首页" disabled={leavingHome || busy} onClick={returnHome}>
          <House size={16} aria-hidden="true"/>
          <span className="home-label-full">{leavingHome?'正在保存…':'返回首页'}</span>
          <span className="home-label-compact" aria-hidden="true">{leavingHome?'保存中':'首页'}</span>
        </button>
        <button className="help icon-button" title="工作台帮助" aria-label="工作台帮助" onClick={()=>setHelp(true)}><CircleHelp size={21}/></button>
        <button className="shell-user" title="门店与角色" disabled={leavingHome || changingTab || busy} onClick={()=>tab('store')}><span>{actor?.label?.slice(0,1)||'戴'}</span><strong>{actor?.label||'运营工作台'}</strong><ChevronDown size={13}/></button>
      </div>
    </header>
    {top==='store' ? <Suspense fallback={<p className="app-loading">正在打开门店管理…</p>}>
      <StoreAdmin onLogin={current=>{
        if (!returnToWorkbench.current) return;
        returnToWorkbench.current = false;
        if (['admin','staff'].includes(current?.role)) tab('work');
      }}/>
    </Suspense> : workbenchAccess !== 'ready' ? <main className="workspace" inert={leavingHome}>
      <section className="workspace-access">
        <h1>产品工作台</h1>
        {workbenchAccess==='checking' && <p role="status">正在确认门店账号…</p>}
        {workbenchAccess==='signed-out' && <p>使用门店账号登录后，即可录入款式、出图和发布商品。</p>}
        {workbenchAccess==='forbidden' && <p>请切换到有工作台权限的门店账号。</p>}
        {workbenchAccess==='error' && <p role="alert">工作台暂时无法载入。{saveStatus}</p>}
        <div>
          {['signed-out','forbidden'].includes(workbenchAccess) && <button className="button button-primary" onClick={()=>{
            returnToWorkbench.current = true;
            tab('store');
          }}>{workbenchAccess==='signed-out'?'登录门店账号':'切换门店账号'}</button>}
          {workbenchAccess==='error' && <button className="button button-primary" onClick={()=>{
            setWorkbenchAccess('checking');
            setAccessAttempt(n=>n+1);
          }}>重新加载</button>}
          <a className="button" href="/shop/main">进入顾客店铺</a>
        </div>
      </section>
    </main> : <main className="workspace" inert={leavingHome}>
      <div className="work-heading">
        <div><div className="breadcrumbs"><span>产品工作台</span><ChevronRight size={13}/><span>{internalReference?'内部资料':project.sku}</span></div>
          <div className="title-row"><h1>{project.name}</h1>{!internalReference && <span className={'status-pill '+(project.release?'done':'')}>{project.release?<Check size={13}/>:<span/>}{project.release?'已有发布版本':'编辑中'}</span>}</div>
          {!internalReference && <p>{project.color || '待录入颜色'}<span>·</span>{project.category || '待归类'}<span>·</span>款号 {project.sku}</p>}</div>
        <div className="heading-actions">
          <button className="button" aria-haspopup="dialog" disabled={busy || changingTab} onClick={()=>setProjectMenu(true)}><LayoutGrid size={16}/>切换款式</button>
          <button className="button button-primary" disabled={busy || changingTab} onClick={()=>setShowNew(true)}><Plus size={17}/>新建款式</button>
        </div>
      </div>
      {!internalReference && <nav className="step-nav" aria-label="工作台步骤">
        {stages.map(({name,icon:Icon,sub},i)=><button type="button" key={name} className={stage===i?'active':''} aria-current={stage===i?'step':undefined} onClick={()=>openStep(i)}>
          <span className="step-icon"><Icon size={18} strokeWidth={1.8}/></span><span className="step-caption"><strong>{name}</strong><small>{sub}</small></span>{i!==stages.length-1&&<ChevronRight className="step-chevron" size={15}/>}
        </button>)}
      </nav>}
      <div className={'studio-columns'+(!materialsOpen?' materials-hidden':'')}>
        <section className="studio-card materials" id="workbench-materials" hidden={!materialsOpen}>
          <header className="panel-header"><span className="panel-icon"><Images size={18}/></span><div><h2>{internalReference?'资料文件':'素材库'}</h2><p>{project.assets.length} 项素材</p></div>{!internalReference && <button className="icon-button materials-more" title="素材操作" aria-label="素材操作" onClick={()=>setAssetMenu(n=>!n)}><Menu size={18}/></button>}<button className="icon-button" aria-label="收起素材库" title="收起素材库" onClick={()=>setMaterialsOpen(false)}><X size={16}/></button></header>
          {assetMenu && <div className="asset-menu"><button onClick={()=>{setAssetMenu(false);setShowNew(true);}}><Plus size={15}/>新建款式</button><button onClick={()=>{setAssetMenu(false);input.current.click();}}><Upload size={15}/>上传文件</button></div>}
          {!internalReference && <div className="asset-tabs">{tabs.map(t=><button key={t} className={t===filter?'active':''} onClick={()=>setFilter(t)}>{t}</button>)}</div>}
          <div className="asset-list">
            {sceneParams && (filter==='全部' || filter==='3D') && <button type="button" className={'asset-row '+(mode==='3d'?'active':'')} onClick={openModelView}>
              <div className="asset-thumb"><Box size={22}/></div>
              <span className="asset-caption"><strong>生成的 3D 模型</strong><small>当前款式</small></span>
              {mode==='3d' && <Check size={15} className="asset-check"/>}
            </button>}
            {assets.map(a=><button className={'asset-row '+(a.id===selected?'active':'')} key={a.id} onClick={()=>selectAsset(a)}>
              <div className="asset-thumb">{a.kind==='image'?<img src={a.url} alt=""/>:['model','external-model'].includes(a.kind)?<Box size={22}/>:<Archive size={20}/>}</div>
              <span className="asset-caption" title={a.name}><strong>{['model','external-model'].includes(a.kind)?'产品 3D 模型':(internalReference || a.view==='unassigned' || (['source','cad'].includes(a.view) && a.sourceAttachment)?a.name:photoViewLabels[a.view] || a.name)}</strong><small>{a.view==='unassigned'?'待识别视角 · ':''}{a.part?parts[a.part]+' · ':''}{a.name.split('.').pop().toUpperCase()}{a.originKind==='design-render'?' · 设计渲染':''}{a.kind==='archive'?(stepAvailable&&/\.st(?:e)?p$/i.test(a.name)?' · 可转换':' · 原件可下载'):a.kind==='pdf'?' · 可预览':''}</small></span>
              {a.main?<span className="main-asset">主图</span>:a.id===selected?<Check size={15} className="asset-check"/>:null}
            </button>)}
            {!assets.length && !(sceneParams && (filter==='全部' || filter==='3D')) && <p className="muted inbox-empty">这里暂无素材。</p>}
          </div>
          {!internalReference && <div className={'upload-zone '+(fileDrag?'dragging':'')} role="button" tabIndex={0} onClick={()=>input.current.click()} onKeyDown={e=>{if(e.key==='Enter')input.current.click();}} onDragOver={e=>{e.preventDefault();setFileDrag(true);}} onDragLeave={()=>setFileDrag(false)} onDrop={e=>{e.preventDefault();setFileDrag(false);importFiles(e.dataTransfer.files);}}>
            <CloudUpload size={24}/><strong>{busy?'正在导入文件…':'上传或拖放素材'}</strong><small>JPG、PNG、PDF、GLB 等</small>
          </div>}
          <input hidden type="file" multiple ref={input} accept={inputAccept} onChange={e=>{importFiles(e.target.files);e.target.value='';}}/>
          <input hidden type="file" ref={replace} accept={inputAccept} onChange={e=>{importFiles(e.target.files,selected);e.target.value='';}}/>
        </section>

        <section className="studio-card central">
          <header className="panel-header canvas-header"><span className="panel-icon"><Focus size={18}/></span><div><h2>{internalReference?'资料预览':'主画布'}</h2><p>{internalReference?'文件与报价':mode==='3d'?'模型与视角':'商品素材'}</p></div>
            <button className="button light materials-toggle" aria-controls="workbench-materials" aria-expanded={materialsOpen} onClick={()=>setMaterialsOpen(value=>!value)}><Images size={14}/>{materialsOpen?'收起素材':'展开素材'}</button>
            {!usePortrait && !internalReference && <div className="view-toggle">
              <button type="button" className={mode==='photo'?'active':''} aria-pressed={mode==='photo'} onClick={setPhotoMode}><Image size={15}/>照片</button>
              <button type="button" className={mode==='3d'?'active':''} aria-pressed={mode==='3d'} disabled={busy || cleanupPending || (!hasModel && !canBuildPhotos)}
                title={hasModel?'查看 3D 模型':canBuildPhotos?'用已上传照片生成 3D 模型':'上传照片后可生成 3D 模型'}
                onClick={openModelView}><Box size={15}/>3D 模型</button>
            </div>}
          </header>
          {mode==='photo' && subjectEligible && <div className="subject-canvas-actions">
            <button type="button" className="button light" onClick={cleanEnvironment} disabled={cleanupPending || photoBackdropPending || busy} aria-pressed={cleanVisible} title="从原图自动分离眼镜与背景"><Sparkles size={15}/>{cleanupPending?'正在去背…':'智能去背'}</button>
            {(cleanVisible || (shownPhoto && showProcessed)) && <button type="button" className="button light" disabled={photoBackdropPending} onClick={restoreOriginalPhoto}>查看原图</button>}
          </div>}
          {expanded ? <div className="modal-backdrop" onClick={()=>setExpanded(false)}><section className="dialog expanded" onClick={e=>e.stopPropagation()}>{canvas}</section></div> : canvas}
          {showCompare && shownPhoto && !align && <div className="compare-slider"><small>原图</small><input type="range" min="0" max="100" value={compare} onChange={e=>setCompare(+e.target.value)} aria-label="原图与修图对比比例"/><small>处理结果</small></div>}
          {splitReferences && <div className="reference-strip" aria-label="分图对照">
            {referenceLayers.map(layer=><figure key={layer.id}><ReferenceImage asset={layer.asset}/><figcaption>{layer.asset.name}</figcaption></figure>)}
          </div>}
          {!usePortrait && !externalViewer && <div className="canvas-strip">
            {(mode==='3d'?threeViews:materialViews).map(v=>{
              const item = imageList.find(a=>a.view===v || (v==='side' && ['left','right'].includes(a.view)));
              return <button key={v} className={(mode==='3d'?v===threeView:item?.id===displayedImage?.id&&!!item)?'active':''} disabled={mode==='photo'&&!item} onClick={()=>mode==='3d'?setThreeView(v):selectAsset(item)}>
                {item?<img src={item.url} alt=""/>:<span className="strip-fallback">{v==='top'?<ScanLine size={20}/>:<Image size={19}/>}</span>}
                <small>{v==='angle'?'45°':viewLabels[v]}</small>
              </button>;
            })}
            <button className="strip-expand" onClick={()=>setExpanded(true)} title="放大查看" aria-label="放大查看图片"><Expand size={19}/></button>
          </div>}
        </section>

        {internalReference ? <aside className="studio-card inspector">
          <header className="panel-header"><span className="panel-icon"><Archive size={19}/></span><div><h2>资料说明</h2><p>限登录后查看</p></div></header>
          <div className="inspector-body"><p className="panel-note">{quoteLines ? '供估算修图与出图制作费用。完整报价以原表为准。' : '设计作品集可按页查看。各款的模型与图纸可在「切换款式」中打开。'}</p>
            {asset?.kind==='pdf' && <><label>页码<input type="number" min="1" max={pdf?.pages || 1} value={asset.page || 1} onChange={e=>patchAsset({page:+e.target.value})}/></label><a className="button light" href={asset.url} download={asset.name}><ArrowDownToLine size={15}/>下载原件</a></>}
          </div>
        </aside> : <aside className="studio-card inspector">
          <header className="panel-header"><span className="panel-icon">{React.createElement(stages[stage].icon,{size:19})}</span><div><h2>{stage===0 && mode==='3d'?'模型素材':fitText[stages[stage].name]}</h2><p>{stages[stage].sub}</p></div></header>
          <div className="inspector-body">
            {stage===0 && project.sourceSummary && <p className="panel-note">{project.sourceSummary}</p>}
            {stage===0 && mode==='3d' && (externalViewer
              ? <p className="panel-note">{externalViewer.provider} 分享模型。<a href={externalViewer.url} target="_blank" rel="noreferrer">打开原始 3D</a></p>
              : <ModelMaterialPanel key={project.id} project={project} update={update} toast={setToast} viewer={viewer} ready={ready} onModel={showMultiview} onUpload={()=>input.current?.click()} autoBuild={autoBuild} onAutoBuild={()=>setAutoBuild(false)}/>)}
            {stage===0 && mode==='photo' && <>
              {asset ? <>
                <div className="section-title">当前素材</div>
                <div className="asset-file"><Image size={18}/><span>{asset.name}<small>{asset.size?(asset.size/1024).toFixed(0)+' KB':asset.kind==='archive'?'工程归档':'源文件'}{asset.bundled?' · 依赖已合并':''}</small></span></div>
                <div className="form-grid">
                  <label>所属款式<input value={project.name} onChange={e=>update({name:e.target.value})}/></label>
                  <label>颜色<input value={asset.color || project.color} onChange={e=>patchAsset({color:e.target.value})}/></label>
                  <label>视角<select value={asset.view} onChange={e=>patchAsset({view:e.target.value,viewConfirmed:true})}>{Object.entries(photoViewLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
                  <label>归属部件<select value={asset.part||''} onChange={e=>patchAsset({part:e.target.value})}><option value="">整副眼镜</option>{Object.entries(parts).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
                  {asset.kind==='pdf' && <label>页码<input type="number" min="1" max={pdf?.pages || 1} value={asset.page || 1} onChange={e=>patchAsset({page:+e.target.value})}/></label>}
                  {['archive','model','pdf'].includes(asset.kind) && <label>资料版次<input placeholder="例如 A01" value={asset.revision||''} onChange={e=>patchAsset({revision:e.target.value})}/></label>}
                  {asset.kind==='archive' && <label>来源单位<select value={asset.sourceUnit||''} onChange={e=>patchAsset({sourceUnit:e.target.value})}><option value="">待确认</option><option value="mm">毫米</option><option value="cm">厘米</option><option value="m">米</option></select></label>}
                </div>
                <div className="small-action-row"><button className="button light" onClick={()=>replace.current.click()}><RotateCcw size={14}/>替换</button>{asset.kind==='image'&&<button className="button light" onClick={setMain}><Check size={14}/>设主图</button>}<button className="icon-button border" title="前移素材" aria-label="前移素材" onClick={()=>shiftAsset(-1)}><ArrowUp size={14}/></button><button className="icon-button border" title="后移素材" aria-label="后移素材" onClick={()=>shiftAsset(1)}><ArrowDown size={14}/></button></div>
                <details className="workspace-details"><summary>移动或查看原件</summary><div className="scope-move"><select ref={cropInput} aria-label="目标款式"><option value="">选择其他款式</option>{projects.filter(p=>p.id!==project.id && !p.referenceOnly).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><button className="button light" onClick={moveAsset}>移动</button></div><a href={asset.prior || asset.url} target="_blank" rel="noreferrer">打开原始文件</a></details>
              </> : <p className="muted">上传文件后可设置归属款式、颜色和视角。</p>}
              {project.captureProtocol && <details className="workspace-details">
                <summary>单反与 1 mm 网格拍摄</summary>
                <p className="muted">把已用实物尺核验格距的网格贴平在底盘上，与眼镜一起拍入原图。固定机位、焦距、光线和白平衡，补齐正面、斜视、两侧、俯视和局部。</p>
                <p className="panel-note">已收录 {project.assets.filter(item=>item.gridVisible).length} 张同拍网格照片。独立底盘图可作拍摄参考，测量时需核对格数、拍摄平面及镜框高度差。</p>
                <label>拍摄设备<input value={project.captureProtocol.camera || ''} placeholder="设备型号待录入，当前附件无 EXIF" onChange={e=>update({captureProtocol:{...project.captureProtocol,camera:e.target.value}})}/></label>
                <p className="muted">照片标识候选 DW5877 · 50–19–148 mm。款号、标称尺寸、盒高和总外宽请在校验时确认。</p>
                <button className="button light full" onClick={()=>openStep(2)}><ScanLine size={15}/>打开网格校准</button>
              </details>}
              <div className="media-check">
                <div className="section-title">素材检查<span>{required.length-missing.length}/{required.length}</span></div>
                {required.map(([k,label])=><div className="media-check-row" key={k}>{missing.some(([m])=>m===k)?<span className="pending-check"/>:<CheckCircle2 size={16}/>}<span>{label}</span><small>{missing.some(([m])=>m===k)?'待补交':'已添加'}</small></div>)}
              </div>
            </>}
            {stage===1 && <>
              {!referenceSource && <p className="muted">在素材库选择照片或图纸，开始美化或叠放。</p>}
              {referenceSource?.kind==='image' && <PhotoPanel key={'photo-'+referenceSource.id} project={project} image={referenceSource} update={update} toast={setToast} setAlign={setAlign} setMode={setMode} showCompare={showCompare} setShowCompare={value=>{setShowCompare(value);setShowProcessed(true);}} onPreview={value=>{setPhotoPreview(value);setShowProcessed(true);setCleanPreview(null);}} loadPhotoDemo={kind=>{
              const sample={id:'retouch-'+kind,name:'美化样例 · '+({warm:'偏黄',dim:'曝光不足',dark:'阴影细节不足'}[kind])+'.webp',url:'/samples/retouch-'+kind+'.webp',kind:'image',view:'angle',referenceOnly:true};
              if(!project.assets.some(a=>a.id===sample.id)) update(p=>({assets:[...p.assets,sample]}));selectAsset(sample);
              }}/>}
              {referenceSource && <ReferenceLayers key={'layers-'+referenceSource.id} project={project} source={referenceSource} update={update} shown={align} setShown={setAlign} pinned={pinMode} setPinned={setPinMode} showPhoto={()=>setMode('photo')}/>}
            </>}
            {stage===2 && <CalibrationPanel project={project} update={update} results={results} ready={ready} toast={setToast} setMode={setMode} measure={measure} setMeasure={setMeasure} setMeasurementPoints={setMeasurementPoints}/>}
            {stage===3 && externalViewer && <p className="panel-note">{externalViewer.provider} 分享模型，可直接旋转查看。<a href={externalViewer.url} target="_blank" rel="noreferrer">打开原始 3D</a>。上传该款 GLB 后可设置尺寸、换件并渲染。</p>}
            {stage===3 && <BuildingPanel project={project} activeAssetId={selected} update={update} toast={setToast} setMode={setMode} setThreeView={setThreeView} traceMode={traceMode} setTraceMode={setTraceMode} tracePoints={tracePoints} setTracePoints={setTracePoints} selectAsset={selectAsset} ready={ready}/>}
            {stage===4 && <RenderPanel key={project.id} project={{...project,background:sceneBackground}} backgroundPicker={backgroundPicker} cover={cover} results={results} update={update} storeId={storeId} setMode={setMode} setView={setThreeView} setPortrait={setPortrait} viewer={viewer} toast={setToast} onNext={()=>openStep(5)} onOpenStore={openStoreSku}/>}
            {stage===5 && <PublishPanel key={project.id} project={{...project,background:sceneBackground}} cover={cover} results={results} update={update} storeId={storeId} setMode={setMode} setView={setThreeView} viewer={viewer} toast={setToast} onOpenStore={openStoreSku}/>}
          </div>
          <footer className="inspector-footer">
            {stage>0 && <button className="button light" title="上一步" onClick={()=>openStep(stage-1)}><ArrowLeft size={16}/></button>}
            {stage<stages.length-1 ? <button className="button button-primary next-button" onClick={()=>openStep(stage+1)}>下一步 · {stages[stage+1].name}<ArrowRight size={17}/></button> : <button className="button button-primary next-button" onClick={()=>project.storeSync?.skuId?openStoreSku(project.storeSync.skuId):tab('store')}>查看门店 SKU<ArrowRight size={17}/></button>}
          </footer>
        </aside>}
      </div>
      {!internalReference && <footer className="workspace-bottom">
        <div><span className="green-dot"/>{saveStatus || (saved?'草稿已保存 · '+timeText(saved):'当前为草稿')} <span className="status-divider"/>{okCount} 项尺寸通过</div>
        <button className="button light" onClick={()=>saveDraft()}><Check size={15}/>保存草稿</button>
      </footer>}
    </main>}
    {toast && <div className="toast" role="status">{toast}<button className="icon-button" aria-label="关闭提示" onClick={()=>setToast('')}><X size={16}/></button></div>}
    {help && <Help close={()=>setHelp(false)}/>}
    {projectMenu && <ProjectPicker projects={projects} examples={exampleDrawings} currentId={project.id} storeId={storeId} onChoose={selectProject} onExample={addExample} onClose={()=>setProjectMenu(false)} onCreate={()=>{setProjectMenu(false);setShowNew(true);}}/>}
    {showNew && <div className="modal-backdrop" onClick={()=>setShowNew(false)}><form className="dialog" onSubmit={addProject} onClick={e=>e.stopPropagation()}><div className="dialog-heading"><h2>新建款式</h2><button className="icon-button" type="button" aria-label="关闭" onClick={()=>setShowNew(false)}><X size={18}/></button></div><label>款式名称<input autoFocus value={newName} onChange={e=>setNewName(e.target.value)} maxLength="45" required placeholder="输入款式名称"/></label><button className="button button-primary">创建草稿</button></form></div>}
  </div>;
}
