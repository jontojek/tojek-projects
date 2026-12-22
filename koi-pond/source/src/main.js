// ============================================================================
// src/main.js — Example 12: Pilgrim Pond & Golden Koi (Pure Three.js + Libraries)
// Stack:
//   - Three.js r187 (ES modules, bundled via esbuild -> bundle.js)
//   - @dgreenheck/ez-tree (gnarled overhanging autumn maple tree with connected twigs)
//   - three-custom-shader-material/vanilla (PBR + custom GLSL for koi, pond bed, wet rocks)
//   - n8ao (N8AOPostPass real-time screen-space contact AO)
//   - postprocessing (EffectComposer HalfFloat HDR, BloomEffect, custom CinemaGradeEffect)
//   - CC0 Poly Haven autumn_forest_04_2k.hdr + 6 real 1K PBR texture sets
// ============================================================================

import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import CustomShaderMaterial from 'three-custom-shader-material/vanilla';
import { N8AOPostPass } from 'n8ao';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, Effect, BlendFunction } from 'postprocessing';

import {
  KOI_CSM_VERT, KOI_CSM_FRAG,
  BED_CSM_VERT, BED_CSM_FRAG,
  ROCK_CSM_VERT, ROCK_CSM_FRAG,
  WATER_VERT, CINEMA_POST_FRAG
} from './shaders.js';

import {
  mulberry32,
  pondFloorHeight,
  makeSculptedBoulderGeo,
  makeFlatSlateSlabGeo,
  buildPilgrimWagonWheel,
  buildKettleGrill,
  buildBeerCan,
  buildGalvanizedBucket,
  buildEzTreeAutumnMaple,
  buildKoiGeometry,
  makeKoiPatternTexture
} from './props.js';

// Custom postprocessing Effect implementing Tykra Cinema Optics + AgX/ACES + Before/After Wipe
class CinemaGradeEffect extends Effect {
  constructor(beforeTex) {
    super('CinemaGradeEffect', CINEMA_POST_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['uBeforeTex',        new THREE.Uniform(beforeTex)],
        ['uLensDistortion',   new THREE.Uniform(0.06)],
        ['uChromaticAberr',   new THREE.Uniform(0.14)],
        ['uVignette',         new THREE.Uniform(0.32)],
        ['uAutoExposureMult', new THREE.Uniform(1.0)],
        ['uExposureBias',     new THREE.Uniform(0.0)],
        ['uSaturation',       new THREE.Uniform(1.12)],
        ['uTonemapMode',      new THREE.Uniform(0)],
        ['uFilmGrain',        new THREE.Uniform(0.08)],
        ['uTimeSec',          new THREE.Uniform(0.0)],
        ['uCompareMode',      new THREE.Uniform(0)],
        ['uCompareSplit',     new THREE.Uniform(0.5)]
      ])
    });
  }
}

async function init() {
  const statusBanner = document.getElementById('statusBanner');
  try {
    const DURATION = 10.0;
    const WATER_Y  = 0.0;
    const rng = mulberry32(1620);

    const DEFAULT_STATE = {
      focalMm: 28,
      lensDistortion: 0.06,
      chromaticAberr: 0.12,
      vignette: 0.36,

      sunIntensity: 2.65,
      sunAzimuth: 52,
      sunElevation: 24,
      envIntensity: 0.56,
      causticsStrength: 1.30,

      waterClarity: 0.72,
      rippleAmp: 1.05,
      reflectBoost: 0.96,
      goldBoost: 1.55,
      aoIntensity: 2.40,
      swimSpeed: 1.00,

      autoExposure: true,
      autoKey: 0.115,
      exposureBias: -0.04,
      saturation: 1.18,
      tonemapMode: 0,
      bloomStrength: 0.24,
      filmGrain: 0.06
    };

    const BUILTIN_PRESETS = {
      'Golden Hour Hero': { ...DEFAULT_STATE },
      'Bright Sunlit Koi': {
        ...DEFAULT_STATE,
        sunIntensity: 3.60, sunElevation: 38, envIntensity: 1.15,
        causticsStrength: 1.55, goldBoost: 1.55, exposureBias: 0.16, bloomStrength: 0.36
      },
      'Deep Autumn Dusk': {
        ...DEFAULT_STATE,
        sunIntensity: 2.25, sunAzimuth: 64, sunElevation: 14, envIntensity: 0.72,
        causticsStrength: 0.88, reflectBoost: 1.22, tonemapMode: 1, vignette: 0.48, bloomStrength: 0.44
      },
      'Tykra 22mm Fisheye': {
        ...DEFAULT_STATE,
        focalMm: 22, lensDistortion: 0.26, chromaticAberr: 0.28, vignette: 0.42,
        tonemapMode: 1, filmGrain: 0.14
      }
    };

    const LS_KEY = 'prj038_studio12_pilgrimpond_v1';
    const state = { ...DEFAULT_STATE };
    let customPresets = {};
    try { customPresets = JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch (_) {}

    let filmTime = 0.0;
    let isPlaying = true;
    let cameraMode = 'cinema';
    let compareMode = 0;
    let compareSplit = 0.50;

    // =========================================================================
    // 1. WebGL2 Renderer, Mobile Auto-Detection & Linear HDR Scene Setup
    // =========================================================================
    const urlParams = new URLSearchParams(window.location.search);
    const isMobile = urlParams.get('mobile') === '1' ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      window.innerWidth <= 760;

    const container = document.getElementById('viewport');
    const renderer = new THREE.WebGLRenderer({
      antialias: isMobile, // Native lightweight AA on mobile (composer MSAA off); 4x MSAA on desktop
      powerPreference: 'high-performance',
      stencil: false,
      depth: true
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.08, 90.0);
    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // =========================================================================
    // 2. Load Real CC0 Poly Haven HDRI + 6 PBR Texture Sets + Water Shader
    // =========================================================================
    statusBanner.textContent = 'Loading CC0 Autumn Woodland HDRI & PBR Textures...';

    const texLoader = new THREE.TextureLoader();
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    function loadPBRTex(path, isColor, repX = 2, repY = 2) {
      const t = texLoader.load(path);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repX, repY);
      t.anisotropy = maxAniso;
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    }

    function loadPBRSet(folder, repX = 2, repY = 2) {
      return {
        map:          loadPBRTex(`./assets/${folder}/diff.jpg`, true, repX, repY),
        normalMap:    loadPBRTex(`./assets/${folder}/nor_gl.jpg`, false, repX, repY),
        roughnessMap: loadPBRTex(`./assets/${folder}/rough.jpg`, false, repX, repY),
        aoMap:        loadPBRTex(`./assets/${folder}/ao.jpg`, false, repX, repY)
      };
    }

    const rockMossPBR   = loadPBRSet('rock_pitted_mossy', 1.8, 1.8);
    const slateRockPBR  = loadPBRSet('rock_boulder_cracked', 1.5, 1.5);
    const riverPebPBR   = loadPBRSet('river_small_rocks', 8.0, 8.0);
    const oakWoodPBR    = loadPBRSet('weathered_brown_planks', 2.0, 2.0);
    const rustMetalPBR  = loadPBRSet('rust_coarse_01', 2.0, 2.0);
    const bankLeafPBR   = loadPBRSet('forest_leaves_04', 1.0, 1.0);

    const rgbeLoader = new RGBELoader();
    const hdrPath = window.__HDR_PATH__ || './assets/autumn_forest_04_2k.hdr';
    const [envHdrTex, waterFS] = await Promise.all([
      rgbeLoader.loadAsync(hdrPath),
      fetch('./shaders/pond_water.glsl', { cache: 'no-store' }).then(r => r.text())
    ]);

    envHdrTex.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envPMREM = pmrem.fromEquirectangular(envHdrTex).texture;
    pmrem.dispose();

    scene.environment = envPMREM;
    scene.environmentIntensity = state.envIntensity;
    scene.background = envHdrTex;
    scene.backgroundBlurriness = 0.055;
    scene.backgroundIntensity = 0.88;
    const ENV_ROT_Y = 2.15; // Rotate woodland HDRI so sunlit golden woods sit right behind pond!
    scene.backgroundRotation = new THREE.Euler(0, ENV_ROT_Y, 0);
    scene.environmentRotation = new THREE.Euler(0, ENV_ROT_Y, 0);
    scene.fog = new THREE.FogExp2(0x4a3b26, 0.026);

    // =========================================================================
    // 3. Dramatic Golden-Hour Raking Sunlight + Soft Sky Fill
    // =========================================================================
    const sunLight = new THREE.DirectionalLight(0xffcb80, state.sunIntensity);
    sunLight.castShadow = true;
    const shadowRes = isMobile ? 512 : 1024;
    sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    sunLight.shadow.camera.near = 0.5; sunLight.shadow.camera.far = 22.0;
    sunLight.shadow.camera.left = -6.0; sunLight.shadow.camera.right = 6.0;
    sunLight.shadow.camera.top = 6.0; sunLight.shadow.camera.bottom = -6.0;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);

    const hemiLight = new THREE.HemisphereLight(0xffd79e, 0x1e2812, 0.38);
    scene.add(hemiLight);

    // =========================================================================
    // 4. Deep Clear Pond Basin & Autumn Leaf-Litter Bank (CSM + Poly Haven PBR!)
    // =========================================================================
    const koiPosUniforms = Array.from({ length: 7 }, () => new THREE.Vector4(0, -10, 0, 0.35));

    const bedGeo = new THREE.PlaneGeometry(15.0, 15.0, 112, 112);
    bedGeo.rotateX(-Math.PI / 2);
    const bPos = bedGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      const bx0 = bPos.getX(i), bz0 = bPos.getZ(i);
      let h = pondFloorHeight(bx0, bz0);
      // Gently drop far outer apron down into the misty woodland HDRI horizon
      const distOut = Math.hypot(bx0, bz0);
      if (distOut > 5.0) h -= Math.pow((distOut - 5.0) * 0.25, 1.5);
      bPos.setY(i, h);
    }
    bedGeo.computeVertexNormals();
    bedGeo.setAttribute('uv2', bedGeo.attributes.uv.clone());

    const bedMat = new CustomShaderMaterial({
      baseMaterial: THREE.MeshStandardMaterial,
      vertexShader: BED_CSM_VERT,
      fragmentShader: BED_CSM_FRAG,
      map: riverPebPBR.map,
      normalMap: riverPebPBR.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: riverPebPBR.roughnessMap,
      aoMap: riverPebPBR.aoMap,
      aoMapIntensity: 0.75,
      roughness: 0.75,
      metalness: 0.02,
      uniforms: {
        uBankDiffMap:      { value: bankLeafPBR.map },
        uBankRoughMap:     { value: bankLeafPBR.roughnessMap },
        uTime:             { value: 0 },
        uSunDir:           { value: new THREE.Vector3(0.6, 0.4, -0.5).normalize() },
        uSunColor:         { value: new THREE.Color(1.4, 0.96, 0.48) },
        uCausticsStrength: { value: state.causticsStrength },
        uWaterClarity:     { value: state.waterClarity },
        uWaterLevel:       { value: WATER_Y },
        uKoiPos:           { value: koiPosUniforms },
        uRawMode:          { value: 0 }
      }
    });
    const pondBedMesh = new THREE.Mesh(bedGeo, bedMat);
    pondBedMesh.receiveShadow = true;
    scene.add(pondBedMesh);

    // =========================================================================
    // 5. Mossy Granite Boulders & Stacked Flat Slate Slabs (Matched to Image 1!)
    // =========================================================================
    const mossBoulderMat = new CustomShaderMaterial({
      baseMaterial: THREE.MeshStandardMaterial,
      vertexShader: ROCK_CSM_VERT,
      fragmentShader: ROCK_CSM_FRAG,
      color: new THREE.Color(0x6d726a),
      map: rockMossPBR.map,
      normalMap: rockMossPBR.normalMap,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughnessMap: rockMossPBR.roughnessMap,
      aoMap: rockMossPBR.aoMap,
      aoMapIntensity: 0.90,
      roughness: 0.84,
      metalness: 0.02,
      uniforms: {
        uWaterLevel: { value: WATER_Y },
        uMossAmount: { value: 1.35 },
        uRawMode:    { value: 0 }
      }
    });

    const flatSlateMat = new CustomShaderMaterial({
      baseMaterial: THREE.MeshStandardMaterial,
      vertexShader: ROCK_CSM_VERT,
      fragmentShader: ROCK_CSM_FRAG,
      color: new THREE.Color(0x5b605c),
      map: slateRockPBR.map,
      normalMap: slateRockPBR.normalMap,
      normalScale: new THREE.Vector2(1.40, 1.40),
      roughnessMap: slateRockPBR.roughnessMap,
      aoMap: slateRockPBR.aoMap,
      aoMapIntensity: 0.92,
      roughness: 0.80,
      metalness: 0.04,
      uniforms: {
        uWaterLevel: { value: WATER_Y },
        uMossAmount: { value: 0.85 },
        uRawMode:    { value: 0 }
      }
    });

    // Sample center + 4 footprint corners so boulders & slabs NEVER float over sloping pond banks!
    function minFootprintHeight(x, z, hx, hz) {
      return Math.min(
        pondFloorHeight(x, z),
        pondFloorHeight(x - hx, z - hz),
        pondFloorHeight(x + hx, z - hz),
        pondFloorHeight(x - hx, z + hz),
        pondFloorHeight(x + hx, z + hz)
      );
    }

    function placeBoulder(x, z, rx, ry, rz, seed, flatTop = false, yBoost = 0) {
      const m = new THREE.Mesh(makeSculptedBoulderGeo(rx, ry, rz, seed, flatTop), mossBoulderMat);
      const baseH = minFootprintHeight(x, z, rx * 0.65, rz * 0.65);
      // Embed bottom at least ~0.75*ry below the lowest footprint corner -> 100% grounded on any slope!
      m.position.set(x, baseH + ry * 0.24 + yBoost, z);
      m.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
      return m;
    }

    function placeSlate(x, z, w, thick, d, rotY, seed, onTopOf = null) {
      const m = new THREE.Mesh(makeFlatSlateSlabGeo(w, thick, d, seed), flatSlateMat);
      let y;
      if (onTopOf) {
        y = onTopOf.y + onTopOf.thick * 0.44 + thick * 0.42;
      } else {
        const baseH = minFootprintHeight(x, z, w * 0.42, d * 0.42);
        // Embed lower half firmly into the sloping soil/shoreline so zero daylight shows underneath!
        y = baseH + thick * 0.32;
      }
      m.position.set(x, y, z);
      m.rotation.set((rng() - 0.5) * 0.04, rotY, (rng() - 0.5) * 0.04);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
      return { mesh: m, y, thick };
    }

    // Hero Left-Foreground Flat Mossy Granite Boulder (firmly grounded on dry bank, holds Hero Beer Can #1!)
    const canRock = placeBoulder(-2.42, 0.18, 0.68, 0.46, 0.56, 101, true, 0.12);
    canRock.rotation.set(0.02, 0.25, -0.04);

    // Left shoreline mossy boulders sweeping into foreground-left corner (cleanly clear of wagon wheel!)
    placeBoulder(-2.48, 0.90, 0.56, 0.38, 0.48, 102, true);
    placeBoulder(-2.14, 1.58, 0.66, 0.44, 0.58, 103, true);
    placeBoulder(-1.42, 2.08, 0.62, 0.40, 0.54, 104, true);
    placeBoulder(-2.22, -0.46, 0.42, 0.32, 0.38, 105, false); // Grounded left shore rock well clear of wheel rim
    placeBoulder(-2.62, -0.92, 0.48, 0.34, 0.42, 106, false);

    // Center-Back Stacked Flat Slate Slabs (firmly grounded in bank, cleanly right of wagon wheel!)
    const backSlab1 = placeSlate(0.08, -1.96, 0.84, 0.24, 0.66, 0.12, 201);
    placeSlate(0.04, -2.00, 0.68, 0.16, 0.54, -0.08, 202, backSlab1);
    placeBoulder(0.42, -1.56, 0.28, 0.24, 0.26, 107, false);

    // Back-Right Mossy Boulders Under Maple Roots + Grounded Stacked Flat Slate Ledges on Right Bank!
    placeBoulder(0.92, -1.62, 0.46, 0.36, 0.42, 108, false);
    placeBoulder(1.62, -1.36, 0.52, 0.42, 0.46, 109, false);
    const rightSlab1 = placeSlate(2.38, -0.92, 0.90, 0.24, 0.66, -0.38, 203);
    placeSlate(2.58, -0.58, 0.82, 0.18, 0.60, -0.18, 204, rightSlab1);
    placeBoulder(2.64, 0.24, 0.62, 0.42, 0.54, 110, true);
    placeBoulder(2.44, 1.05, 0.68, 0.46, 0.60, 111, true);
    placeBoulder(1.88, 1.85, 0.78, 0.48, 0.66, 112, true);

    // Distant accent field boulders on upper-left lawn behind grill & wagon wheel (firmly embedded!)
    placeBoulder(-3.55, -2.55, 0.52, 0.32, 0.40, 115, true);
    placeBoulder(-1.72, -3.15, 0.46, 0.28, 0.36, 116, true);

    // 18 Sunken Smooth Dark River Stones on the deep pond floor (shaded by pond bed caustics & koi shadows!)
    for (let i = 0; i < 18; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = 0.12 + rng() * 0.74;
      const sx = Math.cos(ang) * 2.15 * dist;
      const sz = Math.sin(ang) * 1.55 * dist;
      const rad = 0.14 + rng() * 0.22;
      const st = new THREE.Mesh(makeSculptedBoulderGeo(rad, rad * 0.48, rad * 0.88, 500 + i * 19, false), bedMat);
      st.position.set(sx, pondFloorHeight(sx, sz) + rad * 0.18, sz);
      st.rotation.set((rng() - 0.5) * 0.2, rng() * Math.PI * 2, (rng() - 0.5) * 0.2);
      st.receiveShadow = true;
      scene.add(st);
    }

    // =========================================================================
    // 6. Hero Storytelling Props (Exact Image 1 Layout!)
    // =========================================================================
    const oakMat = new THREE.MeshStandardMaterial({
      map: oakWoodPBR.map, normalMap: oakWoodPBR.normalMap, normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: oakWoodPBR.roughnessMap, aoMap: oakWoodPBR.aoMap,
      color: 0x9b8e7e, roughness: 0.86, metalness: 0.02
    });
    const rustIronMat = new THREE.MeshStandardMaterial({
      map: rustMetalPBR.map, normalMap: rustMetalPBR.normalMap, roughnessMap: rustMetalPBR.roughnessMap,
      color: 0x6a5244, roughness: 0.68, metalness: 0.76
    });

    // 6A. Weathered Pilgrim Wooden Wagon Wheel dipping cleanly into back-left pond (ZERO rock clipping!)
    const wagonWheel = buildPilgrimWagonWheel(oakMat, rustIronMat);
    wagonWheel.position.set(-1.30, 0.48, -1.24);
    wagonWheel.rotation.set(-0.20, 0.34, 0.06);
    scene.add(wagonWheel);

    // 6B. Empty Black Charcoal Kettle Grill on the upper-left mossy dirt bank!
    const grill = buildKettleGrill(rustIronMat);
    const gx = -2.72, gz = -2.05;
    grill.position.set(gx, pondFloorHeight(gx, gz) - 0.01, gz);
    grill.rotation.y = 0.28;
    scene.add(grill);

    // 6C. 4 Empty Vintage Aluminum Beer Cans (1 resting cleanly on dry flat top of canRock + 3 beside grill!)
    const can1 = buildBeerCan('red');
    can1.position.set(-2.34, canRock.position.y + 0.46 * 0.68 + 0.036, 0.20);
    can1.rotation.set(0.06, 0.42, Math.PI * 0.5);
    scene.add(can1);

    const can2 = buildBeerCan('gold');
    can2.position.set(-2.85, pondFloorHeight(-2.85, -1.18) + 0.075, -1.18);
    can2.rotation.y = 0.4;
    scene.add(can2);

    const can3 = buildBeerCan('red');
    can3.position.set(-3.04, pondFloorHeight(-3.04, -1.14) + 0.042, -1.14);
    can3.rotation.set(0.1, 0.75, Math.PI * 0.5);
    scene.add(can3);

    const can4 = buildBeerCan('gold');
    can4.position.set(-2.66, pondFloorHeight(-2.66, -1.12) + 0.042, -1.12);
    can4.rotation.set(-0.08, -0.45, Math.PI * 0.5);
    scene.add(can4);

    // 6D. Dented Galvanized Metal Bucket sitting flush on the mossy bank between wagon wheel & maple tree!
    const bucket = buildGalvanizedBucket(rustMetalPBR.roughnessMap);
    const bx = 0.12, bz = -2.35;
    bucket.position.set(bx, minFootprintHeight(bx, bz, 0.16, 0.16) - 0.015, bz);
    bucket.rotation.y = -0.35;
    scene.add(bucket);

    // 6E. Gnarled Overhanging Autumn Maple Tree (@dgreenheck/ez-tree + Mossy Roots!)
    const { treeWrapper, tree: ezMapleTree } = buildEzTreeAutumnMaple(mossBoulderMat);
    const tx = 1.32, tz = -2.02;
    treeWrapper.position.set(tx, pondFloorHeight(tx, tz) - 0.04, tz);
    treeWrapper.rotation.y = -0.55;
    scene.add(treeWrapper);

    // 6F. Grounded Photorealistic Woodland Backdrop: Slim Bark Trunks + Distant ez-tree Sapling
    // (Zero untextured sphere blobs — lets the real Poly Haven autumn_forest_04_2k.hdr woods shine!)
    const bgBarkMat = new THREE.MeshStandardMaterial({
      map: oakWoodPBR.map, normalMap: oakWoodPBR.normalMap, roughnessMap: oakWoodPBR.roughnessMap,
      color: 0x4e4236, roughness: 0.94
    });
    const bgTreeCoords = [
      [-4.6, -4.4, 0.18], [-3.6, -4.8, 0.13], [-2.2, -5.2, 0.11], [3.6, -4.8, 0.15]
    ];
    for (const [bx2, bz2, rad] of bgTreeCoords) {
      const by2 = pondFloorHeight(bx2, bz2);
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.72, rad * 1.18, 5.8, 12), bgBarkMat);
      tr.position.set(bx2, by2 + 2.6, bz2);
      tr.rotation.z = (rng() - 0.5) * 0.07;
      tr.castShadow = true; tr.receiveShadow = true;
      scene.add(tr);
    }
    // Clone a graceful distant autumn sapling behind the left bank for real layered forest depth!
    const distantTree = ezMapleTree.clone();
    distantTree.scale.setScalar(0.072);
    distantTree.position.set(-3.4, pondFloorHeight(-3.4, -4.3) - 0.05, -4.3);
    distantTree.rotation.y = 1.6;
    scene.add(distantTree);

    // =========================================================================
    // 7. Dense Clumped Shoreline Grass Tufts, Lily Pads & Fallen Autumn Leaves
    // =========================================================================
    const bladeGeo = new THREE.PlaneGeometry(0.022, 0.22, 1, 3);
    bladeGeo.translate(0, 0.11, 0);
    const bPosG = bladeGeo.attributes.position;
    for (let i = 0; i < bPosG.count; i++) {
      const y = bPosG.getY(i);
      const t = y / 0.22;
      bPosG.setX(i, bPosG.getX(i) * (1.0 - t * 0.88));
      bPosG.setZ(i, t * t * 0.085);
    }
    bladeGeo.computeVertexNormals();

    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.82, metalness: 0.0, side: THREE.DoubleSide
    });
    const GRASS_COUNT = 1400;
    const grassInst = new THREE.InstancedMesh(bladeGeo, grassMat, GRASS_COUNT);
    grassInst.receiveShadow = true;
    const grassPalette = [
      new THREE.Color(0x3a4a1a), new THREE.Color(0x4e581e),
      new THREE.Color(0x6e6224), new THREE.Color(0x2d3a14)
    ];
    const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _eul = new THREE.Euler(), _sc = new THREE.Vector3(), _v = new THREE.Vector3();
    // Group grass into ~90 lush organic clumps rather than scattered single spikes!
    const clumps = [];
    for (let c = 0; c < 90; c++) {
      const ang = rng() * Math.PI * 2;
      const dist = 1.05 + rng() * 0.82;
      clumps.push([Math.cos(ang) * 2.68 * dist, Math.sin(ang) * 2.02 * dist]);
    }
    for (let i = 0; i < GRASS_COUNT; i++) {
      const [cx, cz] = clumps[i % clumps.length];
      const gx2 = cx + (rng() - 0.5) * 0.28;
      const gz2 = cz + (rng() - 0.5) * 0.28;
      const gy2 = pondFloorHeight(gx2, gz2);
      if (gy2 < 0.05) continue;
      _eul.set(0.25 + rng() * 0.45, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
      _q.setFromEuler(_eul);
      const s = 0.55 + rng() * 0.85;
      _sc.set(s, s, s);
      _m4.compose(_v.set(gx2, gy2 - 0.02, gz2), _q, _sc);
      grassInst.setMatrixAt(i, _m4);
      grassInst.setColorAt(i, grassPalette[Math.floor(rng() * grassPalette.length)]);
    }
    grassInst.instanceMatrix.needsUpdate = true;
    grassInst.instanceColor.needsUpdate = true;
    scene.add(grassInst);

    // 7B. Natural Floating Olive-Green Lily Pads (clustered right-back & front-left like Image 1!)
    const padShape = new THREE.Shape();
    padShape.moveTo(0, 0);
    padShape.absarc(0, 0, 1.0, 0.20, Math.PI * 2 - 0.20, false);
    padShape.lineTo(0, 0);
    const padGeo = new THREE.ShapeGeometry(padShape, 24);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x3b5924, roughness: 0.42, metalness: 0.02, side: THREE.DoubleSide
    });
    const lilyPads = [];
    const padSpecs = [
      [ 0.98, -0.82, 0.16], [ 1.24, -0.68, 0.13], [ 0.78, -0.96, 0.11],
      [ 1.38, -0.94, 0.15], [ 1.56, -0.78, 0.12], [ 1.08, -1.12, 0.12],
      [-1.42,  0.88, 0.17], [-1.22,  0.66, 0.13], [-1.62,  0.64, 0.12],
      [ 0.56, -1.14, 0.10]
    ];
    for (const [px, pz, r] of padSpecs) {
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.scale.set(r, 1, r);
      pad.position.set(px, WATER_Y + 0.006, pz);
      pad.rotation.y = rng() * Math.PI * 2;
      pad.receiveShadow = true;
      scene.add(pad);
      lilyPads.push({ mesh: pad, phase: rng() * 6.28 });
    }

    // 7C. 5-Lobed Fallen Maple Leaves (160 scattered on mossy rocks & bank + 12 falling leaves!)
    const lShape = new THREE.Shape();
    lShape.moveTo(0, -0.048); lShape.lineTo(0.02, -0.03); lShape.lineTo(0.064, -0.036);
    lShape.lineTo(0.04, -0.004); lShape.lineTo(0.072, 0.028); lShape.lineTo(0.024, 0.03);
    lShape.lineTo(0, 0.082); lShape.lineTo(-0.024, 0.03); lShape.lineTo(-0.072, 0.028);
    lShape.lineTo(-0.04, -0.004); lShape.lineTo(-0.064, -0.036); lShape.lineTo(-0.02, -0.03);
    lShape.closePath();
    const mapleLeafGeo = new THREE.ShapeGeometry(lShape, 2);
    const mapleLeafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.56, side: THREE.DoubleSide });

    const bankLeafColors = [
      new THREE.Color(0xc43816), new THREE.Color(0xdc681c),
      new THREE.Color(0xe69c24), new THREE.Color(0x962412)
    ];
    const bankLeavesInst = new THREE.InstancedMesh(mapleLeafGeo, mapleLeafMat, 180);
    bankLeavesInst.receiveShadow = true;
    for (let i = 0; i < 180; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = 1.02 + rng() * 0.85;
      const lx = Math.cos(ang) * 2.58 * dist;
      const lz = Math.sin(ang) * 1.94 * dist;
      const ly = pondFloorHeight(lx, lz) + 0.022;
      _eul.set(-Math.PI * 0.5 + (rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
      _q.setFromEuler(_eul);
      const s = 0.85 + rng() * 0.75;
      _sc.set(s, s, s);
      _m4.compose(_v.set(lx, ly, lz), _q, _sc);
      bankLeavesInst.setMatrixAt(i, _m4);
      bankLeavesInst.setColorAt(i, bankLeafColors[Math.floor(rng() * bankLeafColors.length)]);
    }
    bankLeavesInst.instanceMatrix.needsUpdate = true;
    bankLeavesInst.instanceColor.needsUpdate = true;
    scene.add(bankLeavesInst);

    // 12 Drifting Falling Maple Leaves (2 hero leaves trigger concentric water ripples at t=2.2s & 6.4s!)
    const fallingLeaves = [];
    for (let i = 0; i < 12; i++) {
      const isH1 = i === 0, isH2 = i === 1;
      const mesh = new THREE.Mesh(
        mapleLeafGeo,
        new THREE.MeshStandardMaterial({
          color: isH1 ? 0xe05018 : (isH2 ? 0xe89824 : bankLeafColors[i % bankLeafColors.length]),
          roughness: 0.48, side: THREE.DoubleSide
        })
      );
      const sc = (isH1 || isH2) ? 1.15 : (0.8 + rng() * 0.5);
      mesh.scale.setScalar(sc);
      scene.add(mesh);
      fallingLeaves.push({
        mesh,
        landX: isH1 ? 0.38 : (isH2 ? -0.58 : (rng() - 0.5) * 3.2),
        landZ: isH1 ? 0.18 : (isH2 ? -0.25 : (rng() - 0.5) * 2.2),
        landT: isH1 ? 2.20 : (isH2 ? 6.40 : (rng() * 10.0)),
        fallDur: (isH1 || isH2) ? 2.6 : (2.8 + rng() * 2.0),
        driftR: 0.28 + rng() * 0.30,
        phase: rng() * 6.28
      });
    }

    // =========================================================================
    // 8. 7 Radiant Bright Golden Yamabuki & Vivid Kohaku Koi (CSM on MeshPhysicalMaterial!)
    // =========================================================================
    const sharedKoiGeo = buildKoiGeometry();

    // Exact Image 1 mix: 4 radiant glowing bright gold Yamabuki + 3 vivid orange-white Kohaku!
    const koiSpecs = [
      {
        name: 'Hero Yamabuki Center', kind: 'yamabuki', scale: 0.88, metallic: 0.85, loops: 1, speedFreq: 5.4, phase: 0.0, uOff: 0.04,
        pts: [[-0.45,-0.24,0.18], [0.48,-0.22,0.08], [1.18,-0.26,-0.32], [0.55,-0.36,-0.88], [-0.52,-0.34,-0.62], [-1.18,-0.30,-0.08]]
      },
      {
        name: 'Bright Gold Foreground', kind: 'gold_bright', scale: 0.90, metallic: 0.90, loops: 1, speedFreq: 5.0, phase: 1.5, uOff: 0.56,
        pts: [[-1.08,-0.28,0.58], [-0.15,-0.24,0.92], [0.85,-0.26,0.68], [1.12,-0.36,-0.02], [0.22,-0.40,-0.52], [-0.88,-0.36,-0.22]]
      },
      {
        name: 'Hero Kohaku Front-Right', kind: 'kohaku_hero', scale: 0.86, metallic: 0.20, loops: 1, speedFreq: 5.8, phase: 2.9, uOff: 0.34,
        pts: [[0.52,-0.24,0.62], [-0.38,-0.30,0.78], [-1.22,-0.36,0.28], [-0.72,-0.42,-0.58], [0.35,-0.34,-0.58], [1.22,-0.28,0.08]]
      },
      {
        name: 'Yamabuki Back-Left', kind: 'yamabuki', scale: 0.78, metallic: 0.85, loops: 1, speedFreq: 5.6, phase: 4.2, uOff: 0.78,
        pts: [[-0.82,-0.44,-0.36], [0.18,-0.40,-0.68], [1.05,-0.44,-0.22], [0.68,-0.50,0.58], [-0.42,-0.52,0.55], [-1.18,-0.48,0.05]]
      },
      {
        name: 'Kohaku Back-Center', kind: 'kohaku_2', scale: 0.76, metallic: 0.18, loops: 1, speedFreq: 6.0, phase: 0.9, uOff: 0.48,
        pts: [[0.25,-0.32,-0.62], [1.12,-0.36,-0.12], [0.68,-0.42,0.66], [-0.35,-0.46,0.62], [-1.08,-0.40,0.02], [-0.58,-0.36,-0.68]]
      },
      {
        name: 'Gold Right-Edge', kind: 'gold_bright', scale: 0.80, metallic: 0.88, loops: 1, speedFreq: 5.2, phase: 2.1, uOff: 0.22,
        pts: [[1.32,-0.30,0.35], [0.85,-0.26,0.92], [-0.18,-0.34,0.84], [-0.88,-0.44,0.18], [-0.28,-0.48,-0.62], [0.88,-0.38,-0.42]]
      },
      {
        name: 'Fiery Benigoi Deep', kind: 'benigoi', scale: 0.74, metallic: 0.35, loops: 1, speedFreq: 4.9, phase: 3.7, uOff: 0.90,
        pts: [[0.92,-0.56,-0.48], [0.05,-0.62,-0.78], [-0.92,-0.60,-0.28], [-0.55,-0.58,0.54], [0.48,-0.54,0.62], [1.22,-0.56,0.08]]
      }
    ];

    const koiList = [];
    for (let i = 0; i < koiSpecs.length; i++) {
      const sp = koiSpecs[i];
      const curve = new THREE.CatmullRomCurve3(sp.pts.map(p => new THREE.Vector3(...p)), true, 'catmullrom', 0.5);
      const mat = new CustomShaderMaterial({
        baseMaterial: THREE.MeshPhysicalMaterial,
        vertexShader: KOI_CSM_VERT,
        fragmentShader: KOI_CSM_FRAG,
        map: makeKoiPatternTexture(sp.kind, 800 + i * 37),
        roughness: sp.metallic > 0.5 ? 0.20 : 0.24,
        metalness: sp.metallic * 0.28,
        clearcoat: 0.88,
        clearcoatRoughness: 0.14,
        transparent: true,
        side: THREE.DoubleSide,
        uniforms: {
          uTime:             { value: 0 },
          uSwimFreq:         { value: sp.speedFreq },
          uPhase:            { value: sp.phase },
          uTurnBend:         { value: 0 },
          uSunDir:           { value: new THREE.Vector3(0.6, 0.4, -0.5).normalize() },
          uSunColor:         { value: new THREE.Color(1.4, 0.96, 0.48) },
          uCausticsStrength: { value: state.causticsStrength },
          uWaterClarity:     { value: state.waterClarity },
          uWaterLevel:       { value: WATER_Y },
          uGoldBoost:        { value: state.goldBoost },
          uMetallicHint:     { value: sp.metallic },
          uRawMode:          { value: 0 }
        }
      });
      const mesh = new THREE.Mesh(sharedKoiGeo, mat);
      mesh.scale.setScalar(sp.scale);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.renderOrder = 5;
      scene.add(mesh);
      koiList.push({ mesh, mat, curve, sp });
    }

    // =========================================================================
    // 9. Crystal-Clear Water Surface Sampling Real Autumn Woodland HDRI!
    // =========================================================================
    function stripVersion(s) { return s.replace(/^\s*#version\s+300\s+es\s*\r?\n/, ''); }
    const waterGeo = new THREE.PlaneGeometry(6.4, 5.0, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      vertexShader: WATER_VERT,
      fragmentShader: stripVersion(waterFS),
      uniforms: {
        uEnvMap:       { value: envHdrTex },
        uTime:         { value: 0 },
        uCamPos:       { value: new THREE.Vector3() },
        uSunDir:       { value: new THREE.Vector3(0.6, 0.4, -0.5).normalize() },
        uSunColor:     { value: new THREE.Color(1.4, 0.96, 0.48) },
        uEnvRotation:  { value: ENV_ROT_Y },
        uWaterClarity: { value: state.waterClarity },
        uRippleAmp:    { value: state.rippleAmp },
        uReflectBoost: { value: state.reflectBoost },
        uRipple1:      { value: new THREE.Vector4( 0.38,  0.18, 2.20, 1.0) },
        uRipple2:      { value: new THREE.Vector4(-0.58, -0.25, 6.40, 1.0) },
        uRawMode:      { value: 0 }
      }
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = WATER_Y;
    waterMesh.renderOrder = 20;
    scene.add(waterMesh);

    // =========================================================================
    // 10. Postprocessing Pipeline: EffectComposer (HDR) + N8AOPostPass + Bloom + CinemaGradeEffect
    // =========================================================================
    const beforeTarget = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(window.innerWidth * renderer.getPixelRatio())),
      Math.max(2, Math.floor(window.innerHeight * renderer.getPixelRatio())),
      { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
    );

    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: isMobile ? 0 : Math.min(4, renderer.capabilities.maxSamples || 0)
    });

    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    let n8aoPass = null;
    if (!isMobile) {
      n8aoPass = new N8AOPostPass(scene, camera, window.innerWidth, window.innerHeight);
      n8aoPass.configuration.aoRadius = 0.65;
      n8aoPass.configuration.distanceFalloff = 0.85;
      n8aoPass.configuration.intensity = state.aoIntensity;
      n8aoPass.configuration.halfRes = true; // Bilateral half-res AO -> locked 60 FPS with razor-sharp contact shadows!
      n8aoPass.setQualityMode('Medium');
      composer.addPass(n8aoPass);
    }

    const bloomEffect = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 1.12,
      luminanceSmoothing: 0.35,
      intensity: state.bloomStrength
    });

    const cinemaEffect = new CinemaGradeEffect(beforeTarget.texture);
    const effectPass = new EffectPass(camera, bloomEffect, cinemaEffect);
    composer.addPass(effectPass);

    // 16x16 GPU Auto-Exposure Meter reading scene HDR luminance cleanly
    const LUM_SIZE = 16;
    const lumRT = new THREE.WebGLRenderTarget(LUM_SIZE, LUM_SIZE, {
      type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false
    });
    const lumPixels = new Uint8Array(LUM_SIZE * LUM_SIZE * 4);
    const lumMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      depthTest: false, depthWrite: false,
      vertexShader: `in vec3 position; in vec2 uv; out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        precision highp float; in vec2 vUv; out vec4 fragColor; uniform sampler2D uHdrTex;
        void main() {
          vec3 c = texture(uHdrTex, vUv).rgb;
          float lum = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
          float normLog = clamp((log2(lum) + 8.0) / 14.0, 0.0, 1.0);
          fragColor = vec4(normLog, normLog, normLog, 1.0);
        }
      `,
      uniforms: { uHdrTex: { value: null } }
    });
    const lumScene = new THREE.Scene();
    lumScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lumMat));

    // =========================================================================
    // 11. 10-Second Deterministic Cinema Camera Matched to Image 1 + Free Orbit
    // =========================================================================
    // Gentle cinema breathing dolly centered right on Jon's Nano Banana 3 hero composition!
    const cinemaPosCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3( 0.05, 1.92, 4.18),
      new THREE.Vector3(-0.32, 2.02, 3.98),
      new THREE.Vector3(-0.18, 1.84, 3.82),
      new THREE.Vector3( 0.36, 1.96, 4.02)
    ], true, 'catmullrom', 0.5);

    const cinemaTgtCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.08, 0.14, -0.58),
      new THREE.Vector3(-0.16, 0.10, -0.52),
      new THREE.Vector3(-0.04, 0.16, -0.64),
      new THREE.Vector3( 0.04, 0.14, -0.56)
    ], true, 'catmullrom', 0.5);

    const orbitCtrl = {
      target: new THREE.Vector3(-0.08, 0.14, -0.58),
      goalTarget: new THREE.Vector3(-0.08, 0.14, -0.58),
      spherical: new THREE.Spherical(4.8, 1.15, 0.02),
      goalSpherical: new THREE.Spherical(4.8, 1.15, 0.02),
      dragging: false, panning: false, lastX: 0, lastY: 0
    };

    const btnCamCinema = document.getElementById('btnCamCinema');
    const btnCamOrbit  = document.getElementById('btnCamOrbit');

    function setCameraMode(mode) {
      if (mode === 'orbit' && cameraMode !== 'orbit') {
        const curTgt = cinemaTgtCurve.getPointAt(((filmTime % DURATION) + DURATION) % DURATION / DURATION);
        const off = camera.position.clone().sub(curTgt);
        orbitCtrl.target.copy(curTgt); orbitCtrl.goalTarget.copy(curTgt);
        orbitCtrl.spherical.setFromVector3(off); orbitCtrl.goalSpherical.copy(orbitCtrl.spherical);
      }
      cameraMode = mode;
      btnCamCinema.classList.toggle('active', mode === 'cinema');
      btnCamOrbit.classList.toggle('active', mode === 'orbit');
    }
    btnCamCinema.addEventListener('click', () => setCameraMode('cinema'));
    btnCamOrbit.addEventListener('click',  () => setCameraMode('orbit'));

    // Pointer & Multi-Touch (1-finger orbit drag + 2-finger pinch-to-zoom for iPhone/Android!)
    const activePointers = new Map();
    let lastPinchDist = 0;

    container.addEventListener('pointerdown', (e) => {
      setCameraMode('orbit');
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 1) {
        if (e.button === 2 || e.shiftKey) orbitCtrl.panning = true;
        else orbitCtrl.dragging = true;
        orbitCtrl.lastX = e.clientX; orbitCtrl.lastY = e.clientY;
      } else if (activePointers.size === 2) {
        orbitCtrl.dragging = false; orbitCtrl.panning = false;
        const pts = [...activePointers.values()];
        lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
      container.setPointerCapture(e.pointerId);
    });
    container.addEventListener('pointermove', (e) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (lastPinchDist > 1 && dist > 1) {
          const scale = lastPinchDist / dist;
          orbitCtrl.goalSpherical.radius = THREE.MathUtils.clamp(orbitCtrl.goalSpherical.radius * scale, 1.6, 9.5);
        }
        lastPinchDist = dist;
        return;
      }
      if (!orbitCtrl.dragging && !orbitCtrl.panning) return;
      const dx = e.clientX - orbitCtrl.lastX, dy = e.clientY - orbitCtrl.lastY;
      orbitCtrl.lastX = e.clientX; orbitCtrl.lastY = e.clientY;
      if (orbitCtrl.dragging) {
        orbitCtrl.goalSpherical.theta -= dx * 0.0055;
        orbitCtrl.goalSpherical.phi = THREE.MathUtils.clamp(orbitCtrl.goalSpherical.phi - dy * 0.0045, 0.22, Math.PI * 0.47);
      } else {
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up    = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        const sc = orbitCtrl.goalSpherical.radius * 0.0015;
        orbitCtrl.goalTarget.addScaledVector(right, -dx * sc);
        orbitCtrl.goalTarget.addScaledVector(up, dy * sc);
      }
    });
    function releasePointer(e) {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) lastPinchDist = 0;
      if (activePointers.size === 0) { orbitCtrl.dragging = false; orbitCtrl.panning = false; }
    }
    container.addEventListener('pointerup', releasePointer);
    container.addEventListener('pointercancel', releasePointer);
    container.addEventListener('contextmenu', e => e.preventDefault());
    container.addEventListener('wheel', (e) => {
      e.preventDefault(); setCameraMode('orbit');
      orbitCtrl.goalSpherical.radius = THREE.MathUtils.clamp(orbitCtrl.goalSpherical.radius * (1 + e.deltaY * 0.0008), 1.6, 9.5);
    }, { passive: false });

    window.addEventListener('resize', () => {
      const w = window.innerWidth, h = window.innerHeight;
      camera.aspect = w / h; camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.5));
      renderer.setSize(w, h);
      composer.setSize(w, h);
      beforeTarget.setSize(Math.max(2, Math.floor(w * renderer.getPixelRatio())), Math.max(2, Math.floor(h * renderer.getPixelRatio())));
    });

    // =========================================================================
    // 12. Deterministic Frame Evaluation: evaluateScene(t) for t in [0..10s]
    // =========================================================================
    const _p0 = new THREE.Vector3(), _p1 = new THREE.Vector3(), _p2 = new THREE.Vector3();
    const _tan = new THREE.Vector3(), _tan2 = new THREE.Vector3();
    const _lookM = new THREE.Matrix4(), _upVec = new THREE.Vector3(0, 1, 0);

    function evaluateScene(t) {
      const uNorm = ((t % DURATION) + DURATION) % DURATION / DURATION;
      const swimT = t * state.swimSpeed;

      for (let i = 0; i < koiList.length; i++) {
        const k = koiList[i];
        const u = ((uNorm * k.sp.loops * state.swimSpeed + k.sp.uOff) % 1.0 + 1.0) % 1.0;
        const uNext = (u + 0.015) % 1.0;
        const uPrev = (u + 0.985) % 1.0;
        k.curve.getPointAt(u, _p0);
        k.curve.getPointAt(uNext, _p1);
        k.curve.getPointAt(uPrev, _p2);

        _p0.y += Math.sin(swimT * 1.1 + k.sp.phase) * 0.025;
        k.mesh.position.copy(_p0);
        koiPosUniforms[i].set(_p0.x, _p0.y, _p0.z, 0.34 * k.sp.scale);

        _tan.subVectors(_p1, _p0).normalize();
        _tan2.subVectors(_p0, _p2).normalize();
        const crossY = _tan2.x * _tan.z - _tan2.z * _tan.x;
        const turnBend = THREE.MathUtils.clamp(crossY * 14.0, -1.0, 1.0);

        _lookM.lookAt(_p0.clone().add(_tan), _p0, _upVec);
        k.mesh.quaternion.setFromRotationMatrix(_lookM);
        k.mesh.rotateZ(turnBend * 0.16);

        k.mat.uniforms.uTime.value = swimT;
        k.mat.uniforms.uTurnBend.value = turnBend;
      }

      // Gentle breeze across ez-tree autumn maple crown
      ezMapleTree.rotation.z = Math.sin(t * 0.85) * 0.008;
      ezMapleTree.rotation.x = Math.cos(t * 0.65) * 0.006;

      // Bobbing lily pads
      for (const lp of lilyPads) {
        lp.mesh.position.y = WATER_Y + 0.006 + Math.sin(t * 1.7 + lp.phase) * 0.004 * state.rippleAmp;
        lp.mesh.rotation.z = Math.sin(t * 1.3 + lp.phase) * 0.025 * state.rippleAmp;
      }

      // Falling autumn maple leaves
      for (const f of fallingLeaves) {
        const dtLand = t - f.landT;
        if (dtLand >= 0) {
          f.mesh.position.set(f.landX - dtLand * 0.025, WATER_Y + 0.008, f.landZ + dtLand * 0.015);
          f.mesh.rotation.set(-Math.PI * 0.5, f.phase + dtLand * 0.22, 0);
          f.mesh.visible = true;
        } else if (dtLand > -f.fallDur) {
          const p = 1.0 + dtLand / f.fallDur;
          const y = (1.0 - p) * 2.25 + 0.01;
          const spiral = (1.0 - p) * f.driftR;
          f.mesh.position.set(f.landX + Math.cos(t * 1.8 + f.phase) * spiral, y, f.landZ + Math.sin(t * 1.5 + f.phase) * spiral);
          f.mesh.rotation.set(Math.sin(t * 2.5 + f.phase) * 0.8, t * 1.3 + f.phase, Math.cos(t * 2.1 + f.phase) * 0.6);
          f.mesh.visible = true;
        } else {
          f.mesh.visible = false;
        }
      }

      waterMat.uniforms.uTime.value = t;
      bedMat.uniforms.uTime.value   = t;

      if (cameraMode === 'cinema') {
        camera.position.copy(cinemaPosCurve.getPointAt(uNorm));
        camera.lookAt(cinemaTgtCurve.getPointAt(uNorm));
      }
    }

    // =========================================================================
    // 13. Sync Dev Controls -> Sun, HDRI, N8AO, Water, Koi & Cinema Post
    // =========================================================================
    const _sunDir = new THREE.Vector3();
    const _sunCol = new THREE.Color();

    function applyStateToScene() {
      const vFov = THREE.MathUtils.radToDeg(2.0 * Math.atan(24.0 / (2.0 * state.focalMm)));
      if (Math.abs(camera.fov - vFov) > 0.01) { camera.fov = vFov; camera.updateProjectionMatrix(); }

      const az = THREE.MathUtils.degToRad(state.sunAzimuth);
      const el = THREE.MathUtils.degToRad(state.sunElevation);
      _sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)).normalize();
      sunLight.position.copy(_sunDir).multiplyScalar(12.0);
      sunLight.intensity = state.sunIntensity;
      scene.environmentIntensity = state.envIntensity;

      _sunCol.setRGB(1.48, 0.98, 0.48).multiplyScalar(state.sunIntensity * 0.36);

      waterMat.uniforms.uSunDir.value.copy(_sunDir);
      waterMat.uniforms.uSunColor.value.copy(_sunCol);
      waterMat.uniforms.uWaterClarity.value = state.waterClarity;
      waterMat.uniforms.uRippleAmp.value    = state.rippleAmp;
      waterMat.uniforms.uReflectBoost.value = state.reflectBoost;

      bedMat.uniforms.uSunDir.value.copy(_sunDir);
      bedMat.uniforms.uSunColor.value.copy(_sunCol);
      bedMat.uniforms.uCausticsStrength.value = state.causticsStrength;
      bedMat.uniforms.uWaterClarity.value     = state.waterClarity;

      for (const k of koiList) {
        k.mat.uniforms.uSunDir.value.copy(_sunDir);
        k.mat.uniforms.uSunColor.value.copy(_sunCol);
        k.mat.uniforms.uCausticsStrength.value = state.causticsStrength;
        k.mat.uniforms.uWaterClarity.value     = state.waterClarity;
        k.mat.uniforms.uGoldBoost.value        = state.goldBoost;
      }

      if (n8aoPass) n8aoPass.configuration.intensity = state.aoIntensity;
      bloomEffect.intensity = state.bloomStrength;

      const u = cinemaEffect.uniforms;
      u.get('uLensDistortion').value = state.lensDistortion;
      u.get('uChromaticAberr').value = state.chromaticAberr;
      u.get('uVignette').value       = state.vignette;
      u.get('uExposureBias').value   = state.exposureBias;
      u.get('uSaturation').value     = state.saturation;
      u.get('uTonemapMode').value    = state.tonemapMode;
      u.get('uFilmGrain').value      = state.filmGrain;
      u.get('uCompareMode').value    = compareMode;
      u.get('uCompareSplit').value   = compareSplit;
    }

    const bindings = [
      ['slFocal',    'valFocal',    'focalMm',          v => `${Math.round(v)} mm`],
      ['slDistort',  'valDistort',  'lensDistortion',   v => v.toFixed(2)],
      ['slCA',       'valCA',       'chromaticAberr',   v => v.toFixed(2)],
      ['slVig',      'valVig',      'vignette',         v => v.toFixed(2)],
      ['slSun',      'valSun',      'sunIntensity',     v => v.toFixed(2)],
      ['slSunAz',    'valSunAz',    'sunAzimuth',       v => `${Math.round(v)}°`],
      ['slSunEl',    'valSunEl',    'sunElevation',     v => `${Math.round(v)}°`],
      ['slEnv',      'valEnv',      'envIntensity',     v => v.toFixed(2)],
      ['slCaustics', 'valCaustics', 'causticsStrength', v => v.toFixed(2)],
      ['slClarity',  'valClarity',  'waterClarity',     v => v.toFixed(2)],
      ['slRipple',   'valRipple',   'rippleAmp',        v => v.toFixed(2)],
      ['slRefl',     'valRefl',     'reflectBoost',     v => v.toFixed(2)],
      ['slGold',     'valGold',     'goldBoost',        v => `${v.toFixed(2)}×`],
      ['slAO',       'valAO',       'aoIntensity',      v => v.toFixed(2)],
      ['slSwim',     'valSwim',     'swimSpeed',        v => `${v.toFixed(2)}×`],
      ['slAutoKey',  'valAutoKey',  'autoKey',          v => v.toFixed(2)],
      ['slExpBias',  'valExpBias',  'exposureBias',     v => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`],
      ['slSat',      'valSat',      'saturation',       v => v.toFixed(2)],
      ['slBloom',    'valBloom',    'bloomStrength',    v => v.toFixed(2)],
      ['slGrain',    'valGrain',    'filmGrain',        v => v.toFixed(2)]
    ];

    function syncUIFromState() {
      for (const [slId, valId, key, fmt] of bindings) {
        document.getElementById(slId).value = state[key];
        document.getElementById(valId).textContent = fmt(Number(state[key]));
      }
      document.getElementById('chkAutoExp').checked = !!state.autoExposure;
      document.getElementById('selTonemap').value   = String(state.tonemapMode);
      applyStateToScene();
    }

    for (const [slId, valId, key, fmt] of bindings) {
      const el = document.getElementById(slId);
      el.addEventListener('input', () => {
        state[key] = parseFloat(el.value);
        document.getElementById(valId).textContent = fmt(state[key]);
        document.getElementById('presetStatus').textContent = 'Custom';
        applyStateToScene();
      });
    }
    document.getElementById('chkAutoExp').addEventListener('change', e => { state.autoExposure = e.target.checked; });
    document.getElementById('selTonemap').addEventListener('change', e => { state.tonemapMode = parseInt(e.target.value, 10); applyStateToScene(); });

    // Presets
    const presetGrid = document.getElementById('presetGrid');
    const presetStatus = document.getElementById('presetStatus');
    let activePreset = 'Golden Hour Hero';

    function renderPresets() {
      presetGrid.innerHTML = '';
      const all = { ...BUILTIN_PRESETS, ...customPresets };
      for (const name of Object.keys(all)) {
        const isCustom = Object.prototype.hasOwnProperty.call(customPresets, name);
        const btn = document.createElement('button');
        btn.className = 'preset-chip' + (name === activePreset ? ' active' : '');
        btn.textContent = name;
        btn.addEventListener('click', () => {
          Object.assign(state, DEFAULT_STATE, all[name]);
          activePreset = name; presetStatus.textContent = name;
          syncUIFromState(); renderPresets();
        });
        if (isCustom) {
          const del = document.createElement('span');
          del.className = 'del-x'; del.textContent = '×';
          del.addEventListener('click', ev => {
            ev.stopPropagation(); delete customPresets[name];
            try { localStorage.setItem(LS_KEY, JSON.stringify(customPresets)); } catch (_) {}
            renderPresets();
          });
          btn.appendChild(del);
        }
        presetGrid.appendChild(btn);
      }
    }

    document.getElementById('btnSavePreset').addEventListener('click', () => {
      const inp = document.getElementById('presetNameInput');
      const name = (inp.value || '').trim() || `Look ${Object.keys(customPresets).length + 1}`;
      customPresets[name] = { ...state };
      try { localStorage.setItem(LS_KEY, JSON.stringify(customPresets)); } catch (_) {}
      activePreset = name; presetStatus.textContent = `Saved: ${name}`; inp.value = '';
      renderPresets();
    });
    document.getElementById('btnReset').addEventListener('click', () => {
      Object.assign(state, DEFAULT_STATE); activePreset = 'Golden Hour Hero'; presetStatus.textContent = activePreset;
      syncUIFromState(); renderPresets();
    });
    document.getElementById('btnCopyJson').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(JSON.stringify(state, null, 2)); presetStatus.textContent = 'JSON Copied!'; } catch (_) {}
    });

    // Transport, Photo Ref (R), Before/After (B), Clean HUD (H), Dev Controls (D)
    const btnPlay      = document.getElementById('btnPlay');
    const slTimeline   = document.getElementById('slTimeline');
    const timecodeText = document.getElementById('timecodeText');
    const btnPanel     = document.getElementById('btnPanel');
    const btnCompare   = document.getElementById('btnCompare');
    const btnRef       = document.getElementById('btnRef');
    const refCard      = document.getElementById('refCard');
    const btnHud       = document.getElementById('btnHud');
    const cmpOverlay   = document.getElementById('compareOverlay');
    const cmpHandle    = document.getElementById('compareHandle');

    function updatePlayUI() { btnPlay.textContent = isPlaying ? '❚❚' : '▶'; }
    btnPlay.addEventListener('click', () => { isPlaying = !isPlaying; updatePlayUI(); });
    slTimeline.addEventListener('input', () => { filmTime = parseFloat(slTimeline.value); isPlaying = false; updatePlayUI(); });

    function setPanelOpen(open) { document.body.classList.toggle('panel-open', open); btnPanel.classList.toggle('active', open); }
    setPanelOpen(false);
    btnPanel.addEventListener('click', () => setPanelOpen(!document.body.classList.contains('panel-open')));
    document.getElementById('btnClosePanel').addEventListener('click', () => setPanelOpen(false));

    function toggleRef() { const open = refCard.classList.toggle('open'); btnRef.classList.toggle('active', open); }
    btnRef.addEventListener('click', toggleRef);
    document.getElementById('btnCloseRef').addEventListener('click', toggleRef);

    function updateCompareUI() {
      btnCompare.classList.toggle('active', compareMode > 0);
      cmpOverlay.classList.toggle('active', compareMode === 1);
      cmpHandle.style.left = `${compareSplit * 100}%`;
      cinemaEffect.uniforms.get('uCompareMode').value = compareMode;
      cinemaEffect.uniforms.get('uCompareSplit').value = compareSplit;
    }
    btnCompare.addEventListener('click', () => { compareMode = compareMode === 0 ? 1 : 0; updateCompareUI(); });

    let dragSplit = false;
    cmpHandle.addEventListener('pointerdown', e => { dragSplit = true; cmpHandle.setPointerCapture(e.pointerId); e.stopPropagation(); });
    cmpHandle.addEventListener('pointermove', e => { if (!dragSplit) return; compareSplit = THREE.MathUtils.clamp(e.clientX / window.innerWidth, 0.05, 0.95); updateCompareUI(); });
    cmpHandle.addEventListener('pointerup', () => { dragSplit = false; });
    btnHud.addEventListener('click', () => { const h = document.body.classList.toggle('hud-hidden'); btnHud.classList.toggle('active', h); });

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (e.code === 'Space') { e.preventDefault(); isPlaying = !isPlaying; updatePlayUI(); }
      else if (e.code === 'ArrowRight') { isPlaying = false; updatePlayUI(); filmTime = (filmTime + (e.shiftKey ? 1 / 48 : 0.5)) % DURATION; }
      else if (e.code === 'ArrowLeft')  { isPlaying = false; updatePlayUI(); filmTime = (filmTime - (e.shiftKey ? 1 / 48 : 0.5) + DURATION) % DURATION; }
      else if (k === 'd') setPanelOpen(!document.body.classList.contains('panel-open'));
      else if (k === 'b') { compareMode = compareMode === 0 ? 1 : 0; updateCompareUI(); }
      else if (k === 'r') toggleRef();
      else if (k === 'h') { const h = document.body.classList.toggle('hud-hidden'); btnHud.classList.toggle('active', h); }
    });

    if (urlParams.has('t')) {
      filmTime = THREE.MathUtils.clamp(parseFloat(urlParams.get('t')) || 0, 0, DURATION);
      isPlaying = false; updatePlayUI();
    }
    window.__POND_FILM__ = {
      setTime: (t, pause = true) => { filmTime = ((t % DURATION) + DURATION) % DURATION; if (pause) { isPlaying = false; updatePlayUI(); } },
      setCompare: (m) => { compareMode = m; updateCompareUI(); },
      toggleRef, setCameraMode
    };

    syncUIFromState();
    renderPresets();
    statusBanner.classList.add('hidden');

    // =========================================================================
    // 14. Main Render Loop (60 FPS + N8AO + GPU Auto-Exposure + Before/After)
    // =========================================================================
    const _off = new THREE.Vector3();
    let prevNow = performance.now();
    let fpsFrames = 0, fpsAcc = 0, fpsDisp = 60;
    let currentAutoExp = 1.0;
    const telemetryEl = document.getElementById('telemetryText');
    const liveEvEl    = document.getElementById('liveEvMeter');

    function updateAutoExposure(dt) {
      if (!state.autoExposure) {
        currentAutoExp = THREE.MathUtils.lerp(currentAutoExp, 1.0, 1.0 - Math.exp(-dt * 8.0));
      } else {
        lumMat.uniforms.uHdrTex.value = composer.inputBuffer.texture;
        renderer.setRenderTarget(lumRT);
        renderer.render(lumScene, orthoCam);
        renderer.readRenderTargetPixels(lumRT, 0, 0, LUM_SIZE, LUM_SIZE, lumPixels);
        renderer.setRenderTarget(null);

        let logSum = 0.0, wSum = 0.0;
        for (let y = 0; y < LUM_SIZE; y++) {
          const wy = 1.0 - Math.abs((y + 0.5) / LUM_SIZE - 0.5) * 1.1;
          for (let x = 0; x < LUM_SIZE; x++) {
            const wx = 1.0 - Math.abs((x + 0.5) / LUM_SIZE - 0.5) * 1.1;
            const w = Math.max(0.25, wx * wy);
            const idx = (y * LUM_SIZE + x) * 4;
            const log2Lum = (lumPixels[idx] / 255.0) * 14.0 - 8.0;
            logSum += log2Lum * w; wSum += w;
          }
        }
        const avgLum = Math.pow(2.0, logSum / Math.max(wSum, 1e-4));
        const targetMult = THREE.MathUtils.clamp(state.autoKey / Math.max(avgLum, 0.045), 0.45, 1.55);
        currentAutoExp += (targetMult - currentAutoExp) * (1.0 - Math.exp(-dt * 3.0));
      }
      cinemaEffect.uniforms.get('uAutoExposureMult').value = currentAutoExp;
      const ev = Math.log2(Math.max(currentAutoExp, 1e-4));
      liveEvEl.textContent = `${currentAutoExp.toFixed(2)}× (${ev >= 0 ? '+' : ''}${ev.toFixed(2)} EV)`;
    }

    function animate(now) {
      requestAnimationFrame(animate);
      const dt = Math.min((now - prevNow) * 0.001, 0.05);
      prevNow = now;

      if (isPlaying) filmTime = (filmTime + dt) % DURATION;
      slTimeline.value = filmTime.toFixed(2);
      timecodeText.textContent = `${filmTime.toFixed(2).padStart(5, '0')}s / 10.00s`;

      if (cameraMode === 'orbit') {
        const damp = 1.0 - Math.exp(-dt * 9.0);
        orbitCtrl.target.lerp(orbitCtrl.goalTarget, damp);
        orbitCtrl.spherical.radius = THREE.MathUtils.lerp(orbitCtrl.spherical.radius, orbitCtrl.goalSpherical.radius, damp);
        orbitCtrl.spherical.theta  = THREE.MathUtils.lerp(orbitCtrl.spherical.theta,  orbitCtrl.goalSpherical.theta,  damp);
        orbitCtrl.spherical.phi    = THREE.MathUtils.lerp(orbitCtrl.spherical.phi,    orbitCtrl.goalSpherical.phi,    damp);
        _off.setFromSpherical(orbitCtrl.spherical);
        camera.position.copy(orbitCtrl.target).add(_off);
        camera.lookAt(orbitCtrl.target);
      }

      evaluateScene(filmTime);
      waterMat.uniforms.uCamPos.value.copy(camera.position);

      // If Before/After split wipe is active, render raw uncalibrated comparison pass (no N8AO, no caustics, flat water)
      if (compareMode === 1) {
        waterMat.uniforms.uRawMode.value = 1;
        bedMat.uniforms.uRawMode.value = 1;
        mossBoulderMat.uniforms.uRawMode.value = 1;
        flatSlateMat.uniforms.uRawMode.value = 1;
        for (const k of koiList) k.mat.uniforms.uRawMode.value = 1;

        renderer.setRenderTarget(beforeTarget);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);

        waterMat.uniforms.uRawMode.value = 0;
        bedMat.uniforms.uRawMode.value = 0;
        mossBoulderMat.uniforms.uRawMode.value = 0;
        flatSlateMat.uniforms.uRawMode.value = 0;
        for (const k of koiList) k.mat.uniforms.uRawMode.value = 0;
      }

      cinemaEffect.uniforms.get('uTimeSec').value = (now * 0.001) % 3600.0;
      composer.render(dt);

      if ((fpsFrames & 1) === 0) updateAutoExposure(dt * 2.0);

      fpsFrames++;
      fpsAcc += dt;
      if (fpsAcc >= 0.40) {
        fpsDisp = Math.round(fpsFrames / fpsAcc);
        const ev = Math.log2(Math.max(currentAutoExp, 1e-4));
        const modeTag = isMobile ? 'MOBILE' : 'N8AO';
        telemetryEl.textContent = `${fpsDisp} FPS · ${modeTag} · AE ${ev >= 0 ? '+' : ''}${ev.toFixed(2)} EV`;
        fpsFrames = 0; fpsAcc = 0;
      }
    }

    requestAnimationFrame(animate);
  } catch (err) {
    console.error(err);
    statusBanner.classList.remove('hidden');
    statusBanner.textContent = 'Init Error: ' + (err && err.message ? err.message : String(err));
  }
}

init();
