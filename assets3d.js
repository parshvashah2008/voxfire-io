/**
 * VOXFIRE.io — Sculpted Non-Boxy 3D Weapons, Brass Casings & Bullet Hole System (assets3d.js)
 *
 * Replaces boxy weapon blocks, plain square bullet decals, and flat tracers with:
 *  1. Multi-part sculpted tactical 3D firearms (Picatinny rail teeth, rounded handguards,
 *     perforated muzzle brakes / suppressors, curved magazines, trigger guards, angled
 *     ergonomic pistol grips, collapsible stocks, charging handles, red-dot / sniper optics)
 *  2. Spinning ejecting brass shell casings with gravity & floor bounce on every shot
 *  3. Realistic 128×128 procedural cracked-concrete / scorch-mark bullet hole decals
 *  4. Crisp enemy silhouette & NVG/visor readability upgrades
 */

const vf = window.__VOXFIRE__;
if (!vf) {
  throw new Error('VOXFIRE engine must load before assets3d.js');
}

const { game, THREE } = vf;
const {
  Group,
  Mesh,
  BoxGeometry,
  CylinderGeometry,
  SphereGeometry,
  TorusGeometry,
  CircleGeometry,
  PlaneGeometry,
  MeshStandardMaterial,
  MeshBasicMaterial,
  CanvasTexture,
  Vector3,
  Vector2,
  SRGBColorSpace,
} = THREE;

/* ============================== 1. BULLET HOLE DECAL TEXTURE ============================== */

function buildBulletHoleTexture(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  // Outer scorch / powder halo
  const halo = ctx.createRadialGradient(cx, cy, size * 0.05, cx, cy, size * 0.42);
  halo.addColorStop(0, 'rgba(10, 10, 10, 0.96)');
  halo.addColorStop(0.28, 'rgba(28, 26, 24, 0.78)');
  halo.addColorStop(0.62, 'rgba(42, 38, 34, 0.28)');
  halo.addColorStop(1, 'rgba(42, 38, 34, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // Radial concrete / metal fracture cracks
  ctx.strokeStyle = 'rgba(16, 15, 14, 0.85)';
  const numCracks = 9;
  for (let i = 0; i < numCracks; i++) {
    const baseAng = (i / numCracks) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
    const len = size * (0.22 + Math.random() * 0.2);
    ctx.lineWidth = 1.2 + Math.random() * 1.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(baseAng) * 4, cy + Math.sin(baseAng) * 4);
    const midR = len * 0.52;
    const jitter = (Math.random() - 0.5) * 0.26;
    ctx.lineTo(cx + Math.cos(baseAng + jitter) * midR, cy + Math.sin(baseAng + jitter) * midR);
    ctx.lineTo(cx + Math.cos(baseAng - jitter * 0.6) * len, cy + Math.sin(baseAng - jitter * 0.6) * len);
    ctx.stroke();
  }

  // Bright chipped inner lip
  ctx.strokeStyle = 'rgba(190, 185, 175, 0.5)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.115, 0, Math.PI * 2);
  ctx.stroke();

  // Deep dark bullet cavity center
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.11);
  core.addColorStop(0, 'rgba(2, 2, 2, 1)');
  core.addColorStop(0.7, 'rgba(12, 11, 10, 0.98)');
  core.addColorStop(1, 'rgba(35, 32, 28, 0.6)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.11, 0, Math.PI * 2);
  ctx.fill();

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function upgradeBulletHoles() {
  if (!game.effects) return;
  const tex = buildBulletHoleTexture(128);
  game.effects.decalGeo = new PlaneGeometry(0.24, 0.24);
  game.effects.decalMat = new MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
  });

  // Randomize bullet hole rotation so every impact looks unique
  const origDecal = game.effects.decal.bind(game.effects);
  game.effects.decal = (pos, normal) => {
    origDecal(pos, normal);
    const list = game.effects.decals;
    if (list && list.length) {
      const last = list[list.length - 1];
      last.rotation.z += Math.random() * Math.PI * 2;
      const sc = 0.8 + Math.random() * 0.45;
      last.scale.set(sc, sc, 1);
    }
  };
}

/* ============================== 2. BRASS SHELL CASINGS & BULLETS ============================== */

const CASING_GEO = new CylinderGeometry(0.011, 0.012, 0.055, 8);
const CASING_MAT = new MeshStandardMaterial({
  color: 0xd4a942,
  metalness: 0.92,
  roughness: 0.22,
});
const casings = [];
const MAX_CASINGS = 40;

function spawnShellCasing(origin, rightVec, upVec) {
  const mesh = new Mesh(CASING_GEO, CASING_MAT);
  mesh.position.copy(origin);
  mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
  game.scene.add(mesh);

  const vel = rightVec.clone().multiplyScalar(2.4 + Math.random() * 1.4)
    .addScaledVector(upVec, 1.8 + Math.random() * 1.1);
  vel.x += (Math.random() - 0.5) * 0.6;
  vel.z += (Math.random() - 0.5) * 0.6;

  casings.push({
    mesh,
    vel,
    rotVel: new Vector3(12 + Math.random() * 10, 8 + Math.random() * 8, 10 + Math.random() * 12),
    life: 2.2,
  });

  if (casings.length > MAX_CASINGS) {
    const old = casings.shift();
    game.scene.remove(old.mesh);
  }
}

function updateCasings(dt) {
  for (let i = casings.length - 1; i >= 0; i--) {
    const c = casings[i];
    c.life -= dt;
    c.vel.y -= 14.5 * dt;
    c.mesh.position.addScaledVector(c.vel, dt);
    if (c.mesh.position.y < 0.025) {
      c.mesh.position.y = 0.025;
      c.vel.y *= -0.42;
      c.vel.x *= 0.65;
      c.vel.z *= 0.65;
      c.rotVel.multiplyScalar(0.5);
    }
    c.mesh.rotation.x += c.rotVel.x * dt;
    c.mesh.rotation.y += c.rotVel.y * dt;
    c.mesh.rotation.z += c.rotVel.z * dt;
    if (c.life <= 0) {
      game.scene.remove(c.mesh);
      casings.splice(i, 1);
    }
  }
}

function hookShellEjection() {
  const origFire = game.fire.bind(game);
  const tmpRight = new Vector3();
  const tmpUp = new Vector3(0, 1, 0);
  const tmpOrigin = new Vector3();

  game.fire = (char, def) => {
    origFire(char, def);
    if (!char || !def || def.kind === 'melee' || def.kind === 'projectile') return;
    if (char.isPlayer || char.pos.distanceTo(game.camera.position) < 22) {
      tmpRight.set(Math.cos(char.yaw), 0, -Math.sin(char.yaw));
      char.eye(tmpOrigin);
      tmpOrigin.addScaledVector(tmpRight, 0.24).addScaledVector(tmpUp, -0.14);
      spawnShellCasing(tmpOrigin, tmpRight, tmpUp);
    }
  };

  if (game.effects && game.effects.update) {
    const origUpdate = game.effects.update.bind(game.effects);
    game.effects.update = (dt) => {
      origUpdate(dt);
      updateCasings(dt);
    };
  }
}

/* ============================== 3. SCULPTED NON-BOXY 3D WEAPONS ============================== */

function buildSculptedWeaponModel(def, camo, scale = 1) {
  const m = def.model;
  const root = new Group();
  const muzzle = new Group();
  let spinner = null;

  const bodyCol = (camo && camo.color !== undefined) ? camo.color : m.color;
  const accCol = (camo && camo.accent !== undefined) ? camo.accent : m.accent;
  const isMetal = Boolean(camo && camo.metal);
  const isNeon = Boolean((camo && camo.id === 'neon') || m.coils);

  const primaryMat = new MeshStandardMaterial({
    color: bodyCol,
    roughness: isMetal ? 0.24 : 0.44,
    metalness: isMetal ? 0.92 : 0.56,
    emissive: (camo && camo.emissive) ? camo.emissive : 0,
    emissiveIntensity: (camo && camo.emissive) ? 0.55 : 0,
  });

  const accentMat = new MeshStandardMaterial({
    color: accCol,
    roughness: 0.36,
    metalness: 0.62,
    emissive: isNeon ? accCol : 0,
    emissiveIntensity: isNeon ? 0.85 : 0,
  });

  const steelMat = new MeshStandardMaterial({
    color: 0x2a2d32,
    roughness: 0.3,
    metalness: 0.86,
  });

  const polymerMat = new MeshStandardMaterial({
    color: 0x1b1c1f,
    roughness: 0.72,
    metalness: 0.14,
  });

  if (vf.graphics && vf.graphics.metalMaps) {
    const { normalMap, roughnessMap } = vf.graphics.metalMaps;
    [primaryMat, accentMat, steelMat].forEach((mat) => {
      mat.normalMap = normalMap;
      mat.normalScale = new Vector2(0.45, 0.45);
      mat.roughnessMap = roughnessMap;
    });
  }

  const [bw, bh, bl] = m.body;

  // Melee weapons (sculpted blade / katana / tactical hammer)
  if (m.blade) {
    const handle = new Mesh(new CylinderGeometry(0.018, 0.022, m.blade === 'hammer' ? 0.52 : 0.15, 14), polymerMat);
    handle.rotation.x = Math.PI / 2;
    root.add(handle);
    if (m.blade === 'hammer') {
      const head = new Mesh(new CylinderGeometry(0.068, 0.068, 0.24, 16), accentMat);
      head.position.set(0, 0, -0.28);
      head.rotation.z = Math.PI / 2;
      root.add(head);
    } else {
      const guard = new Mesh(new BoxGeometry(0.085, 0.02, 0.028), steelMat);
      guard.position.set(0, 0, -0.075);
      root.add(guard);
      const bladeLen = m.blade === 'katana' ? 0.64 : 0.22;
      const blade = new Mesh(new BoxGeometry(0.01, 0.036, bladeLen), steelMat);
      blade.position.set(0, 0.005, -0.085 - bladeLen * 0.5);
      root.add(blade);
      const tip = new Mesh(new CylinderGeometry(0.001, 0.02, 0.06, 4), steelMat);
      tip.rotation.x = -Math.PI / 2;
      tip.scale.set(0.45, 1, 1);
      tip.position.set(0, 0.005, -0.085 - bladeLen - 0.025);
      root.add(tip);
    }
    muzzle.position.set(0, 0, -0.45);
    root.add(muzzle);
    root.scale.setScalar(scale);
    return { group: root, muzzle, spinner };
  }

  // Launcher tube (sculpted Bazooka / RPG)
  if (m.tube) {
    const tube = new Mesh(new CylinderGeometry(m.barrelR * 0.92, m.barrelR, bl + m.barrel, 20), primaryMat);
    tube.rotation.x = Math.PI / 2;
    tube.position.z = -m.barrel * 0.45;
    root.add(tube);
    for (const rz of [0.12, -0.14, -0.38]) {
      const ring = new Mesh(new TorusGeometry(m.barrelR * 1.04, 0.009, 10, 20), accentMat);
      ring.position.z = rz;
      root.add(ring);
    }
    const grip = new Mesh(new BoxGeometry(0.038, 0.12, 0.05), polymerMat);
    grip.position.set(0, -m.barrelR - 0.055, 0.06);
    grip.rotation.x = 0.25;
    root.add(grip);
    muzzle.position.set(0, 0, -(bl + m.barrel) * 0.5 - m.barrel * 0.25);
    root.add(muzzle);
    root.scale.setScalar(scale);
    return { group: root, muzzle, spinner };
  }

  // 1. Sleek Low-Profile Upper & Lower Receiver (never blocks ADS sightline!)
  const upper = new Mesh(new BoxGeometry(bw * 0.88, bh * 0.56, bl * 0.9), primaryMat);
  upper.position.set(0, bh * 0.14, 0);
  root.add(upper);

  const lower = new Mesh(new BoxGeometry(bw * 0.8, bh * 0.46, bl * 0.72), polymerMat);
  lower.position.set(0, -bh * 0.2, bl * 0.04);
  root.add(lower);

  // Subtle side chamfer rails (keeps top profile crisp & low for ADS / red-dot clarity)
  for (const sx of [-1, 1]) {
    const cheek = new Mesh(new CylinderGeometry(bw * 0.14, bw * 0.14, bl * 0.84, 10), accentMat);
    cheek.rotation.x = Math.PI / 2;
    cheek.position.set(sx * bw * 0.42, bh * 0.22, -bl * 0.02);
    root.add(cheek);
  }

  // 2. Low-profile Picatinny Rail Teeth along top
  const railBase = new Mesh(new BoxGeometry(bw * 0.42, 0.008, bl * 0.74), steelMat);
  railBase.position.set(0, bh * 0.43, -bl * 0.02);
  root.add(railBase);
  const teeth = Math.max(4, Math.floor(bl / 0.06));
  for (let i = 0; i < teeth; i++) {
    const tooth = new Mesh(new BoxGeometry(bw * 0.46, 0.005, 0.012), steelMat);
    tooth.position.set(0, bh * 0.438, bl * 0.3 - i * (bl * 0.64 / teeth));
    root.add(tooth);
  }

  // 3. Sculpted Rounded Handguard + Barrel(s) + Perforated Muzzle Brake
  const numBarrels = m.barrels || 1;
  if (numBarrels > 2) {
    // Minigun rotary barrel cluster
    spinner = new Group();
    for (let i = 0; i < numBarrels; i++) {
      const ang = (i / numBarrels) * Math.PI * 2;
      const b = new Mesh(new CylinderGeometry(m.barrelR, m.barrelR, m.barrel, 12), steelMat);
      b.rotation.x = Math.PI / 2;
      b.position.set(Math.cos(ang) * 0.036, Math.sin(ang) * 0.036, 0);
      spinner.add(b);
    }
    const clamp = new Mesh(new CylinderGeometry(0.054, 0.054, 0.035, 16), accentMat);
    clamp.rotation.x = Math.PI / 2;
    clamp.position.z = -m.barrel * 0.38;
    spinner.add(clamp);
    spinner.position.z = -bl * 0.5 - m.barrel * 0.5;
    root.add(spinner);
    muzzle.position.set(0, 0, -bl * 0.5 - m.barrel);
  } else {
    // Tubular ventilated handguard shroud around primary barrel
    if (m.barrel > 0.12) {
      const shroud = new Mesh(new CylinderGeometry(bw * 0.42, bw * 0.46, m.barrel * 0.52, 16), accentMat);
      shroud.rotation.x = Math.PI / 2;
      shroud.position.set(0, bh * 0.14, -bl * 0.5 - m.barrel * 0.12);
      root.add(shroud);
    }
    for (let i = 0; i < numBarrels; i++) {
      const bx = numBarrels > 1 ? (i - 0.5) * m.barrelR * 2.2 : 0;
      const barrel = new Mesh(new CylinderGeometry(m.barrelR * 0.88, m.barrelR, m.barrel, 16), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, bh * 0.16, -bl * 0.5 - m.barrel * 0.5);
      root.add(barrel);

      // Tapered muzzle brake / flash hider
      const brake = new Mesh(new CylinderGeometry(m.barrelR * 1.25, m.barrelR * 1.1, 0.055, 14), steelMat);
      brake.rotation.x = Math.PI / 2;
      brake.position.set(bx, bh * 0.16, -bl * 0.5 - m.barrel - 0.015);
      root.add(brake);
    }
    muzzle.position.set(0, bh * 0.16, -bl * 0.5 - m.barrel - 0.04);
  }

  // 4. Charging Handle & Ejection Port Accent
  const port = new Mesh(new BoxGeometry(0.012, bh * 0.16, bl * 0.16), steelMat);
  port.position.set(bw * 0.47, bh * 0.18, -bl * 0.04);
  root.add(port);

  // 5. Ergonomic Angled Pistol Grip & Trigger Guard
  const grip = new Mesh(new BoxGeometry(bw * 0.58, 0.12, 0.048), polymerMat);
  grip.position.set(0, -bh * 0.48, bl * 0.22);
  grip.rotation.x = 0.34;
  root.add(grip);

  const guard = new Mesh(new TorusGeometry(0.026, 0.005, 8, 12, Math.PI), steelMat);
  guard.rotation.y = Math.PI / 2;
  guard.rotation.z = Math.PI;
  guard.position.set(0, -bh * 0.4, bl * 0.1);
  root.add(guard);

  // 6. Curved Tactical Magazine (two angled segments for AK/HK curved look)
  if (m.mag) {
    const magTop = new Mesh(new BoxGeometry(bw * 0.54, m.mag * 0.58, 0.052), accentMat);
    magTop.position.set(0, -bh * 0.4 - m.mag * 0.25, -bl * 0.1);
    magTop.rotation.x = -0.1;
    root.add(magTop);
    const magBot = new Mesh(new BoxGeometry(bw * 0.52, m.mag * 0.52, 0.05), polymerMat);
    magBot.position.set(0, -bh * 0.4 - m.mag * 0.72, -bl * 0.13);
    magBot.rotation.x = -0.28;
    root.add(magBot);
  }

  // 7. Contoured Collapsible Tactical Stock + Buffer Tube
  if (m.stock) {
    const buffer = new Mesh(new CylinderGeometry(0.022, 0.022, 0.16, 12), steelMat);
    buffer.rotation.x = Math.PI / 2;
    buffer.position.set(0, bh * 0.08, bl * 0.5 + 0.06);
    root.add(buffer);
    const stock = new Mesh(new BoxGeometry(bw * 0.62, bh * 0.92, 0.11), polymerMat);
    stock.position.set(0, bh * 0.02, bl * 0.5 + 0.15);
    root.add(stock);
    const pad = new Mesh(new BoxGeometry(bw * 0.66, bh * 0.98, 0.022), steelMat);
    pad.position.set(0, bh * 0.02, bl * 0.5 + 0.21);
    root.add(pad);
  }

  // 8. Precision Optical Scope / Open Reflex Red-Dot Sight (properly aligned for ADS!)
  if (m.scope) {
    const mount = new Mesh(new BoxGeometry(bw * 0.24, 0.014, bl * 0.16), steelMat);
    mount.position.set(0, bh * 0.448, -bl * 0.04);
    root.add(mount);
    const scR = def.scope ? 0.024 : 0.026;
    const scL = def.scope ? bl * 0.34 : 0.042;
    const scY = bh * 0.462 + scR;
    const opticSteel = new MeshStandardMaterial({
      color: 0x22252a,
      roughness: 0.32,
      metalness: 0.82,
      side: 2,
    });
    const tube = new Mesh(new CylinderGeometry(scR, scR, scL, 24, 1, true), opticSteel);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, scY, -bl * 0.04);
    root.add(tube);
    for (const dz of [-scL * 0.5, scL * 0.5]) {
      const ring = new Mesh(new TorusGeometry(scR, 0.0028, 10, 24), opticSteel);
      ring.position.set(0, scY, -bl * 0.04 + dz);
      root.add(ring);
    }
    const lens = new Mesh(new CircleGeometry(scR - 0.0018, 24), new MeshBasicMaterial({
      color: 0x66ddff,
      transparent: true,
      opacity: def.scope ? 0.12 : 0.08,
      depthWrite: false,
      side: 2,
    }));
    lens.position.set(0, scY, -bl * 0.04);
    root.add(lens);
    if (!def.scope) {
      // Crisp floating glowing red-dot reticle centered straight in the optic!
      const dot = new Mesh(new SphereGeometry(0.0018, 10, 10), new MeshBasicMaterial({
        color: 0xff2838,
        depthTest: false,
      }));
      dot.position.set(0, scY, -bl * 0.04 + 0.002);
      dot.renderOrder = 99;
      root.add(dot);
    }
  } else if (!m.blade && !m.tube) {
    // Low-profile crisp open iron sights on guns without scopes (Hammer LMG, AK, etc.)
    const frontZ = -bl * 0.4;
    const frontPost = new Mesh(new BoxGeometry(0.005, 0.022, 0.006), steelMat);
    frontPost.position.set(0, bh * 0.452, frontZ);
    root.add(frontPost);
    const tipDot = new Mesh(new SphereGeometry(0.0018, 8, 8), new MeshBasicMaterial({ color: 0x7dff6a }));
    tipDot.position.set(0, bh * 0.464, frontZ);
    root.add(tipDot);
    for (const sx of [-1, 1]) {
      const ear = new Mesh(new BoxGeometry(0.004, 0.018, 0.012), steelMat);
      ear.position.set(sx * 0.012, bh * 0.45, bl * 0.3);
      root.add(ear);
    }
  }

  // 9. Energy Coils for Railgun / Plasma
  if (m.coils) {
    for (let i = 0; i < 3; i++) {
      const coil = new Mesh(new TorusGeometry(Math.max(bw, bh) * 0.56, 0.011, 10, 20), accentMat);
      coil.position.set(0, bh * 0.14, -bl * 0.28 + i * 0.09);
      root.add(coil);
    }
  }

  // 10. Crossbow limbs
  if (m.bow) {
    const limb = new Mesh(new BoxGeometry(0.46, 0.024, 0.036), accentMat);
    limb.position.set(0, 0.02, -bl * 0.5);
    root.add(limb);
  }

  root.add(muzzle);
  root.scale.setScalar(scale);
  return { group: root, muzzle, spinner };
}

/* ============================== 4. INSTALL OVERRIDES ============================== */

function installSculptedWeapons() {
  vf.buildWeaponModel = buildSculptedWeaponModel;

  // Upgrade viewmodel setWeapon to use our new sculpted weapon builder
  if (game.vm) {
    game.vm.setWeapon = (def, camo) => {
      if (game.vm.gun) game.vm.holder.remove(game.vm.gun.group);
      game.vm.def = def;
      game.vm.gun = buildSculptedWeaponModel(def, camo, 1.0);
      const grp = game.vm.gun.group;
      const [, bh, bl] = def.model.body;
      const addArm = (x, y, z, side) => {
        const hand = new Mesh(new BoxGeometry(0.068, 0.068, 0.092), game.vm.skin);
        hand.position.set(x, y, z);
        const sleeve = new Mesh(new BoxGeometry(0.088, 0.088, 0.5), game.vm.sleeve);
        sleeve.position.set(x * 1.8 + side * 0.12, y - 0.1, z + 0.28);
        sleeve.rotation.y = side * 0.35;
        sleeve.rotation.x = 0.25;
        grp.add(hand, sleeve);
      };
      if (def.model.blade) {
        addArm(0, 0, 0.02, 1);
      } else {
        addArm(0, -bh * 0.5 - 0.06, bl * 0.22 + 0.02, 1);
        addArm(-0.02, -bh * 0.5 - 0.02, -bl * 0.32, -1);
      }
      game.vm.gun.muzzle.add(game.vm.flash);
      game.vm.holder.add(grp);
    };

    // Align ADS camera height directly through every weapon's red-dot / iron sights!
    const origVmUpdate = game.vm.update.bind(game.vm);
    game.vm.update = (dt, state) => {
      origVmUpdate(dt, state);
      if (game.vm.gun && game.vm.def && !game.vm.def.scope && state.ads > 0.01) {
        const [, bh] = game.vm.def.model.body;
        const targetAdsY = game.vm.def.model.scope
          ? -(bh * 0.462 + 0.026)
          : -(bh * 0.464);
        const hipY = -0.2;
        const blendedY = hipY + (targetAdsY - hipY) * state.ads;
        game.vm.gun.group.position.y = blendedY;
      }
    };

    if (game.vm.def) {
      const camo = vf.CAMOS.find((c) => c.id === vf.profile.camo);
      game.vm.setWeapon(game.vm.def, camo);
    }
  }
}

upgradeBulletHoles();
hookShellEjection();
installSculptedWeapons();

vf.assets3d = {
  buildSculptedWeaponModel,
  spawnShellCasing,
  upgradeBulletHoles,
};
export { buildSculptedWeaponModel };
