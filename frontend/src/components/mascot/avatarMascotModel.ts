import * as THREE from "three";

export type AvatarAnimState =
  | "walk"
  | "idle_wave"
  | "peek"
  | "celebrate"
  | "click_action"
  | "oops"
  | "drag"
  | "fall";

export interface AvatarAnimInput {
  elapsed: number;
  stateTime: number;
  state: AvatarAnimState;
  facingDir: 1 | -1;
  currentYaw: number;
  dt: number;
}

export interface AvatarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headPivot: THREE.Group;
  ahogePivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftEye: THREE.Group;
  rightEye: THREE.Group;
  shadowMesh: THREE.Mesh;
  update: (input: AvatarAnimInput) => number;
  dispose: () => void;
}

function createRoundedFrameGeo(w: number, h: number, r: number, thickness: number, depth: number): THREE.ExtrudeGeometry {
  const outer = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  outer.moveTo(-hw + r, -hh);
  outer.lineTo(hw - r, -hh);
  outer.quadraticCurveTo(hw, -hh, hw, -hh + r);
  outer.lineTo(hw, hh - r);
  outer.quadraticCurveTo(hw, hh, hw - r, hh);
  outer.lineTo(-hw + r, hh);
  outer.quadraticCurveTo(-hw, hh, -hw, hh - r);
  outer.lineTo(-hw, -hh + r);
  outer.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const iw = hw - thickness;
  const ih = hh - thickness;
  const ir = Math.max(0.02, r - thickness * 0.7);
  const hole = new THREE.Path();
  hole.moveTo(-iw + ir, -ih);
  hole.lineTo(iw - ir, -ih);
  hole.quadraticCurveTo(iw, -ih, iw, -ih + ir);
  hole.lineTo(iw, ih - ir);
  hole.quadraticCurveTo(iw, ih, iw - ir, ih);
  hole.lineTo(-iw + ir, ih);
  hole.quadraticCurveTo(-iw, ih, -iw, ih - ir);
  hole.lineTo(-iw, -ih + ir);
  hole.quadraticCurveTo(-iw, -ih, -iw + ir, -ih);
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.006,
    bevelThickness: 0.006,
  });
  geo.center();
  return geo;
}

function createLensGeo(w: number, h: number, r: number): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  const geo = new THREE.ShapeGeometry(shape);
  geo.center();
  return geo;
}

export function createAvatarMascotRig(): AvatarRig {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Materials (warm fair-tan rosy human skin with healthy subsurface peach warmth)
  const skinMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf6cbb8,
      roughness: 0.5,
      metalness: 0.0,
      emissive: 0xd67e6d,
      emissiveIntensity: 0.07,
      sheen: 0.25,
      sheenRoughness: 0.65,
      sheenColor: 0xffa39b,
    })
  );
  const skinShadowMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xe3ac93,
      roughness: 0.56,
      metalness: 0.0,
      emissive: 0xb56455,
      emissiveIntensity: 0.05,
      sheen: 0.2,
      sheenColor: 0xf4978e,
    })
  );
  const noseFlushMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf5baa7,
      roughness: 0.48,
      metalness: 0.0,
      emissive: 0xd97368,
      emissiveIntensity: 0.07,
      sheen: 0.28,
      sheenColor: 0xff9b90,
    })
  );
  const blushMat = track(new THREE.MeshBasicMaterial({ color: 0xec6f74, transparent: true, opacity: 0.22 }));
  const hairMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x4e3528,
      roughness: 0.48,
      metalness: 0.08,
      emissive: 0x1a0e08,
      emissiveIntensity: 0.08,
    })
  );
  const browMat = track(new THREE.MeshStandardMaterial({ color: 0x241914, roughness: 0.6 }));
  const shirtMat = track(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.58, metalness: 0.05 }));
  const innerShirtMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5, metalness: 0.02 }));
  const badgeMat = track(new THREE.MeshStandardMaterial({ color: 0x3b66f5, roughness: 0.3, emissive: 0x1e3a8a, emissiveIntensity: 0.25 }));
  const pantsMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65 }));
  const shoeMat = track(new THREE.MeshStandardMaterial({ color: 0x3b66f5, roughness: 0.4 }));
  const soleMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 }));
  const silverMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.9 }));
  const lensMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.18,
      roughness: 0.06,
      metalness: 0.12,
      clearcoat: 1.0,
    })
  );
  const eyeWhiteMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 }));
  const pupilMat = track(new THREE.MeshBasicMaterial({ color: 0x111827 }));
  const specMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const mouthMat = track(new THREE.MeshStandardMaterial({ color: 0xc7676d, roughness: 0.44 }));

  // Ground shadow
  const shadowGeo = track(new THREE.CircleGeometry(0.62, 24));
  const shadowMat = track(new THREE.MeshBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.22 }));
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.01;
  root.add(shadowMesh);

  // === TORSO (Tailored slate-grey tee + crisp white inner collar) ===
  const torsoGeo = track(new THREE.CapsuleGeometry(0.32, 0.28, 8, 16));
  const torso = new THREE.Mesh(torsoGeo, shirtMat);
  torso.position.set(0, 0.68, 0);
  torso.scale.set(1.06, 0.94, 0.82);
  bodyGroup.add(torso);

  // Crew neck collar + layered white tee rim cleanly visible above torso
  const collarGeo = track(new THREE.TorusGeometry(0.175, 0.036, 8, 20));
  const collar = new THREE.Mesh(collarGeo, shirtMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.99, 0.02);
  bodyGroup.add(collar);

  const innerCollarGeo = track(new THREE.TorusGeometry(0.145, 0.024, 8, 20));
  const innerCollar = new THREE.Mesh(innerCollarGeo, innerShirtMat);
  innerCollar.rotation.x = Math.PI / 2;
  innerCollar.position.set(0, 1.02, 0.02);
  bodyGroup.add(innerCollar);

  // Subtle shaded neck bridging collar to head for natural chin depth
  const neckGeo = track(new THREE.CylinderGeometry(0.11, 0.128, 0.22, 16));
  const neckMesh = new THREE.Mesh(neckGeo, skinShadowMat);
  neckMesh.position.set(0, 1.09, 0.01);
  bodyGroup.add(neckMesh);

  // Tiny blue accent badge on chest
  const badgeGeo = track(new THREE.BoxGeometry(0.12, 0.06, 0.04));
  const badge = new THREE.Mesh(badgeGeo, badgeMat);
  badge.position.set(0.16, 0.84, 0.29);
  bodyGroup.add(badge);

  // === LEGS & SNEAKERS ===
  const legGeo = track(new THREE.CapsuleGeometry(0.11, 0.22, 6, 12));
  const shoeGeo = track(new THREE.BoxGeometry(0.24, 0.14, 0.34));
  const soleGeo = track(new THREE.BoxGeometry(0.25, 0.045, 0.35));

  const buildLeg = (xOffset: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(xOffset, 0.44, 0);
    const leg = new THREE.Mesh(legGeo, pantsMat);
    leg.position.set(0, -0.14, 0);
    pivot.add(leg);

    const shoe = new THREE.Mesh(shoeGeo, shoeMat);
    shoe.position.set(0, -0.34, 0.06);
    pivot.add(shoe);

    const sole = new THREE.Mesh(soleGeo, soleMat);
    sole.position.set(0, -0.405, 0.06);
    pivot.add(sole);
    return pivot;
  };

  const leftLegPivot = buildLeg(-0.18);
  const rightLegPivot = buildLeg(0.18);
  bodyGroup.add(leftLegPivot, rightLegPivot);

  // === ARMS ===
  const sleeveGeo = track(new THREE.SphereGeometry(0.13, 12, 12));
  const armGeo = track(new THREE.CapsuleGeometry(0.085, 0.24, 6, 12));
  const handGeo = track(new THREE.SphereGeometry(0.105, 12, 12));

  const buildArm = (xOffset: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(xOffset, 0.92, 0);
    const sleeve = new THREE.Mesh(sleeveGeo, shirtMat);
    sleeve.scale.set(1, 1.15, 1);
    pivot.add(sleeve);

    const arm = new THREE.Mesh(armGeo, skinMat);
    arm.position.set(0, -0.2, 0);
    pivot.add(arm);

    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.set(0, -0.37, 0);
    pivot.add(hand);
    return pivot;
  };

  const leftArmPivot = buildArm(-0.44);
  const rightArmPivot = buildArm(0.44);
  bodyGroup.add(leftArmPivot, rightArmPivot);

  // === CHIBI HEAD (Refined V-tapered proportions) ===
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.56, 0);
  bodyGroup.add(headPivot);

  const headGeo = track(new THREE.SphereGeometry(0.555, 28, 24));
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.scale.set(0.97, 0.98, 0.93);
  headPivot.add(headMesh);

  // Ears with subtle rosy inner depth
  const earGeo = track(new THREE.SphereGeometry(0.105, 12, 12));
  const earInnerGeo = track(new THREE.SphereGeometry(0.06, 10, 10));
  const leftEar = new THREE.Mesh(earGeo, skinMat);
  leftEar.position.set(-0.525, -0.04, -0.02);
  leftEar.scale.set(0.62, 1.08, 0.72);
  const leftEarInner = new THREE.Mesh(earInnerGeo, skinShadowMat);
  leftEarInner.position.set(-0.015, 0, 0.035);
  leftEarInner.scale.set(0.6, 0.95, 0.6);
  leftEar.add(leftEarInner);

  const rightEar = new THREE.Mesh(earGeo, skinMat);
  rightEar.position.set(0.525, -0.04, -0.02);
  rightEar.scale.set(0.62, 1.08, 0.72);
  const rightEarInner = new THREE.Mesh(earInnerGeo, skinShadowMat);
  rightEarInner.position.set(0.015, 0, 0.035);
  rightEarInner.scale.set(0.6, 0.95, 0.6);
  rightEar.add(rightEarInner);
  headPivot.add(leftEar, rightEar);

  // Soft healthy blood-flow blush across upper cheeks
  const cheekGeo = track(new THREE.CircleGeometry(0.086, 16));
  const leftCheek = new THREE.Mesh(cheekGeo, blushMat);
  leftCheek.position.set(-0.265, -0.14, 0.458);
  leftCheek.rotation.y = -0.44;
  leftCheek.scale.set(1.24, 0.84, 1);
  const rightCheek = new THREE.Mesh(cheekGeo, blushMat);
  rightCheek.position.set(0.265, -0.14, 0.458);
  rightCheek.rotation.y = 0.44;
  rightCheek.scale.set(1.24, 0.84, 1);
  headPivot.add(leftCheek, rightCheek);

  // Sculpted sleek nose bridge with gentle natural flush
  const noseGeo = track(new THREE.SphereGeometry(0.04, 12, 12));
  const nose = new THREE.Mesh(noseGeo, noseFlushMat);
  nose.position.set(0, -0.055, 0.522);
  nose.scale.set(0.82, 1.12, 0.95);
  headPivot.add(nose);

  // Confident gentle smile
  const smileGeo = track(new THREE.TorusGeometry(0.095, 0.019, 8, 18, Math.PI * 0.68));
  const smile = new THREE.Mesh(smileGeo, mouthMat);
  smile.position.set(0, -0.175, 0.475);
  smile.rotation.z = Math.PI + Math.PI * 0.16;
  headPivot.add(smile);

  // Eyes (sleek, focused gaze with dual specular highlights)
  const buildEye = (xOffset: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(xOffset, 0.02, 0.48);

    const sclera = new THREE.Mesh(track(new THREE.SphereGeometry(0.09, 16, 16)), eyeWhiteMat);
    sclera.scale.set(1.08, 0.84, 0.54);
    g.add(sclera);

    const pupil = new THREE.Mesh(track(new THREE.SphereGeometry(0.062, 16, 16)), pupilMat);
    pupil.position.set(0, 0, 0.032);
    pupil.scale.set(1, 0.94, 0.5);
    g.add(pupil);

    const spec1 = new THREE.Mesh(track(new THREE.CircleGeometry(0.022, 12)), specMat);
    spec1.position.set(0.022, 0.025, 0.068);
    const spec2 = new THREE.Mesh(track(new THREE.CircleGeometry(0.011, 10)), specMat);
    spec2.position.set(-0.018, -0.018, 0.068);
    g.add(spec1, spec2);

    return g;
  };
  const leftEye = buildEye(-0.195);
  const rightEye = buildEye(0.195);
  headPivot.add(leftEye, rightEye);

  // Crisp confident eyebrows
  const browGeo = track(new THREE.CapsuleGeometry(0.021, 0.14, 4, 8));
  const leftBrow = new THREE.Mesh(browGeo, browMat);
  leftBrow.rotation.z = Math.PI / 2 + 0.09;
  leftBrow.position.set(-0.19, 0.14, 0.485);
  const rightBrow = new THREE.Mesh(browGeo, browMat);
  rightBrow.rotation.z = Math.PI / 2 - 0.09;
  rightBrow.position.set(0.19, 0.14, 0.485);
  headPivot.add(leftBrow, rightBrow);

  // === SLEEK TITANIUM ROUNDED-SQUARE GLASSES ===
  const glassesGroup = new THREE.Group();
  glassesGroup.position.set(0, 0.01, 0.538);
  headPivot.add(glassesGroup);

  const frameGeo = track(createRoundedFrameGeo(0.28, 0.215, 0.06, 0.013, 0.018));
  const lensGeo = track(createLensGeo(0.255, 0.192, 0.052));

  const leftFrame = new THREE.Mesh(frameGeo, silverMat);
  leftFrame.position.set(-0.2, 0, 0);
  const rightFrame = new THREE.Mesh(frameGeo, silverMat);
  rightFrame.position.set(0.2, 0, 0);
  glassesGroup.add(leftFrame, rightFrame);

  const leftLens = new THREE.Mesh(lensGeo, lensMat);
  leftLens.position.set(-0.2, 0, 0.002);
  const rightLens = new THREE.Mesh(lensGeo, lensMat);
  rightLens.position.set(0.2, 0, 0.002);
  glassesGroup.add(leftLens, rightLens);

  // Nose bridge + temple arms
  const bridge = new THREE.Mesh(track(new THREE.CylinderGeometry(0.01, 0.01, 0.11, 8)), silverMat);
  bridge.rotation.z = Math.PI / 2;
  bridge.position.set(0, 0.03, 0);
  glassesGroup.add(bridge);

  const templeGeo = track(new THREE.CylinderGeometry(0.008, 0.008, 0.42, 8));
  const leftTemple = new THREE.Mesh(templeGeo, silverMat);
  leftTemple.rotation.x = Math.PI / 2;
  leftTemple.position.set(-0.335, 0.02, -0.2);
  const rightTemple = new THREE.Mesh(templeGeo, silverMat);
  rightTemple.rotation.x = Math.PI / 2;
  rightTemple.position.set(0.335, 0.02, -0.2);
  glassesGroup.add(leftTemple, rightTemple);

  // === STYLISH LAYERED CHESTNUT HAIR + CLEAN FOREHEAD PARTING + AHOGE ===
  // Dome kept strictly above the equator & tilted up in front so forehead & brows stay clear!
  const hairCapGeo = track(new THREE.SphereGeometry(0.562, 24, 20, 0, Math.PI * 2, 0, Math.PI * 0.46));
  const hairCap = new THREE.Mesh(hairCapGeo, hairMat);
  hairCap.position.set(0, 0.14, -0.05);
  hairCap.rotation.x = -0.32;
  hairCap.scale.set(0.99, 1.02, 0.95);
  headPivot.add(hairCap);

  // Back hair fullness (strictly behind the ears so face stays clean)
  const backHairGeo = track(new THREE.SphereGeometry(0.505, 18, 16));
  const backHair = new THREE.Mesh(backHairGeo, hairMat);
  backHair.position.set(0, 0.06, -0.15);
  backHair.scale.set(1.01, 1.02, 0.9);
  headPivot.add(backHair);

  // Smooth swept comma/parted bangs rooted directly into the hairline cap (above brows)
  const bangConfigs = [
    { x: -0.33, y: 0.36, z: 0.34, rz: 0.52, sx: 0.105, sy: 0.195 },
    { x: -0.17, y: 0.4, z: 0.39, rz: 0.4, sx: 0.1, sy: 0.185 },
    { x: 0.11, y: 0.41, z: 0.4, rz: -0.38, sx: 0.105, sy: 0.19 },
    { x: 0.29, y: 0.37, z: 0.36, rz: -0.5, sx: 0.105, sy: 0.195 },
    { x: -0.45, y: 0.2, z: 0.14, rz: 0.16, sx: 0.08, sy: 0.175 },
    { x: 0.45, y: 0.2, z: 0.14, rz: -0.16, sx: 0.08, sy: 0.175 },
  ];
  const bangGeo = track(new THREE.CapsuleGeometry(0.65, 1.1, 6, 12));
  for (const b of bangConfigs) {
    const bang = new THREE.Mesh(bangGeo, hairMat);
    bang.position.set(b.x, b.y, b.z);
    bang.rotation.z = b.rz;
    bang.rotation.x = 0.22;
    bang.scale.set(b.sx, b.sy, 0.07);
    headPivot.add(bang);
  }

  // Signature neat swept ahoge tuft on top
  const ahogePivot = new THREE.Group();
  ahogePivot.position.set(0.03, 0.67, -0.02);
  headPivot.add(ahogePivot);
  const tuft1 = new THREE.Mesh(track(new THREE.ConeGeometry(0.045, 0.2, 10)), hairMat);
  tuft1.position.set(0.025, 0.08, 0);
  tuft1.rotation.z = -0.44;
  const tuft2 = new THREE.Mesh(track(new THREE.ConeGeometry(0.03, 0.14, 10)), hairMat);
  tuft2.position.set(-0.02, 0.06, 0.02);
  tuft2.rotation.z = 0.26;
  ahogePivot.add(tuft1, tuft2);

  // === ANIMATION UPDATE ===
  const update = (input: AvatarAnimInput): number => {
    const { elapsed, stateTime, state, facingDir, currentYaw, dt } = input;

    // Target yaw
    let targetYaw = facingDir === 1 ? 0.52 : -0.52;
    if (state === "peek" || state === "idle_wave" || state === "celebrate" || state === "click_action") {
      targetYaw = 0;
    } else if (state === "drag") {
      targetYaw = Math.sin(elapsed * 8) * 0.28;
    }

    const lerpAmt = 1 - Math.exp(-10 * dt);
    const nextYaw = currentYaw + (targetYaw - currentYaw) * lerpAmt;
    bodyGroup.rotation.y = nextYaw;

    // Blinking every ~3.4s
    const blinkCycle = elapsed % 3.4;
    const isBlinking = blinkCycle > 3.24;
    const eyeScaleY = isBlinking ? 0.12 : 1.0;
    leftEye.scale.y = eyeScaleY;
    rightEye.scale.y = eyeScaleY;

    // Reset defaults
    let bodyY = 0;
    let bodyRotZ = 0;
    let headPitch = 0;
    let headRoll = 0;
    let lLegX = 0;
    let rLegX = 0;
    let lArmX = 0;
    let rArmX = 0;
    let lArmZ = 0.14;
    let rArmZ = -0.14;

    if (state === "walk") {
      const stride = elapsed * 9.0;
      const swing = Math.sin(stride);
      bodyY = Math.abs(Math.cos(stride)) * 0.06;
      bodyRotZ = Math.sin(stride) * 0.035;
      lLegX = swing * 0.58;
      rLegX = -swing * 0.58;
      lArmX = -swing * 0.45;
      rArmX = swing * 0.45;
      headRoll = Math.sin(stride * 0.5) * 0.04;
    } else if (state === "peek") {
      bodyY = Math.sin(elapsed * 2.4) * 0.025;
      headPitch = 0.24; // look down at typing input
      headRoll = Math.sin(elapsed * 1.6) * 0.05;
      lArmZ = 0.22;
      rArmZ = -0.22;
    } else if (state === "idle_wave" || state === "click_action") {
      const jump = state === "click_action" ? Math.abs(Math.sin(stateTime * Math.PI * 2.2)) * 0.34 : 0;
      bodyY = jump + Math.sin(elapsed * 4) * 0.02;
      rArmZ = -2.35 + Math.sin(elapsed * 16) * 0.35; // happy wave!
      lArmZ = 0.32;
      headRoll = Math.sin(elapsed * 6) * 0.09;
    } else if (state === "celebrate") {
      bodyY = Math.abs(Math.sin(stateTime * Math.PI * 3.2)) * 0.42;
      lArmZ = 2.45 + Math.sin(elapsed * 18) * 0.25;
      rArmZ = -2.45 - Math.sin(elapsed * 18) * 0.25;
      lLegX = Math.sin(elapsed * 16) * 0.25;
      rLegX = -Math.sin(elapsed * 16) * 0.25;
    } else if (state === "drag") {
      lLegX = Math.sin(elapsed * 20) * 0.55;
      rLegX = -Math.sin(elapsed * 20) * 0.55;
      lArmZ = 2.2 + Math.sin(elapsed * 18) * 0.25;
      rArmZ = -2.2 - Math.sin(elapsed * 18) * 0.25;
      headRoll = Math.sin(elapsed * 12) * 0.14;
    } else if (state === "fall") {
      lArmZ = 2.55;
      rArmZ = -2.55;
      headPitch = -0.15;
    } else if (state === "oops") {
      bodyRotZ = Math.sin(stateTime * 28) * 0.12;
      headRoll = Math.sin(stateTime * 22) * 0.16;
    }

    bodyGroup.position.y = bodyY;
    bodyGroup.rotation.z = bodyRotZ;
    headPivot.rotation.x = headPitch;
    headPivot.rotation.z = headRoll;

    // Bouncy ahoge cowlick physics
    ahogePivot.rotation.z = Math.sin(elapsed * 5.5) * 0.12 - bodyRotZ * 1.4;

    leftLegPivot.rotation.x = lLegX;
    rightLegPivot.rotation.x = rLegX;
    leftArmPivot.rotation.x = lArmX;
    rightArmPivot.rotation.x = rArmX;
    leftArmPivot.rotation.z = lArmZ;
    rightArmPivot.rotation.z = rArmZ;

    // Shadow shrinks smoothly as avatar jumps
    const shadowScale = Math.max(0.45, 1 - bodyY * 0.7);
    shadowMesh.scale.set(shadowScale, shadowScale, 1);
    shadowMat.opacity = Math.max(0.08, 0.22 - bodyY * 0.16);

    return nextYaw;
  };

  const dispose = () => {
    for (const d of disposables) {
      try {
        d.dispose();
      } catch {
        // ignore
      }
    }
  };

  return {
    root,
    bodyGroup,
    headPivot,
    ahogePivot,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    leftEye,
    rightEye,
    shadowMesh,
    update,
    dispose,
  };
}
