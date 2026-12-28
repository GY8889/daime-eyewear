import * as T from 'three';

export function createStudioPreview(scene) {
  const rig = new T.Group();
  const key = new T.DirectionalLight('#fff0d9',2.1);
  const fill = new T.DirectionalLight('#d9e8ff',.82);
  const rim = new T.DirectionalLight('#ffffff',1.32);
  const ambient = new T.HemisphereLight('#fffdf5','#87948e',.87);
  key.castShadow = true;
  key.shadow.mapSize.set(1024,1024);
  key.shadow.bias = -.00025;
  const ground = new T.Mesh(new T.PlaneGeometry(1,1),new T.ShadowMaterial({color:'#172523',opacity:.18,depthWrite:false}));
  ground.rotation.x = -Math.PI/2;
  ground.receiveShadow = true;
  rig.add(key,key.target,fill,fill.target,rim,rim.target,ambient);
  rig.visible = ground.visible = false;
  scene.add(rig,ground);
  return {rig,ground,key,fill,rim,entries:[],active:false};
}

export function positionStudioPreview(studio,box,target,scale) {
  const {key,fill,rim,ground} = studio;
  for (const [light,x,y,z] of [[key,-.8,1.65,1.15],[fill,1.2,.55,-.8],[rim,.4,1,-1.5]]) {
    light.target.position.copy(target);
    light.position.copy(target).addScaledVector(new T.Vector3(x,y,z),scale);
  }
  const spread = scale*.9;
  Object.assign(key.shadow.camera,{left:-spread,right:spread,top:spread,bottom:-spread,near:scale*.1,far:scale*5});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = scale*.0015;
  ground.position.set(target.x,box.min.y-scale*.02,target.z);
  ground.scale.setScalar(scale*5);
}

function glass(source,color,opacity) {
  return new T.MeshPhysicalMaterial({color,opacity,transparent:true,depthWrite:false,side:source.side,
    map:source.map,normalMap:source.normalMap,roughness:.21,metalness:0,clearcoat:.8,
    clearcoatRoughness:.21,specularIntensity:.72,envMapIntensity:.86});
}

export function prepareStudioMaterials(studio,root,partOf,src,appearance) {
  const isMetalSample = src==='/samples/metal.glb';
  const lensSample = isMetalSample ? {color:'#b8c8cb',opacity:.23}
    : src==='/samples/sun.glb' ? {color:'#39424a',opacity:.65} : null;
  root.traverse(mesh=>{
    if (!mesh.isMesh || !mesh.material) return;
    const role = partOf(mesh) || mesh.name;
    const lens = /^lens/i.test(role);
    const pad = /^(pad|nosepad)(?!arm)/i.test(role);
    const original = mesh.material;
    const materials = [].concat(original).map(source=>{
      if (!source.isMeshStandardMaterial || !source.color) return source;
      if (lens && (lensSample || source.opacity<1)) {
        const color=appearance?.lens || lensSample?.color || source.color;
        const opacity=appearance?.opacity ?? lensSample?.opacity ?? source.opacity;
        return glass(source,color,opacity);
      }
      if (pad && (isMetalSample || source.opacity<1)) return glass(source,'#cedadd',.36);
      const warmMetal = isMetalSample && source.color.r>.2 && source.color.r>source.color.b*1.25;
      if (warmMetal || source.metalness>.45) {
        const finish=source.clone();
        if (warmMetal && !appearance?.frame && !appearance?.temple) finish.color.set('#c8a56b');
        finish.metalness=.72;
        finish.roughness=.29;
        return finish;
      }
      return source;
    });
    const preview = Array.isArray(original) ? materials : materials[0];
    studio.entries.push({mesh,original,preview,casts:mesh.castShadow,isSolid:!lens&&!pad&&materials.every(material=>!material.transparent)});
  });
}

export function useStudioLook(state,enabled,showShadow=false) {
  const {studio,renderer,scene,lights} = state;
  if (!studio) return;
  studio.ground.visible = enabled && showShadow;
  if (studio.active===enabled) return;
  studio.active=enabled;
  lights.visible=!enabled;
  studio.rig.visible=enabled;
  renderer.shadowMap.enabled=enabled;
  renderer.toneMappingExposure=enabled ? .99 : 1.25;
  scene.environmentIntensity=enabled ? .88 : 1;
  for (const {mesh,original,preview,casts,isSolid} of studio.entries) {
    mesh.material=enabled ? preview : original;
    mesh.castShadow=enabled ? isSolid : casts;
  }
}

export function clearStudioMaterials(state) {
  const {studio} = state;
  if (!studio) return;
  useStudioLook(state,false);
  for (const {original,preview} of studio.entries) {
    const originals = [].concat(original);
    for (const material of [].concat(preview)) if (!originals.includes(material)) material.dispose();
  }
  studio.entries=[];
}
