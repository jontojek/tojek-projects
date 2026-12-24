// ============================================================================
// src/main.js — 05: Spider Swarm Museum (ACES/AgX Cinema LookDev + Mobile)
// Monumental 360° two-story Cycles 8-bounce GI museum with dramatic cinema
// color grading (ACES Filmic / AgX Punchy / AgX + 4 1-click Mood Presets +
// collapsible LookDev drawer + Before/After split wipe), direct WASD & Touch
// Virtual Joystick control across Floor 1 <-> Grand Stairs <-> 2nd-Floor
// Balcony, 3rd Person | 1st Person | Orbit cameras, and full mobile support!
// ============================================================================
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { N8AOPostPass } from 'n8ao';
import { EffectComposer, RenderPass } from 'postprocessing';

import { buildBakedGallery } from './galleryBaked.js';
import { loadMocapSpiderQueen } from './heroMocap.js';
import { createSpiderArmy } from './spiderArmy.js';
import { FULLSCREEN_VS, FINAL_GRADE_FS } from './shaders.js';

function focalToFovDeg(mm) {
  return 2 * Math.atan(12 / Math.max(12, mm)) * (180 / Math.PI);
}

function wrapAngleDiff(fromAngle, toAngle) {
  let d = toAngle - fromAngle;
  while (d > Math.PI) d -= Math.PI * 2.0;
  while (d < -Math.PI) d += Math.PI * 2.0;
  return d;
}

function makeCamPresetFromPosTarget(posArr, targetArr) {
  const target = new THREE.Vector3(targetArr[0], targetArr[1], targetArr[2]);
  const pos = new THREE.Vector3(posArr[0], posArr[1], posArr[2]);
  const offset = pos.clone().sub(target);
  const sph = new THREE.Spherical().setFromVector3(offset);
  return {
    target,
    radius: Math.max(1.2, sph.radius),
    phi: THREE.MathUtils.clamp(sph.phi, 0.12, Math.PI * 0.56),
    theta: sph.theta,
  };
}

function formatBadgeText(heroState, autoWalk, camMode, stompedCount = 0, swarmStatus = 'roam') {
  const lvl = heroState
    ? (heroState.level === 'stairs' ? 'Grand Stairs'
      : heroState.level === 'balcony' ? '2nd-Floor Balcony'
      : heroState.level === 'upperStairs' ? 'Upper Stairs'
      : heroState.level === 'dome' ? '3rd-Floor Dome'
      : 'Grand Hall')
    : 'Grand Hall';
  const modeTag = camMode === 'first' ? '1st Person' : (autoWalk ? 'Auto' : 'Direct');
  const swarmTag = swarmStatus === 'lure' ? ' · Lure' : (swarmStatus === 'swarm' ? ' · Swarm' : '');
  const stompTag = stompedCount > 0 ? ` · Stomped: ${stompedCount}` : '';
  return `· ${lvl} · ${modeTag}${swarmTag}${stompTag}`;
}

const LOOK_PRESETS = {
  noir_aces: {
    tonemapMode: 0, // ACES Filmic
    exposureBias: 0.55,
    contrast: 1.15,
    saturation: 1.08,
    temperature: -0.05,
    shadowTint: 0.28,
    bakedGI: 0.72,
    moonlight: 1.15,
    warmPools: 1.25,
    fog: 0.0105,
    focalMm: 24,
    bloom: 0.24,
    vignette: 0.34,
    lensDistortion: 0.035,
    chromaticAberr: 0.12,
    grain: 0.015,
  },
  midnight_agx: {
    tonemapMode: 1, // AgX Punchy
    exposureBias: 0.40,
    contrast: 1.14,
    saturation: 1.06,
    temperature: -0.14,
    shadowTint: 0.36,
    bakedGI: 0.68,
    moonlight: 1.10,
    warmPools: 1.05,
    fog: 0.011,
    focalMm: 24,
    bloom: 0.22,
    vignette: 0.34,
    lensDistortion: 0.035,
    chromaticAberr: 0.11,
    grain: 0.014,
  },
  amber_gallery: {
    tonemapMode: 0, // ACES Filmic
    exposureBias: 0.25,
    contrast: 1.12,
    saturation: 1.08,
    temperature: 0.22,
    shadowTint: 0.12,
    bakedGI: 0.78,
    moonlight: 0.80,
    warmPools: 1.45,
    fog: 0.009,
    focalMm: 26,
    bloom: 0.22,
    vignette: 0.30,
    lensDistortion: 0.03,
    chromaticAberr: 0.10,
    grain: 0.012,
  },
  horror_teal: {
    tonemapMode: 0, // ACES Filmic
    exposureBias: -0.12,
    contrast: 1.32,
    saturation: 0.78,
    temperature: -0.25,
    shadowTint: 0.65,
    bakedGI: 0.52,
    moonlight: 1.18,
    warmPools: 0.72,
    fog: 0.0155,
    focalMm: 22,
    bloom: 0.32,
    vignette: 0.56,
    lensDistortion: 0.055,
    chromaticAberr: 0.20,
    grain: 0.030,
  },
};

async function init() {
  const statusBanner = document.getElementById('statusBanner');

  if (window.location.protocol === 'file:') {
    statusBanner.classList.remove('hidden');
    statusBanner.textContent =
      'This page needs a web server. Run: python -m http.server (browsers block 3D files opened straight from disk)';
    return;
  }

  try {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('hud') === '0') document.body.classList.add('hud-hidden');

    const isMobile =
      urlParams.get('mobile') === '1' ||
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 1 && window.innerWidth < 1024);

    if (isMobile) document.body.classList.add('is-mobile');

    const startTimeParam = urlParams.has('t') ? Math.max(0, parseFloat(urlParams.get('t')) || 0) : null;
    let simTime = startTimeParam !== null ? startTimeParam : 0.0;
    let isPlaying = true;
    let autoWalk = urlParams.get('auto') !== '0';

    const container = document.getElementById('viewport');
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
      stencil: false,
      depth: true,
    });
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x04060b);
    scene.fog = new THREE.FogExp2(0x05070c, LOOK_PRESETS.noir_aces.fog);

    const camera = new THREE.PerspectiveCamera(
      focalToFovDeg(LOOK_PRESETS.noir_aces.focalMm),
      window.innerWidth / window.innerHeight,
      0.08,
      140.0
    );
    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    // 1. Load CC0 Museum HDRI (1K mobile tier with automatic 2K desktop fallback)
    statusBanner.textContent = isMobile
      ? 'Loading Grand Museum (Mobile Mode)…'
      : 'Loading Cycles 8-Bounce GI Grand Museum, Visitor & Spiders…';

    const pmremGen = new THREE.PMREMGenerator(renderer);
    pmremGen.compileEquirectangularShader();
    const rgbeLoader = new RGBELoader();
    let hdrTex;
    if (isMobile) {
      try {
        hdrTex = await rgbeLoader.loadAsync('./assets/mobile/church_museum_1k.hdr');
      } catch (_e) {
        hdrTex = await rgbeLoader.loadAsync('./assets/hdr/church_museum_2k.hdr');
      }
    } else {
      hdrTex = await rgbeLoader.loadAsync('./assets/hdr/church_museum_2k.hdr');
    }
    hdrTex.mapping = THREE.EquirectangularReflectionMapping;
    const envRT = pmremGen.fromEquirectangular(hdrTex);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.14;
    hdrTex.dispose();
    pmremGen.dispose();

    // 2. Load Monumental 2-Story Cycles GI Museum + Female Visitor + Spider Army
    const initialRoute = (urlParams.get('route') || 'hall_to_balcony').toLowerCase() === 'grand_hall'
      ? 'grand_hall'
      : 'hall_to_balcony';

    const { group: galleryGroup, nav, navHelper, setBakedGI } = await buildBakedGallery(scene, renderer, { isMobile });
    const hero = await loadMocapSpiderQueen(scene, navHelper, initialRoute);
    const army = createSpiderArmy(scene, navHelper, hero, isMobile ? 480 : 1050);

    // 3. Dramatic Night-Museum Lighting Rig (base intensities scaled by LookDev sliders!)
    const naveCx = 0.5 * (nav.nave.minX + nav.nave.maxX);
    const naveCz = 0.5 * (nav.nave.minZ + nav.nave.maxZ);
    const stMidX = 0.5 * (nav.stairs.startPos[0] + nav.stairs.endPos[0]);
    const stMidY = 0.5 * (nav.stairs.startPos[1] + nav.stairs.endPos[1]);
    const stMidZ = 0.5 * (nav.stairs.startPos[2] + nav.stairs.endPos[2]);

    const hemiLight = new THREE.HemisphereLight(0x365998, 0x22180e, 0.09);
    scene.add(hemiLight);

    const BASE_MOON = 0.95;
    const skyMoonLight = new THREE.DirectionalLight(0x6b9be8, BASE_MOON);
    skyMoonLight.position.set(naveCx + 5.0, Math.max(18.0, nav.nave.height - 2.0), naveCz - 10.0);
    skyMoonLight.target.position.set(stMidX, 0.0, stMidZ + 1.5);
    skyMoonLight.castShadow = !isMobile; // Mobile keeps only heroSpot shadow map!
    if (!isMobile) {
      skyMoonLight.shadow.mapSize.set(2048, 2048);
      skyMoonLight.shadow.camera.near = 2.0;
      skyMoonLight.shadow.camera.far = 68.0;
      skyMoonLight.shadow.camera.left = -18.0;
      skyMoonLight.shadow.camera.right = 18.0;
      skyMoonLight.shadow.camera.top = 26.0;
      skyMoonLight.shadow.camera.bottom = -26.0;
      skyMoonLight.shadow.bias = -0.0005;
      skyMoonLight.shadow.normalBias = 0.035;
    }
    scene.add(skyMoonLight);
    scene.add(skyMoonLight.target);

    const BASE_HERO_SPOT = 7.5;
    const heroSpot = new THREE.SpotLight(0xffe4c4, BASE_HERO_SPOT, 28.0, Math.PI * 0.28, 0.78, 1.25);
    heroSpot.position.set(hero.centerPos.x + 1.5, hero.centerPos.y + 7.5, hero.centerPos.z + 2.8);
    heroSpot.target.position.set(hero.centerPos.x, hero.centerPos.y + 1.05, hero.centerPos.z);
    heroSpot.castShadow = true;
    const spotRes = isMobile ? 1024 : 2048;
    heroSpot.shadow.mapSize.set(spotRes, spotRes);
    heroSpot.shadow.camera.near = 1.0;
    heroSpot.shadow.camera.far = 30.0;
    heroSpot.shadow.bias = -0.0004;
    heroSpot.shadow.normalBias = 0.025;
    scene.add(heroSpot);
    scene.add(heroSpot.target);

    // Soft character rim/fill tracking behind & slightly above her shoulders so blazer & hair separate cleanly!
    const bounceFill = new THREE.PointLight(0xffe8cc, 2.8, 7.5, 1.6);
    bounceFill.position.set(hero.centerPos.x - 0.65, hero.centerPos.y + 1.95, hero.centerPos.z + 1.45);
    scene.add(bounceFill);

    const BASE_STAIR_KEY = 4.2;
    const stairKey = new THREE.SpotLight(0xffb968, BASE_STAIR_KEY, 24.0, Math.PI * 0.30, 0.82, 1.45);
    stairKey.position.set(stMidX + 2.6, Math.min(nav.nave.height - 2.0, stMidY + 9.0), stMidZ + 2.2);
    stairKey.target.position.set(stMidX, stMidY, stMidZ);
    scene.add(stairKey);
    scene.add(stairKey.target);

    const BASE_APSE = 7.5;
    const apseGlow = new THREE.PointLight(0x4676cc, BASE_APSE, 34.0, 1.45);
    apseGlow.position.set(0.0, Math.min(nav.nave.height - 3.5, 17.5), nav.nave.minZ + 6.0);
    scene.add(apseGlow);

    const BASE_COLONNADE = 1.9;
    const colonnadeLights = [];
    const colonnadePositions = [
      [nav.balcony.innerMinX - 1.4, nav.balcony.y + 3.0, nav.stairs.endPos[2] - 4.0],
      [nav.balcony.innerMaxX + 1.4, nav.balcony.y + 3.0, nav.stairs.endPos[2] - 4.0],
      [nav.balcony.innerMinX - 1.4, nav.balcony.y + 3.0, nav.stairs.startPos[2] + 2.0],
      [nav.balcony.innerMaxX + 1.4, nav.balcony.y + 3.0, nav.stairs.startPos[2] + 2.0],
    ];
    for (const [ax, ay, az] of colonnadePositions) {
      const pt = new THREE.PointLight(0xffb460, BASE_COLONNADE, 14.0, 1.85);
      pt.position.set(ax, ay, az);
      scene.add(pt);
      colonnadeLights.push(pt);
    }

    // Handheld Flashlight (`F` key / mobile `LIGHT`): held cylinder prop + strong 2-layer volumetric light cone
    let flashlightOn = false;
    const FLASHLIGHT_INTENSITY = 48.0;
    const flashlight = new THREE.SpotLight(0xf6f9ff, 0.0, 38.0, Math.PI * 0.135, 0.42, 1.15);
    flashlight.castShadow = false; // Zero shadow-map overhead on desktop & mobile!
    flashlight.visible = false;
    scene.add(flashlight);
    scene.add(flashlight.target);

    const flashGroup = new THREE.Group();
    flashGroup.name = 'HandheldFlashlight';
    flashGroup.visible = false;
    scene.add(flashGroup);

    // Sculpted cylindrical tactical flashlight held in her right hand (tip along local +Z)
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x1d2028, metalness: 0.82, roughness: 0.34,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x383d48, metalness: 0.88, roughness: 0.24,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xd99b4e, metalness: 0.72, roughness: 0.32, emissive: 0x553310, emissiveIntensity: 0.6,
    });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xfffaf0 });

    const bodyGeo = new THREE.CylinderGeometry(0.022, 0.025, 0.23, 16);
    bodyGeo.rotateX(Math.PI * 0.5);
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.position.z = -0.02;
    flashGroup.add(bodyMesh);

    const collarGeo = new THREE.CylinderGeometry(0.027, 0.027, 0.015, 16);
    collarGeo.rotateX(Math.PI * 0.5);
    const collarMesh = new THREE.Mesh(collarGeo, ringMat);
    collarMesh.position.z = 0.07;
    flashGroup.add(collarMesh);

    const headGeo = new THREE.CylinderGeometry(0.039, 0.025, 0.062, 18);
    headGeo.rotateX(Math.PI * 0.5);
    const headMesh = new THREE.Mesh(headGeo, headMat);
    headMesh.position.z = 0.11;
    flashGroup.add(headMesh);

    const lensMesh = new THREE.Mesh(new THREE.CircleGeometry(0.035, 20), lensMat);
    lensMesh.position.z = 0.142;
    flashGroup.add(lensMesh);

    function makeBeamConeMat(colorHex, opacity, powerFalloff, fresnelPow, hdrGain = 2.8) {
      return new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0.0 },
          uColor: { value: new THREE.Color(colorHex) },
          uOpacity: { value: opacity },
          uFalloff: { value: powerFalloff },
          uFresnel: { value: fresnelPow },
          uGain: { value: hdrGain },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vNormalView = normalize(normalMatrix * normal);
            vViewDir = normalize(-mvPos.xyz);
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uFalloff;
          uniform float uFresnel;
          uniform float uGain;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewDir;
          void main() {
            float along = 1.0 - vUv.y; // 0 at flashlight lens -> 1 at far end
            float axial = smoothstep(0.0, 0.025, along) * pow(max(1.0 - along, 0.0), uFalloff);
            float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
            // Soft volumetric edge falloff without vanishing at grazing 3rd-person angles
            float fresnel = pow(ndotv, uFresnel);
            float dust = 0.85 + 0.15 * sin(vUv.x * 25.13 + along * 10.0 - uTime * 1.5) * cos(along * 16.0 + uTime * 0.8);
            float alpha = axial * fresnel * dust * uOpacity;
            gl_FragColor = vec4(uColor * uGain, alpha);
          }
        `,
      });
    }

    // Outer wide translucent volumetric light cone (HDR gain tuned for ACES Filmic!)
    const outerLen = 13.5;
    const outerGeo = new THREE.CylinderGeometry(0.042, 2.75, outerLen, 32, 1, true);
    outerGeo.translate(0, -outerLen * 0.5, 0);
    outerGeo.rotateX(-Math.PI * 0.5);
    const outerBeamMat = makeBeamConeMat(0xdcebff, 0.22, 1.45, 1.15, 1.25);
    const outerBeamMesh = new THREE.Mesh(outerGeo, outerBeamMat);
    outerBeamMesh.position.z = 0.14;
    outerBeamMesh.renderOrder = 20;
    outerBeamMesh.frustumCulled = false;
    flashGroup.add(outerBeamMesh);

    // Inner punchy bright core beam cone right out of the lens
    const innerLen = 9.0;
    const innerGeo = new THREE.CylinderGeometry(0.032, 1.12, innerLen, 28, 1, true);
    innerGeo.translate(0, -innerLen * 0.5, 0);
    innerGeo.rotateX(-Math.PI * 0.5);
    const innerBeamMat = makeBeamConeMat(0xfff6e2, 0.30, 1.80, 1.25, 1.65);
    const innerBeamMesh = new THREE.Mesh(innerGeo, innerBeamMat);
    innerBeamMesh.position.z = 0.14;
    innerBeamMesh.renderOrder = 21;
    innerBeamMesh.frustumCulled = false;
    flashGroup.add(innerBeamMesh);

    // Glowing Spider Attractor / Lure Beacon (placed wherever the user clicks!)
    const lureGroup = new THREE.Group();
    lureGroup.name = 'SpiderAttractorLure';
    lureGroup.visible = false;
    scene.add(lureGroup);

    const lureCoreGeo = new THREE.RingGeometry(0.14, 0.25, 32);
    lureCoreGeo.rotateX(-Math.PI * 0.5);
    const lureCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffc062, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const lureCoreMesh = new THREE.Mesh(lureCoreGeo, lureCoreMat);
    lureGroup.add(lureCoreMesh);

    const lurePulseGeo = new THREE.RingGeometry(0.28, 0.38, 32);
    lurePulseGeo.rotateX(-Math.PI * 0.5);
    const lurePulseMat = new THREE.MeshBasicMaterial({
      color: 0xff9840, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const lurePulseMesh = new THREE.Mesh(lurePulseGeo, lurePulseMat);
    lureGroup.add(lurePulseMesh);

    const lurePillarGeo = new THREE.CylinderGeometry(0.02, 0.22, 1.35, 16, 1, true);
    lurePillarGeo.translate(0, 0.675, 0);
    const lurePillarMat = new THREE.MeshBasicMaterial({
      color: 0xffb355, transparent: true, opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const lurePillarMesh = new THREE.Mesh(lurePillarGeo, lurePillarMat);
    lureGroup.add(lurePillarMesh);

    // Expanding stone-dust impact ring for Spider Stomp feedback
    const stompRingGeo = new THREE.RingGeometry(0.14, 0.34, 32);
    stompRingGeo.rotateX(-Math.PI * 0.5);
    const stompRingMat = new THREE.MeshBasicMaterial({
      color: 0xf2dfc2,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const stompRingMesh = new THREE.Mesh(stompRingGeo, stompRingMat);
    stompRingMesh.visible = false;
    stompRingMesh.frustumCulled = false;
    scene.add(stompRingMesh);
    let stompRingAge = 99.0;
    const STOMP_RING_DUR = 0.40;

    // 4. HDR Render Pipeline (Desktop: 4x MSAA + N8AO; Mobile: Lightweight HalfFloat RT) -> ACES/AgX Cinema Grade
    const bufW = Math.max(2, Math.floor(window.innerWidth * dpr));
    const bufH = Math.max(2, Math.floor(window.innerHeight * dpr));

    let composer = null;
    let mobileHDRTarget = null;

    if (isMobile) {
      mobileHDRTarget = new THREE.WebGLRenderTarget(bufW, bufH, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
    } else {
      composer = new EffectComposer(renderer, {
        frameBufferType: THREE.HalfFloatType,
        multisampling: Math.min(4, renderer.capabilities.maxSamples),
      });
      composer.autoRenderToScreen = false;
      composer.addPass(new RenderPass(scene, camera));

      const n8aoPass = new N8AOPostPass(scene, camera, window.innerWidth, window.innerHeight);
      n8aoPass.configuration.halfRes = true;
      n8aoPass.configuration.aoRadius = 0.72;
      n8aoPass.configuration.distanceFalloff = 1.15;
      n8aoPass.configuration.intensity = 2.15;
      n8aoPass.configuration.color = new THREE.Color(0x040509);
      n8aoPass.setQualityMode('Medium');
      composer.addPass(n8aoPass);
    }

    const look = { ...LOOK_PRESETS.noir_aces };
    let compareMode = false;
    let compareSplit = 0.50;

    const gradeMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VS,
      fragmentShader: FINAL_GRADE_FS,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uAccumTex:       { value: null },
        uResolution:     { value: new THREE.Vector2(bufW, bufH) },
        uTonemapMode:    { value: look.tonemapMode },
        uExposureMult:   { value: 1.08 },
        uExposureBias:   { value: look.exposureBias },
        uContrast:       { value: look.contrast },
        uSaturation:     { value: look.saturation },
        uTemperature:    { value: look.temperature },
        uShadowTint:     { value: look.shadowTint },
        uLensDistortion: { value: look.lensDistortion },
        uChromaticAberr: { value: look.chromaticAberr },
        uVignette:       { value: look.vignette },
        uBloomStrength:  { value: look.bloom },
        uFilmGrain:      { value: look.grain },
        uTimeSec:        { value: 0.0 },
        uCompareMode:    { value: 0 },
        uCompareSplit:   { value: compareSplit },
      },
    });
    const gradeScene = new THREE.Scene();
    gradeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), gradeMat));

    function applyLookState() {
      const u = gradeMat.uniforms;
      u.uTonemapMode.value    = look.tonemapMode;
      u.uExposureBias.value   = look.exposureBias;
      u.uContrast.value       = look.contrast;
      u.uSaturation.value     = look.saturation;
      u.uTemperature.value    = look.temperature;
      u.uShadowTint.value     = look.shadowTint;
      u.uBloomStrength.value  = look.bloom;
      u.uVignette.value       = look.vignette;
      u.uLensDistortion.value = look.lensDistortion;
      u.uChromaticAberr.value = look.chromaticAberr;
      u.uFilmGrain.value      = look.grain;
      u.uCompareMode.value    = compareMode ? 1 : 0;
      u.uCompareSplit.value   = compareSplit;

      setBakedGI(look.bakedGI);
      skyMoonLight.intensity = BASE_MOON * look.moonlight;
      apseGlow.intensity     = BASE_APSE * (0.55 + 0.45 * look.moonlight);
      heroSpot.intensity     = BASE_HERO_SPOT * look.warmPools;
      stairKey.intensity     = BASE_STAIR_KEY * look.warmPools;
      for (let i = 0; i < colonnadeLights.length; i++) {
        colonnadeLights[i].intensity = BASE_COLONNADE * look.warmPools;
      }
      scene.fog.density = look.fog;

      const targetFov = focalToFovDeg(look.focalMm);
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
    }

    // 5. Player State + 3 Camera Modes (3rd Person | 1st Person | Free Orbit)
    const player = {
      x: hero.state.x,
      y: hero.state.y,
      z: hero.state.z,
      yaw: hero.state.yaw,
      level: hero.state.level || 'floor1',
      speed: 0.0,
      distWalked: 0.0,
      airDirX: 0.0,
      airDirZ: 1.0,
      airSpeed: 0.0,
      jumpY: 0.0,
      jumpVelY: 0.0,
      isJumping: false,
      jumpElapsed: 0.0,
      dropHeight: 0.0,
      landDip: 0.0,
      isStomping: false,
      stompElapsed: 0.0,
      stompHitFired: false,
    };

    const JUMP_VEL = 6.2; // ~1.23 m apex -> clears the 1.05 m 2nd-floor balcony parapet cleanly!
    const JUMP_GRAV = 15.6;
    const JUMP_TOTAL_DUR = (2.0 * JUMP_VEL) / JUMP_GRAV;
    const STOMP_DUR = 0.44;
    let camShake = 0.0;

    function triggerJump() {
      if (player.isJumping) return;
      // Keep her moving! Do NOT cancel autoWalk when jumping.
      player.isJumping = true;
      player.jumpVelY = JUMP_VEL;
      player.jumpElapsed = 0.0;
      player.dropHeight = 0.0;
    }

    function triggerStomp() {
      if (player.isStomping || player.isJumping) return;
      player.isStomping = true;
      player.stompElapsed = 0.0;
      player.stompHitFired = false;
    }

    function setFlashlightOn(enabled) {
      flashlightOn = !!enabled;
      flashlight.visible = flashlightOn;
      flashlight.intensity = flashlightOn ? FLASHLIGHT_INTENSITY : 0.0;
      flashGroup.visible = flashlightOn;
      btnLight?.classList.toggle('active', flashlightOn);
      if (btnLight) btnLight.textContent = flashlightOn ? 'Light: ON (F)' : 'Light (F)';
      btnTouchLight?.classList.toggle('active', flashlightOn);
      if (btnTouchLight) btnTouchLight.textContent = flashlightOn ? 'LIGHT: ON' : 'LIGHT';
      if (!flashlightOn) army.setFlashlight(false);
    }

    function stepActionPhysics(dt) {
      // Parabolic jump & balcony-drop gravity (runs in BOTH Auto and Direct modes!)
      if (player.isJumping) {
        player.jumpElapsed += dt;
        player.jumpY += player.jumpVelY * dt;
        player.jumpVelY -= JUMP_GRAV * dt;
        if (player.jumpY > player.dropHeight) player.dropHeight = player.jumpY;
        if (player.jumpY <= 0.0) {
          const heavyDrop = player.dropHeight > 2.2;
          player.jumpY = 0.0;
          player.jumpVelY = 0.0;
          player.isJumping = false;
          player.dropHeight = 0.0;
          if (heavyDrop) {
            // Epic 2nd-floor drop landing: heavy thud + dust ring + squash/blast nearby spiders!
            player.landDip = -0.22;
            camShake = 0.13;
            stompRingAge = 0.0;
            stompRingMesh.position.set(player.x, player.y + 0.025, player.z);
            stompRingMesh.scale.setScalar(0.55);
            stompRingMesh.visible = true;
            army.stompAt(player.x, player.y, player.z, 0.92, 4.8);
          } else {
            player.landDip = -0.10;
            army.triggerShockwave(player.x, player.y, player.z, 2.8);
          }
        }
      } else if (Math.abs(player.landDip) > 0.001) {
        player.landDip = THREE.MathUtils.lerp(player.landDip, 0.0, 1.0 - Math.exp(-dt * 14.0));
      }

      // Boot Stomp timing + squash impact at boot-down (~48% into animation)
      if (player.isStomping) {
        player.stompElapsed += dt;
        if (!player.stompHitFired && player.stompElapsed >= STOMP_DUR * 0.48) {
          player.stompHitFired = true;
          const bootX = player.x + Math.sin(player.yaw) * 0.42;
          const bootZ = player.z + Math.cos(player.yaw) * 0.42;
          army.stompAt(bootX, player.y, bootZ, 0.98, 4.0);
          player.landDip = -0.085;
          camShake = 0.075;
          stompRingAge = 0.0;
          stompRingMesh.position.set(bootX, player.y + 0.025, bootZ);
          stompRingMesh.scale.setScalar(0.35);
          stompRingMesh.visible = true;
        }
        if (player.stompElapsed >= STOMP_DUR) {
          player.isStomping = false;
          player.stompElapsed = 0.0;
          player.stompHitFired = false;
        }
      }

      if (stompRingAge < STOMP_RING_DUR) {
        stompRingAge += dt;
        const p = THREE.MathUtils.clamp(stompRingAge / STOMP_RING_DUR, 0.0, 1.0);
        stompRingMesh.scale.setScalar(0.35 + p * 3.1);
        stompRingMat.opacity = (1.0 - p) * (1.0 - p) * 0.62;
        if (p >= 1.0) stompRingMesh.visible = false;
      }

      if (camShake > 0.0005) {
        camShake *= Math.exp(-dt * 16.0);
      } else {
        camShake = 0.0;
      }
    }

    function getActionPose(dt) {
      let jumpProg = 0.0;
      if (player.isJumping) {
        jumpProg = THREE.MathUtils.clamp(player.jumpElapsed / JUMP_TOTAL_DUR, 0.0, 1.0);
        // Hold crisp mid-air jump posture while falling 4.4 m down from the 2nd-floor balcony!
        if (player.jumpY > 0.35 && jumpProg > 0.78) jumpProg = 0.78;
      }
      return {
        dt,
        isJumping: player.isJumping,
        jumpY: player.jumpY,
        jumpProgress: jumpProg,
        stompProgress: player.isStomping ? THREE.MathUtils.clamp(player.stompElapsed / STOMP_DUR, 0.0, 1.0) : 0.0,
        flashlightOn,
      };
    }

    const _flashOrig = new THREE.Vector3();
    const _flashDir  = new THREE.Vector3();
    const _flashTgt  = new THREE.Vector3();
    const _flashLens = new THREE.Vector3();
    const _camRight  = new THREE.Vector3();
    const _camUp     = new THREE.Vector3();

    function updateFlashlight() {
      const lureRem = army.getAttractorRemaining();
      if (lureRem > 0.0) {
        lureGroup.visible = true;
        const fade = Math.min(1.0, lureRem / 1.2);
        const pulse = (simTime * 1.65) % 1.0;
        lurePulseMesh.scale.setScalar(0.75 + pulse * 2.6);
        lurePulseMat.opacity = (1.0 - pulse) * 0.65 * fade;
        lureCoreMat.opacity = (0.70 + 0.25 * Math.sin(simTime * 6.0)) * fade;
        lurePillarMat.opacity = (0.16 + 0.08 * Math.sin(simTime * 4.5)) * fade;
      } else {
        lureGroup.visible = false;
      }

      if (!flashlightOn) return;
      if (camMode === 'first') {
        camera.getWorldDirection(_flashDir);
        _camRight.setFromMatrixColumn(camera.matrixWorld, 0);
        _camUp.setFromMatrixColumn(camera.matrixWorld, 1);
        _flashOrig.copy(camera.position)
          .addScaledVector(_camRight, 0.17)
          .addScaledVector(_camUp, -0.15)
          .addScaledVector(_flashDir, 0.24);
      } else {
        const fy = Math.sin(player.yaw);
        const fz = Math.cos(player.yaw);
        const pitch = camMode === 'third'
          ? THREE.MathUtils.clamp(-tpCtrl.pitch * 0.55 - 0.10, -0.55, 0.34)
          : -0.14;
        const cp = Math.cos(pitch);
        _flashDir.set(fy * cp, Math.sin(pitch), fz * cp).normalize();
        // Anchor flashlight cylinder directly onto her animated RightHand bone!
        hero.getRightHandPos(_flashOrig);
        _flashOrig.addScaledVector(_flashDir, 0.08);
        _flashOrig.y += 0.04;
      }
      _flashTgt.copy(_flashOrig).addScaledVector(_flashDir, 10.0);
      _flashLens.copy(_flashOrig).addScaledVector(_flashDir, 0.15);

      flashGroup.position.copy(_flashOrig);
      flashGroup.lookAt(_flashTgt);
      outerBeamMat.uniforms.uTime.value = simTime;
      innerBeamMat.uniforms.uTime.value = simTime;

      flashlight.position.copy(_flashLens);
      flashlight.target.position.copy(_flashTgt);
      flashlight.target.updateMatrixWorld();

      army.setFlashlight(true, _flashLens.x, _flashLens.y, _flashLens.z, _flashDir.x, _flashDir.y, _flashDir.z);
    }

    function syncPlayerFromHero() {
      player.x = hero.state.x;
      player.y = hero.state.y;
      player.z = hero.state.z;
      player.yaw = hero.state.yaw;
      player.level = hero.state.level || 'floor1';
      player.speed = hero.state.speed;
      player.distWalked = hero.state.distWalked;
    }

    const balcViewX = THREE.MathUtils.clamp(
      nav.balcony.innerMinX - 1.4,
      nav.balcony.outerMinX + 0.8,
      nav.balcony.innerMinX - 0.5
    );
    const balcViewZ = THREE.MathUtils.clamp(
      stMidZ + 3.5,
      nav.balcony.minZ + 2.0,
      nav.balcony.maxZ - 2.0
    );

    const domeDeck = nav.domeDeck || { cx: 0.0, cz: -33.4, radius: 5.6, y: 10.6 };
    const CAM_PRESETS = {
      wide: makeCamPresetFromPosTarget(nav.heroCam.pos, nav.heroCam.target),
      stairs: makeCamPresetFromPosTarget(
        [
          THREE.MathUtils.clamp(stMidX - 2.35, nav.nave.minX + 1.2, nav.nave.maxX - 1.2),
          stMidY + 1.35,
          THREE.MathUtils.clamp(nav.stairs.startPos[2] + 3.1, nav.nave.minZ + 2.0, nav.nave.maxZ - 1.2),
        ],
        [stMidX + 0.25, stMidY + 0.75, stMidZ - 1.0]
      ),
      balcony: makeCamPresetFromPosTarget(
        [stMidX + 0.5, nav.balcony.y + 2.85, nav.stairs.endPos[2] - 2.2],
        [stMidX + 1.1, 2.0, nav.stairs.startPos[2] + 1.8]
      ),
      dome: makeCamPresetFromPosTarget(
        [domeDeck.cx - 2.2, domeDeck.y + 2.45, domeDeck.cz - 3.6],
        [0.0, 4.6, -8.0]
      ),
    };

    const urlCam = (urlParams.get('cam') || 'third').toLowerCase();
    let camMode = (urlCam === 'first' || urlCam === 'orbit') ? urlCam : 'third';
    let activeOrbitPreset = 'wide';

    const tpCtrl = {
      yaw: player.yaw,
      goalYaw: player.yaw,
      pitch: 0.22,
      goalPitch: 0.22,
      dist: 3.4,
      goalDist: 3.4,
      smoothTarget: new THREE.Vector3(player.x, player.y + 1.55, player.z),
    };

    const fpCtrl = {
      yaw: player.yaw,
      goalYaw: player.yaw,
      pitch: 0.04,
      goalPitch: 0.04,
    };

    const orbitCtrl = {
      target: CAM_PRESETS.wide.target.clone(),
      goalTarget: CAM_PRESETS.wide.target.clone(),
      spherical: new THREE.Spherical(CAM_PRESETS.wide.radius, CAM_PRESETS.wide.phi, CAM_PRESETS.wide.theta),
      goalSpherical: new THREE.Spherical(CAM_PRESETS.wide.radius, CAM_PRESETS.wide.phi, CAM_PRESETS.wide.theta),
    };

    // 6. Keyboard WASD + Analog Touch Virtual Thumbstick
    const keys = { fwd: false, back: false, left: false, right: false, shift: false };
    const joy = { x: 0.0, y: 0.0, active: false, pointerId: -1, runToggle: false };

    function hasMoveInput() {
      return keys.fwd || keys.back || keys.left || keys.right || (Math.hypot(joy.x, joy.y) > 0.10);
    }

    function applyOrbitPreset(name, instant = false) {
      const p = CAM_PRESETS[name] || CAM_PRESETS.wide;
      activeOrbitPreset = CAM_PRESETS[name] ? name : 'wide';
      orbitCtrl.goalTarget.copy(p.target);
      orbitCtrl.goalSpherical.set(p.radius, p.phi, p.theta);
      if (instant) {
        orbitCtrl.target.copy(orbitCtrl.goalTarget);
        orbitCtrl.spherical.copy(orbitCtrl.goalSpherical);
      }
      updatePresetButtonsUI();
    }

    const _off = new THREE.Vector3();
    const _panRight = new THREE.Vector3();
    const _panUp = new THREE.Vector3();
    const _camFwd = new THREE.Vector3();
    const _lookPt = new THREE.Vector3();
    const _armDir = new THREE.Vector3();
    const _armDes = new THREE.Vector3();
    const _springRay = new THREE.Raycaster();
    const _springMeshes = [];
    if (galleryGroup) {
      galleryGroup.traverse((o) => {
        if (o.isMesh && !(o.name || '').toLowerCase().includes('skydome')) _springMeshes.push(o);
      });
    }

    function updateCamera(dt) {
      const k = 1.0 - Math.exp(-Math.min(dt, 0.05) * 11.0);

      if (camMode === 'first') {
        fpCtrl.yaw   = THREE.MathUtils.lerp(fpCtrl.yaw,   fpCtrl.goalYaw,   k);
        fpCtrl.pitch = THREE.MathUtils.lerp(fpCtrl.pitch, fpCtrl.goalPitch, k);

        const walkBob = player.isJumping ? 0.0 : (Math.min(1.0, player.speed / 1.5) * Math.sin(player.distWalked * 5.2) * 0.022);
        const stompLift = (player.isStomping && player.stompElapsed < STOMP_DUR * 0.44)
          ? Math.sin((player.stompElapsed / (STOMP_DUR * 0.44)) * Math.PI) * 0.045 : 0.0;
        const shakeY = camShake > 0.0 ? Math.sin(simTime * 55.0) * camShake : 0.0;
        const shakeX = camShake > 0.0 ? Math.cos(simTime * 43.0) * camShake * 0.55 : 0.0;
        const eyeY = player.y + player.jumpY + player.landDip + stompLift + 1.62 + walkBob + shakeY;
        camera.position.set(player.x + shakeX, eyeY, player.z);

        const cp = Math.cos(fpCtrl.pitch);
        _lookPt.set(
          player.x + shakeX + Math.sin(fpCtrl.yaw) * cp,
          eyeY + Math.sin(fpCtrl.pitch),
          player.z + Math.cos(fpCtrl.yaw) * cp
        );
        camera.lookAt(_lookPt);
      } else if (camMode === 'third') {
        if (autoWalk && !dragMode) {
          // Gently steer 3rd-person camera behind her as she loops upstairs, around the balcony & back down
          tpCtrl.goalYaw += wrapAngleDiff(tpCtrl.goalYaw, player.yaw) * (1.0 - Math.exp(-Math.min(dt, 0.05) * 2.2));
        }
        tpCtrl.yaw   = THREE.MathUtils.lerp(tpCtrl.yaw,   tpCtrl.goalYaw,   k);
        tpCtrl.pitch = THREE.MathUtils.lerp(tpCtrl.pitch, tpCtrl.goalPitch, k);
        tpCtrl.dist  = THREE.MathUtils.lerp(tpCtrl.dist,  tpCtrl.goalDist,  k);

        const shakeY = camShake > 0.0 ? Math.sin(simTime * 55.0) * camShake : 0.0;
        _lookPt.set(player.x, player.y + player.jumpY * 0.85 + 1.55 + shakeY, player.z);
        tpCtrl.smoothTarget.lerp(_lookPt, 1.0 - Math.exp(-Math.min(dt, 0.05) * 12.0));

        const cp = Math.cos(tpCtrl.pitch);
        const desX = THREE.MathUtils.clamp(tpCtrl.smoothTarget.x - Math.sin(tpCtrl.yaw) * cp * tpCtrl.dist, nav.nave.minX + 0.35, nav.nave.maxX - 0.35);
        const desY = THREE.MathUtils.clamp(Math.max(player.y + 0.35, tpCtrl.smoothTarget.y + Math.sin(tpCtrl.pitch) * tpCtrl.dist), 0.35, nav.nave.height - 0.6);
        const desZ = THREE.MathUtils.clamp(tpCtrl.smoothTarget.z - Math.cos(tpCtrl.yaw) * cp * tpCtrl.dist, nav.nave.minZ - 11.5, nav.nave.maxZ - 0.35);

        _armDes.set(desX, desY, desZ);
        _armDir.subVectors(_armDes, tpCtrl.smoothTarget);
        const armLen = _armDir.length();
        if (armLen > 0.25 && _springMeshes.length > 0) {
          _armDir.divideScalar(armLen);
          _springRay.set(tpCtrl.smoothTarget, _armDir);
          _springRay.near = 0.12;
          _springRay.far = armLen + 0.18;
          const hits = _springRay.intersectObjects(_springMeshes, false);
          if (hits.length > 0 && hits[0].distance < armLen) {
            const safeDist = Math.max(0.75, hits[0].distance - 0.32);
            _armDes.copy(tpCtrl.smoothTarget).addScaledVector(_armDir, safeDist);
          }
        }
        camera.position.copy(_armDes);
        camera.lookAt(tpCtrl.smoothTarget);
      } else {
        orbitCtrl.target.lerp(orbitCtrl.goalTarget, k);
        orbitCtrl.spherical.radius = THREE.MathUtils.lerp(orbitCtrl.spherical.radius, orbitCtrl.goalSpherical.radius, k);
        orbitCtrl.spherical.phi    = THREE.MathUtils.lerp(orbitCtrl.spherical.phi,    orbitCtrl.goalSpherical.phi,    k);
        orbitCtrl.spherical.theta  = THREE.MathUtils.lerp(orbitCtrl.spherical.theta,  orbitCtrl.goalSpherical.theta,  k);

        _off.setFromSpherical(orbitCtrl.spherical);
        camera.position.copy(orbitCtrl.target).add(_off);
        camera.lookAt(orbitCtrl.target);
      }
      camera.updateMatrixWorld(true);
    }

    function stepDirectPlayer(dt) {
      let inFwd = (keys.fwd ? 1 : 0) - (keys.back ? 1 : 0);
      let inRight = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      let mag = Math.hypot(inFwd, inRight);
      let brisk = keys.shift || joy.runToggle;

      const joyMag = Math.hypot(joy.x, joy.y);
      if (joyMag > 0.10) {
        inFwd += -joy.y;  // Screen up (-y) = walk forward (+fwd)
        inRight += joy.x;
        mag = Math.min(1.0, Math.hypot(inFwd, inRight));
        if (joyMag > 0.75) brisk = true;
      }

      const hasIn = mag > 0.08;

      camera.getWorldDirection(_camFwd);
      let fwdX = _camFwd.x;
      let fwdZ = _camFwd.z;
      const fLen = Math.hypot(fwdX, fwdZ);
      if (fLen > 1e-4) {
        fwdX /= fLen; fwdZ /= fLen;
      } else {
        fwdX = Math.sin(player.yaw); fwdZ = Math.cos(player.yaw);
      }
      const rightX = -fwdZ;
      const rightZ = fwdX;

      let dirX = fwdX * inFwd + rightX * inRight;
      let dirZ = fwdZ * inFwd + rightZ * inRight;
      const dLen = Math.hypot(dirX, dirZ);
      if (dLen > 1e-4) {
        dirX /= dLen; dirZ /= dLen;
      }

      const maxSpd = brisk ? 5.10 : 2.65;
      const targetSpeed = hasIn ? maxSpd * Math.min(1.0, mag) : 0.0;
      const accelK = 1.0 - Math.exp(-dt * (hasIn ? 12.0 : 16.0));
      player.speed = THREE.MathUtils.lerp(player.speed, targetSpeed, accelK);

      const oldX = player.x, oldY = player.y, oldZ = player.z;

      if (hasIn && player.speed > 0.02) {
        const vaultBoost = (player.isJumping && (player.level === 'balcony' || player.level === 'dome')) ? 1.18 : 1.0;
        const stepDist = player.speed * vaultBoost * dt;
        navHelper.stepPlayerMove(player, dirX * stepDist, dirZ * stepDist);
        player.airDirX = dirX;
        player.airDirZ = dirZ;
        player.airSpeed = player.speed * vaultBoost;

        const targetYaw = Math.atan2(dirX, dirZ);
        const turnK = 1.0 - Math.exp(-dt * 12.0);
        player.yaw = player.yaw + wrapAngleDiff(player.yaw, targetYaw) * turnK;
      } else if (player.isJumping && player.airSpeed > 0.25) {
        // Carry forward momentum gently while airborne so releasing W mid-jump never dead-stops!
        const carryDist = player.airSpeed * 0.85 * dt;
        navHelper.stepPlayerMove(player, player.airDirX * carryDist, player.airDirZ * carryDist);
        player.airSpeed *= Math.exp(-dt * 1.4);
      } else {
        player.airSpeed = 0.0;
        if (camMode === 'first') player.yaw = fpCtrl.yaw;
      }

      const actualMoved = Math.hypot(player.x - oldX, player.y - oldY, player.z - oldZ);
      const actualSpeed = dt > 1e-5 ? (actualMoved / dt) : 0.0;
      if (!player.isJumping) player.distWalked += actualMoved;

      const act = getActionPose(dt);
      hero.evaluateManual(dt, {
        x: player.x,
        y: player.y,
        z: player.z,
        yaw: player.yaw,
        speed: hasIn ? Math.min(player.speed, actualSpeed + 0.15) : 0.0,
        distWalked: player.distWalked,
        level: player.level,
        isJumping: act.isJumping,
        jumpY: act.jumpY,
        jumpProgress: act.jumpProgress,
        stompProgress: act.stompProgress,
        flashlightOn: act.flashlightOn,
      });
    }

    // 7. Multi-Touch Look / Orbit / Pan / Pinch-Zoom + Click-to-Attract Spider Lure
    const activePointers = new Map();
    let dragMode = null; // 'look' | 'orbit' | 'pan' | 'wipe'
    let lastPtrX = 0;
    let lastPtrY = 0;
    let lastPinchDist = 0;
    let clickDownX = 0;
    let clickDownY = 0;
    let clickDownTime = 0;
    let clickMoved = false;
    let clickButton = -1;
    const _lureRay = new THREE.Raycaster();
    const _lureNdc = new THREE.Vector2();

    function placeLureAtScreen(clientX, clientY) {
      if (_springMeshes.length === 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      _lureNdc.set(
        ((clientX - rect.left) / Math.max(1, rect.width)) * 2.0 - 1.0,
        -((clientY - rect.top) / Math.max(1, rect.height)) * 2.0 + 1.0
      );
      _lureRay.setFromCamera(_lureNdc, camera);
      _lureRay.near = 0.2;
      _lureRay.far = 65.0;
      const hits = _lureRay.intersectObjects(_springMeshes, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        lureGroup.position.set(pt.x, pt.y + 0.03, pt.z);
        lureGroup.visible = true;
        army.setAttractor(pt.x, pt.y, pt.z, 12.0);
      }
    }

    function getPinchDistance() {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }

    container.addEventListener('contextmenu', (e) => e.preventDefault());
    container.addEventListener('dblclick', () => {
      if (camMode === 'first' && !isMobile && renderer.domElement.requestPointerLock) {
        try { renderer.domElement.requestPointerLock(); } catch (_e) {}
      }
    });

    container.addEventListener('pointerdown', (e) => {
      if (e.pointerId === joy.pointerId) return;
      // Allow dragging the Before/After wipe line when active
      if (compareMode && Math.abs((e.clientX / window.innerWidth) - compareSplit) < 0.035) {
        dragMode = 'wipe';
        return;
      }
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 2) {
        lastPinchDist = getPinchDistance();
        dragMode = 'pinch';
        return;
      }
      if (camMode === 'orbit') {
        dragMode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
      } else {
        dragMode = 'look';
      }
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
      clickDownX = e.clientX;
      clickDownY = e.clientY;
      clickDownTime = performance.now();
      clickMoved = false;
      clickButton = e.button;
    });

    window.addEventListener('pointermove', (e) => {
      if (e.pointerId === joy.pointerId) return;
      if (!clickMoved && activePointers.size === 1 && Math.hypot(e.clientX - clickDownX, e.clientY - clickDownY) > 7) {
        clickMoved = true;
      }
      if (dragMode === 'wipe') {
        compareSplit = THREE.MathUtils.clamp(e.clientX / Math.max(1, window.innerWidth), 0.04, 0.96);
        gradeMat.uniforms.uCompareSplit.value = compareSplit;
        return;
      }
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (activePointers.size >= 2) {
        const d = getPinchDistance();
        if (lastPinchDist > 10 && d > 10) {
          const factor = lastPinchDist / d;
          if (camMode === 'third') {
            tpCtrl.goalDist = THREE.MathUtils.clamp(tpCtrl.goalDist * factor, 1.8, 8.0);
          } else if (camMode === 'orbit') {
            orbitCtrl.goalSpherical.radius = THREE.MathUtils.clamp(
              orbitCtrl.goalSpherical.radius * factor, 1.0, 46.0
            );
          }
        }
        lastPinchDist = d;
        return;
      }

      const locked = (document.pointerLockElement === renderer.domElement);
      if (!dragMode && !locked) return;

      const dx = locked ? (e.movementX || 0) : (e.clientX - lastPtrX);
      const dy = locked ? (e.movementY || 0) : (e.clientY - lastPtrY);
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;

      const touchBoost = (e.pointerType === 'touch') ? 1.55 : 1.0;
      if (camMode === 'first') {
        const sens = (locked ? 0.0024 : 0.0046) * touchBoost;
        fpCtrl.goalYaw -= dx * sens;
        fpCtrl.goalPitch = THREE.MathUtils.clamp(fpCtrl.goalPitch - dy * sens, -1.35, 1.35);
      } else if (camMode === 'third') {
        tpCtrl.goalYaw -= dx * 0.0050 * touchBoost;
        tpCtrl.goalPitch = THREE.MathUtils.clamp(tpCtrl.goalPitch + dy * 0.0042 * touchBoost, -0.35, 1.15);
      } else if (dragMode === 'orbit') {
        orbitCtrl.goalSpherical.theta -= dx * 0.0052 * touchBoost;
        orbitCtrl.goalSpherical.phi = THREE.MathUtils.clamp(
          orbitCtrl.goalSpherical.phi - dy * 0.0044 * touchBoost, 0.12, Math.PI * 0.62
        );
      } else if (dragMode === 'pan') {
        const panScale = orbitCtrl.goalSpherical.radius * 0.0014;
        _panRight.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(-dx * panScale);
        _panUp.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(dy * panScale);
        orbitCtrl.goalTarget.add(_panRight).add(_panUp);
        orbitCtrl.goalTarget.x = THREE.MathUtils.clamp(orbitCtrl.goalTarget.x, nav.nave.minX, nav.nave.maxX);
        orbitCtrl.goalTarget.y = THREE.MathUtils.clamp(orbitCtrl.goalTarget.y, 0.2, Math.max(12.0, nav.nave.height * 0.75));
        orbitCtrl.goalTarget.z = THREE.MathUtils.clamp(orbitCtrl.goalTarget.z, nav.nave.minZ, nav.nave.maxZ);
      }
    });

    function releasePointer(e) {
      const wasCleanClick =
        activePointers.has(e.pointerId) &&
        activePointers.size === 1 &&
        !clickMoved &&
        dragMode !== 'wipe' &&
        (clickButton === 0 || e.pointerType === 'touch') &&
        (performance.now() - clickDownTime) < 340;
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) lastPinchDist = 0;
      if (activePointers.size === 0) dragMode = null;
      if (wasCleanClick) placeLureAtScreen(e.clientX, e.clientY);
    }
    window.addEventListener('pointerup', releasePointer);
    window.addEventListener('pointercancel', releasePointer);

    container.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (camMode === 'third') {
        tpCtrl.goalDist = THREE.MathUtils.clamp(tpCtrl.goalDist * (1.0 + e.deltaY * 0.0008), 1.8, 8.0);
      } else if (camMode === 'orbit') {
        orbitCtrl.goalSpherical.radius = THREE.MathUtils.clamp(
          orbitCtrl.goalSpherical.radius * (1.0 + e.deltaY * 0.0008), 1.0, 46.0
        );
      }
    }, { passive: false });

    // Auto-reveal touch controls if user actually uses touch on any touch-capable screen
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !document.body.classList.contains('is-mobile')) {
        document.body.classList.add('is-mobile');
      }
    }, { passive: true });

    // Touch Virtual Thumbstick bindings
    const touchStick    = document.getElementById('touchStick');
    const touchKnob     = document.getElementById('touchKnob');
    const btnTouchJump  = document.getElementById('btnTouchJump');
    const btnTouchStomp = document.getElementById('btnTouchStomp');
    const btnTouchLight = document.getElementById('btnTouchLight');
    const btnTouchRun   = document.getElementById('btnTouchRun');
    const btnTouchCam   = document.getElementById('btnTouchCam');
    const btnTouchLook  = document.getElementById('btnTouchLook');
    if (touchStick && touchKnob) {
      const STICK_MAX = 48;
      const updateStick = (clientX, clientY) => {
        const rect = touchStick.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const len = Math.hypot(dx, dy);
        if (len > STICK_MAX) {
          dx = (dx / len) * STICK_MAX;
          dy = (dy / len) * STICK_MAX;
        }
        joy.x = dx / STICK_MAX;
        joy.y = dy / STICK_MAX;
        const jMag = Math.hypot(joy.x, joy.y);
        touchKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
        touchStick.classList.toggle('running', joy.runToggle || jMag > 0.75);
        if (autoWalk && jMag > 0.10) setAutoWalk(false);
      };

      touchStick.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        joy.active = true;
        joy.pointerId = e.pointerId;
        touchStick.setPointerCapture(e.pointerId);
        touchStick.classList.add('active');
        updateStick(e.clientX, e.clientY);
      });
      touchStick.addEventListener('pointermove', (e) => {
        if (!joy.active || e.pointerId !== joy.pointerId) return;
        e.stopPropagation();
        updateStick(e.clientX, e.clientY);
      });
      const resetStick = (e) => {
        if (e.pointerId !== joy.pointerId) return;
        joy.active = false;
        joy.pointerId = -1;
        joy.x = 0.0;
        joy.y = 0.0;
        touchKnob.style.transform = 'translate(0px, 0px)';
        touchStick.classList.remove('active');
        touchStick.classList.toggle('running', joy.runToggle);
      };
      touchStick.addEventListener('pointerup', resetStick);
      touchStick.addEventListener('pointercancel', resetStick);
    }

    btnTouchJump?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      btnTouchJump.classList.add('active');
      triggerJump();
      setTimeout(() => btnTouchJump.classList.remove('active'), 220);
    });
    btnTouchStomp?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      btnTouchStomp.classList.add('active');
      triggerStomp();
      setTimeout(() => btnTouchStomp.classList.remove('active'), 260);
    });
    btnTouchLight?.addEventListener('click', (e) => {
      e.stopPropagation();
      setFlashlightOn(!flashlightOn);
    });
    btnTouchRun?.addEventListener('click', (e) => {
      e.stopPropagation();
      joy.runToggle = !joy.runToggle;
      btnTouchRun.classList.toggle('active', joy.runToggle);
      btnTouchRun.textContent = joy.runToggle ? 'RUN: ON' : 'RUN';
      touchStick?.classList.toggle('running', joy.runToggle);
    });
    btnTouchCam?.addEventListener('click', (e) => {
      e.stopPropagation();
      setCamMode(camMode === 'first' ? 'third' : 'first');
      btnTouchCam.textContent = camMode === 'first' ? '3rd Per' : '1st Per';
    });
    btnTouchLook?.addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('btnLook')?.click();
    });

    // 8. Top Bar & Collapsible LookDev Drawer (`L`) Wiring
    const btnCamThird   = document.getElementById('btnCamThird');
    const btnCamFirst   = document.getElementById('btnCamFirst');
    const btnCamOrbit   = document.getElementById('btnCamOrbit');
    const btnCamWide    = document.getElementById('btnCamWide');
    const btnCamStairs  = document.getElementById('btnCamStairs');
    const btnCamBalcony = document.getElementById('btnCamBalcony');
    const btnCamDome    = document.getElementById('btnCamDome');
    const btnAuto       = document.getElementById('btnAuto');
    const btnLight      = document.getElementById('btnLight');
    const btnStomp      = document.getElementById('btnStomp');
    const btnReplay     = document.getElementById('btnReplay');
    const btnPlay       = document.getElementById('btnPlay');
    const btnLook       = document.getElementById('btnLook');
    const btnHud        = document.getElementById('btnHud');
    const lookDrawer    = document.getElementById('lookDrawer');
    const btnCloseLook  = document.getElementById('btnCloseLook');
    const btnCompare    = document.getElementById('btnCompare');
    const btnResetLook  = document.getElementById('btnResetLook');
    const compareBadge  = document.getElementById('compareBadge');
    const stateBadge    = document.getElementById('stateBadge');
    const hintBar       = document.getElementById('hintBar');

    function updatePresetButtonsUI() {
      const showActive = (camMode === 'orbit');
      btnCamWide?.classList.toggle('active', showActive && activeOrbitPreset === 'wide');
      btnCamStairs?.classList.toggle('active', showActive && activeOrbitPreset === 'stairs');
      btnCamBalcony?.classList.toggle('active', showActive && activeOrbitPreset === 'balcony');
      btnCamDome?.classList.toggle('active', showActive && activeOrbitPreset === 'dome');
    }

    function updateHintBar() {
      if (!hintBar) return;
      if (isMobile) {
        hintBar.textContent = 'Thumbstick: Walk · Tap Floor: Lure Spiders · JUMP / STOMP / LIGHT';
      } else if (camMode === 'first') {
        hintBar.textContent = '1st Person · WASD: Walk · Space: Jump · E: Stomp · F: Light · Click: Lure Spiders · V: Cam · L: Look';
      } else if (camMode === 'third') {
        hintBar.textContent = '3rd Person · WASD: Walk · Space: Jump · E: Stomp · F: Light · Click: Lure Spiders · Drag: Look · V: Cam';
      } else {
        hintBar.textContent = 'Orbit · Drag: Orbit · Click: Lure Spiders · 1/2/3: Presets · Space: Jump · E: Stomp · F: Light';
      }
    }

    function setCamMode(mode) {
      const next = (mode === 'first' || mode === 'orbit') ? mode : 'third';
      if (next !== 'first' && document.pointerLockElement === renderer.domElement) {
        try { document.exitPointerLock(); } catch (_e) {}
      }
      if (next === 'first' && camMode !== 'first') {
        camera.getWorldDirection(_camFwd);
        const curYaw = Math.hypot(_camFwd.x, _camFwd.z) > 1e-4 ? Math.atan2(_camFwd.x, _camFwd.z) : player.yaw;
        fpCtrl.yaw = fpCtrl.goalYaw = curYaw;
        fpCtrl.pitch = fpCtrl.goalPitch = 0.02;
      } else if (next === 'third' && camMode !== 'third') {
        tpCtrl.yaw = tpCtrl.goalYaw = (camMode === 'first') ? fpCtrl.yaw : player.yaw;
        tpCtrl.smoothTarget.set(player.x, player.y + 1.55, player.z);
      }

      camMode = next;
      hero.setVisible(camMode !== 'first');

      btnCamThird?.classList.toggle('active', camMode === 'third');
      btnCamFirst?.classList.toggle('active', camMode === 'first');
      btnCamOrbit?.classList.toggle('active', camMode === 'orbit');
      updatePresetButtonsUI();
      updateHintBar();
    }

    function setAutoWalk(enabled) {
      autoWalk = !!enabled;
      btnAuto?.classList.toggle('active', autoWalk);
      if (btnAuto) btnAuto.textContent = autoWalk ? 'Auto: ON' : 'Auto: OFF';
      if (!autoWalk) syncPlayerFromHero();
    }

    function toggleLookDrawer(force) {
      if (!lookDrawer) return;
      const open = (typeof force === 'boolean') ? force : !lookDrawer.classList.contains('open');
      lookDrawer.classList.toggle('open', open);
      btnLook?.classList.toggle('active', open);
    }

    function toggleCompare(force) {
      compareMode = (typeof force === 'boolean') ? force : !compareMode;
      gradeMat.uniforms.uCompareMode.value = compareMode ? 1 : 0;
      btnCompare?.classList.toggle('active', compareMode);
      compareBadge?.classList.toggle('visible', compareMode);
    }

    // Bind LookDev sliders & mood presets
    const sliderSpecs = [
      { id: 'slExposure',   key: 'exposureBias',   fmt: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV` },
      { id: 'slContrast',   key: 'contrast',       fmt: (v) => v.toFixed(2) },
      { id: 'slSaturation', key: 'saturation',     fmt: (v) => v.toFixed(2) },
      { id: 'slTemp',       key: 'temperature',    fmt: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}` },
      { id: 'slShadowTint', key: 'shadowTint',     fmt: (v) => v.toFixed(2) },
      { id: 'slBakedGI',    key: 'bakedGI',        fmt: (v) => v.toFixed(2) },
      { id: 'slMoon',       key: 'moonlight',      fmt: (v) => v.toFixed(2) },
      { id: 'slWarmPools',  key: 'warmPools',      fmt: (v) => v.toFixed(2) },
      { id: 'slFog',        key: 'fog',            fmt: (v) => v.toFixed(4) },
      { id: 'slFocal',      key: 'focalMm',        fmt: (v) => `${Math.round(v)} mm` },
      { id: 'slBloom',      key: 'bloom',          fmt: (v) => v.toFixed(2) },
      { id: 'slVignette',   key: 'vignette',       fmt: (v) => v.toFixed(2) },
      { id: 'slDistort',    key: 'lensDistortion', fmt: (v) => v.toFixed(3) },
      { id: 'slCA',         key: 'chromaticAberr', fmt: (v) => v.toFixed(2) },
      { id: 'slGrain',      key: 'grain',          fmt: (v) => v.toFixed(3) },
    ];

    const selTonemap = document.getElementById('selTonemap');
    const presetBtns = Array.from(document.querySelectorAll('[data-preset]'));
    let activeMoodKey = 'noir_aces';

    function syncLookUI() {
      if (selTonemap) selTonemap.value = String(look.tonemapMode);
      for (const sp of sliderSpecs) {
        const el = document.getElementById(sp.id);
        const valEl = document.getElementById(`${sp.id}Val`);
        if (el) el.value = String(look[sp.key]);
        if (valEl) valEl.textContent = sp.fmt(look[sp.key]);
      }
      for (const b of presetBtns) {
        b.classList.toggle('active', b.dataset.preset === activeMoodKey);
      }
    }

    function applyMoodPreset(key) {
      const p = LOOK_PRESETS[key];
      if (!p) return;
      activeMoodKey = key;
      Object.assign(look, p);
      applyLookState();
      syncLookUI();
    }

    for (const b of presetBtns) {
      b.addEventListener('click', () => applyMoodPreset(b.dataset.preset));
    }

    selTonemap?.addEventListener('change', () => {
      look.tonemapMode = parseInt(selTonemap.value, 10) || 0;
      activeMoodKey = '';
      applyLookState();
      syncLookUI();
    });

    for (const sp of sliderSpecs) {
      const el = document.getElementById(sp.id);
      if (!el) continue;
      el.addEventListener('input', () => {
        look[sp.key] = parseFloat(el.value);
        activeMoodKey = '';
        applyLookState();
        const valEl = document.getElementById(`${sp.id}Val`);
        if (valEl) valEl.textContent = sp.fmt(look[sp.key]);
        for (const b of presetBtns) b.classList.remove('active');
      });
    }

    function updatePlayUI() {
      if (btnPlay) btnPlay.textContent = isPlaying ? 'Pause' : 'Play';
    }

    function replayWalk() {
      simTime = 0.0;
      army.resetToZero();
      hero.evaluate(0.0);
      syncPlayerFromHero();
      tpCtrl.yaw = tpCtrl.goalYaw = player.yaw;
      fpCtrl.yaw = fpCtrl.goalYaw = player.yaw;
      setAutoWalk(true);
      isPlaying = true;
      updatePlayUI();
    }

    btnCamThird?.addEventListener('click', () => setCamMode('third'));
    btnCamFirst?.addEventListener('click', () => setCamMode('first'));
    btnCamOrbit?.addEventListener('click', () => setCamMode('orbit'));
    btnCamWide?.addEventListener('click', () => { setCamMode('orbit'); applyOrbitPreset('wide', false); });
    btnCamStairs?.addEventListener('click', () => { setCamMode('orbit'); applyOrbitPreset('stairs', false); });
    btnCamBalcony?.addEventListener('click', () => { setCamMode('orbit'); applyOrbitPreset('balcony', false); });
    btnCamDome?.addEventListener('click', () => { setCamMode('orbit'); applyOrbitPreset('dome', false); });
    btnAuto?.addEventListener('click', () => setAutoWalk(!autoWalk));
    btnLight?.addEventListener('click', () => setFlashlightOn(!flashlightOn));
    btnStomp?.addEventListener('click', () => triggerStomp());
    btnReplay?.addEventListener('click', replayWalk);
    btnPlay?.addEventListener('click', () => { isPlaying = !isPlaying; updatePlayUI(); });
    btnLook?.addEventListener('click', () => toggleLookDrawer());
    btnCloseLook?.addEventListener('click', () => toggleLookDrawer(false));
    btnCompare?.addEventListener('click', () => toggleCompare());
    btnResetLook?.addEventListener('click', () => { toggleCompare(false); applyMoodPreset('noir_aces'); });
    btnHud?.addEventListener('click', () => {
      const h = document.body.classList.toggle('hud-hidden');
      btnHud.classList.toggle('active', h);
    });

    function handleMoveKey(code, isDown) {
      let matched = true;
      if (code === 'KeyW' || code === 'ArrowUp') keys.fwd = isDown;
      else if (code === 'KeyS' || code === 'ArrowDown') keys.back = isDown;
      else if (code === 'KeyA' || code === 'ArrowLeft') keys.left = isDown;
      else if (code === 'KeyD' || code === 'ArrowRight') {
        // D strafes right. Look opens with L (or Alt/Ctrl+D).
        keys.right = isDown;
      }
      else if (code === 'ShiftLeft' || code === 'ShiftRight') keys.shift = isDown;
      else matched = false;
      return matched;
    }

    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      if (e.code === 'KeyL' || (e.code === 'KeyD' && (e.altKey || e.ctrlKey))) {
        e.preventDefault();
        toggleLookDrawer();
        return;
      }
      if (handleMoveKey(e.code, true)) {
        if (e.code.startsWith('Arrow')) e.preventDefault();
        if (autoWalk && hasMoveInput()) setAutoWalk(false);
        return;
      }
      if (e.code === 'Space') { e.preventDefault(); triggerJump(); }
      else if (e.code === 'KeyE') { e.preventDefault(); triggerStomp(); }
      else if (e.code === 'KeyF') { e.preventDefault(); setFlashlightOn(!flashlightOn); }
      else if (e.code === 'KeyX') { army.clearAttractor(); lureGroup.visible = false; }
      else if (e.key.toLowerCase() === 'p') { isPlaying = !isPlaying; updatePlayUI(); }
      else if (e.key.toLowerCase() === 'v') {
        const order = ['third', 'first', 'orbit'];
        setCamMode(order[(order.indexOf(camMode) + 1) % order.length]);
      }
      else if (e.key.toLowerCase() === 'b') { toggleCompare(); }
      else if (e.key === '1') { setCamMode('orbit'); applyOrbitPreset('wide', false); }
      else if (e.key === '2') { setCamMode('orbit'); applyOrbitPreset('stairs', false); }
      else if (e.key === '3') { setCamMode('orbit'); applyOrbitPreset('balcony', false); }
      else if (e.key === '4') { setCamMode('orbit'); applyOrbitPreset('dome', false); }
      else if (e.key.toLowerCase() === 'r') {
        if (camMode === 'orbit') applyOrbitPreset('wide', false);
        else { tpCtrl.goalYaw = player.yaw; tpCtrl.goalPitch = 0.22; tpCtrl.goalDist = 3.4; fpCtrl.goalPitch = 0.02; }
      }
      else if (e.key.toLowerCase() === 'h') {
        const h = document.body.classList.toggle('hud-hidden');
        btnHud?.classList.toggle('active', h);
      }
    });

    window.addEventListener('keyup', (e) => {
      handleMoveKey(e.code, false);
    });

    window.addEventListener('blur', () => {
      keys.fwd = keys.back = keys.left = keys.right = keys.shift = false;
      dragMode = null;
      activePointers.clear();
    });

    window.addEventListener('resize', () => {
      const w = window.innerWidth, h = window.innerHeight;
      const nw = Math.max(2, Math.floor(w * dpr)), nh = Math.max(2, Math.floor(h * dpr));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (composer) composer.setSize(w, h);
      if (mobileHDRTarget) mobileHDRTarget.setSize(nw, nh);
      gradeMat.uniforms.uResolution.value.set(nw, nh);
    });

    // Initialize scene state, optional ?t=... / ?mood=... / ?cam=...
    if (simTime > 0) {
      hero.evaluate(simTime);
      army.syncToTime(simTime);
    } else {
      hero.evaluate(0.0);
    }
    syncPlayerFromHero();
    tpCtrl.yaw = tpCtrl.goalYaw = player.yaw;
    fpCtrl.yaw = fpCtrl.goalYaw = player.yaw;
    tpCtrl.smoothTarget.set(player.x, player.y + 1.55, player.z);

    const moodParam = (urlParams.get('mood') || 'noir_aces').toLowerCase();
    applyMoodPreset(LOOK_PRESETS[moodParam] ? moodParam : 'noir_aces');
    setAutoWalk(autoWalk);
    applyOrbitPreset((urlParams.get('preset') || 'wide').toLowerCase(), true);
    setCamMode(camMode);
    updateCamera(1.0);

    function renderScene(dt) {
      const hx = hero.centerPos.x;
      const hy = hero.centerPos.y + player.jumpY;
      const hz = hero.centerPos.z;
      heroSpot.position.set(hx + 1.4, Math.min(nav.nave.height - 2.0, hy + 7.5), hz + 2.8);
      heroSpot.target.position.set(hx, hy + 1.05, hz);
      heroSpot.target.updateMatrixWorld();
      bounceFill.position.set(hx - 0.65, hy + 1.95, hz + 1.45);
      updateFlashlight();

      if (composer) {
        composer.render(dt);
        gradeMat.uniforms.uAccumTex.value = composer.inputBuffer.texture;
      } else {
        renderer.setRenderTarget(mobileHDRTarget);
        renderer.render(scene, camera);
        gradeMat.uniforms.uAccumTex.value = mobileHDRTarget.texture;
      }

      gradeMat.uniforms.uTimeSec.value = simTime;
      renderer.setRenderTarget(null);
      renderer.render(gradeScene, orthoCam);

      if (stateBadge) {
        stateBadge.textContent = formatBadgeText(hero.state, autoWalk, camMode, army.getStompedCount(), army.getSwarmStatus());
      }
    }

    window.__MUSEUM__ = {
      ready: true,
      isMobile,
      nav,
      setCamMode: (m) => setCamMode(m),
      setAutoWalk: (b) => setAutoWalk(b),
      setFlashlight: (b) => setFlashlightOn(b),
      setAttractor: (x, y, z, d = 12.0) => { lureGroup.position.set(x, y + 0.03, z); lureGroup.visible = true; army.setAttractor(x, y, z, d); },
      clearAttractor: () => { army.clearAttractor(); lureGroup.visible = false; },
      triggerJump: () => triggerJump(),
      triggerStomp: () => triggerStomp(),
      getStompedCount: () => army.getStompedCount(),
      setMood: (k) => applyMoodPreset(k),
      toggleLook: (f) => toggleLookDrawer(f),
      toggleCompare: (f) => toggleCompare(f),
      setCamPreset: (name, instant = false) => { setCamMode('orbit'); applyOrbitPreset(name, instant); },
      replay: replayWalk,
      getHeroState: () => ({ ...hero.state }),
      getPlayer: () => ({ ...player }),
      getLook: () => ({ ...look }),
    };

    renderScene(1 / 60);
    statusBanner.classList.add('hidden');
    updatePlayUI();

    let prevNow = performance.now();
    function animate(now) {
      requestAnimationFrame(animate);
      const dt = Math.min((now - prevNow) * 0.001, 0.05);
      prevNow = now;

      if (isPlaying) {
        simTime += dt;
        stepActionPhysics(dt);
        if (autoWalk) {
          hero.evaluate(simTime, getActionPose(dt));
          syncPlayerFromHero();
        } else {
          stepDirectPlayer(dt);
        }
        army.stepLive(dt, camera.position);
      }
      updateCamera(dt);
      renderScene(dt);
    }
    requestAnimationFrame(animate);
  } catch (err) {
    console.error('[05 Spider Swarm Museum Error]', err);
    statusBanner.classList.remove('hidden');
    statusBanner.textContent = `Error: ${err && err.message ? err.message : err}`;
  }
}

init();
