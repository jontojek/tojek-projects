// ============================================================================
// src/heroMocap.js — Photorealistic Modern Female Visitor + CMU Mocap
// Loads `female_modern.glb` plus walk, jog, jump and idle clips retargeted from
// the CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu). Supports:
//   - Direct manual WASD / Touch Joystick control via `evaluateManual(dt, pose)`
//   - Optional autopilot routes via `evaluate(t)` ('hall_to_balcony' | 'grand_hall')
//   - `setVisible(bool)` for clean 1st-Person mode (hides mesh with zero clip!)
// Distance-locked stride phase (`distWalked / effectiveStride`) eliminates foot
// sliding on both flat stone floors AND climbing up & down the grand stairs!
// ============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DEFAULT_MUSEUM_NAV, createMuseumNavHelper } from './museumNav.js';

function prepareClipForRig(rawClip, targetBones, hipsRestPos, isWalk) {
  const keptTracks = [];
  let strideDist = 1.5;

  for (const tr of rawClip.tracks) {
    const dotIdx = tr.name.lastIndexOf('.');
    if (dotIdx < 0) continue;
    const nodeName = tr.name.slice(0, dotIdx).replace(/^mixamorig[:_]?/i, '');
    const prop = tr.name.slice(dotIdx + 1);
    const tgtBone = targetBones[nodeName];
    if (!tgtBone) continue;

    if (prop === 'quaternion') {
      keptTracks.push(new THREE.QuaternionKeyframeTrack(
        `${tgtBone.name}.quaternion`,
        tr.times.slice(),
        tr.values.slice()
      ));
    } else if (prop === 'position' && nodeName === 'Hips') {
      const vals = tr.values.slice();
      const n = vals.length / 3;
      if (n >= 2) {
        const z0 = vals[2];
        const zEnd = vals[(n - 1) * 3 + 2];
        const dz = Math.abs(zEnd - z0);
        if (isWalk && dz > 0.35) strideDist = dz;

        let sumY = 0, sumX = 0;
        for (let i = 0; i < n; i++) {
          sumX += vals[i * 3 + 0];
          sumY += vals[i * 3 + 1];
        }
        const avgX = sumX / n;
        const avgY = sumY / n;
        const yScale = hipsRestPos ? (hipsRestPos.y / Math.max(0.5, avgY)) : 1.0;

        for (let i = 0; i < n; i++) {
          const dx = (vals[i * 3 + 0] - avgX) * 0.85;
          const dy = (vals[i * 3 + 1] - avgY) * yScale * 0.92;
          vals[i * 3 + 0] = (hipsRestPos ? hipsRestPos.x : 0) + dx;
          vals[i * 3 + 1] = (hipsRestPos ? hipsRestPos.y : avgY) + dy;
          vals[i * 3 + 2] = (hipsRestPos ? hipsRestPos.z : 0);
        }
        keptTracks.push(new THREE.VectorKeyframeTrack(
          `${tgtBone.name}.position`,
          tr.times.slice(),
          vals
        ));
      }
    }
  }

  return {
    clip: new THREE.AnimationClip(rawClip.name + '_bound', rawClip.duration, keptTracks),
    strideDist,
  };
}

function setupFemaleCharacter(gltf, walkGltf, jogGltf, jumpGltf, idleGltf) {
  const root = gltf.scene;
  root.name = 'Hero_female';
  root.position.set(0.0, 0.0, 0.0);
  root.rotation.y = 0.0;

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.frustumCulled = false;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      const mn = (m.name || '').toLowerCase();

      if (mn.includes('hair')) {
        m.side = THREE.DoubleSide;
        if (mn.includes('hair_0')) {
          m.alphaTest = 0.42;
          m.transparent = false;
          m.depthWrite = true;
        } else if (mn.includes('hair_1')) {
          m.transparent = true;
          m.depthWrite = false;
        }
        m.roughness = Math.max(m.roughness ?? 0.62, 0.50);
        m.metalness = 0.0;
        m.envMapIntensity = 0.55;
        if (m.color) m.color.setRGB(1.32, 1.22, 1.16);
      } else if (mn.includes('eyeao') || mn.includes('eyelash')) {
        m.transparent = true;
        m.depthWrite = false;
        m.side = THREE.DoubleSide;
      } else if (mn.includes('eye')) {
        m.roughness = 0.08;
        m.metalness = 0.0;
        m.envMapIntensity = 0.80;
      } else if (mn.includes('head') || mn.includes('body')) {
        m.roughness = Math.max(m.roughness ?? 0.62, 0.56);
        m.metalness = 0.0;
        m.envMapIntensity = 0.45;
        if (m.color) m.color.setRGB(1.12, 1.08, 1.05);
      } else {
        // Lifted warm taupe/stone blazer & trousers so fabric folds read crisply in moody night lighting
        m.roughness = Math.max(m.roughness ?? 0.72, 0.62);
        m.metalness = Math.min(m.metalness ?? 0.0, 0.04);
        m.envMapIntensity = 0.72;
        if (m.color) m.color.setRGB(1.65, 1.58, 1.50);
      }
      m.needsUpdate = true;
    }
  });

  // Scale to realistic adult height (1.70 m) & ground soles flush to y = 0
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const rawHeight = box.max.y - box.min.y;
  let scaleFactor = 1.0;
  let baseGroundY = 0.0;
  if (rawHeight > 0.2) {
    scaleFactor = 1.70 / rawHeight;
    root.scale.setScalar(scaleFactor);
    root.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(root);
    baseGroundY = -box2.min.y;
    root.position.y = baseGroundY;
  }

  const bones = {};
  let hipsRestPos = null;
  root.traverse((obj) => {
    if (!obj.isBone) return;
    const key = obj.name.replace(/^mixamorig[:_]?/i, '');
    bones[key] = obj;
    if (key === 'Hips') hipsRestPos = obj.position.clone();
  });

  const walkPrepared = prepareClipForRig(walkGltf.animations[0], bones, hipsRestPos, true);
  const jogPrepared  = prepareClipForRig(jogGltf.animations[0],  bones, hipsRestPos, true);
  const jumpPrepared = prepareClipForRig(jumpGltf.animations[0], bones, hipsRestPos, false);
  const idlePrepared = prepareClipForRig(idleGltf.animations[0], bones, hipsRestPos, false);

  const effectiveStride = walkPrepared.strideDist * scaleFactor;
  const jogStride       = jogPrepared.strideDist  * scaleFactor;

  const mixer = new THREE.AnimationMixer(root);
  const walkAction = mixer.clipAction(walkPrepared.clip);
  const jogAction  = mixer.clipAction(jogPrepared.clip);
  const jumpAction = mixer.clipAction(jumpPrepared.clip);
  const idleAction = mixer.clipAction(idlePrepared.clip);
  walkAction.play();
  jogAction.play();
  jumpAction.play();
  idleAction.play();
  walkAction.setEffectiveWeight(1.0);
  jogAction.setEffectiveWeight(0.0);
  jumpAction.setEffectiveWeight(0.0);
  idleAction.setEffectiveWeight(0.0);

  const walkDur = walkPrepared.clip.duration;
  const jogDur  = jogPrepared.clip.duration;
  const jumpDur = jumpPrepared.clip.duration;
  const idleDur = idlePrepared.clip.duration;

  walkAction.time = 0.0;
  mixer.setTime(0);
  walkAction.time = 0.0;
  mixer.update(0.0);
  root.updateMatrixWorld(true);
  const footBox = new THREE.Box3().setFromObject(root);
  if (Number.isFinite(footBox.min.y)) {
    baseGroundY += -footBox.min.y;
    root.position.y = baseGroundY;
  }

  return {
    root,
    bones,
    armRelaxRad: 0.14,
    mixer,
    walkAction,
    jogAction,
    jumpAction,
    idleAction,
    walkDur,
    jogDur,
    jumpDur,
    idleDur,
    effectiveStride,
    jogStride,
    baseGroundY,
  };
}

export async function loadMocapSpiderQueen(
  scene,
  navHelper = null,
  initialRoute = 'hall_to_balcony'
) {
  const helper = navHelper || createMuseumNavHelper(DEFAULT_MUSEUM_NAV);
  const loader = new GLTFLoader();
  const [femaleGltf, fWalkGltf, fJogGltf, fJumpGltf, fIdleGltf] = await Promise.all([
    loader.loadAsync('./assets/models/female_modern.glb'),
    loader.loadAsync('./assets/anims/walk.glb'),
    loader.loadAsync('./assets/anims/jog.glb'),
    loader.loadAsync('./assets/anims/jump.glb'),
    loader.loadAsync('./assets/anims/idle.glb'),
  ]);

  const v = setupFemaleCharacter(femaleGltf, fWalkGltf, fJogGltf, fJumpGltf, fIdleGltf);
  scene.add(v.root);

  const routes = {
    hall_to_balcony: helper.buildHeroRoute('hall_to_balcony'),
    grand_hall: helper.buildHeroRoute('grand_hall'),
  };

  let activeRoute = (initialRoute === 'grand_hall') ? 'grand_hall' : 'hall_to_balcony';
  let isVisible = true;
  v.root.visible = true;

  const centerPos = new THREE.Vector3();
  const state = {
    x: 0.0,
    y: 0.0,
    z: 0.0,
    yaw: 0.0,
    speed: 0.0,
    slopePitch: 0.0,
    isWalking: true,
    phaseLabel: 'Entering Grand Hall',
    level: 'floor1',
    distWalked: 0.0,
    progress: 0.0,
    routeDuration: routes[activeRoute].duration,
  };

  const _axisX = new THREE.Vector3(1, 0, 0);
  const _axisY = new THREE.Vector3(0, 1, 0);
  const _axisZ = new THREE.Vector3(0, 0, 1);
  const _qArmL = new THREE.Quaternion();
  const _qArmR = new THREE.Quaternion();
  const _qFlashArm = new THREE.Quaternion();
  const _qFlashArmYaw = new THREE.Quaternion();
  const _qFlashFore = new THREE.Quaternion();
  const _qStompThigh = new THREE.Quaternion();
  const _qStompKnee  = new THREE.Quaternion();
  const _qStompFoot  = new THREE.Quaternion();
  const _qStompSpine = new THREE.Quaternion();
  let lastT = 0.0;
  let lastModeManual = false;
  let manualIdleClock = 0.0;
  let manualWalkBlend = 0.0;
  let manualRunBlend = 0.0;
  let manualJumpBlend = 0.0;
  let manualFlashBlend = 0.0;

  function applyPose(x, y, z, yaw, moveWeight, runWeight, distWalked, idleClock, jumpY = 0.0, jumpWeight = 0.0, jumpProgress = 0.0, stompProgress = 0.0, flashWeight = 0.0) {
    const jW = THREE.MathUtils.clamp(jumpWeight, 0.0, 1.0);
    const groundScale = 1.0 - jW;
    const clampedMove = THREE.MathUtils.clamp(moveWeight, 0.0, 1.0) * groundScale;
    const clampedRun  = THREE.MathUtils.clamp(runWeight, 0.0, 1.0) * clampedMove;
    const walkWeight  = clampedMove - clampedRun;
    const idleWeight  = Math.max(0.0, groundScale - clampedMove);

    const loopStart  = Math.min(0.70, v.walkDur * 0.22);
    const loopSpan   = Math.max(0.80, v.walkDur - loopStart - 0.35);
    const loopStride = Math.max(0.65, v.effectiveStride * (loopSpan / Math.max(0.5, v.walkDur)));
    const walkCycles = Math.max(0.0, distWalked) / loopStride;
    const walkTime   = loopStart + ((walkCycles * loopSpan) % loopSpan);

    const jogCycles  = Math.max(0.0, distWalked) / Math.max(1.2, v.jogStride);
    const jogTime    = (jogCycles * v.jogDur) % v.jogDur;
    // Map [0..1] jump arc directly onto jump.glb's airborne launch->apex->landing window [0.56..1.28s]
    const jumpTime   = Math.min(v.jumpDur - 0.02, 0.56 + THREE.MathUtils.clamp(jumpProgress, 0.0, 1.0) * 0.72);
    const idleTime   = (3.2 + Math.max(0.0, idleClock)) % v.idleDur;

    v.walkAction.setEffectiveWeight(walkWeight);
    v.jogAction.setEffectiveWeight(clampedRun);
    v.jumpAction.setEffectiveWeight(jW);
    v.idleAction.setEffectiveWeight(idleWeight);
    v.mixer.setTime(0);
    v.walkAction.time = walkTime;
    v.jogAction.time  = jogTime;
    v.jumpAction.time = jumpTime;
    v.idleAction.time = idleTime;
    v.mixer.update(0.0);

    const fW = THREE.MathUtils.clamp(flashWeight, 0.0, 1.0);
    if (v.armRelaxRad > 0 && v.bones.LeftArm && v.bones.RightArm) {
      const k = v.armRelaxRad * (0.45 * walkWeight + 1.0 * idleWeight);
      if (k > 0.002) {
        _qArmL.setFromAxisAngle(_axisZ, -k);
        v.bones.LeftArm.quaternion.multiply(_qArmL);
        if (fW < 0.99) {
          _qArmR.setFromAxisAngle(_axisZ, k * (1.0 - fW));
          v.bones.RightArm.quaternion.multiply(_qArmR);
        }
      }
    }

    // Procedural right-arm flashlight hold pose so she visibly aims the handheld cylinder forward
    if (fW > 0.005) {
      if (v.bones.RightArm) {
        _qFlashArm.setFromAxisAngle(_axisX, -0.82 * fW);
        _qFlashArmYaw.setFromAxisAngle(_axisY, -0.16 * fW);
        v.bones.RightArm.quaternion.multiply(_qFlashArm).multiply(_qFlashArmYaw);
      }
      if (v.bones.RightForeArm) {
        _qFlashFore.setFromAxisAngle(_axisX, -0.46 * fW);
        v.bones.RightForeArm.quaternion.multiply(_qFlashFore);
      }
    }

    // Procedural right-boot spider stomp overlay (works seamlessly during Walk, Run, Auto, or Idle!)
    if (stompProgress > 0.001 && stompProgress < 0.999 && jW < 0.4) {
      const p = stompProgress;
      let lift = 0.0;
      let slam = 0.0;
      if (p < 0.40) {
        // Sharp knee raise
        const u = p / 0.40;
        lift = Math.sin(u * Math.PI * 0.5);
      } else if (p < 0.56) {
        // Heavy boot slam down onto the stone floor
        const u = (p - 0.40) / 0.16;
        lift = Math.max(0.0, 1.0 - u * 1.12);
        slam = Math.sin(u * Math.PI * 0.5);
      } else {
        // Weight-transfer recovery back into stride
        const u = (p - 0.56) / 0.44;
        slam = (1.0 - u) * (1.0 - u);
      }
      const stompW = 1.0 - jW;
      if (v.bones.RightUpLeg) {
        _qStompThigh.setFromAxisAngle(_axisX, (-0.98 * lift + 0.16 * slam) * stompW);
        v.bones.RightUpLeg.quaternion.multiply(_qStompThigh);
      }
      if (v.bones.RightLeg) {
        _qStompKnee.setFromAxisAngle(_axisX, (1.18 * lift + 0.18 * slam) * stompW);
        v.bones.RightLeg.quaternion.multiply(_qStompKnee);
      }
      if (v.bones.RightFoot) {
        _qStompFoot.setFromAxisAngle(_axisX, (-0.28 * lift - 0.12 * slam) * stompW);
        v.bones.RightFoot.quaternion.multiply(_qStompFoot);
      }
      if (v.bones.Spine) {
        _qStompSpine.setFromAxisAngle(_axisX, (0.10 * lift + 0.16 * slam) * stompW);
        v.bones.Spine.quaternion.multiply(_qStompSpine);
      }
    }

    v.root.position.set(x, y + jumpY + v.baseGroundY, z);
    v.root.rotation.y = yaw;
    v.root.updateMatrixWorld(true);
  }

  function evaluate(t, action = null) {
    lastT = t;
    lastModeManual = false;
    const evalPath = routes[activeRoute];
    const pose = evalPath(t);

    const safeDt = (action && Number.isFinite(action.dt)) ? Math.max(0.0, Math.min(action.dt, 0.1)) : 0.016;
    const moveWeight = pose.isWalking ? THREE.MathUtils.clamp(pose.speed / 1.10, 0.0, 1.0) : 0.0;
    const runWeight  = pose.isWalking ? THREE.MathUtils.clamp((pose.speed - 2.9) / 1.6, 0.0, 1.0) : 0.0;
    const targetJump = (action && action.isJumping) ? 1.0 : 0.0;
    const targetFlash = (action && action.flashlightOn) ? 1.0 : 0.0;
    const jumpY = (action && Number.isFinite(action.jumpY)) ? action.jumpY : 0.0;
    const jumpProgress = (action && Number.isFinite(action.jumpProgress)) ? action.jumpProgress : 0.0;
    const stompProgress = (action && Number.isFinite(action.stompProgress)) ? action.stompProgress : 0.0;

    manualWalkBlend  = moveWeight;
    manualRunBlend   = runWeight;
    manualJumpBlend  = THREE.MathUtils.lerp(manualJumpBlend,  targetJump,  safeDt > 0.0 ? (1.0 - Math.exp(-safeDt * 20.0)) : 1.0);
    manualFlashBlend = THREE.MathUtils.lerp(manualFlashBlend, targetFlash, safeDt > 0.0 ? (1.0 - Math.exp(-safeDt * 12.0)) : 1.0);
    manualIdleClock  = t;

    applyPose(
      pose.x, pose.y, pose.z, pose.yaw,
      moveWeight, runWeight, pose.distWalked, t,
      jumpY, manualJumpBlend, jumpProgress, stompProgress, manualFlashBlend
    );

    centerPos.set(pose.x, pose.y, pose.z);
    state.x = pose.x;
    state.y = pose.y;
    state.z = pose.z;
    state.yaw = pose.yaw;
    state.speed = pose.speed;
    state.slopePitch = pose.slopePitch;
    state.isWalking = pose.isWalking;
    state.phaseLabel = pose.phaseLabel;
    state.level = pose.level;
    state.distWalked = pose.distWalked;
    state.progress = pose.progress;
    state.routeDuration = evalPath.duration;
  }

  function evaluateManual(dt, pose) {
    lastModeManual = true;
    const safeDt = Math.max(0.0, Math.min(dt || 0.0, 0.1));
    manualIdleClock += safeDt;

    const spd = Math.max(0.0, Number.isFinite(pose.speed) ? pose.speed : 0.0);
    const targetMove = THREE.MathUtils.clamp(spd / 1.05, 0.0, 1.0);
    const targetRun  = THREE.MathUtils.clamp((spd - 2.95) / 1.55, 0.0, 1.0);
    const targetJump = pose.isJumping ? 1.0 : 0.0;
    const targetFlash = pose.flashlightOn ? 1.0 : 0.0;
    const blendK = safeDt > 0.0 ? (1.0 - Math.exp(-safeDt * 14.0)) : 1.0;
    manualWalkBlend  = THREE.MathUtils.lerp(manualWalkBlend,  targetMove,  blendK);
    manualRunBlend   = THREE.MathUtils.lerp(manualRunBlend,   targetRun,   blendK);
    manualJumpBlend  = THREE.MathUtils.lerp(manualJumpBlend,  targetJump,  safeDt > 0.0 ? (1.0 - Math.exp(-safeDt * 20.0)) : 1.0);
    manualFlashBlend = THREE.MathUtils.lerp(manualFlashBlend, targetFlash, safeDt > 0.0 ? (1.0 - Math.exp(-safeDt * 12.0)) : 1.0);

    const jumpY = Number.isFinite(pose.jumpY) ? pose.jumpY : 0.0;
    const jumpProgress = Number.isFinite(pose.jumpProgress) ? pose.jumpProgress : 0.0;
    const stompProgress = Number.isFinite(pose.stompProgress) ? pose.stompProgress : 0.0;
    const dist = Number.isFinite(pose.distWalked) ? pose.distWalked : state.distWalked;
    applyPose(
      pose.x, pose.y, pose.z, pose.yaw,
      manualWalkBlend, manualRunBlend, dist, manualIdleClock,
      jumpY, manualJumpBlend, jumpProgress, stompProgress, manualFlashBlend
    );

    centerPos.set(pose.x, pose.y, pose.z);
    state.x = pose.x;
    state.y = pose.y;
    state.z = pose.z;
    state.yaw = pose.yaw;
    state.speed = spd;
    state.slopePitch = Number.isFinite(pose.slopePitch) ? pose.slopePitch : 0.0;
    state.isWalking = spd > 0.05;
    state.level = pose.level || state.level;
    state.phaseLabel = pose.phaseLabel || (
      state.level === 'stairs' ? 'Grand Stairs' :
      state.level === 'balcony' ? '2nd-Floor Balcony' : 'Grand Hall'
    );
    state.distWalked = dist;
  }

  function setRoute(mode) {
    activeRoute = (mode === 'grand_hall') ? 'grand_hall' : 'hall_to_balcony';
    if (!lastModeManual) evaluate(lastT);
  }

  function setVisible(bool) {
    isVisible = !!bool;
    v.root.visible = isVisible;
  }

  function getRightHandPos(out) {
    if (v.bones.RightHand) {
      v.bones.RightHand.getWorldPosition(out);
      return out;
    }
    const fy = Math.sin(state.yaw);
    const fz = Math.cos(state.yaw);
    out.set(state.x - fz * 0.22 + fy * 0.26, state.y + 1.24, state.z + fy * 0.22 + fz * 0.26);
    return out;
  }

  evaluate(0.0);

  return {
    root: v.root,
    centerPos,
    state,
    evaluate,
    evaluateManual,
    getRightHandPos,
    setVisible,
    isVisible: () => isVisible,
    setRoute,
    getRouteId: () => activeRoute,
  };
}
