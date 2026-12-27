import * as Three from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { faceMeshTriangles } from './customer-fit.js';

const positiveFront = { right:'+X', up:'+Y', front:'+Z', temples:'-Z' };
const poseVector = ({ x, y, z }) => new Three.Vector3(x, -y, z);

function hasTryOnModel(product) {
  const knownOrientation = Object.entries(positiveFront).every(([axis, value]) => product.modelMap?.orientation?.[axis] === value);
  return Boolean(product.model && (knownOrientation || product.snapshot?.photoModel === true));
}

function mediaFor(product) {
  const sources = [product.model];
  if (product.modelPreview && matchMedia('(max-width: 760px)').matches) sources.unshift(product.modelPreview);
  return [...new Set(sources)].filter(Boolean);
}

function partFor(mesh, associations, mapping) {
  for (let current = mesh; current; current = current.parent) {
    const index = associations?.get(current)?.nodes;
    if (index != null) {
      const name = Object.keys(mapping).find(key => mapping[key].includes(index));
      if (name) return name;
    }
  }
  return mesh.name;
}

function frameBounds(root, associations, mapping) {
  const frame = new Three.Box3();
  const lenses = new Three.Box3();
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const part = partFor(mesh, associations, mapping);
    if (/^frame|^bridge|^endpiece|^hinge/i.test(part)) frame.expandByObject(mesh, true);
    if (/^lens/i.test(part)) lenses.expandByObject(mesh, true);
  });
  const full = new Three.Box3().setFromObject(root, true);
  const fullSize = full.getSize(new Three.Vector3());
  if (fullSize.x <= 0 || fullSize.y <= 0 || fullSize.z <= fullSize.x * .1 || fullSize.y > fullSize.x * .8) {
    throw new Error('试戴模型坐标需要校准');
  }

  // Some released GLBs use generic node names. Isolate the forward part to measure the
  // client-view frame instead of using the arm tips to center the model on the eyes.
  if (frame.isEmpty()) {
    const nearFront = full.max.z - fullSize.z * .22;
    const point = new Three.Vector3();
    root.traverse(mesh => {
      if (!mesh.isMesh) return;
      const positions = mesh.geometry.getAttribute('position');
      for (let index = 0; index < positions.count; index++) {
        point.fromBufferAttribute(positions, index).applyMatrix4(mesh.matrixWorld);
        if (point.z >= nearFront) frame.expandByPoint(point);
      }
    });
  }
  const size = frame.getSize(new Three.Vector3());
  if (frame.isEmpty() || size.x < fullSize.x * .62 || size.y < size.x * .09 || size.y > size.x * .61 || size.z > fullSize.z * .62) {
    throw new Error('镜框定位需要校准');
  }
  const eyes = lenses.isEmpty() ? frame : lenses;
  const center = eyes.getCenter(new Three.Vector3());
  center.z = eyes.max.z;
  return { center, width: size.x };
}

function prepareSampleFinish(scene, associations, product) {
  // The two published engineering samples encode opaque lens meshes for CAD display.
  // Match the tint and transparency visible in their approved product stills.
  const finish = product.model === '/samples/metal.glb' ? { color:'#e2e9e2', opacity:.1 }
    : product.model === '/samples/sun.glb' ? { color:'#444344', opacity:.63 } : null;
  if (!finish) return;
  const used = new Set();
  const replaced = new Set();
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    const role = partFor(mesh, associations, product.modelMap?.meshNodes || {});
    if (!/^lens/i.test(role)) {
      if (product.model === '/samples/sun.glb' && /^(frame|temple)/i.test(role)) {
        for (const material of [].concat(mesh.material)) material.color?.set('#787675');
      }
      for (const material of [].concat(mesh.material)) used.add(material);
      return;
    }
    for (const material of [].concat(mesh.material)) replaced.add(material);
    mesh.material = new Three.MeshPhysicalMaterial({
      color:finish.color,opacity:finish.opacity,transparent:true,depthWrite:false,
      roughness:.36,metalness:0,specularIntensity:.18,envMapIntensity:.5,
    });
  });
  for (const material of replaced) if (!used.has(material)) material.dispose();
}

function disposeModel(root) {
  const buffers = new Set();
  const materials = new Set();
  const textures = new Set();
  root?.traverse(mesh => {
    if (!mesh.isMesh) return;
    buffers.add(mesh.geometry);
    for (const material of [].concat(mesh.material)) {
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  for (const item of [...buffers, ...materials, ...textures]) item.dispose();
}

async function loadModel(product, signal) {
  for (const url of mediaFor(product)) {
    let scene;
    try {
      const source = new URL(url, location.href);
      if (source.origin !== location.origin) continue;
      const response = await fetch(source, { signal });
      if (!response.ok) continue;
      const buffer = await response.arrayBuffer();
      if (signal.aborted) return null;
      const model = await new GLTFLoader().parseAsync(buffer, new URL('.', source).href);
      scene = model.scene;
      if (signal.aborted) { disposeModel(scene); return null; }
      const rotation = product.modelMap?.rotationDegrees;
      if (Array.isArray(rotation) && rotation.length === 3 && rotation.every(Number.isFinite)) {
        scene.rotation.set(...rotation.map(Three.MathUtils.degToRad));
      }
      scene.updateMatrixWorld(true);
      const box = frameBounds(scene, model.parser.associations, product.modelMap?.meshNodes || {});
      prepareSampleFinish(scene, model.parser.associations, product);
      return { scene, ...box };
    } catch {
      disposeModel(scene);
      if (signal.aborted) return null;
    }
  }
  return null;
}

function makeFaceMask() {
  const geometry = new Three.BufferGeometry();
  geometry.setAttribute('position', new Three.BufferAttribute(new Float32Array(468 * 3), 3));
  const material = new Three.MeshBasicMaterial({ colorWrite:false, depthWrite:true, side:Three.DoubleSide });
  const mesh = new Three.Mesh(geometry, material);
  mesh.renderOrder = -100;
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}

function updateMask(mask, face, width, height, origin, normal, eyeSpan) {
  const points = face?.mesh;
  const triangles = faceMeshTriangles();
  mask.visible = Boolean(points?.length >= 468 && triangles?.length);
  if (!mask.visible) return;
  if (!mask.geometry.index) mask.geometry.setIndex(triangles);
  const positions = mask.geometry.getAttribute('position');
  for (let index = 0; index < 468; index++) {
    const point = points[index];
    const x = point.x * width, y = -point.y * height;
    // Keep the occluder behind the lens plane, including at the nose tip, but in
    // front of arm geometry that passes through the cheek or behind the head.
    const planeDepth = origin.z - (normal.x * (x - origin.x) + normal.y * (y - origin.y)) / normal.z;
    const depth = Math.min(-(point.z || 0) * width - 1, planeDepth - eyeSpan * .14);
    positions.setXYZ(index, x, y, depth);
  }
  positions.needsUpdate = true;
}

export async function openTryOnModel(product, signal, onContextLoss) {
  if (!hasTryOnModel(product)) return null;
  let renderer, environment, reflection, prepared, scene, mask;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    disposeModel(prepared?.scene);
    mask?.geometry.dispose();
    mask?.material.dispose();
    reflection?.dispose();
    environment?.dispose();
    renderer?.domElement.removeEventListener('webglcontextlost', onContextLoss);
    renderer?.dispose();
    if (renderer?.getContext().isContextLost() === false) renderer.forceContextLoss();
  };
  try {
    renderer = new Three.WebGLRenderer({ alpha:true, antialias:true, preserveDrawingBuffer:true });
    renderer.domElement.addEventListener('webglcontextlost', onContextLoss);
    renderer.setClearColor(0, 0);
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = Three.SRGBColorSpace;
    renderer.toneMapping = Three.ACESFilmicToneMapping;
    renderer.toneMappingExposure = .71;
    prepared = await loadModel(product, signal);
    if (!prepared || signal.aborted) { dispose(); return null; }
    scene = new Three.Scene();
    environment = new Three.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    try { reflection = environment.fromScene(room, .08); }
    finally { room.dispose(); }
    scene.environment = reflection.texture;
    scene.environmentIntensity = .7;
    scene.add(new Three.HemisphereLight('#fffcf7', '#707475', 1.35));
    const keyLight = new Three.DirectionalLight('#fffcf8', 1.35);
    keyLight.position.set(-1, 2, 4);
    scene.add(keyLight);

    const glasses = new Three.Group();
    const reference = new Three.Group();
    reference.position.copy(prepared.center).multiplyScalar(-1);
    reference.add(prepared.scene);
    glasses.add(reference);
    scene.add(glasses);

    mask = makeFaceMask();
    scene.add(mask);
    const camera = new Three.OrthographicCamera(0, 1, 0, -1, .01, 30_000);
    camera.position.z = 10_000;
    const eyeAxis = new Three.Vector3(), faceUp = new Three.Vector3(), front = new Three.Vector3();
    const basis = new Three.Matrix4();
    let previousWidth = 0, previousHeight = 0;

    return {
      paint(ctx, width, height, face, tuning) {
        if (disposed || renderer.getContext().isContextLost()) return false;
        if (previousWidth !== width || previousHeight !== height) {
          previousWidth = width;
          previousHeight = height;
          const reduction = Math.min(1, 900 / Math.max(width, height));
          renderer.setSize(Math.round(width * reduction), Math.round(height * reduction), false);
          camera.right = width;
          camera.bottom = -height;
          camera.updateProjectionMatrix();
        }
        let span = face?.eyeWidth || width * .35;
        let z = 0;
        glasses.rotation.set(0, 0, -(face?.roll || 0));
        front.set(0,0,1);
        if (face?.eyeCorners) {
          const [left, right] = face.eyeCorners.map(poseVector);
          eyeAxis.subVectors(right, left);
          span = eyeAxis.length();
          eyeAxis.normalize();
          faceUp.subVectors(poseVector(face.forehead), poseVector(face.chin));
          faceUp.addScaledVector(eyeAxis, -faceUp.dot(eyeAxis)).normalize();
          front.crossVectors(eyeAxis, faceUp).normalize();
          if (front.z > .35) glasses.quaternion.setFromRotationMatrix(basis.makeBasis(eyeAxis, faceUp, front));
          else front.set(0,0,1);
          z = Math.max(left.z, right.z, face.brow.z) + span * .12;
        }
        glasses.rotateZ(-Three.MathUtils.degToRad(tuning.roll));
        const frameWidth = Number(product.dimensions?.width);
        const sizeFactor = frameWidth >= 100 && frameWidth <= 170 && product.verified ? frameWidth / 136 : 1;
        glasses.scale.setScalar(span * 1.50 * tuning.scale * sizeFactor / prepared.width);
        glasses.position.set((face?.center.x ?? width * .5) + tuning.x * width / 100,
          -(face?.center.y ?? height * .42) - span * .055 - tuning.y * height / 100,z);
        updateMask(mask, face, width, height, glasses.position, front, span);
        renderer.render(scene, camera);
        ctx.drawImage(renderer.domElement, 0, 0, width, height);
        return true;
      },
      dispose,
    };
  } catch {
    dispose();
    return null;
  }
}
