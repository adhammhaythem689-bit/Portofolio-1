import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const BG = 0x070b12;
const FLOOR_Y = -1.45;

const NOISE_GLSL = `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    return 0.55 * noise(p) + 0.28 * noise(p * 2.1) + 0.17 * noise(p * 4.3);
  }
`;

const canvas = document.getElementById('hero-canvas');
if (canvas) {
  try {
    init(canvas);
  } catch (e) {
    console.warn('3D hero unavailable, using the static background.', e);
    canvas.style.display = 'none';
  }
}

function brushedMetalMaps() {
  const w = 512, h = 64;
  const make = (paint) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    paint(img.data);
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 1);
    return t;
  };
  const rows = Array.from({ length: h }, () => Math.random());
  const roughness = make((d) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = 120 + rows[y] * 110 + Math.random() * 20;
      d[i + 3] = 255;
    }
  });
  const normal = make((d) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = 128;
      d[i + 1] = 128 + (rows[(y + 1) % h] - rows[y]) * 60;
      d[i + 2] = 255;
      d[i + 3] = 255;
    }
  });
  return { roughness, normal };
}

function init(canvas) {
  const container = canvas.parentElement;
  const small = container.clientWidth < 760;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.FogExp2(BG, 0.075);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;

  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);

  const key = new THREE.DirectionalLight(0xffe2bd, 3);
  key.position.set(3.5, 6, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 16 });
  key.shadow.radius = 7;
  key.shadow.bias = -0.0008;
  scene.add(key);

  const rim = new THREE.PointLight(0x3fc6ff, 26, 14, 2);
  rim.position.set(-3, 1.5, -2.5);
  scene.add(rim);

  const uTime = { value: 0 };
  const rig = new THREE.Group();
  scene.add(rig);

  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.62, small ? 24 : 40),
    new THREE.ShaderMaterial({
      uniforms: { uTime },
      vertexShader: `
        uniform float uTime;
        varying vec3 vP; varying vec3 vN; varying vec3 vV;
        ${NOISE_GLSL}
        void main() {
          vP = position;
          float n = fbm(position * 3.0 + uTime * 0.18);
          vec3 p = position * (0.94 + 0.16 * n);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uTime;
        varying vec3 vP; varying vec3 vN; varying vec3 vV;
        ${NOISE_GLSL}
        void main() {
          float n = fbm(vP * 4.2 + vec3(0.0, uTime * 0.22, 0.0));
          float veins = pow(1.0 - abs(n * 2.0 - 1.0), 7.0);
          float facing = max(dot(normalize(vN), normalize(vV)), 0.0);
          float fresnel = pow(1.0 - facing, 2.6);
          vec3 col = mix(vec3(0.01, 0.05, 0.10), vec3(0.03, 0.22, 0.36), n);
          col += vec3(0.10, 0.62, 1.0) * veins * 1.5;
          col += vec3(0.25, 0.75, 1.0) * fresnel * 1.3;
          col += vec3(0.9, 0.35, 0.12) * pow(facing, 3.0) * n * 0.25;
          gl_FragColor = vec4(col * 0.5, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
  );
  core.castShadow = true;
  rig.add(core);

  const maps = brushedMetalMaps();
  const steel = new THREE.MeshPhysicalMaterial({
    color: 0xaab4c0, metalness: 1, roughness: 0.55,
    roughnessMap: maps.roughness, normalMap: maps.normal,
    normalScale: new THREE.Vector2(0.35, 0.35), clearcoat: 0.25,
  });
  const bronze = steel.clone();
  bronze.color.set(0xd98a4a);

  const gimbals = [];
  let parent = rig;
  [[1.42, 0.075, steel], [1.17, 0.065, bronze], [0.93, 0.055, steel]].forEach(([r, t, mat], i) => {
    const g = new THREE.Group();
    const profile = [[r - t, -t], [r + t, -t], [r + t, t], [r - t, t], [r - t, -t]].map(([x, y]) => new THREE.Vector2(x, y));
    const ring = new THREE.Mesh(new THREE.LatheGeometry(profile, 128), mat);
    ring.rotation.x = Math.PI / 2;
    ring.castShadow = ring.receiveShadow = true;
    g.add(ring);
    const pin = new THREE.CylinderGeometry(t * 0.75, t * 0.75, 0.2, 20);
    [-1, 1].forEach((s) => {
      const m = new THREE.Mesh(pin, bronze);
      if (i % 2) { m.position.x = s * (r + 0.12); m.rotation.z = Math.PI / 2; } else { m.position.y = s * (r + 0.12); }
      m.castShadow = true;
      g.add(m);
    });
    parent.add(g);
    parent = g;
    gimbals.push(g);
  });

  const floorGeo = new THREE.CircleGeometry(14, 64);
  const layFloor = (mesh, lift) => {
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = FLOOR_Y + lift;
    scene.add(mesh);
    return mesh;
  };
  layFloor(new Reflector(floorGeo, { textureWidth: 1024, textureHeight: 1024, clipBias: 0.003, color: 0x6b7885 }), 0);
  layFloor(new THREE.Mesh(floorGeo, new THREE.ShaderMaterial({
    uniforms: { uTime, uBg: { value: new THREE.Color(BG) }, uCenter: { value: new THREE.Vector2() } },
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uBg; uniform vec2 uCenter;
      varying vec3 vW;
      ${NOISE_GLSL}
      void main() {
        float d = length(vW.xz - uCenter);
        vec2 q = vW.xz * 1.5;
        q += vec2(noise(vec3(q, uTime * 0.15)), noise(vec3(q + 7.0, uTime * 0.15))) * 0.9;
        float c = pow(1.0 - abs(noise(vec3(q * 1.6, uTime * 0.2)) * 2.0 - 1.0), 9.0);
        vec3 col = uBg + vec3(0.10, 0.50, 0.75) * c * exp(-d * d * 0.16) * 0.55;
        float cover = mix(0.72, 1.0, smoothstep(1.5, 7.5, d));
        gl_FragColor = vec4(col, cover);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })), 0.005);
  const shadowPlane = layFloor(new THREE.Mesh(floorGeo, new THREE.ShadowMaterial({ opacity: 0.55 })), 0.01);
  shadowPlane.receiveShadow = true;
  const floorCenter = scene.children.find((o) => o.material?.uniforms?.uCenter).material.uniforms.uCenter.value;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.38, 0.6, 0.75));
  composer.addPass(new OutputPass());

  const pointer = { x: 0, y: 0 };
  const eased = { x: 0, y: 0 };
  let camZ = 7;

  function pose(t) {
    eased.x += (pointer.x - eased.x) * 0.05;
    eased.y += (pointer.y - eased.y) * 0.05;
    uTime.value = t;
    gimbals[0].rotation.y = 0.5 + t * 0.16 + eased.x * 0.5;
    gimbals[1].rotation.x = 0.7 + t * 0.23 + eased.y * 0.5;
    gimbals[2].rotation.y = 0.9 + t * 0.31;
    core.rotation.y = t * 0.12;
    camera.position.set(eased.x * 0.35, 0.75 - eased.y * 0.2, camZ);
    camera.lookAt(0, -0.05, 0);
    composer.render();
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    const wide = w >= 900;
    camera.aspect = w / h;
    camZ = wide ? 6.6 : 8.6;
    camera.updateProjectionMatrix();
    rig.position.set(wide ? 1.75 : 0, wide ? 0.15 : 0.75, 0);
    floorCenter.set(rig.position.x, rig.position.z);
    key.target.position.copy(rig.position);
    key.target.updateMatrixWorld();
    key.position.set(rig.position.x + 3, 6, 3);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    if (still) pose(2);
  }
  new ResizeObserver(resize).observe(container);
  resize();
  if (still) return;

  window.addEventListener('pointermove', (e) => {
    pointer.x = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.y = (e.clientY / window.innerHeight - 0.5) * 2;
  }, { passive: true });

  const clock = new THREE.Clock();
  let elapsed = 2;
  new IntersectionObserver(([entry]) => {
    clock.getDelta();
    renderer.setAnimationLoop(entry.isIntersecting ? () => {
      elapsed += Math.min(clock.getDelta(), 0.05);
      pose(elapsed);
    } : null);
  }).observe(container);
}
