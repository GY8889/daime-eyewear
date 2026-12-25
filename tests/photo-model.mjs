import assert from 'node:assert/strict';
import {buildGlasses,generatedMeasurements} from '../src/geometry.js';
import {createPhotoModel,matchesPhotoModelSource,normalizePhotoContour,photoModelDefaults,photoModelSources,previewPhotoModel} from '../src/photo-model.js';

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
console.log('Own-photo selection, confirmed dimensions, source invalidation, contour checks and generated model geometry passed.');
