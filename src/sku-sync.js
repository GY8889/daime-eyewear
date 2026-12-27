import {api,uploadFile} from './api.js';
import {subjectFor} from './subject-photo.js';

const renderViews=['front','angle','side','detail','back','top'];
const commerceKeys=['price','stock','fitMin','fitMax','fitPenalty','isNew','catalogOpen'];

export function workbenchModelSignature(project) {
  return JSON.stringify({model:project.model || null,parameters:project.parameters || null,
    appearance:project.appearance || null,replacement:project.replacement || null,modelMap:project.modelMap || null});
}

export function productionForStore(project,cover,results,model,modelMap,modelPreview,tryOnOverlay) {
  const picture=asset=>asset ? subjectFor(project,asset)?.url || asset.url : null;
  const images=renderViews.map(view=>({view,url:project.renders?.[view] || picture(project.assets.find(asset=>asset.kind==='image'&&asset.view===view))})).filter(image=>image.url);
  for(const [key,label] of [['front','模特 · 正面'],['angle','模特 · 斜视']]) {
    if(project.renders?.['portrait-'+key]) images.push({view:label,url:project.renders['portrait-'+key]});
  }
  const dimensions=Object.fromEntries(results.filter(result=>result.nominal!==''&&result.nominal!=null).map(result=>[result.key,+result.nominal]));
  const verified=project.modelProvenance?.dimensionStatus!=='pending'&&results.filter(result=>result.key!=='local').every(result=>result.ok)&&Boolean(project.drawingSource?.trim());
  const provenance=project.modelProvenance;
  const modelProvenance=provenance ? {
    methodVersion:provenance.methodVersion,dimensionStatus:provenance.dimensionStatus,
    approximate:provenance.approximate,frontEvidence:provenance.frontEvidence,quality:provenance.quality,
  } : null;
  return {
    sku:project.sku,name:project.name,color:project.color || '默认款色',category:project.category,
    dimensions,verified,cover:project.renders?.angle || project.renders?.front || picture(cover) || '',
    model:model || '',modelMap:modelMap || null,modelPreview:modelPreview || null,tryOnOverlay:tryOnOverlay || '',images,
    snapshot:{background:project.background,appearance:project.appearance,parts:project.replacement,
      view:project.renderSettings?.view || 'angle',lighting:'studio-v1',dimensions:results,source:project.drawingSource,
      revision:project.revision,photoModel:Boolean(project.parameters),modelProvenance,
      renderSettings:project.renderSettings || null,renderSnapshots:project.renderSnapshots || null,
      photoMeasurements:project.photoMeasurements || null,gridCalibrations:project.gridCalibrations || null,
      workbenchProjectId:project.id},
  };
}

export async function syncWorkbenchProject({project,cover,results,storeId,viewer,commerce={},initialCommerce={},isActive=()=>true}) {
  if(!project.sku?.trim() || !project.name?.trim()) throw new Error('请先填写款名和 SKU 编码');
  const modelSignature=workbenchModelSignature(project);
  const modelAsset=project.assets.find(asset=>asset.url===project.model);
  const altered=Boolean(project.parameters || project.appearance || project.replacement || modelAsset?.bundled);
  const previous=project.storeSync;
  let model=project.model;
  let modelMap=project.modelMap;
  let modelPreview=project.modelPreview;
  let tryOnOverlay=altered ? null : project.tryOnOverlay || project.modelMap?.tryOnOverlay;
  if(altered && (project.model || project.parameters)) {
    if(previous?.storeId===storeId && previous.modelSignature===modelSignature && previous.exportedModel) {
      model=previous.exportedModel;
    } else {
      if(!viewer.current) throw new Error('请切换到 3D 模型，加载完成后重试保存');
      const blob=await viewer.current.exportModel();
      if(!isActive()) return null;
      model=(await uploadFile(new File([blob],project.sku+'.glb',{type:'model/gltf-binary'}))).url;
    }
    const orientation = project.parameters
      ? {right:'+X',up:'+Y',front:'+Z',temples:'-Z'}
      : project.modelMap?.orientation;
    modelMap=project.parameters || +(project.modelMap?.scaleMmPerUnit || project.modelMap?.mmPerUnit)>0
      ? {scaleMmPerUnit:1000,confirmedUnit:'m',rotationDegrees:[0,0,0],...(orientation && {orientation})}
      : {...project.modelMap,rotationDegrees:[0,0,0]};
    modelPreview=null;
  }
  if(project.model || project.parameters) {
    if(previous?.storeId===storeId && previous.modelSignature===modelSignature && previous.tryOnOverlay) {
      tryOnOverlay=previous.tryOnOverlay;
    } else if(!tryOnOverlay) {
      if(!viewer.current) throw new Error('请切换到 3D 模型，加载完成后重试保存');
      const overlay=await viewer.current.capture('front',true);
      if(!isActive()) return null;
      tryOnOverlay=(await uploadFile(new File([overlay],project.sku+'-试戴正面.png',{type:'image/png'}))).url;
    }
  }
  if(!isActive()) return null;
  const production=productionForStore(project,cover,results,model,modelMap,modelPreview,tryOnOverlay);
  const explicitCommerce=Object.fromEntries(commerceKeys.filter(key=>Object.hasOwn(commerce,key)).map(key=>[key,commerce[key]]));
  const result=await api('/manage/workbench-sync','POST',{
    storeId,projectId:project.id,skuId:project.storeSync?.storeId===storeId ? project.storeSync.skuId : project.skuId,
    production,commerce:explicitCommerce,initialCommerce,
  });
  return {
    ...result,
    sync:{storeId,skuId:result.sku.id,savedAt:result.savedAt,modelSignature,
      exportedModel:altered?model:null,tryOnOverlay,productionSignature:JSON.stringify(production)},
  };
}
