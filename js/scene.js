
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutlinePass } from "three/addons/postprocessing/OutlinePass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { createMaterials } from "./materials.js";
import { buildAllHardware } from "./hardware.js";
import { PART_MAP } from "./componentsData.js";
import {
  roundedRectShape, roundedRectHole, extrudeShape, addRing, addBox, addMesh,
  makeCanvasTexture, addTextPlane, TAU,
} from "./geometryUtils.js";

const HOME_VIEWS = {
  desktop: {
    position: [4.35, 2.65, 5.65],
    target: [0.65, 0.02, 0.18],
    fov: 31,
  },
  mobile: {
    position: [3.8, 3.0, 7.6],
    target: [0.15, 0.05, 0.22],
    fov: 39,
  },
  systems: {
    position: [7.0, 4.1, 7.6],
    target: [1.4, -0.05, 0.5],
    fov: 34,
  },
};

const PRESETS = {
  iso: { position: [4.35, 2.65, 5.65], target: [0.65, 0.02, 0.18], fov: 31 },
  front: { position: [0.05, 0.8, 5.7], target: [0, -0.02, 0.02], fov: 31 },
  rear: { position: [-0.05, 0.9, -5.7], target: [0, -0.02, 0.02], fov: 31 },
  left: { position: [-5.6, 0.8, 0.2], target: [0, -0.05, 0.02], fov: 31 },
  right: { position: [5.6, 0.8, 0.2], target: [0, -0.05, 0.02], fov: 31 },
  top: { position: [0.01, 5.8, 0.15], target: [0, 0, 0.05], fov: 31 },
  systems: { position: [7.0, 4.1, 7.6], target: [1.4, -0.05, 0.5], fov: 34 },
  axial: { position: [0.02, 0.22, 6.65], target: [0, 0.0, 0.0], fov: 27 },
  longitudinal: { position: [5.0, 2.05, 4.05], target: [0.0, 0.08, 0.12], fov: 31 },
};

function glowTexture() {
  return makeCanvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, "rgba(0,0,0,.5)");
    g.addColorStop(0.4, "rgba(0,0,0,.28)");
    g.addColorStop(0.75, "rgba(0,0,0,.08)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function capRoundedSquareFrame(outerW, outerH, innerW, innerH, radius, material, z) {
  const shape = roundedRectShape(outerW, outerH, radius);
  shape.holes.push(roundedRectHole(innerW, innerH, Math.max(0.02, radius - 0.03), 0, 0));
  const mesh = extrudeShape(shape, 0.012, material, 0.004, 32);
  mesh.position.z = z;
  return mesh;
}

// Screen-space studio backdrop: a soft key glow behind the scanner fading into a
// deep blue-black vignette. Per-pixel noise dithers the gradient to avoid banding.
function makeBackdropTexture() {
  const w = 1280;
  const h = 800;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, "#08111a");
  base.addColorStop(0.55, "#050c13");
  base.addColorStop(1, "#020509");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const glow = (x, y, r, stops) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    stops.forEach(([o, c]) => g.addColorStop(o, c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  };
  ctx.globalCompositeOperation = "lighter";
  glow(w * 0.5, h * 0.44, w * 0.46, [[0, "rgba(38, 86, 112, .42)"], [0.42, "rgba(20, 50, 70, .2)"], [1, "rgba(0,0,0,0)"]]);
  glow(w * 0.5, h * 0.05, w * 0.42, [[0, "rgba(90, 150, 185, .12)"], [1, "rgba(0,0,0,0)"]]);
  glow(w * 0.82, h * 0.62, w * 0.3, [[0, "rgba(120, 78, 40, .07)"], [1, "rgba(0,0,0,0)"]]);
  glow(w * 0.16, h * 0.58, w * 0.3, [[0, "rgba(70, 70, 150, .06)"], [1, "rgba(0,0,0,0)"]]);
  ctx.globalCompositeOperation = "source-over";
  const vignette = ctx.createRadialGradient(w * 0.5, h * 0.46, w * 0.22, w * 0.5, h * 0.5, w * 0.72);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,2,4,.72)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  const image = ctx.getImageData(0, 0, w, h);
  const data = image.data;
  let seed = 1337;
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const n = ((seed / 2147483647) - 0.5) * 3.2;
    data[i] += n; data[i + 1] += n; data[i + 2] += n;
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// Procedural engineering floor: anti-aliased minor/major grid, metrology rings with
// angular ticks around the isocentre and a soft pool of light. Additive so it reads
// as light on a dark floor and never occludes geometry.
function makeFloorMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uMinor: { value: new THREE.Color(0x3d6274) },
      uMajor: { value: new THREE.Color(0x6aa6bf) },
      uAccent: { value: new THREE.Color(0x7fd6ef) },
      uPool: { value: new THREE.Color(0x1d4a60) },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      uniform vec3 uAccent;
      uniform vec3 uPool;
      varying vec3 vWorld;
      float gridLine(vec2 p, float s, float w) {
        vec2 c = p / s;
        vec2 g = abs(fract(c - 0.5) - 0.5) / (fwidth(c) * w);
        return 1.0 - min(min(g.x, g.y), 1.0);
      }
      float ringLine(float r, float radius, float w) {
        return 1.0 - smoothstep(w, w + fwidth(r) * 1.5, abs(r - radius));
      }
      void main() {
        vec2 p = vWorld.xz;
        vec2 c = p - vec2(0.0, 0.35);
        float r = length(c);
        float fade = 1.0 - smoothstep(1.2, 7.6, r);
        float minor = gridLine(p, 0.25, 1.0) * 0.09;
        float major = gridLine(p, 1.0, 1.25) * 0.2;
        float rings = ringLine(r, 2.42, 0.004) * 0.42 + ringLine(r, 2.62, 0.0015) * 0.2 + ringLine(r, 3.6, 0.0015) * 0.12;
        float ang = atan(c.y, c.x) / 6.2831853 + 0.5;
        float tickMinor = step(0.86, fract(ang * 144.0)) * (1.0 - smoothstep(0.0, 0.035, abs(r - 2.66)));
        float tickMajor = step(0.8, fract(ang * 24.0)) * (1.0 - smoothstep(0.0, 0.07, abs(r - 2.7)));
        float ticks = (tickMinor * 0.22 + tickMajor * 0.4) * step(2.6, r);
        float pool = 1.0 - smoothstep(0.0, 3.0, length(c * vec2(1.0, 0.72)));
        vec3 col = (uMinor * minor + uMajor * major) * fade + uAccent * (rings + ticks) * (0.35 + 0.65 * fade) + uPool * pool * pool * 0.55;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export class MRIScene {
  constructor(host) {
    this.host = host;
    this.parts = new Map();
    this.partList = [];
    this.pickMeshes = [];
    this.clipMaterials = [];
    this.clock = 0;
    this.cameraTween = null;
    this.currentCameraType = "perspective";
    this.tableTarget = 1;
    this.tablePosition = 1;
    this.patientOffset = 0;
    this.autoRotateEnabled = false;
    this.clipPlane = null;
    this.selectionOutline = null;
    this.selectedId = null;
    this.hiddenIds = new Set();
    this.lowPerformance = false;
    this.disposables = [];
    this.viewInsets = { left: 0, right: 0, top: 0, bottom: 0 };
    this.viewOffset = new THREE.Vector2(0, 0);
    this.viewOffsetTarget = new THREE.Vector2(0, 0);
    this.outlinePart = null;
    this.shadowsDirty = true;
    this.initRenderer();
    this.initScene();
    this.initCamera();
    this.initControls();
    this.materials = createMaterials(this.renderer);
    this.initEnvironment();
    this.initLights();
    this.buildHardware();
    this.buildStage();
    this.buildSectionCaps();
    this.initComposer();
    this.initEvents();
    this.applyHomeView(false);
    this.resize();
  }

  initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    this.renderer.setClearColor(0x03070b, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Khronos PBR Neutral keeps the stable system colour coding (magnet blue,
    // gradient amber, RF violet/teal) close to its authored hue.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    this.host.appendChild(this.renderer.domElement);
  }

  initEnvironment() {
    // Neutral studio reflections (procedural, Three.js addon) blended with the
    // authored dark room map gives metals crisp, believable highlights.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.studioEnvironment = pmrem.fromScene(room, 0.035).texture;
    room.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) object.material.dispose();
    });
    pmrem.dispose();
    this.scene.environment = this.studioEnvironment;
    this.scene.environmentIntensity = 0.42;
    this.scene.background = makeBackdropTexture();
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x03070b, 0.018);
    this.root = new THREE.Group();
    this.root.name = "MRIteachingRoot";
    this.scene.add(this.root);
    this.machineRoot = new THREE.Group();
    this.machineRoot.name = "machine";
    this.root.add(this.machineRoot);
    this.physicsGroup = new THREE.Group();
    this.physicsGroup.name = "physicsOverlay";
    this.root.add(this.physicsGroup);
    this.sectionCaps = new THREE.Group();
    this.sectionCaps.name = "sectionCaps";
    this.root.add(this.sectionCaps);
  }

  initCamera() {
    const home = window.innerWidth < 900 ? HOME_VIEWS.mobile : HOME_VIEWS.desktop;
    this.perspCamera = new THREE.PerspectiveCamera(home.fov, window.innerWidth / window.innerHeight, 0.05, 80);
    this.perspCamera.position.set(home.position[0], home.position[1], home.position[2]);
    this.orthoCamera = new THREE.OrthographicCamera(-2.4, 2.4, 2.4, -2.4, 0.05, 80);
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.orthoCamera.zoom = 1;
    this.camera = this.perspCamera;
    this.cameraTarget = new THREE.Vector3(home.target[0], home.target[1], home.target[2]);
    this.perspCamera.lookAt(this.cameraTarget);
    this.orthoCamera.lookAt(this.cameraTarget);
    this.orthoCamera.updateProjectionMatrix();
  }

  initControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.cameraTarget);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.8;
    this.controls.enablePan = false;
    this.controls.minDistance = 2.3;
    this.controls.maxDistance = 18;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minZoom = 0.5;
    this.controls.maxZoom = 5;
    this.controls.autoRotate = this.autoRotateEnabled;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.update();
  }

  setAutoRotate(enabled) {
    this.autoRotateEnabled = Boolean(enabled);
    if (this.controls) this.controls.autoRotate = this.autoRotateEnabled;
  }

  initLights() {
    this.scene.add(new THREE.HemisphereLight(0x9cc0d6, 0x05080c, 0.42));
    const key = new THREE.DirectionalLight(0xeef7ff, 2.05);
    key.position.set(4.6, 8.4, 5.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -5.2;
    key.shadow.camera.right = 5.2;
    key.shadow.camera.top = 5.2;
    key.shadow.camera.bottom = -5.2;
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 22;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.025;
    key.shadow.radius = 6;
    key.shadow.blurSamples = 12;
    key.target.position.set(0.3, -0.6, 0.4);
    this.scene.add(key, key.target);
    this.keyLight = key;
    const fill = new THREE.DirectionalLight(0x6fa8cf, 1.05);
    fill.position.set(-5.5, 3.2, 4.0);
    this.scene.add(fill);
    // Cool rim from behind separates the gantry silhouette from the backdrop.
    const rim = new THREE.DirectionalLight(0x8fd0ff, 1.6);
    rim.position.set(-1.8, 4.2, -7.0);
    this.scene.add(rim);
    const warm = new THREE.PointLight(0xf3a36a, 5.2, 10, 2);
    warm.position.set(4.8, 1.1, 2.5);
    this.scene.add(warm);
    const cool = new THREE.PointLight(0x72d8ff, 3.0, 8, 2);
    cool.position.set(-2.2, 1.4, 2.8);
    this.scene.add(cool);
    // Soft light spilling out of the bore mouth (illustrative studio lighting only).
    const bore = new THREE.PointLight(0xa8e6ff, 0.95, 3.0, 2);
    bore.position.set(0, 0.05, 1.25);
    this.scene.add(bore);
  }

  buildHardware() {
    const descriptors = buildAllHardware(this.materials);
    descriptors.forEach((descriptor) => {
      const meta = PART_MAP.get(descriptor.id);
      if (!meta) return;
      const pivot = new THREE.Group();
      pivot.name = descriptor.id;
      const home = meta.home || [0, 0, 0];
      pivot.position.set(home[0], home[1], home[2]);
      pivot.add(descriptor.group);
      this.machineRoot.add(pivot);

      const cloneMap = new Map();
      const part = {
        id: descriptor.id,
        meta,
        pivot,
        group: descriptor.group,
        anchorLocal: new THREE.Vector3(...(descriptor.anchor || meta.anchor || [0, 0, 0])),
        homePosition: pivot.position.clone(),
        homeQuaternion: pivot.quaternion.clone(),
        homeEuler: pivot.rotation.clone(),
        explodeOffset: new THREE.Vector3(...(meta.explode || [0, 0, 0])),
        explodeRot: new THREE.Euler(...(meta.explodeRot || [0, 0, 0])),
        materials: [],
        pickMeshes: [],
        box: new THREE.Box3(),
        sphere: new THREE.Sphere(),
        hidden: false,
        offsetVisibility: 1,
      };

      descriptor.group.traverse((object) => {
        if (object.isMesh) {
          object.userData.partId = descriptor.id;
          part.pickMeshes.push(object);
          this.pickMeshes.push(object);
          this.applyPartMaterial(object, cloneMap, part, descriptor.id);
          if (object.geometry) object.geometry.computeBoundingSphere();
          // Only the floor receives shadows, so translucent shells never darken
          // the internal hardware they are meant to reveal.
          const mat = Array.isArray(object.material) ? object.material[0] : object.material;
          object.castShadow = Boolean(mat && !mat.transparent && !mat.isMeshBasicMaterial && descriptor.id !== "rf-room");
          object.receiveShadow = false;
        } else if (object.isLine || object.isLineSegments || object.isLineLoop) {
          this.applyPartMaterial(object, cloneMap, part, descriptor.id);
          object.userData.partId = descriptor.id;
        }
      });

      pivot.updateMatrixWorld(true);
      part.box.setFromObject(descriptor.group);
      part.box.getBoundingSphere(part.sphere);
      this.parts.set(descriptor.id, part);
      this.partList.push(part);
    });
  }

  applyPartMaterial(object, cloneMap, part, partId) {
    const source = Array.isArray(object.material) ? object.material : [object.material];
    const clones = source.map((original) => {
      if (!original) return original;
      if (cloneMap.has(original)) return cloneMap.get(original);
      const material = original.clone();
      material.userData = Object.assign({}, material.userData, {
        baseOpacity: original.opacity,
        baseTransparent: original.transparent,
        baseDepthWrite: original.depthWrite,
        baseColor: original.color ? original.color.clone() : null,
        baseEmissive: original.emissive ? original.emissive.clone() : null,
        baseEmissiveIntensity: original.emissiveIntensity !== undefined ? original.emissiveIntensity : 0,
        partId,
      });
      cloneMap.set(original, material);
      part.materials.push(material);
      this.clipMaterials.push(material);
      return material;
    });
    object.material = Array.isArray(object.material) ? clones : clones[0];
  }

  buildStage() {
    const stage = new THREE.Group();
    stage.name = "stage";
    this.scene.add(stage);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), makeFloorMaterial());
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.146;
    floor.renderOrder = -3;
    floor.userData.noRaycast = true;
    stage.add(floor);
    this.floor = floor;

    const shadowCatcher = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.55, transparent: true, depthWrite: false })
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = -1.142;
    shadowCatcher.receiveShadow = true;
    shadowCatcher.renderOrder = -2;
    stage.add(shadowCatcher);
    this.shadowCatcher = shadowCatcher;

    const contact = new THREE.Mesh(
      new THREE.PlaneGeometry(4.8, 4.8),
      new THREE.MeshBasicMaterial({
        map: glowTexture(),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        toneMapped: false,
      })
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = -1.139;
    contact.renderOrder = -1;
    stage.add(contact);

    // isocenter floor marker, small and technical
    const isoRing = new THREE.Mesh(
      new THREE.RingGeometry(0.095, 0.105, 64),
      new THREE.MeshBasicMaterial({ color: 0x7fb6c9, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })
    );
    isoRing.rotation.x = -Math.PI / 2;
    isoRing.position.set(0, -1.136, 0);
    stage.add(isoRing);

    this.stage = stage;
  }

  buildSectionCaps() {
    const M = this.materials;
    const transverse = new THREE.Group();
    const longitudinal = new THREE.Group();
    transverse.name = "transverseSectionCaps";
    longitudinal.name = "longitudinalSectionCaps";

    const z = 0.026;
    const y = 0;
    // Outer cover / chassis rim, represented as a thin rounded-square shell cross-section.
    const housingFrame = capRoundedSquareFrame(2.24, 2.08, 2.08, 1.92, 0.25, M.sectionHousing, z);
    transverse.add(housingFrame);
    // OVV, thermal shield, MLI, helium vessel
    addRing(transverse, 0.785, 0.86, M.sectionOVV, [0, 0, z + 0.002], [0, 0, 0], 128);
    addRing(transverse, 0.705, 0.742, M.sectionThermal, [0, 0, z + 0.004], [0, 0, 0], 128);
    addRing(transverse, 0.755, 0.78, M.sectionThermal, [0, 0, z + 0.003], [0, 0, 0], 128);
    addRing(transverse, 0.555, 0.618, M.sectionHelium, [0, 0, z + 0.005], [0, 0, 0], 128);
    addRing(transverse, 0.505, 0.55, M.sectionShield, [0, 0, z + 0.006], [0, 0, 0], 128);
    addRing(transverse, 0.699, 0.714, M.sectionShield, [0, 0, z + 0.005], [0, 0, 0], 128);
    // gradient support and shims
    addRing(transverse, 0.37, 0.458, M.sectionGradient, [0, 0, z + 0.008], [0, 0, 0], 128);
    addRing(transverse, 0.462, 0.476, M.sectionShim, [0, 0, z + 0.009], [0, 0, 0], 128);
    // RF shield, body coil, head array and bore
    addRing(transverse, 0.348, 0.358, M.sectionShield, [0, 0, z + 0.011], [0, 0, 0], 128);
    addRing(transverse, 0.307, 0.325, M.sectionRF, [0, 0, z + 0.012], [0, 0, 0], 128);
    addRing(transverse, 0.158, 0.183, M.sectionReceive, [0, 0, z + 0.013], [0, 0, 0], 96);
    addRing(transverse, 0.366, 0.405, M.sectionBore, [0, 0, z + 0.007], [0, 0, 0], 128);
    // conductor cross-sections at z=0 (dots, not volumes)
    const dotGeo = new THREE.CircleGeometry(0.006, 16);
    for (let i = 0; i < 16; i += 1) {
      const a = (TAU * i) / 16;
      addMesh(transverse, dotGeo, M.sectionRF, [Math.cos(a) * 0.317, Math.sin(a) * 0.317, z + 0.018]);
    }
    for (let i = 0; i < 8; i += 1) {
      const a = (TAU * i) / 8;
      addMesh(transverse, new THREE.CircleGeometry(0.005, 16), M.sectionGradient, [Math.cos(a) * 0.405, Math.sin(a) * 0.405, z + 0.019]);
    }

    // Central air / bore area marker
    addRing(transverse, 0.012, 0.016, M.sectionBore, [0, 0, z + 0.02], [0, 0, 0], 64);

    // Longitudinal section: a dark cut-plane card plus wall bands and an explicit envelope.
    const sectionShape = roundedRectShape(1.72, 2.06, 0.23);
    const sectionPlate = new THREE.Mesh(
      new THREE.ShapeGeometry(sectionShape, 40),
      new THREE.MeshBasicMaterial({ color: 0x061018, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
    );
    sectionPlate.rotation.y = Math.PI / 2;
    sectionPlate.position.x = 0.006;
    longitudinal.add(sectionPlate);
    const outlinePoints = sectionShape.getPoints(80).map((point) => new THREE.Vector3(0.03, point.y, -point.x));
    const sectionOutline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(outlinePoints),
      new THREE.LineBasicMaterial({ color: 0x7daec2, transparent: true, opacity: 0.55, depthTest: false })
    );
    sectionOutline.renderOrder = 22;
    longitudinal.add(sectionOutline);
    for (const z of [-0.845, 0.845]) {
      addBox(longitudinal, 0.018, 2.02, 0.026, M.sectionHousing, [0.028, 0, z], 0.004);
    }
    for (const y of [-0.36, 0.36]) {
      addBox(longitudinal, 0.018, 0.012, 1.68, M.sectionBore, [0.03, y, 0], 0.003);
    }

    // Longitude section at x=0: top/bottom wall bands along Z.
    const addBand = (inner, outer, length, material, zOff = 0, yOff = 0) => {
      const thickness = outer - inner;
      for (const sign of [-1, 1]) {
        addBox(longitudinal, 0.014, thickness, length, material, [0.014, sign * (inner + thickness / 2) + yOff, zOff], 0.003);
      }
    };
    addBand(0.98, 1.04, 1.7, M.sectionHousing);
    addBand(0.785, 0.86, 1.62, M.sectionOVV);
    addBand(0.705, 0.742, 1.48, M.sectionThermal);
    addBand(0.755, 0.78, 1.36, M.sectionThermal);
    addBand(0.555, 0.618, 1.24, M.sectionHelium);
    addBand(0.505, 0.55, 1.18, M.sectionShield);
    addBand(0.699, 0.714, 1.16, M.sectionShield);
    addBand(0.37, 0.458, 1.34, M.sectionGradient);
    addBand(0.462, 0.476, 1.08, M.sectionShim);
    addBand(0.348, 0.358, 1.03, M.sectionShield);
    addBand(0.307, 0.325, 1.02, M.sectionRF);
    addBand(0.158, 0.183, 0.43, M.sectionReceive, -0.01);
    addBand(0.366, 0.405, 2.04, M.sectionBore);
    // Patient table strip
    addBox(longitudinal, 0.018, 0.07, 2.9, M.sectionHousing, [0.014, -0.32, 0.97], 0.005);
    addBox(longitudinal, 0.018, 0.025, 2.75, M.sectionReceive, [0.014, -0.263, 0.97], 0.004);
    // Signal axis / center line
    for (const sign of [-1, 1]) {
      addBox(longitudinal, 0.008, 0.002, 1.95, M.sectionBore, [0.022, sign * 0.006, 0], 0.001);
    }

    transverse.visible = false;
    longitudinal.visible = false;
    this.sectionCaps.add(transverse, longitudinal);
    this.transverseCaps = transverse;
    this.longitudinalCaps = longitudinal;
  }

  setSectionCaps(kind) {
    this.transverseCaps.visible = kind === "transverse";
    this.longitudinalCaps.visible = kind === "longitudinal";
  }

  setClipping(mode, partFilter = null) {
    let plane = null;
    if (mode === "longitudinal") plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    if (mode === "transverse") plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
    if (mode === "cutaway") plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    this.clipPlane = plane;
    this.parts.forEach((part) => {
      const apply = plane && (!partFilter || partFilter.has(part.id));
      part.materials.forEach((material) => {
        material.clippingPlanes = apply ? [plane] : [];
        material.clipShadows = true;
        material.needsUpdate = true;
      });
    });
  }

  setTablePosition(value) {
    this.tableTarget = value;
  }

  updateTable(dt) {
    this.tablePosition = THREE.MathUtils.damp(this.tablePosition, this.tableTarget, 3.2, dt);
    const table = this.parts.get("patient-table");
    if (table && table.group.userData.tablePallet) {
      const pallet = table.group.userData.tablePallet;
      pallet.position.z = (1 - this.tablePosition) * 1.05;
    }
  }

  getPatientOffset() {
    return (1 - this.tablePosition) * 1.05;
  }

  setHomeViewForViewport(animate = true) {
    const view = window.innerWidth < 900 ? HOME_VIEWS.mobile : HOME_VIEWS.desktop;
    this.setView(view, animate ? 750 : 0);
  }

  applyHomeView(animate = false) {
    this.setHomeViewForViewport(animate);
  }

  setView(view, duration = 760, ease = "inOutCubic") {
    if (!view) return;
    const currentCam = this.camera;
    const target = new THREE.Vector3(view.target[0], view.target[1], view.target[2]);
    if (this.currentCameraType === "perspective" && view.fov) {
      currentCam.fov = view.fov;
      currentCam.updateProjectionMatrix();
    }
    const position = new THREE.Vector3(view.position[0], view.position[1], view.position[2]);
    if (duration <= 0) {
      currentCam.position.copy(position);
      this.controls.target.copy(target);
      this.cameraTarget.copy(target);
      currentCam.lookAt(target);
      this.controls.update();
      return;
    }
    this.cameraTween = {
      startPos: currentCam.position.clone(),
      endPos: position.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: target.clone(),
      startTime: performance.now(),
      duration,
      ease,
    };
    this.controls.enabled = false;
  }

  setCameraPreset(name, duration = 760) {
    const preset = PRESETS[name];
    if (!preset) return;
    if (window.innerWidth < 760) {
      const factor = name === "axial" ? 1.85 : name === "longitudinal" ? 1.55 : name === "systems" ? 1.0 : name === "top" ? 1.35 : 1.3;
      const target = new THREE.Vector3(preset.target[0], preset.target[1], preset.target[2]);
      const position = new THREE.Vector3(preset.position[0], preset.position[1], preset.position[2]);
      position.sub(target).multiplyScalar(factor).add(target);
      this.setView({ position: position.toArray(), target: preset.target, fov: preset.fov }, duration);
      return;
    }
    this.setView(preset, duration);
  }

  focusPart(id, duration = 760) {
    const part = this.parts.get(id);
    if (!part) return;
    const box = new THREE.Box3().setFromObject(part.group);
    const center = box.getCenter(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(0.18, sphere.radius);
    const currentDirection = this.camera.position.clone().sub(this.controls.target).normalize();
    const desiredDistance = THREE.MathUtils.clamp(radius * 3.2, 2.5, 8.4);
    const position = center.clone().add(currentDirection.multiplyScalar(desiredDistance));
    if (this.currentCameraType === "perspective") {
      this.setView({ position: position.toArray(), target: center.toArray(), fov: this.camera.fov }, duration);
    } else {
      this.setView({ position: position.toArray(), target: center.toArray() }, duration);
    }
  }

  setCameraType(type) {
    if (type === this.currentCameraType) return;
    const target = this.controls.target.clone();
    const direction = this.camera.position.clone().sub(target).normalize();
    const oldZoom = type === "orthographic" ? 1 : this.camera.zoom;
    this.currentCameraType = type;
    if (type === "orthographic") {
      const aspect = window.innerWidth / window.innerHeight;
      this.orthoCamera.left = -2.2 * aspect;
      this.orthoCamera.right = 2.2 * aspect;
      this.orthoCamera.top = 2.2;
      this.orthoCamera.bottom = -2.2;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(target.clone().add(direction.multiplyScalar(8.5)));
      this.orthoCamera.lookAt(target);
      this.orthoCamera.updateProjectionMatrix();
      this.camera = this.orthoCamera;
    } else {
      this.perspCamera.position.copy(target.clone().add(direction.multiplyScalar(7.5)));
      this.perspCamera.lookAt(target);
      this.perspCamera.updateProjectionMatrix();
      this.camera = this.perspCamera;
    }
    this.replaceControls(target);
    if (this.renderPass) this.renderPass.camera = this.camera;
    if (this.outlinePass) this.outlinePass.renderCamera = this.camera;
    this.applyViewOffset();
  }

  replaceControls(target) {
    if (this.controls) {
      this.controls.dispose();
    }
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.8;
    this.controls.enablePan = false;
    this.controls.minDistance = 2.3;
    this.controls.maxDistance = 18;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minZoom = 0.5;
    this.controls.maxZoom = 5;
    this.controls.autoRotate = this.autoRotateEnabled;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.update();
  }

  setVisibility(id, visible) {
    const part = this.parts.get(id);
    if (!part) return;
    part.pivot.visible = visible;
    if (visible) part.hidden = false;
    else part.hidden = true;
  }

  setAllVisibility(visible) {
    this.parts.forEach((part) => {
      part.pivot.visible = visible;
      part.hidden = !visible;
    });
  }

  isolatePart(id) {
    this.parts.forEach((part) => {
      part.pivot.visible = part.id === id;
    });
  }

  resetVisibility() {
    this.parts.forEach((part) => {
      part.pivot.visible = !part.hidden;
    });
  }

  setPartOpacity(part, opacity, options = {}) {
    const base = options.baseOpacity !== undefined ? options.baseOpacity : 1;
    part.materials.forEach((material) => {
      const orig = material.userData.baseOpacity !== undefined ? material.userData.baseOpacity : 1;
      const targetOpacity = orig * base * opacity;
      material.opacity = targetOpacity;
      const needsTransparency = material.userData.baseTransparent || targetOpacity < 0.999;
      if (material.transparent !== needsTransparency) {
        material.transparent = needsTransparency;
        material.needsUpdate = true;
      }
      material.depthWrite = targetOpacity > 0.92 && material.userData.baseDepthWrite !== false;
    });
  }

  restorePartMaterials(part) {
    part.materials.forEach((material) => {
      material.opacity = material.userData.baseOpacity;
      material.transparent = material.userData.baseTransparent;
      material.depthWrite = material.userData.baseDepthWrite;
      if (material.emissive && material.userData.baseEmissive) {
        material.emissive.copy(material.userData.baseEmissive);
        material.emissiveIntensity = material.userData.baseEmissiveIntensity;
      }
      material.needsUpdate = true;
    });
  }

  highlightPart(part, selected = true) {
    part.materials.forEach((material) => {
      if (!material.emissive) return;
      if (!material.userData.baseEmissive) material.userData.baseEmissive = material.emissive.clone();
      if (!material.userData.baseEmissiveIntensity && material.emissiveIntensity !== undefined) {
        material.userData.baseEmissiveIntensity = material.emissiveIntensity;
      }
      if (selected) {
        material.emissive.setHex(0x10353f);
        material.emissiveIntensity = Math.max(material.userData.baseEmissiveIntensity || 0, 0.45);
      } else {
        material.emissive.copy(material.userData.baseEmissive);
        material.emissiveIntensity = material.userData.baseEmissiveIntensity || 0;
      }
    });
  }

  buildOutline(part) {
    if (part.outlineMeshes) return part.outlineMeshes;
    const material = new THREE.MeshBasicMaterial({
      color: 0x8dd9ec,
      transparent: true,
      opacity: 0.25,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const meshes = [];
    part.group.traverse((object) => {
      if (!object.isMesh) return;
      if (object.material && object.material.transparent) return;
      if (!object.geometry) return;
      const ghost = new THREE.Mesh(object.geometry, material);
      ghost.position.copy(object.position);
      ghost.quaternion.copy(object.quaternion);
      ghost.scale.copy(object.scale).multiplyScalar(1.017);
      ghost.visible = false;
      ghost.renderOrder = 20;
      ghost.userData.noRaycast = true;
      object.parent.add(ghost);
      meshes.push(ghost);
    });
    part.outlineMeshes = meshes;
    part.outlineMaterial = material;
    return meshes;
  }

  setSelectionOutline(part, visible) {
    if (!part) return;
    if (visible) this.outlinePart = part;
    else if (this.outlinePart === part) this.outlinePart = null;
    this.refreshOutline();
  }

  // Glowing edge outline via OutlinePass. Its mask shader ignores clipping planes,
  // so clipped parts (sections / cutaway) fall back to the clip-aware ghost shell.
  refreshOutline() {
    const part = this.outlinePart;
    const clipped = Boolean(part && part.materials.some((m) => m.clippingPlanes && m.clippingPlanes.length));
    const usePass = Boolean(part && this.composer && !this.lowPerformance && !clipped);
    if (this.outlinePass) this.outlinePass.selectedObjects = usePass ? part.pickMeshes.slice() : [];
    this.parts.forEach((entry) => {
      if (!entry.outlineMeshes && !(entry === part && !usePass)) return;
      const show = entry === part && !usePass;
      const meshes = this.buildOutline(entry);
      entry.outlineMaterial.clippingPlanes = this.clipPlane && show ? [this.clipPlane] : [];
      entry.outlineMaterial.needsUpdate = true;
      meshes.forEach((mesh) => { mesh.visible = show; });
    });
  }

  initComposer() {
    const size = this.renderer.getSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);
    this.outlinePass = new OutlinePass(new THREE.Vector2(size.x, size.y), this.scene, this.camera);
    this.outlinePass.edgeStrength = 3.4;
    this.outlinePass.edgeGlow = 0.9;
    this.outlinePass.edgeThickness = 1.6;
    this.outlinePass.visibleEdgeColor.set(0x9ae8ff);
    this.outlinePass.hiddenEdgeColor.set(0x4fa6c4);
    this.composer.addPass(this.outlinePass);
    // High threshold: only genuinely bright emitters (status rings, active coil
    // highlights, physics vectors) bloom; painted metal stays crisp.
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.22, 0.45, 1.35);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  setViewInsets(insets, immediate = false) {
    this.viewInsets = Object.assign({ left: 0, right: 0, top: 0, bottom: 0 }, insets);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = (this.viewInsets.left + (w - this.viewInsets.right)) / 2;
    const cy = (this.viewInsets.top + (h - this.viewInsets.bottom)) / 2;
    this.viewOffsetTarget.set(w / 2 - cx, h / 2 - cy);
    if (immediate) {
      this.viewOffset.copy(this.viewOffsetTarget);
      this.applyViewOffset();
    }
  }

  // Shift the projection centre into the free viewport between the floating
  // panels, so the scanner is framed where the user can actually see it.
  applyViewOffset() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    [this.perspCamera, this.orthoCamera].forEach((camera) => {
      camera.setViewOffset(w, h, this.viewOffset.x, this.viewOffset.y, w, h);
    });
  }

  playIntro(duration = 2600) {
    const home = window.innerWidth < 900 ? HOME_VIEWS.mobile : HOME_VIEWS.desktop;
    const target = new THREE.Vector3(...home.target);
    const end = new THREE.Vector3(...home.position);
    const offset = end.clone().sub(target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta -= 0.85;
    spherical.phi = Math.max(0.35, spherical.phi - 0.32);
    spherical.radius *= 1.75;
    const start = new THREE.Vector3().setFromSpherical(spherical).add(target);
    this.camera.position.copy(start);
    this.controls.target.copy(target);
    this.camera.lookAt(target);
    this.setView(home, duration, "outQuint");
  }

  markShadowsDirty() {
    this.shadowsDirty = true;
  }

  fitPartIds(ids, duration = 850, margin = 1.35) {
    const box = new THREE.Box3();
    ids.forEach((id) => {
      const part = this.parts.get(id);
      if (!part) return;
      const partBox = new THREE.Box3().setFromObject(part.group);
      if (!partBox.isEmpty()) box.union(partBox);
    });
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(0.25, sphere.radius);
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    if (this.currentCameraType === "perspective") {
      const verticalFov = (this.camera.fov * Math.PI) / 180;
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * aspect);
      const fitFov = Math.min(verticalFov, horizontalFov);
      const distance = radius / Math.sin(fitFov / 2) * margin;
      this.setView({ position: center.clone().add(direction.multiplyScalar(distance)).toArray(), target: center.toArray(), fov: this.camera.fov }, duration);
    } else {
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      const desiredHeight = radius * 2 * margin;
      const zoomHeight = 4.4 / desiredHeight;
      const zoomWidth = (4.4 * aspect) / (radius * 2 * margin);
      this.orthoCamera.zoom = Math.max(0.3, Math.min(zoomHeight, zoomWidth));
      this.orthoCamera.updateProjectionMatrix();
      this.setView({ position: center.clone().add(direction.multiplyScalar(radius * 6)).toArray(), target: center.toArray() }, duration);
    }
  }

  getPartAnchor(id) {
    const part = this.parts.get(id);
    if (!part) return null;
    const vector = part.anchorLocal.clone();
    part.pivot.localToWorld(vector);
    return vector;
  }

  getPartCenter(id) {
    const part = this.parts.get(id);
    if (!part) return null;
    const box = new THREE.Box3().setFromObject(part.group);
    return box.getCenter(new THREE.Vector3());
  }

  projectPosition(position) {
    const p = position.clone().project(this.camera);
    return {
      x: (p.x * 0.5 + 0.5) * window.innerWidth,
      y: (-p.y * 0.5 + 0.5) * window.innerHeight,
      z: p.z,
    };
  }

  initEvents() {
    this.onResize = this.resize.bind(this);
    window.addEventListener("resize", this.onResize, { passive: true });
    this.onPointerDown = () => {
      if (this.cameraTween) {
        this.cameraTween = null;
        this.controls.enabled = true;
      }
    };
    this.renderer.domElement.addEventListener("pointerdown", this.onPointerDown, { passive: true });
  }

  update(dt, now) {
    if (this.cameraTween) {
      const tween = this.cameraTween;
      const t = THREE.MathUtils.clamp((now - tween.startTime) / tween.duration, 0, 1);
      const e = tween.ease === "outQuint"
        ? 1 - Math.pow(1 - t, 5)
        : (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      // Orbit along a spherical arc around the moving target instead of a straight
      // line, so preset changes sweep around the gantry rather than through it.
      if (!tween.s0) {
        tween.s0 = new THREE.Spherical().setFromVector3(tween.startPos.clone().sub(tween.startTarget));
        tween.s1 = new THREE.Spherical().setFromVector3(tween.endPos.clone().sub(tween.endTarget));
        let dTheta = tween.s1.theta - tween.s0.theta;
        dTheta = ((dTheta + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
        tween.dTheta = dTheta;
        tween.sTmp = new THREE.Spherical();
        tween.vTmp = new THREE.Vector3();
      }
      this.controls.target.lerpVectors(tween.startTarget, tween.endTarget, e);
      tween.sTmp.set(
        THREE.MathUtils.lerp(tween.s0.radius, tween.s1.radius, e),
        THREE.MathUtils.lerp(tween.s0.phi, tween.s1.phi, e),
        tween.s0.theta + tween.dTheta * e
      );
      this.camera.position.copy(this.controls.target).add(tween.vTmp.setFromSpherical(tween.sTmp));
      this.camera.lookAt(this.controls.target);
      if (t >= 1) {
        this.camera.position.copy(tween.endPos);
        this.controls.target.copy(tween.endTarget);
        this.cameraTween = null;
        this.controls.enabled = true;
        this.controls.update();
      }
    } else {
      this.controls.update();
    }
    if (this.viewOffset.distanceToSquared(this.viewOffsetTarget) > 0.01) {
      const k = 1 - Math.exp(-dt * 7);
      this.viewOffset.lerp(this.viewOffsetTarget, k);
      this.applyViewOffset();
    }
    if (this.outlinePass && this.outlinePass.selectedObjects.length) {
      this.outlinePass.edgeStrength = 3.2 + Math.sin(now * 0.0026) * 0.9;
    }
    this.updateTable(dt);
    this.cameraTarget.copy(this.controls.target);
  }

  render() {
    if (this.shadowsDirty || this.renderer.shadowMap.needsUpdate) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowsDirty = false;
    }
    if (this.composer && !this.lowPerformance) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ratio = this.lowPerformance ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setPixelRatio(Math.min(ratio, 1.75));
      this.composer.setSize(w, h);
    }
    const lowShadows = this.lowPerformance;
    if (this.keyLight && this.keyLight.castShadow === lowShadows) {
      this.keyLight.castShadow = !lowShadows;
      this.shadowsDirty = true;
    }
    if (this.shadowCatcher) this.shadowCatcher.visible = !lowShadows;
    const aspect = w / h;
    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();
    const half = 2.2;
    this.orthoCamera.left = -half * aspect;
    this.orthoCamera.right = half * aspect;
    this.orthoCamera.top = half;
    this.orthoCamera.bottom = -half;
    this.orthoCamera.updateProjectionMatrix();
    this.setViewInsets(this.viewInsets, true);
    this.refreshOutline();
  }

  dispose() {
    window.removeEventListener("resize", this.onResize);
    this.renderer.domElement.removeEventListener("pointerdown", this.onPointerDown);
    this.controls.dispose();
    this.scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        const mats = Array.isArray(object.material) ? object.material : [object.material];
        mats.forEach((m) => {
          if (m.map) m.map.dispose();
          m.dispose();
        });
      }
    });
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}
