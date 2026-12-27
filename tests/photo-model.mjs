import assert from 'node:assert/strict';
import {buildGlasses,generatedMeasurements} from '../src/geometry.js';
import {createPhotoModel,matchesPhotoModelSource,normalizePhotoContour,photoModelDefaults,photoModelSources,previewPhotoModel,suggestPhotoModelDimensions} from '../src/photo-model.js';

const photo = {id:'user-upload',name:'IMG_202612.jpg',kind:'image',view:'detail',url:'/uploads/user.jpg'};
const project = {assets:[photo,{id:'grid',kind:'image',view:'grid',referenceOnly:true},{id:'cad',kind:'image',view:'cad'}],nominal:{a:57,b:39.6,dbl:18,temple:140}};
assert.deepEqual(photoModelSources(project),[photo]);
const parameters = photoModelDefaults(project,photo);
assert.equal(parameters.lensWidth,57);
assert.equal(parameters.lensHeight,39.6);
assert.equal(parameters.bridge,18);
assert.equal(parameters.temple,140);
assert(parameters.outer>=2*57+18);
const generated = createPhotoModel(project,photo,parameters,'standard',[]);
assert.equal(generated.modelProvenance.sourceId,photo.id);
assert.equal(generated.modelProvenance.sourceUrl,photo.url);
assert.equal(generated.modelProvenance.contourMethod,'standard-approximation');
assert.equal(generated.modelProvenance.approximate,true);
const mesh = buildGlasses(generated.parameters);
const measures = generatedMeasurements(generated.parameters,null,mesh);
assert(Math.abs(measures.a-57)<1e-7);
assert(Math.abs(measures.b-39.6)<1e-7);
assert(mesh.children.some(node=>node.name==='Frame_Left'));
assert(mesh.children.some(node=>node.name==='Temple_Right'));
mesh.traverse(node=>{node.geometry?.dispose();for(const material of [].concat(node.material || []))material.dispose();});

const outline = [[.15,.2],[.35,.2],[.45,.3],[.4,.5],[.25,.55],[.1,.4]];
assert.equal(normalizePhotoContour(outline).length,6);
assert.equal(createPhotoModel(project,photo,parameters,'traced',outline).modelProvenance.contourMethod,'traced');
for (const contour of [outline.slice(0,4),[[0,0],[.2,.2],[.4,.4],[.6,.6],[.8,.8],[1,1]],[[.1,.1],[.8,.8],[.2,.8],[.8,.1],[.5,.1],[.1,.5]]]) {
  assert.throws(()=>normalizePhotoContour(contour));
}
assert.throws(()=>createPhotoModel(project,photo,{...parameters,outer:100},'standard',[]),/总外宽/);
assert.throws(()=>createPhotoModel(project,photo,{...parameters,lensWidth:''},'standard',[]),/大于零/);
assert.throws(()=>createPhotoModel(project,{...photo,url:'/other.jpg'},parameters,'standard',[]),/请选择/);

const draft = {sourceId:photo.id,sourceUrl:photo.url,parameters:{...parameters,lensWidth:55},contourMode:'traced',contourPoints:outline};
assert(matchesPhotoModelSource(draft,photo));
assert.equal(photoModelDefaults({...project,photoModelDraft:draft},photo).lensWidth,55);
assert.equal(matchesPhotoModelSource(draft,{...photo,url:'/replacement.jpg'}),false);
assert.equal(photoModelDefaults({...project,photoModelDraft:draft},{...photo,url:'/replacement.jpg'}).lensWidth,57);
assert.equal(photoModelDefaults({...project,parameters:{...parameters,lensWidth:51},modelKind:'photo'},photo).lensWidth,51);
const preview = previewPhotoModel(project,photo,{points:outline,lensBounds:[.5,.2,.2,.2],imageWidth:800,imageHeight:600,method:'paired-lens-rim-v2'});
assert.equal(preview.modelProvenance.dimensionStatus,'pending');
assert.equal(preview.modelProvenance.dimensionSource,'photo-relative-preview');
assert.equal(preview.photoModelDraft.sourceUrl,photo.url);
assert.equal(generated.modelProvenance.dimensionStatus,'confirmed-input');
assert.throws(()=>previewPhotoModel(project,photo,{points:outline,lensBounds:[0,0,0,.2],imageWidth:800,imageHeight:600}),/比例缺失/);
const pairedProject = {...project, assets:[photo, { id:'side', name:'右侧照', url:'/uploads/side.jpg', kind:'image',view:'side' }]};
const left = [[.13,.3],[.24,.28],[.35,.32],[.38,.54],[.30,.63],[.13,.62],[.11,.48]];
const right = [[.61,.35],[.73,.29],[.85,.30],[.90,.46],[.88,.62],[.66,.66],[.60,.53]];
const corrected=suggestPhotoModelDimensions(
  {...pairedProject,nominal:{a:52,b:38.3,dbl:17,temple:142,width:132}},
  {...parameters,lensWidth:54,lensHeight:41,bridge:21,temple:140,outer:139},
  {lensContours:[left,right],imageWidth:640,imageHeight:320},
);
assert.deepEqual([corrected.lensWidth,corrected.lensHeight,corrected.bridge,corrected.temple,corrected.outer],[52,38.3,17,142,132]);
const outside = [[.07,.23],[.41,.23],[.47,.50],[.55,.50],[.58,.23],[.94,.23],[.95,.74],[.65,.74],[.51,.61],[.37,.74],[.07,.74]];
const record = points=>({assetId:photo.id,sourceUrl:photo.url,points});
const side = {assetId:'side',sourceUrl:'/uploads/side.jpg',imageWidth:1000,imageHeight:650,
  points:[[.2,.65],[.65,.63],[.76,.51],[.8,.42]],heightMm:4,tipStart:.64};
const evidence = {leftLens:record(left),rightLens:record(right),frontOutline:record(outside),profiles:{Right:{side}}};
const revised = createPhotoModel(pairedProject,photo,{...parameters,wrap:6},'standard',[],{evidence});
assert.equal(revised.modelProvenance.frontEvidence,'reviewed-outline');
assert.equal(revised.parameters.templeProfiles.Right.height,4);
assert.equal(revised.parameters.templeProfiles.Right.tipStart,.64);
assert.equal(revised.parameters.templeProfiles.Left,undefined);
const accurate = buildGlasses(revised.parameters);
const accurateFrame = accurate.getObjectByName('Frame_Silhouette');
accurateFrame.geometry.computeBoundingBox();
assert.ok(accurateFrame.geometry.boundingBox.max.z-accurateFrame.geometry.boundingBox.min.z > 8);
const accurateMeasures = generatedMeasurements(revised.parameters,null,accurate);
assert.ok(Math.abs(accurateMeasures.width-parameters.outer)<.0001);
assert.ok(Math.abs(accurateMeasures.dbl-parameters.bridge)<.0001);
assert.equal(accurateMeasures.local,null);
const detailed=buildGlasses({...revised.parameters,photoDetails:{nose:'clear-separate',hinges:['Right'],roundedTips:true}});
assert.ok(detailed.getObjectByName('NosePad_Left').position.z<0);
assert.ok(detailed.getObjectByName('NosePadArm_Right'));
assert.ok(detailed.getObjectByName('JointExterior_Right'));
assert.ok(!detailed.getObjectByName('JointExterior_Left'));
const detailsSize=generatedMeasurements(revised.parameters,null,detailed);
for (const field of ['a','b','dbl','width']) assert.equal(detailsSize[field],accurateMeasures[field]);
assert.ok(!accurate.getObjectByName('NosePad_Left'));
const integrated=buildGlasses({...revised.parameters,photoDetails:{nose:'integrated',hinges:[],roundedTips:true}});
assert.ok(integrated.getObjectByName('MoldedNoseRest_Right'));
assert.ok(!integrated.getObjectByName('NosePadArm_Right'));
assert.throws(()=>createPhotoModel(pairedProject,photo,parameters,'standard',[],{evidence:{...evidence,frontOutline:record(right)}}),/包住/);
assert.equal(createPhotoModel(project,photo,parameters,'standard',[],{evidence}).parameters.templeProfiles,undefined);
console.log('Own-photo selection, confirmed dimensions, source invalidation, contour checks and generated model geometry passed.');
