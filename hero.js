import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const canvas = document.getElementById('hero-canvas');
const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

if (canvas && window.WebGLRenderingContext && !prefersReduced) {
  try {
    init();
  } catch (e) {
    console.warn('Hero scene failed, falling back to static background.', e);
    canvas.style.display = 'none';
  }
}

// ---------- lightweight value-noise (no external dependency) ----------
function hash3(x, y, z) {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
}
function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const lerp = (a, b, t) => a + (b - a) * t;
  const c000 = hash3(xi, yi, zi), c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi), c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1), c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1), c111 = hash3(xi + 1, yi + 1, zi + 1);
  const x00 = lerp(c000, c100, u), x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u), x11 = lerp(c011, c111, u);
  const y0 = lerp(x00, x10, v), y1 = lerp(x01, x11, v);
  return lerp(y0, y1, w) * 2 - 1;
}

function displaceGeometry(geo, amp) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = noise3(x * 1.8, y * 1.8, z * 1.8);
    const scale = 1 + n * amp;
    pos.setXYZ(i, x * scale, y * scale, z * scale);
  }
  pos.needsUpdate = true;
}

function makeTexture(size, painter) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      painter(img.data, (y * size + x) * 4, x, y);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeNormalTexture(size) {
  return makeTexture(size, (d, i, x, y) => {
    const nx = noise3(x * 0.08, y * 0.08, 0);
    const ny = noise3(x * 0.08, y * 0.08, 10);
    d[i] = 128 + nx * 60;
    d[i + 1] = 128 + ny * 60;
    d[i + 2] = 255;
    d[i + 3] = 255;
  });
}

function makeRoughnessTexture(size) {
  return makeTexture(size, (d, i, x, y) => {
    const n = (noise3(x * 0.05, y * 0.05, 5) + 1) * 0.5;
    const v = 70 + n * 150;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  });
}

function makeAOTexture(size) {
  // crude ambient-occlusion-like darkening: cellular noise, darker in "crevices"
  return makeTexture(size, (d, i, x, y) => {
    const n = (noise3(x * 0.04, y * 0.04, 20) + 1) * 0.5;
    const v = Math.pow(n, 1.4) * 255;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  });
}

function makeCausticTexture(size) {
  // stylised animated light-pattern (not literal water) projected onto the reflective floor
  return makeTexture(size, (d, i, x, y) => {
    const n1 = noise3(x * 0.06, y * 0.06, 0);
    const n2 = noise3(x * 0.03, y * 0.03, 50);
    const v = Math.max(0, Math.sin((n1 + n2) * 6) * 255);
    d[i] = 150;
    d[i + 1] = 220;
    d[i + 2] = 255;
    d[i + 3] = v;
  });
}

function makeParticles(count) {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = 2.5 + Math.random() * 3.5;
    const theta = Math.random() * Math.PI * 2;
    const y = (Math.random() - 0.3) * 3;
    positions[i * 3] = Math.cos(theta) * r;
    positions[i * 3 + 1] = y + 0.5;
    positions[i * 3 + 2] = Math.sin(theta) * r;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0x8fd6ff, size: 0.02, transparent: true, opacity: 0.6,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  return new THREE.Points(geo, mat);
}

function init() {
  const container = canvas.parentElement;
  const isSmall = container.clientWidth < 640;
  const width = container.clientWidth;
  const height = container.clientHeight;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, isSmall ? 1.5 : 2));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap; // soft directional shadow
  renderer.toneMapping = THREE.ACESFilmicToneMapping; // ACES filmic tone mapping
  renderer.toneMappingExposure = 0.95;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060a14);
  scene.fog = new THREE.FogExp2(0x060a14, isSmall ? 0.07 : 0.055); // volumetric-style depth fog

  const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
  camera.position.set(0, 1.6, 6.5);
  camera.lookAt(0, 0.6, 0);

  // ---- Lights ----
  scene.add(new THREE.HemisphereLight(0x8ab4ff, 0x0b0e14, 0.55));

  const key = new THREE.DirectionalLight(0xfff1d6, 2.2);
  key.position.set(4, 6, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 20;
  key.shadow.radius = 6;
  key.shadow.bias = -0.0015;
  scene.add(key);

  const rimLight = new THREE.PointLight(0x4fd1ff, 6, 12, 2);
  rimLight.position.set(-3, 2, -3);
  scene.add(rimLight);

  // ---- Core geometry: procedurally displaced icosahedron ----
  const normalMap = makeNormalTexture(256);
  normalMap.repeat.set(3, 3);
  const roughnessMap = makeRoughnessTexture(256);
  roughnessMap.repeat.set(3, 3);
  const aoMap = makeAOTexture(256);

  const geo = new THREE.IcosahedronGeometry(1.35, 24);
  displaceGeometry(geo, 0.065); // procedural noise displacement
  geo.computeVertexNormals();
  geo.setAttribute('uv2', new THREE.BufferAttribute(geo.attributes.uv.array, 2));

  const material = new THREE.MeshPhysicalMaterial({
    color: 0x1c2b45,
    metalness: 0.35,
    roughness: 0.42,
    roughnessMap,
    normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    aoMap,
    aoMapIntensity: 1.0,
    clearcoat: 0.6,
    clearcoatRoughness: 0.25,
    sheen: 1.0,
    sheenColor: new THREE.Color(0x6fb8ff),
    sheenRoughness: 0.8,
    transmission: 0.03, // soft translucency, a practical stand-in for subsurface scattering in a realtime renderer
    thickness: 0.6,
    ior: 1.3,
    emissive: 0x08203a,
    emissiveIntensity: 0.22,
  });

  const core = new THREE.Mesh(geo, material);
  core.castShadow = true;
  core.receiveShadow = true;
  core.position.y = 0.9;
  scene.add(core);

  // ---- Fresnel rim-light shell (feeds the bloom pass) ----
  const rimShell = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.42, 24),
    new THREE.ShaderMaterial({
      uniforms: { glowColor: { value: new THREE.Color(0x5fd4ff) } },
      vertexShader: `
        varying float vFresnel;
        void main() {
          vec3 n = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 v = normalize(-mv.xyz);
          vFresnel = pow(1.0 - max(dot(n, v), 0.0), 3.2);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying float vFresnel;
        uniform vec3 glowColor;
        void main() {
          gl_FragColor = vec4(glowColor, vFresnel * 0.55);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  rimShell.position.copy(core.position);
  scene.add(rimShell);

  // ---- Reflective floor (planar reflection) ----
  const floor = new Reflector(new THREE.CircleGeometry(9, 64), {
    clipBias: 0.003,
    textureWidth: width * Math.min(window.devicePixelRatio, 2),
    textureHeight: height * Math.min(window.devicePixelRatio, 2),
    color: 0x0a0f1a,
  });
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.55;
  scene.add(floor);

  // stylised moving "caustic" light pattern on the floor
  const causticTex = makeCausticTexture(256);
  causticTex.repeat.set(4, 4);
  const caustic = new THREE.Mesh(
    new THREE.CircleGeometry(4.5, 48),
    new THREE.MeshBasicMaterial({
      map: causticTex, transparent: true, opacity: 0.11,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  caustic.rotation.x = -Math.PI / 2;
  caustic.position.y = -0.54;
  scene.add(caustic);

  // ---- Ambient particles ----
  const particles = makeParticles(isSmall ? 120 : 260);
  scene.add(particles);

  // ---- Postprocessing: bloom ----
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.45, 0.5, 0.25);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  function onResize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
  }
  window.addEventListener('resize', onResize);

  let mx = 0, my = 0;
  container.addEventListener('pointermove', (e) => {
    const r = container.getBoundingClientRect();
    mx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    my = ((e.clientY - r.top) / r.height - 0.5) * 2;
  });

  const clock = new THREE.Clock();
  function animate() {
    const t = clock.getElapsedTime();
    core.rotation.y = t * 0.22 + mx * 0.3;
    core.rotation.x = Math.sin(t * 0.3) * 0.08 + my * 0.15;
    rimShell.rotation.copy(core.rotation);
    causticTex.offset.set(t * 0.015, t * 0.01);
    particles.rotation.y = t * 0.03;
    rimLight.position.x = Math.sin(t * 0.5) * 4;
    rimLight.position.z = Math.cos(t * 0.5) * 4;

    composer.render();
    requestAnimationFrame(animate);
  }
  animate();
}
