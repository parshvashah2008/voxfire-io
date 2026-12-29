/**
 * VOXFIRE.io — Enhanced FPS Movement & Ballistics Physics (physics.js)
 *
 * Upgrades movement feel to modern arena FPS standards without breaking multiplayer sync:
 *  1. Coyote Time (0.12s grace window to jump after leaving a ledge)
 *  2. Jump Buffering (0.13s early Space press executes on touchdown)
 *  3. Source-style Air Strafing & Momentum Preservation (fluid bunny-hop & mid-air control)
 *  4. Tactile Landing Compression & Fall-Velocity Camera Impact Shake
 *  5. Smooth Slide Kick & Edge-Boost Momentum
 *  6. Player-to-Player Soft Separation (reduces ghost clipping in tight corridors)
 */

const vf = window.__VOXFIRE__;
if (!vf) {
  throw new Error('VOXFIRE engine must load before physics.js');
}

const { game } = vf;

const COYOTE_TIME = 0.12;
const JUMP_BUFFER = 0.13;
const JUMP_IMPULSE = 9.2;
const GRAVITY = 24.0;
const BASE_SPEED = 6.2;
const AIR_ACCEL = 18.0;
const AIR_CAP = 3.2;
const PLAYER_RADIUS = 0.32;
const STAND_HEIGHT = 1.8;
const CROUCH_HEIGHT = 1.25;

function initPhysState(ch) {
  if (!ch.__phys) {
    ch.__phys = {
      coyote: 0,
      jumpBuf: 0,
      wasJumpHeld: false,
      wasGround: true,
      prevVelY: 0,
      landDip: 0,
    };
  }
  return ch.__phys;
}

/**
 * Upgraded character movement integrator (safe for solo, host, and client-predicted player).
 */
function enhancedMove(ch, dt) {
  const map = game.map;
  const inp = ch.input;
  const def = ch.weapon.def;
  const mut = game.cfg.mutators || {};
  const ps = initPhysState(ch);

  // Smooth crouch / slide posture height interpolation
  ch.crouch = Boolean(inp.crouch || ch.slide > 0);
  const targetH = ch.crouch ? CROUCH_HEIGHT : STAND_HEIGHT;
  ch.height += (targetH - ch.height) * (1 - Math.exp(-15 * dt));

  // Target horizontal speed with weapon & status modifiers
  let maxSpd = BASE_SPEED * (def.speed || 1);
  if (inp.sprint) maxSpd *= 1.4;
  if (ch.crouch) maxSpd *= 0.56;
  if (inp.ads) maxSpd *= 0.74;
  if (def.spinup && ch.spin > 0) maxSpd *= 0.8;
  if (mut.turbo) maxSpd *= 1.35;
  if (ch.isPlayer && game.overdriveT > 0) maxSpd *= 1.26;

  // Coyote time & Jump buffer updates
  if (ch.onGround) {
    ps.coyote = COYOTE_TIME;
  } else {
    ps.coyote = Math.max(0, ps.coyote - dt);
  }
  const jumpPressed = Boolean(inp.jump) && !ps.wasJumpHeld;
  ps.wasJumpHeld = Boolean(inp.jump);
  if (jumpPressed) {
    ps.jumpBuf = JUMP_BUFFER;
  } else if (inp.jump && ch.onGround) {
    ps.jumpBuf = JUMP_BUFFER;
  } else {
    ps.jumpBuf = Math.max(0, ps.jumpBuf - dt);
  }

  // Ground movement / Slide / Source-style Air Strafing
  if (ch.slide > 0) {
    ch.slide -= dt;
    const damp = Math.exp(-1.35 * dt); // longer, smoother tactical slide
    ch.vel.x *= damp;
    ch.vel.z *= damp;
    // Allow subtle steering while sliding
    ch.vel.x += inp.wish.x * 2.2 * dt;
    ch.vel.z += inp.wish.z * 2.2 * dt;
    if (ch.horizSpeed() < 2.8 || !ch.onGround) {
      ch.slide = Math.min(ch.slide, 0.06);
    }
  } else if (ch.onGround) {
    const accel = 14.5;
    const blend = 1 - Math.exp(-accel * dt);
    ch.vel.x += (inp.wish.x * maxSpd - ch.vel.x) * blend;
    ch.vel.z += (inp.wish.z * maxSpd - ch.vel.z) * blend;
  } else {
    // Source/Quake style air acceleration (preserves jump-pad & slide momentum!)
    const wishX = inp.wish.x;
    const wishZ = inp.wish.z;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0.01) {
      const nx = wishX / wishLen;
      const nz = wishZ / wishLen;
      const curProj = ch.vel.x * nx + ch.vel.z * nz;
      const addSpeed = Math.min(AIR_CAP, maxSpd) - curProj;
      if (addSpeed > 0) {
        const accelSpeed = Math.min(addSpeed, AIR_ACCEL * maxSpd * 0.25 * dt);
        ch.vel.x += nx * accelSpeed;
        ch.vel.z += nz * accelSpeed;
      }
    }
    // Minimal air drag so hops feel responsive
    const airDrag = Math.exp(-0.22 * dt);
    ch.vel.x *= airDrag;
    ch.vel.z *= airDrag;
  }

  // Execute buffered jump with coyote-time forgiveness
  if (ps.jumpBuf > 0 && ps.coyote > 0) {
    ch.vel.y = JUMP_IMPULSE * (mut.lowGravity ? 0.85 : 1);
    ch.onGround = false;
    ps.coyote = 0;
    ps.jumpBuf = 0;
    // Slight bunny-hop forward momentum boost when jumping out of a slide
    if (ch.slide > 0) {
      ch.vel.x *= 1.12;
      ch.vel.z *= 1.12;
      ch.slide = 0;
    }
  }

  // Gravity
  const gravScale = mut.lowGravity ? 0.4 : 1.0;
  ps.prevVelY = ch.vel.y;
  ch.vel.y -= GRAVITY * gravScale * dt;
  // Terminal velocity clamp
  if (ch.vel.y < -36) ch.vel.y = -36;

  // Sub-stepped swept collision resolution (prevents tunneling at high speed)
  const maxComp = Math.max(Math.abs(ch.vel.x), Math.abs(ch.vel.y), Math.abs(ch.vel.z));
  const steps = Math.max(1, Math.ceil((maxComp * dt) / 0.35));
  const subDt = dt / steps;
  ch.blocked = false;
  const wasOnGround = ch.onGround;

  for (let s = 0; s < steps; s++) {
    const nx = ch.pos.x + ch.vel.x * subDt;
    if (map.collides(nx, ch.pos.y, ch.pos.z, PLAYER_RADIUS)) {
      ch.vel.x = 0;
      ch.blocked = true;
    } else {
      ch.pos.x = nx;
    }

    const nz = ch.pos.z + ch.vel.z * subDt;
    if (map.collides(ch.pos.x, ch.pos.y, nz, PLAYER_RADIUS)) {
      ch.vel.z = 0;
      ch.blocked = true;
    } else {
      ch.pos.z = nz;
    }

    const ny = ch.pos.y + ch.vel.y * subDt;
    const groundY = map.groundUnder(ch.pos.x, ch.pos.z, PLAYER_RADIUS);
    if (ny <= groundY) {
      ch.pos.y = groundY;
      if (ch.vel.y < 0) ch.vel.y = 0;
      ch.onGround = true;
    } else {
      ch.pos.y = ny;
      ch.onGround = false;
    }
  }

  // Soft player-to-player collision separation (prevents ghost clipping in narrow hallways)
  if (ch.alive && game.chars && game.chars.length > 1) {
    const minDist = PLAYER_RADIUS * 1.9;
    for (const other of game.chars) {
      if (other === ch || !other.alive) continue;
      if (Math.abs(other.pos.y - ch.pos.y) > 1.4) continue;
      const dx = ch.pos.x - other.pos.x;
      const dz = ch.pos.z - other.pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > 1e-4 && dSq < minDist * minDist) {
        const d = Math.sqrt(dSq);
        const push = (minDist - d) * 0.35;
        const px = (dx / d) * push;
        const pz = (dz / d) * push;
        if (!map.collides(ch.pos.x + px, ch.pos.y, ch.pos.z, PLAYER_RADIUS)) ch.pos.x += px;
        if (!map.collides(ch.pos.x, ch.pos.y, ch.pos.z + pz, PLAYER_RADIUS)) ch.pos.z += pz;
      }
    }
  }

  // Jump pads with energetic burst
  if (ch.onGround && map.isPad(ch.pos.x, ch.pos.z)) {
    ch.vel.y = 17.6;
    ch.onGround = false;
    ps.coyote = 0;
    if (ch.isPlayer && vf.sound) vf.sound.jumpPad();
    if (game.effects) {
      game.effects.burst(
        ch.pos.clone().add(new vf.THREE.Vector3(0, 0.2, 0)),
        map.theme.accent,
        16,
        4.5,
        2,
        0.55,
      );
    }
  }

  // Tactile landing compression & impact shake
  if (ch.isPlayer && !wasOnGround && ch.onGround) {
    const impact = Math.abs(ps.prevVelY);
    if (impact > 4.5) {
      ps.landDip = Math.min(0.28, (impact - 4.0) * 0.018);
      if (game.effects) {
        game.effects.shake = Math.max(game.effects.shake, Math.min(0.26, (impact - 5.0) * 0.015));
      }
    }
    if (vf.sound) vf.sound.step(Math.min(0.45, 0.16 + impact * 0.012));
  }

  // Apply & decay landing camera dip smoothly
  if (ch.isPlayer && ps.landDip > 0.001) {
    game.eyeH = Math.max(0.6, game.eyeH - ps.landDip);
    ps.landDip *= Math.exp(-12 * dt);
  }

  // Footstep rhythm scaled to speed
  if (ch.onGround && ch.horizSpeed() > 2.5 && !ch.crouch) {
    if (ch.isPlayer) {
      game.stepT -= dt * (ch.horizSpeed() / 5);
      if (game.stepT <= 0) {
        game.stepT = inp.sprint ? 0.34 : 0.42;
        if (vf.sound) vf.sound.step(inp.sprint ? 0.16 : 0.11);
      }
    } else if (Math.random() < dt * 2.2 && vf.sound) {
      const [vol, pan] = game.spatial(ch.pos);
      vf.sound.step(vol * 0.35, pan);
    }
  }

  // Out-of-bounds void kill
  if (ch.pos.y < -10) {
    game.damage(ch, ch, 999, { head: false, weapon: 'fall', explosive: true });
  }
}

// Install cleanly over game.move (works identically for solo, host, and client-side prediction)
game.move = enhancedMove;
vf.physics = { enhancedMove };
export { enhancedMove };
