import React, {forwardRef,useEffect,useImperativeHandle,useRef,useState} from 'react';
import { Glasses, RotateCcw } from 'lucide-react';
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {buildGlasses,generatedMeasurements} from './geometry.js';
import {asBlob} from './photo.js';
import {clearStudioMaterials,createStudioPreview,positionStudioPreview,prepareStudioMaterials,useStudioLook} from './studio-preview.js';

const directions = {front:[0,0,1],back:[0,0,-1],angle:[.78,.34,1],side:[1,.04,.06],detail:[.82,.26,1],top:[.1,1,.01]};
const defaultAngle = 'angle';
const referenceViews = {
  front: [[0,0,1],[0,1,0]],
  back: [[0,0,-1],[0,1,0]],
  side: [[1,0,0],[0,1,0]],
  left: [[-1,0,0],[0,1,0]],
  angle: [[1,.16,1],[0,1,0]],
  top: [[0,1,0],[0,0,1]],
};

function referenceCamera(view, state) {
  const [axis, up] = referenceViews[view] || referenceViews.front;
  const extent = new T.Box3().setFromObject(state.root,true).getSize(new T.Vector3()).toArray();
  const height = view==='top' ? extent[2] : view==='angle' ? extent[1]+.12*(extent[0]+extent[2]) : extent[1];
  const width = ['side','left'].includes(view) ? extent[2] : view==='angle' ? (extent[0]+extent[2])/Math.SQRT2 : extent[0];
  const half = Math.max(height,width/1.5)*.575;
  const camera = new T.OrthographicCamera(-half*1.5,half*1.5,half,-half,.0001,state.scale*6);
  camera.up.set(...up);
  camera.position.copy(state.target).addScaledVector(new T.Vector3(...axis),state.scale*2);
  camera.lookAt(state.target);
  return camera;
}

function disposeObject(object) {
  for (const retired of object?.userData.retiredParts || []) disposeObject(retired);
  object?.traverse(o => {
    o.geometry?.dispose();
    for (const mat of [].concat(o.material || [])) {
      for (const v of Object.values(mat)) if (v?.isTexture) v.dispose();
      mat.dispose();
    }
  });
}

async function readModel(src,signal) {
  const response=await fetch(src,{signal});
  if (!response.ok) throw new Error('无法读取模型文件。');
  const bytes=await response.arrayBuffer();
  return new GLTFLoader().parseAsync(bytes,new URL('.',new URL(src,location.href)).href);
}

function modelPart(object,map,associations) {
  for(let node=object;node;node=node.parent) {
    const index=associations?.get(node)?.nodes;
    if(index!=null) return Object.keys(map?.meshNodes || {}).find(key=>map.meshNodes[key].includes(index));
  }
}

function frameMaterialColors(root,map,associations) {
  const frame = new Set();
  const other = new Set();
  root.traverse(object=>{
    if (!object.isMesh) return;
    const part = modelPart(object,map,associations) || object.name;
    if (/lens|^pad|nosepad/i.test(part)) return;
    const colors = /frame|bridge/i.test(part) ? frame : other;
    for (const material of [].concat(object.material || [])) {
      if (material.color) colors.add('#'+material.color.getHexString());
    }
  });
  return [...(frame.size ? frame : other)];
}

async function addUploadedTip(root,map,associations,replacement,signal) {
  const positive=replacement.side==='positive';
  const gltfName=positive?'tipPositiveX':'tipNegativeX';
  const generatedName=positive?'Tip_Right':'Tip_Left';
  const previous=[];
  root.traverse(node=>{
    if(node.isMesh&&(node.name===generatedName||modelPart(node,map,associations)===gltfName)) previous.push(node);
  });
  if(!previous.length) throw new Error('当前镜架没有该侧已标定的脚套接点。');
  const {scene:tip}=await readModel(replacement.url,signal);
  try {
    const bounds=new T.Box3().setFromObject(tip,true);
    const scale={mm:1,cm:10,m:1000}[replacement.unit];
    const size=bounds.getSize(new T.Vector3()).multiplyScalar(scale);
    if(!scale||bounds.isEmpty()||size.x<.4||size.y<.4||size.z<3||size.x>10||size.y>15||size.z>65) {
      throw new Error('局部脚套尺寸超出预览范围。请核对单位、轴向或上传单独脚套。');
    }
    if(signal.aborted) throw new DOMException('模型请求已取消','AbortError');
    const original=previous.reduce((box,node)=>box.expandByObject(node,true),new T.Box3());
    const contact=original.getCenter(new T.Vector3());
    contact.z=original.max.z;
    const source=bounds.getCenter(new T.Vector3());
    source.z=bounds.max.z;
    const mount=new T.Group();
    mount.name=generatedName+'_Imported';
    mount.position.copy(contact).addScaledVector(source,-scale);
    mount.scale.setScalar(scale);
    mount.add(tip);
    root.attach(mount);
    root.userData.retiredParts=previous;
    for(const node of previous) node.removeFromParent();
  } catch(error) {disposeObject(tip);throw error;}
}

function redirectCamera(view, scene) {
  const {camera,target,scale,controls} = scene;
  const position = new T.Vector3(...(directions[view] || directions.angle)).normalize();
  const distance = scale * (view === 'detail' ? 1.25 : 1.92);
  camera.position.copy(target).addScaledVector(position,distance);
  controls.target.copy(target);
  controls.update();
}

function configureModel(root, map, look, custom, associations, replacement) {
  if (custom) return;
  const rotation = map?.rotationDegrees || map?.rotation;
  if (Array.isArray(rotation) && rotation.length === 3) root.rotation.set(...rotation.map(n => T.MathUtils.degToRad(n)));
  const ratio = +(map?.scaleMmPerUnit || map?.mmPerUnit);
  if (ratio > 0) root.scale.setScalar(ratio);
  const tinting = Object.values(look || {}).some(value => value != null && value !== '');
  root.traverse(object => {
    if (!object.isMesh) return;
    const part = modelPart(object,map,associations);
    if (replacement && part?.startsWith('tip') && replacement.offset) {
      const bounds = object.geometry.boundingBox || (object.geometry.computeBoundingBox(),object.geometry.boundingBox);
      if (bounds) {
        object.updateWorldMatrix(true,false);
        const center = object.localToWorld(bounds.getCenter(new T.Vector3()));
        const depth = new T.Box3().setFromObject(object,true).getSize(new T.Vector3()).z;
        if (depth > 0.01) {
          const position = object.geometry.attributes.position;
          for (let i=0; i<position.count; i++) {
            const world = object.localToWorld(new T.Vector3().fromBufferAttribute(position,i));
            const end = Math.min(1,Math.max(0,(center.z+depth/2-world.z)/depth));
            world.z -= end * replacement.offset;
            const vertex = object.worldToLocal(world);
            position.setXYZ(i,vertex.x,vertex.y,vertex.z);
          }
          position.needsUpdate = true;
          object.geometry.computeBoundingBox();
          object.geometry.computeBoundingSphere();
          object.geometry.computeVertexNormals();
        }
      }
    }
    if (!tinting) return;
    const set = mat => {
      const roleHint = part || object.name+' '+mat.name;
      const linked = map?.materialRoles?.[mat.name] || map?.nodeRoles?.[object.name] || (/lens/i.test(roleHint) ? 'lens' : /temple|^tip/i.test(roleHint) ? 'temple' : 'frame');
      const material = mat.clone();
      if (look?.[linked] && material.color) material.color.set(look[linked]);
      if (linked === 'lens' && look?.opacity != null) {
        material.opacity = look.opacity;
        material.transparent = look.opacity < 1 || mat.transparent;
        material.depthWrite = !material.transparent;
      }
      if (look?.metal && linked !== 'lens' && 'metalness' in material) material.metalness = .78;
      return material;
    };
    object.material = Array.isArray(object.material) ? object.material.map(set) : set(object.material);
  });
}

const ModelViewer = forwardRef(function ModelViewer({
  src, poster, view=defaultAngle, background='#e8ecdf', parameters, appearance, replacement,
  modelMap, resetSignal, onReady, studioPreview,
},ref) {
  const host = useRef(null);
  const sceneRef = useRef(null);
  const latest = useRef({view,onReady,background,studioPreview});
  latest.current = {view,onReady,background,studioPreview};
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);

  useEffect(() => {
    const node = host.current;
    let renderer;
    try { renderer = new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true}); }
    catch { setError('设备暂时无法开启 WebGL，已显示静态商品图。'); setLoading(false); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.5));
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.domElement.setAttribute('aria-label','可旋转眼镜模型');
    node.prepend(renderer.domElement);

    const scene = new T.Scene();
    const lights = new T.Group();
    const ambient = new T.HemisphereLight('#ffffff','#667460',2.35);
    lights.add(ambient);
    for (const [intensity, x,y,z] of [[3.2,.7,.95,1], [1.4,-.75,.34,.85],[2.0,.16,.65,-1]]) {
      const light = new T.DirectionalLight('#fff9ef',intensity);
      light.position.set(x,y,z);
      lights.add(light);
    }
    scene.add(lights);
    const pmrem = new T.PMREMGenerator(renderer);
    const environment = new RoomEnvironment();
    const texture = pmrem.fromScene(environment,.08);
    scene.environment = texture.texture;
    environment.dispose();
    const camera = new T.PerspectiveCamera(35,1,.001,1e7);
    const controls = new OrbitControls(camera,renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = .12;
    const studio = latest.current.studioPreview===undefined ? null : createStudioPreview(scene);
    const state = { scene, renderer, controls, camera, lights, studio, target:new T.Vector3(), scale:1, root:null };
    sceneRef.current = state;
    const observer = new ResizeObserver(() => {
      const w = node.clientWidth, h = node.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w,h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    observer.observe(node);
    renderer.setAnimationLoop(() => {
      if (document.visibilityState === 'hidden') return;
      controls.update();
      useStudioLook(state,Boolean(state.root && latest.current.studioPreview),latest.current.background!=='transparent');
      renderer.render(scene,camera);
    });
    const lost = e => { e.preventDefault(); setLoading(false); setError('3D 图形资源已释放，重新打开可重试。'); };
    renderer.domElement.addEventListener('webglcontextlost',lost);
    return () => {
      observer.disconnect();
      controls.dispose();
      renderer.setAnimationLoop(null);
      renderer.domElement.removeEventListener('webglcontextlost',lost);
      clearStudioMaterials(state);
      disposeObject(state.root);
      if (studio) {
        studio.key.shadow.dispose();
        studio.ground.geometry.dispose();
        studio.ground.material.dispose();
      }
      texture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    let canceled = false;
    const controller = new AbortController();
    setError('');
    setLoading(true);
    if (state.root) {
      clearStudioMaterials(state);
      state.scene.remove(state.root);
      disposeObject(state.root);
      state.root = null;
    }
    latest.current.onReady?.(null);
    const add = async (root,associations) => {
      if (canceled) { disposeObject(root); return; }
      configureModel(root,modelMap,appearance,!!parameters,associations,replacement);
      let partError='';
      if (replacement?.kind==='upload') {
        try { await addUploadedTip(root,modelMap,associations,replacement,controller.signal); }
        catch(error) { partError=error.message || '局部 GLB 无法打开，请检查文件。'; }
      }
      if (canceled) { disposeObject(root); return; }
      state.scene.add(root);
      state.root = root;
      state.partError = partError;
      const box = new T.Box3().setFromObject(root,true);
      const size = box.getSize(new T.Vector3());
      state.scale = Math.max(size.x,size.y,size.z,0.0001);
      state.target = box.getCenter(new T.Vector3());
      if (state.studio) {
        prepareStudioMaterials(state.studio,root,mesh=>modelPart(mesh,modelMap,associations),src,appearance);
        positionStudioPreview(state.studio,box,state.target,state.scale);
      }
      state.camera.near = state.scale/500;
      state.camera.far = state.scale*25;
      state.camera.updateProjectionMatrix();
      state.controls.minDistance = state.scale*.23;
      state.controls.maxDistance = state.scale*5;
      redirectCamera(latest.current.view,state);
      setLoading(false);
      if (latest.current.onReady) latest.current.onReady({size:size.toArray(),partError,frameColors:frameMaterialColors(root,modelMap,associations),generated:parameters ? generatedMeasurements(parameters,replacement,root) : null});
    };
    async function load() {
      try {
        if (parameters) { await add(buildGlasses(parameters,appearance,replacement?.kind==='upload'?null:replacement)); return; }
        if (!src) { setLoading(false); return; }
        const gltf=await readModel(src,controller.signal);
        await add(gltf.scene,gltf.parser.associations);
      } catch {
        if (canceled) return;
        setError('模型加载失败。请检查 GLB 或 glTF 依赖，仍可查看静态图。');
        setLoading(false);
      }
    }
    load();
    return () => { canceled = true; controller.abort(); };
  },[src,parameters,appearance,replacement,modelMap]);

  useEffect(() => {
    if (sceneRef.current?.root) redirectCamera(view,sceneRef.current);
  },[view,resetSignal]);

  useImperativeHandle(ref,() => ({
    async capture(nextView = latest.current.view, transparent = false, orthographic = false) {
      const state = sceneRef.current;
      if (!state?.root) throw new Error('请等待模型加载完成。');
      const {camera,renderer,scene} = state;
      const size = renderer.getSize(new T.Vector2());
      const ratio = renderer.getPixelRatio();
      const position = camera.position.clone();
      const target = state.controls.target.clone();
      const bg = scene.background;
      try {
        useStudioLook(state,false);
        renderer.setPixelRatio(1);
        renderer.setSize(1920,1280,false);
        camera.aspect = 1.5;
        camera.updateProjectionMatrix();
        scene.background = transparent ? null : new T.Color(latest.current.background === 'transparent' ? '#ffffff' : latest.current.background);
        if (!orthographic) redirectCamera(nextView,state);
        renderer.render(scene,orthographic ? referenceCamera(nextView,state) : camera);
        return asBlob(renderer.domElement);
      } finally {
        renderer.setPixelRatio(ratio);
        renderer.setSize(size.x,size.y);
        scene.background = bg;
        camera.position.copy(position);
        camera.aspect = size.x / size.y;
        camera.updateProjectionMatrix();
        state.controls.target.copy(target);
        state.controls.update();
      }
    },
    async exportModel() {
      const scene=sceneRef.current;
      const root = scene?.root;
      if (!root) throw new Error('请等待模型加载完成。');
      if (scene.partError) throw new Error('请修正局部模型或撤销换件后导出。');
      const retired=root.userData.retiredParts;
      delete root.userData.retiredParts;
      let object;
      try {
        useStudioLook(scene,false);
        object=root.clone();
      } finally {if(retired) root.userData.retiredParts=retired;}
      const scale = parameters ? .001 : (modelMap?.mmPerUnit || modelMap?.scaleMmPerUnit) ? .001 : 1;
      object.scale.multiplyScalar(scale);
      const result = await new GLTFExporter().parseAsync(object,{binary:true,onlyVisible:true});
      return new Blob([result],{type:'model/gltf-binary'});
    },
    measurePoints(a,b,axis = 0) {
      const state = sceneRef.current;
      return state?.root && Math.abs(b[axis]-a[axis]);
    },
    pointAt(x,y) {
      const state = sceneRef.current;
      if (!state?.root) return null;
      const rect = state.renderer.domElement.getBoundingClientRect();
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2(((x-rect.left)/rect.width)*2-1,1-((y-rect.top)/rect.height)*2),state.camera);
      return ray.intersectObject(state.root,true)[0]?.point.toArray() || null;
    },
  }),[parameters,modelMap]);

  return <div ref={host} className={'model-viewer'+(background==='transparent'?' checker-background':'')} style={background==='transparent'?undefined:{backgroundColor:background}}>
    {(loading || error || (!src && !parameters)) && <div className="model-fallback">
      {poster ? <img src={poster} alt="商品静态展示"/> : <Glasses size={40}/>}
      {loading ? <span>正在载入 3D 模型…</span> : error ? <span><RotateCcw size={15}/>{error}</span> : null}
    </div>}
  </div>;
});

export default ModelViewer;
