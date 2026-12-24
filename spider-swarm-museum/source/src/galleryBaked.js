// ============================================================================
// src/galleryBaked.js — Monumental 2-Story Grand Museum GI Loader
// Loads Blender 4.5 Cycles OptiX 8-bounce baked `grand_museum_gi.glb`,
// OIDN-denoised lightmap (`channel = 1`, `flipY = false`), and `museum_nav.json`.
// Supports mobile compressed asset tier (`./assets/mobile/...`) with automatic
// fallback to desktop assets, plus live `setBakedGI(mult)` control!
// ============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadMuseumNav, createMuseumNavHelper } from './museumNav.js';

async function loadTexWithFallback(loader, primaryUrl, fallbackUrl) {
  if (!primaryUrl || primaryUrl === fallbackUrl) {
    return loader.loadAsync(fallbackUrl);
  }
  try {
    return await loader.loadAsync(primaryUrl);
  } catch (_err) {
    return loader.loadAsync(fallbackUrl);
  }
}

async function loadPbrSet(loader, texName, isMobile, maxAniso) {
  const prep = async (file, isColor = false) => {
    const deskUrl = `./assets/tex/${texName}/${file}`;
    const mobUrl  = `./assets/mobile/tex/${texName}/${file}`;
    const tex = await loadTexWithFallback(loader, isMobile ? mobUrl : deskUrl, deskUrl);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1); // World-space box UV0 encodes exact real-world scale!
    tex.anisotropy = maxAniso;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };
  const [map, normalMap, roughnessMap] = await Promise.all([
    prep('diff.jpg', true),
    prep('nor_gl.jpg', false),
    prep('rough.jpg', false),
  ]);
  return { map, normalMap, roughnessMap };
}

// Compute crisp world-space triplanar box UV0 (TEXCOORD_0) while leaving UV1 (TEXCOORD_1) untouched!
const _vPos = new THREE.Vector3();
const _vNrm = new THREE.Vector3();
const _nrmMat = new THREE.Matrix3();

function applyWorldBoxUV0(mesh, metersPerTile = 4.5) {
  const geo = mesh.geometry;
  if (!geo) return;
  const posAttr = geo.attributes.position;
  if (!posAttr) return;

  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  const nrmAttr = geo.attributes.normal;
  const count = posAttr.count;

  let uvAttr = geo.attributes.uv;
  if (!uvAttr || uvAttr.count !== count) {
    uvAttr = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
    geo.setAttribute('uv', uvAttr);
  }

  _nrmMat.getNormalMatrix(mesh.matrixWorld);
  const invTile = 1.0 / Math.max(0.05, metersPerTile);

  for (let i = 0; i < count; i++) {
    _vPos.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
    _vNrm.fromBufferAttribute(nrmAttr, i).applyMatrix3(_nrmMat).normalize();

    const ax = Math.abs(_vNrm.x);
    const ay = Math.abs(_vNrm.y);
    const az = Math.abs(_vNrm.z);

    let u, v;
    if (ay >= ax && ay >= az) {
      u = _vPos.x * invTile;
      v = _vPos.z * invTile;
    } else if (ax >= ay && ax >= az) {
      u = _vPos.z * invTile;
      v = _vPos.y * invTile;
    } else {
      u = _vPos.x * invTile;
      v = _vPos.y * invTile;
    }
    uvAttr.setXY(i, u, v);
  }
  uvAttr.needsUpdate = true;
}

export async function buildBakedGallery(scene, renderer, options = {}) {
  const isMobile = !!options.isMobile;
  const group = new THREE.Group();
  group.name = 'CyclesBakedGrandMuseum';
  scene.add(group);

  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();
  const maxAniso = Math.min(isMobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());

  // 1. Load lightmap (mobile 1K JPG with desktop PNG fallback), museum GLB, nav JSON & PBR sets in parallel
  const ASSET_V    = 'v3';
  const lmPrimary  = isMobile ? `./assets/mobile/lightmap_gi_1k.jpg?v=${ASSET_V}` : `./assets/baked/lightmap_gi.png?v=${ASSET_V}`;
  const lmFallback = `./assets/baked/lightmap_gi.png?v=${ASSET_V}`;

  const [lightmapTex, gltf, nav, limestonePbr, honedFloorPbr, metalPbr] = await Promise.all([
    loadTexWithFallback(texLoader, lmPrimary, lmFallback),
    gltfLoader.loadAsync(`./assets/baked/grand_museum_gi.glb?v=${ASSET_V}`),
    loadMuseumNav(`./assets/baked/museum_nav.json?v=${ASSET_V}`),
    loadPbrSet(texLoader, 'plastered_wall_02', isMobile, maxAniso),
    loadPbrSet(texLoader, 'concrete_floor_02', isMobile, maxAniso),
    loadPbrSet(texLoader, 'metal_plate',       isMobile, maxAniso),
  ]);
  const navHelper = createMuseumNavHelper(nav);

  // CRITICAL Three.js r151+ rule: lightMap defaults to channel 0 -> set channel = 1 & flipY = false!
  lightmapTex.channel = 1;
  lightmapTex.flipY = false;
  lightmapTex.colorSpace = THREE.SRGBColorSpace;
  lightmapTex.minFilter = THREE.LinearMipmapLinearFilter;
  lightmapTex.magFilter = THREE.LinearFilter;
  lightmapTex.anisotropy = maxAniso;

  const INITIAL_GI = 0.62;
  const GI_INTENSITY = 4.0 * Math.PI * INITIAL_GI;

  // 2. Cohesive dark-warm atmospheric museum limestone palette + continuous honed dark stone floor
  const matFloor = new THREE.MeshPhysicalMaterial({
    name: 'Gal_Floor',
    color: new THREE.Color(0x756c61),
    map: honedFloorPbr.map,
    normalMap: honedFloorPbr.normalMap,
    normalScale: new THREE.Vector2(0.20, 0.20),
    roughnessMap: honedFloorPbr.roughnessMap,
    lightMap: lightmapTex,
    lightMapIntensity: GI_INTENSITY,
    roughness: 0.44,
    metalness: 0.02,
    clearcoat: 0.14,
    clearcoatRoughness: 0.34,
    envMapIntensity: 0.38,
    side: THREE.DoubleSide,
  });

  const matWall = new THREE.MeshStandardMaterial({
    name: 'Gal_Wall',
    color: new THREE.Color(0xa6947f),
    map: limestonePbr.map,
    normalMap: limestonePbr.normalMap,
    normalScale: new THREE.Vector2(0.26, 0.26),
    roughnessMap: limestonePbr.roughnessMap,
    lightMap: lightmapTex,
    lightMapIntensity: GI_INTENSITY,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.16,
    side: THREE.DoubleSide,
  });

  const matTrim = new THREE.MeshStandardMaterial({
    name: 'Gal_Trim',
    color: new THREE.Color(0xb09e88),
    map: limestonePbr.map,
    normalMap: limestonePbr.normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: limestonePbr.roughnessMap,
    lightMap: lightmapTex,
    lightMapIntensity: GI_INTENSITY,
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.17,
    side: THREE.DoubleSide,
  });

  const matColumn = new THREE.MeshStandardMaterial({
    name: 'Gal_Column',
    color: new THREE.Color(0xac9a84),
    map: limestonePbr.map,
    normalMap: limestonePbr.normalMap,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: limestonePbr.roughnessMap,
    lightMap: lightmapTex,
    lightMapIntensity: GI_INTENSITY,
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.18,
    side: THREE.DoubleSide,
  });

  const matStairs = new THREE.MeshPhysicalMaterial({
    name: 'Gal_Stairs',
    color: new THREE.Color(0x9b8a76),
    map: limestonePbr.map,
    normalMap: limestonePbr.normalMap,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: limestonePbr.roughnessMap,
    lightMap: lightmapTex,
    lightMapIntensity: GI_INTENSITY,
    roughness: 0.64,
    metalness: 0.0,
    clearcoat: 0.06,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.22,
    side: THREE.DoubleSide,
  });

  const matCeiling = new THREE.MeshStandardMaterial({
    name: 'Gal_Ceiling',
    color: new THREE.Color(0x887a6a),
    map: limestonePbr.map,
    normalMap: limestonePbr.normalMap,
    normalScale: new THREE.Vector2(0.20, 0.20),
    roughnessMap: limestonePbr.roughnessMap,
    lightMap: lightmapTex,
    lightMapIntensity: GI_INTENSITY,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.14,
    side: THREE.DoubleSide,
  });

  const matDomeGlass = new THREE.MeshStandardMaterial({
    name: 'Gal_DomeGlass',
    color: new THREE.Color(0x162b54),
    emissive: new THREE.Color(0x3660a8),
    emissiveIntensity: 1.55,
    roughness: 0.14,
    metalness: 0.04,
    envMapIntensity: 0.85,
    side: THREE.DoubleSide,
  });

  const matDarkMetal = new THREE.MeshStandardMaterial({
    name: 'Gal_DarkMetal',
    color: new THREE.Color(0x221e1b),
    map: metalPbr.map,
    normalMap: metalPbr.normalMap,
    normalScale: new THREE.Vector2(0.30, 0.30),
    roughnessMap: metalPbr.roughnessMap,
    lightMap: lightmapTex,
    lightMapIntensity: GI_INTENSITY,
    metalness: 0.74,
    roughness: 0.38,
    envMapIntensity: 0.55,
    side: THREE.DoubleSide,
  });

  const matSkyDome = new THREE.MeshBasicMaterial({
    name: 'SkyDome_Twilight',
    color: new THREE.Color(0x060b18),
    side: THREE.BackSide,
    fog: false,
  });

  const lightmappedMats = [
    matFloor, matWall, matTrim, matColumn,
    matStairs, matCeiling, matDarkMetal,
  ];
  const bakedMats = [...lightmappedMats, matDomeGlass];

  function setBakedGI(mult) {
    const val = 4.0 * Math.PI * Math.max(0.0, mult);
    for (let i = 0; i < lightmappedMats.length; i++) {
      lightmappedMats[i].lightMapIntensity = val;
    }
  }

  // 3. Bind materials & crisp world-space box UV0 onto the baked GLB (keeping UV1 intact!)
  const bakedRoot = gltf.scene;
  bakedRoot.updateMatrixWorld(true);
  const processedGeos = new WeakSet();

  bakedRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    const objName = obj.name || '';
    const mName = (obj.material && obj.material.name) || '';

    if (objName.includes('SkyDome_Twilight')) {
      obj.material = matSkyDome;
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.frustumCulled = false;
      return;
    }

    let targetMat = matWall;
    let tileMeters = 5.4;
    let allowCastShadow = true;

    if (mName.includes('Gal_Floor')) {
      targetMat = matFloor;
      tileMeters = 1.0 / 0.14;
    } else if (mName.includes('Gal_Stairs')) {
      targetMat = matStairs;
      tileMeters = 4.6;
    } else if (mName.includes('Gal_Column')) {
      targetMat = matColumn;
      tileMeters = 4.8;
    } else if (mName.includes('Gal_Trim')) {
      targetMat = matTrim;
      tileMeters = 4.8;
    } else if (mName.includes('Gal_Ceiling')) {
      targetMat = matCeiling;
      tileMeters = 6.5;
    } else if (mName.includes('Gal_DomeGlass')) {
      targetMat = matDomeGlass;
      tileMeters = 6.5;
      allowCastShadow = false;
    } else if (mName.includes('Gal_DarkMetal')) {
      targetMat = matDarkMetal;
      tileMeters = 3.0;
    } else if (mName.includes('Gal_Wall')) {
      targetMat = matWall;
      tileMeters = 5.5;
    }

    if (obj.geometry && !processedGeos.has(obj.geometry)) {
      applyWorldBoxUV0(obj, tileMeters);
      processedGeos.add(obj.geometry);
    }

    obj.material = targetMat;
    obj.castShadow = allowCastShadow;
    obj.receiveShadow = true;
  });

  group.add(bakedRoot);

  return { group, nav, navHelper, bakedMats, lightmapTex, setBakedGI };
}
