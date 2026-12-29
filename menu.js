import './index-cmkigcey.js';
import './graphics.js';
import './assets3d.js';
import './physics.js';
import { net, getInviteUrl } from './net.js';
import { createTouchController } from './touch.js';

const vf = window.__VOXFIRE__;
if (!vf) {
  throw new Error('VOXFIRE engine failed to initialize.');
}

const {
  game,
  profile,
  saveProfile,
  cfg,
  MAPS,
  WEAPONS,
  CAMOS,
  DIFFICULTIES,
  buildWeaponModel,
  sound,
  THREE,
} = vf;

const MODES = [
  { id: 'ffa', name: 'Free For All', desc: 'Every player for themselves. First to score limit wins.' },
  { id: 'tdm', name: 'Team Deathmatch', desc: 'Blue vs Red squad combat. Coordinate and control the arena.' },
  { id: 'tva', name: '4v4 T vs AT', desc: 'Terrorists vs Anti-Terrorists 4v4 tactical squad battle.' },
  { id: 'gungame', name: 'Gun Game', desc: '22-weapon progression ladder. Knife kills demote enemies.' },
];

const MUTATORS = [
  { key: 'lowGravity', label: 'Low Gravity' },
  { key: 'headshotsOnly', label: 'Headshots Only' },
  { key: 'instagib', label: 'Instagib (Railgun 1-Hit)' },
  { key: 'turbo', label: 'Turbo Speed' },
];

const CROSSHAIR_COLORS = ['#7dff6a', '#00e5ff', '#ff4d6d', '#ffd400', '#ffffff', '#ff7a00'];

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function xpForLevel(level) {
  return Math.floor(250 * (level - 1) * level);
}

function getLevelInfo(xp) {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) {
    level++;
  }
  const start = xpForLevel(level);
  const next = xpForLevel(level + 1);
  const pct = Math.min(100, Math.max(0, ((xp - start) / (next - start)) * 100));
  return { level, pct, start, next };
}

function uiClick() {
  sound.ensure();
  sound.ui();
}

/* ============================== PLAYER CHIP ============================== */

function renderPlayerChip() {
  const { level, pct } = getLevelInfo(profile.xp);
  $('chip-level').textContent = String(level);
  $('chip-name').textContent = profile.name;
  $('chip-xp').style.width = `${pct.toFixed(1)}%`;
}

function applyPlayerName(raw, syncProfileInput = true) {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  if (!clean) return false;
  profile.name = clean;
  if (game.player) game.player.name = clean;
  if (syncProfileInput) {
    const ni = $('name-input');
    if (ni) ni.value = clean;
  }
  renderPlayerChip();
  saveProfile();
  net.sendClientProfile();
  return true;
}

/* ============================== TABS ============================== */

let activeTab = 'play';

function switchTab(tabId) {
  activeTab = tabId;
  document.querySelectorAll('.tabs .tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  document.querySelectorAll('.panels .panel').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.panel === tabId);
  });
  if (tabId === 'loadout') {
    resizePreview();
    renderWeaponPreview();
  } else if (tabId === 'profile') {
    renderCareer();
  }
}

document.querySelectorAll('.tabs .tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiClick();
    switchTab(btn.dataset.tab);
  });
});

/* ============================== PLAY PANEL ============================== */

function renderModes() {
  const host = $('modes');
  host.innerHTML = MODES.map((m) => `
    <button type="button" class="card ${cfg.mode === m.id ? 'active' : ''}" data-mode="${m.id}">
      <strong>${esc(m.name)}</strong>
      <span>${esc(m.desc)}</span>
    </button>
  `).join('');

  host.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (net.role === 'client') return;
      uiClick();
      cfg.mode = btn.dataset.mode;
      if (cfg.mode === 'tva' && cfg.bots === 0) {
        cfg.bots = 7;
        botsInput.value = '7';
        botsVal.textContent = '7';
      }
      renderModes();
      renderTeamSelector();
      if (net.role === 'host') net.broadcastLobby();
    });
  });
}

cfg.team = cfg.team !== undefined ? Number(cfg.team) : 0;

function renderTeamSelector() {
  const row = $('menu-team-row');
  if (!row) return;
  const isTeam = cfg.mode === 'tva' || cfg.mode === 'tdm';
  row.classList.toggle('hidden', !isTeam);
  if (!isTeam) return;

  const seg = $('menu-team-seg');
  if (!seg) return;
  const atBtn = seg.querySelector('.team-btn-at');
  const tBtn = seg.querySelector('.team-btn-t');

  if (atBtn && tBtn) {
    if (cfg.mode === 'tdm') {
      atBtn.innerHTML = '🛡️ Anti-Terrorists (Blue)';
      tBtn.innerHTML = '⚔️ Terrorists (Red)';
    } else {
      atBtn.innerHTML = '🛡️ Anti-Terrorists';
      tBtn.innerHTML = '⚔️ Terrorists';
    }
    atBtn.classList.toggle('active', cfg.team === 0);
    tBtn.classList.toggle('active', cfg.team === 1);
  }
}

const menuTeamSeg = $('menu-team-seg');
if (menuTeamSeg) {
  menuTeamSeg.querySelectorAll('button[data-team]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiClick();
      cfg.team = Number(btn.dataset.team);
      if (net.role === 'host') {
        net.hostTeam = cfg.team;
        net.broadcastLobby();
      }
      renderTeamSelector();
    });
  });
}

function hexCss(num) {
  return '#' + num.toString(16).padStart(6, '0');
}

function renderMaps() {
  const host = $('maps');
  host.innerHTML = MAPS.map((m) => `
    <button type="button" class="card ${cfg.mapId === m.id ? 'active' : ''}" data-map="${m.id}">
      <div class="map-swatch" style="background: linear-gradient(90deg, ${hexCss(m.sky)}, ${hexCss(m.walls[0])}, ${hexCss(m.accent)})"></div>
      <strong>${esc(m.name)}</strong>
      <span>${esc(m.desc)}</span>
    </button>
  `).join('');

  host.querySelectorAll('[data-map]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (net.role === 'client') return;
      uiClick();
      cfg.mapId = btn.dataset.map;
      renderMaps();
      game.loadMap(cfg.mapId);
      if (net.role === 'host') net.broadcastLobby();
    });
  });
}

function renderDiff() {
  const host = $('opt-diff');
  host.innerHTML = Object.entries(DIFFICULTIES).map(([key, d]) => `
    <button type="button" class="${cfg.difficulty === key ? 'active' : ''}" data-diff="${key}">
      ${esc(d.label)}
    </button>
  `).join('');

  host.querySelectorAll('[data-diff]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (net.role === 'client') return;
      uiClick();
      cfg.difficulty = btn.dataset.diff;
      renderDiff();
      if (net.role === 'host') net.broadcastLobby();
    });
  });
}

function renderMutators() {
  const host = $('mutators');
  host.innerHTML = MUTATORS.map((m) => `
    <button type="button" class="mutator-btn ${cfg.mutators[m.key] ? 'active' : ''}" data-mut="${m.key}">
      ${esc(m.label)}
    </button>
  `).join('');

  host.querySelectorAll('[data-mut]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (net.role === 'client') return;
      uiClick();
      const k = btn.dataset.mut;
      cfg.mutators[k] = !cfg.mutators[k];
      renderMutators();
      if (net.role === 'host') net.broadcastLobby();
    });
  });
}

function weaponById(id) {
  return WEAPONS.find((w) => w.id === id) || WEAPONS[0];
}

function renderLoadoutMini() {
  const p = weaponById(profile.loadout.primary);
  const s = weaponById(profile.loadout.secondary);
  const m = weaponById(profile.loadout.melee);
  const c = CAMOS.find((x) => x.id === profile.camo) || CAMOS[0];
  const host = $('loadout-mini');
  host.innerHTML = `
    <div class="lm-pill"><b>1</b>${esc(p.name)}</div>
    <div class="lm-pill"><b>2</b>${esc(s.name)}</div>
    <div class="lm-pill"><b>3</b>${esc(m.name)}</div>
    <div class="lm-pill"><b>Camo</b>${esc(c.name)}</div>
  `;
}

$('loadout-mini').addEventListener('click', () => {
  uiClick();
  switchTab('loadout');
});

const botsInput = $('opt-bots');
const botsVal = $('bots-val');
botsInput.value = String(cfg.bots);
botsVal.textContent = String(cfg.bots);
botsInput.addEventListener('input', () => {
  if (net.role === 'client') return;
  cfg.bots = Number(botsInput.value);
  botsVal.textContent = String(cfg.bots);
  if (net.role === 'host') net.broadcastLobby();
});

const scoreSel = $('opt-score');
scoreSel.value = String(cfg.scoreLimit);
scoreSel.addEventListener('change', () => {
  if (net.role === 'client') return;
  uiClick();
  cfg.scoreLimit = Number(scoreSel.value);
  if (net.role === 'host') net.broadcastLobby();
});

const timeSel = $('opt-time');
timeSel.value = String(cfg.timeLimit);
timeSel.addEventListener('change', () => {
  if (net.role === 'client') return;
  uiClick();
  cfg.timeLimit = Number(timeSel.value);
  if (net.role === 'host') net.broadcastLobby();
});

/* ============================== LOADOUT & 3D PREVIEW ============================== */

let activeSlot = 'primary';
let previewState = null;

function ensurePreview() {
  if (previewState) return previewState;
  const canvas = $('preview');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = 4; // ACES Filmic
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, canvas.clientWidth / Math.max(1, canvas.clientHeight), 0.05, 20);
  camera.position.set(0, 0.12, 1.35);

  const hemi = new THREE.HemisphereLight(0xdcebff, 0x222a38, 2.0);
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.0);
  sun.position.set(1.5, 2.2, 2);
  const rim = new THREE.DirectionalLight(0x4cd4ff, 1.1);
  rim.position.set(-2, 0.6, -1.5);
  const fill = new THREE.DirectionalLight(0xff8c42, 0.55);
  fill.position.set(-1.2, -0.5, 1.5);
  scene.add(hemi, sun, rim, fill);

  previewState = { canvas, renderer, scene, camera, modelGroup: null, angle: 0.45 };

  const animate = () => {
    requestAnimationFrame(animate);
    if (activeTab !== 'loadout' || game.state !== 'menu') return;
    if (previewState.modelGroup) {
      previewState.angle += 0.012;
      previewState.modelGroup.rotation.y = previewState.angle;
      previewState.modelGroup.rotation.x = Math.sin(previewState.angle * 0.7) * 0.08;
    }
    renderer.render(scene, camera);
  };
  requestAnimationFrame(animate);
  return previewState;
}

function resizePreview() {
  const st = ensurePreview();
  const w = Math.max(260, st.canvas.clientWidth);
  const h = Math.max(140, st.canvas.clientHeight);
  st.renderer.setSize(w, h, false);
  st.camera.aspect = w / h;
  st.camera.updateProjectionMatrix();
}

function renderWeaponPreview() {
  const st = ensurePreview();
  resizePreview();
  if (st.modelGroup) {
    st.scene.remove(st.modelGroup);
    st.modelGroup.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m.dispose());
      }
    });
  }
  const w = weaponById(profile.loadout[activeSlot]);
  const camo = CAMOS.find((c) => c.id === profile.camo);
  const built = vf.buildWeaponModel(w, camo, 1.55);
  if (vf.graphics && vf.graphics.metalMaps) {
    const { normalMap, roughnessMap } = vf.graphics.metalMaps;
    built.group.traverse((obj) => {
      if (obj.isMesh && obj.material && obj.material.isMeshStandardMaterial) {
        obj.material.normalMap = normalMap;
        obj.material.normalScale = new THREE.Vector2(0.45, 0.45);
        obj.material.roughnessMap = roughnessMap;
        obj.material.metalness = Math.max(obj.material.metalness || 0, 0.55);
        obj.material.roughness = Math.min(obj.material.roughness || 0.7, 0.44);
        obj.material.needsUpdate = true;
      }
    });
  }
  built.group.rotation.y = st.angle;
  st.modelGroup = built.group;
  st.scene.add(built.group);
  st.renderer.render(st.scene, st.camera);
}

function statBar(label, valueText, pct) {
  const clamped = Math.max(4, Math.min(100, Math.round(pct)));
  return `
    <div class="stat-row">
      <div><span>${esc(label)}</span><b>${esc(valueText)}</b></div>
      <div class="stat-bar"><i style="width:${clamped}%"></i></div>
    </div>
  `;
}

function renderWeaponDetail() {
  const w = weaponById(profile.loadout[activeSlot]);
  $('wd-name').textContent = w.name;
  $('wd-tag').textContent = w.tag;
  $('wd-desc').textContent = w.desc;

  const dmgVal = w.projectile
    ? (w.projectile.directDamage + w.projectile.splashDamage)
    : (w.damage * w.pellets);
  const dmgLabel = w.projectile && w.projectile.splashDamage
    ? `${w.projectile.directDamage} + ${w.projectile.splashDamage} splash`
    : w.pellets > 1
      ? `${w.damage} × ${w.pellets}`
      : String(w.damage);

  const accuracyScore = w.kind === 'melee'
    ? 100
    : Math.max(8, 100 - (w.adsSpread * 1100));

  $('wd-stats').innerHTML = [
    statBar('Damage', dmgLabel, (dmgVal / 155) * 100),
    statBar('Fire Rate', `${w.rpm} RPM`, Math.min(100, (w.rpm / 1200) * 100)),
    statBar('Range', `${w.range} m`, Math.min(100, (w.range / 220) * 100)),
    statBar('Accuracy', w.kind === 'melee' ? 'Melee' : `${Math.round(accuracyScore)}%`, accuracyScore),
    statBar('Mobility', `${Math.round(w.speed * 100)}%`, ((w.speed - 0.6) / 0.6) * 100),
    statBar('Headshot', `${w.headMult}×`, (w.headMult / 2.2) * 100),
  ].join('');

  const meta = [];
  if (w.kind !== 'melee') {
    meta.push(`Mag: ${w.mag} / ${w.reserve}`);
    meta.push(`Reload: ${w.reload}s`);
  }
  meta.push(`Fire: ${w.trigger.toUpperCase()}`);
  if (w.pierce) meta.push('Piercing Beam');
  if (w.spinup) meta.push(`Spin-up: ${w.spinup}s`);
  if (w.scope && w.scopeZooms) {
    meta.push(`Scope: ${w.scopeZooms.map((z) => `${z}×`).join(' / ')}`);
  } else if (w.scope) {
    meta.push('Sniper Scope');
  }
  if (w.projectile) meta.push(`Projectile (${w.projectile.speed} m/s)`);

  $('wd-meta').innerHTML = meta.map((t) => `<span>${esc(t)}</span>`).join('');
  renderWeaponPreview();
}

function renderWeaponList() {
  const list = $('weapon-list');
  const weapons = WEAPONS.filter((w) => w.slot === activeSlot);
  const equippedId = profile.loadout[activeSlot];

  list.innerHTML = weapons.map((w) => `
    <button type="button" class="weapon-item ${w.id === equippedId ? 'active' : ''}" data-wid="${w.id}">
      <div>
        <div class="wi-name">${esc(w.name)}</div>
        <div class="wi-tag">${esc(w.tag)}</div>
      </div>
      ${w.id === equippedId ? '<span class="wi-eq">Equipped</span>' : ''}
    </button>
  `).join('');

  list.querySelectorAll('[data-wid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiClick();
      profile.loadout[activeSlot] = btn.dataset.wid;
      saveProfile();
      renderWeaponList();
      renderWeaponDetail();
      renderLoadoutMini();
      net.sendClientProfile();
    });
  });
}

function renderCamos() {
  const host = $('camos');
  host.innerHTML = CAMOS.map((c) => {
    const unlocked = profile.kills >= c.unlock;
    const dotColor = c.color !== undefined ? hexCss(c.color) : '#606c7d';
    const sub = unlocked
      ? (profile.camo === c.id ? 'Equipped' : 'Unlocked')
      : `${profile.kills}/${c.unlock} kills`;
    return `
      <button type="button" class="camo-btn ${profile.camo === c.id ? 'active' : ''} ${unlocked ? '' : 'locked'}" data-camo="${c.id}" ${unlocked ? '' : 'disabled'}>
        <span class="camo-dot" style="background:${dotColor}"></span>
        <div>
          <strong>${esc(c.name)}</strong>
          <small>${esc(sub)}</small>
        </div>
      </button>
    `;
  }).join('');

  host.querySelectorAll('[data-camo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = CAMOS.find((x) => x.id === btn.dataset.camo);
      if (!c || profile.kills < c.unlock) return;
      uiClick();
      profile.camo = c.id;
      saveProfile();
      renderCamos();
      renderWeaponPreview();
      renderLoadoutMini();
      net.sendClientProfile();
    });
  });
}

document.querySelectorAll('#slot-tabs button[data-slot]').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiClick();
    activeSlot = btn.dataset.slot;
    document.querySelectorAll('#slot-tabs button[data-slot]').forEach((b) => {
      b.classList.toggle('active', b.dataset.slot === activeSlot);
    });
    renderWeaponList();
    renderWeaponDetail();
  });
});

/* ============================== PROFILE PANEL ============================== */

const nameInput = $('name-input');
nameInput.value = profile.name;
nameInput.addEventListener('input', () => {
  applyPlayerName(nameInput.value, false);
});
nameInput.addEventListener('blur', () => {
  if (!nameInput.value.trim()) {
    nameInput.value = profile.name;
  }
});

function renderCareer() {
  const { level } = getLevelInfo(profile.xp);
  const kd = (profile.kills / Math.max(1, profile.deaths)).toFixed(2);
  const hsPct = profile.kills > 0 ? Math.round((profile.headshots / profile.kills) * 100) : 0;
  const winPct = profile.matches > 0 ? Math.round((profile.wins / profile.matches) * 100) : 0;

  const cards = [
    ['Level', String(level)],
    ['Total XP', profile.xp.toLocaleString()],
    ['Kills', String(profile.kills)],
    ['Deaths', String(profile.deaths)],
    ['K/D Ratio', kd],
    ['Headshots', `${profile.headshots} (${hsPct}%)`],
    ['Wins / Matches', `${profile.wins} / ${profile.matches} (${winPct}%)`],
    ['Best Streak', String(profile.bestStreak)],
  ];

  $('career').innerHTML = cards.map(([k, v]) => `
    <div class="career-card">
      <span>${esc(k)}</span>
      <b>${esc(v)}</b>
    </div>
  `).join('');
}

/* ============================== SETTINGS PANEL ============================== */

function bindRangeSetting(inputId, labelId, key, format = (v) => String(v)) {
  const input = $(inputId);
  const label = $(labelId);
  input.value = String(profile.settings[key]);
  label.textContent = format(profile.settings[key]);
  input.addEventListener('input', () => {
    const val = parseFloat(input.value);
    profile.settings[key] = val;
    label.textContent = format(val);
    saveProfile();
    game.applySettings();
  });
}

bindRangeSetting('s-sens', 'v-sens', 'sens', (v) => v.toFixed(2));
bindRangeSetting('s-ads', 'v-ads', 'adsSens', (v) => v.toFixed(2));
bindRangeSetting('s-fov', 'v-fov', 'fov', (v) => `${Math.round(v)}°`);
bindRangeSetting('s-vol', 'v-vol', 'volume', (v) => `${Math.round(v * 100)}%`);

function renderCrosshairSwatches() {
  const host = $('s-xhair');
  host.innerHTML = CROSSHAIR_COLORS.map((col) => `
    <button type="button" class="swatch ${profile.settings.crosshair === col ? 'active' : ''}"
      style="background:${col}" data-xh="${col}" aria-label="Crosshair color ${col}"></button>
  `).join('');

  host.querySelectorAll('[data-xh]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiClick();
      profile.settings.crosshair = btn.dataset.xh;
      saveProfile();
      game.applySettings();
      renderCrosshairSwatches();
    });
  });
}

function renderQualityButtons() {
  document.querySelectorAll('#s-quality button[data-v]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.v === profile.settings.quality);
  });
}

document.querySelectorAll('#s-quality button[data-v]').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiClick();
    profile.settings.quality = btn.dataset.v;
    saveProfile();
    game.applySettings();
    renderQualityButtons();
  });
});

const fpsCapSel = $('s-fpscap');
if (game.isMobileDevice && (!profile.settings.maxFps || profile.settings.maxFps === 500)) {
  profile.settings.maxFps = 120;
}
fpsCapSel.value = String(profile.settings.maxFps ?? 120);
fpsCapSel.addEventListener('change', () => {
  uiClick();
  profile.settings.maxFps = Number(fpsCapSel.value);
  saveProfile();
});

const touchCtrl = createTouchController(game, profile, saveProfile, sound);

const autoFireRow = $('s-autofire-row');
const autoFireCheck = $('s-autofire');
if (autoFireRow && autoFireCheck) {
  autoFireCheck.checked = profile.settings.autoFire !== false;
  autoFireCheck.addEventListener('change', () => {
    uiClick();
    profile.settings.autoFire = autoFireCheck.checked;
    saveProfile();
  });
}

function renderTouchButtons() {
  const mode = profile.settings.touchControls || 'auto';
  document.querySelectorAll('#s-touch button[data-v]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.v === mode);
  });
}

document.querySelectorAll('#s-touch button[data-v]').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiClick();
    profile.settings.touchControls = btn.dataset.v;
    saveProfile();
    renderTouchButtons();
    touchCtrl.syncTouchMode();
  });
});

const fpsCheck = $('s-fps');
fpsCheck.checked = Boolean(profile.settings.showFps);
fpsCheck.addEventListener('change', () => {
  profile.settings.showFps = fpsCheck.checked;
  saveProfile();
  game.applySettings();
});

const invertCheck = $('s-invert');
invertCheck.checked = Boolean(profile.settings.invertY);
invertCheck.addEventListener('change', () => {
  profile.settings.invertY = invertCheck.checked;
  saveProfile();
  game.applySettings();
});

const motionBlurCheck = $('s-motionblur');
if (motionBlurCheck) {
  motionBlurCheck.checked = profile.settings.motionBlur !== false;
  motionBlurCheck.addEventListener('change', () => {
    profile.settings.motionBlur = motionBlurCheck.checked;
    saveProfile();
  });
}

/* ============================== END OF MATCH ============================== */

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function renderEndBoard(rows, teams, mode = 'tdm') {
  const head = '<tr><th>#</th><th>Player</th><th>K</th><th>D</th><th>A</th><th>Score</th></tr>';
  const medalFor = (rank) => (
    rank === 1 ? '<span class="rank-medal gold">1</span>'
      : rank === 2 ? '<span class="rank-medal silver">2</span>'
        : rank === 3 ? '<span class="rank-medal bronze">3</span>'
          : `<span class="rank-num">${rank}</span>`
  );
  const makeRows = (list) => list.map((l, idx) => {
    const rank = idx + 1;
    const rankCls = rank <= 3 ? `podium podium-${rank}` : '';
    return `
    <tr class="${l.isPlayer ? 'me' : ''} ${rankCls}" style="--row-i:${idx}">
      <td>${medalFor(rank)}</td>
      <td>${esc(l.name)}${l.extra ? ` <small>${esc(l.extra)}</small>` : ''}</td>
      <td>${l.kills}</td>
      <td>${l.deaths}</td>
      <td>${l.assists}</td>
      <td class="score-col">${l.score}</td>
    </tr>`;
  }).join('');

  const host = $('end-board');
  if (teams) {
    const names = mode === 'tva' ? ['ANTI-TERRORISTS', 'TERRORISTS'] : ['BLUE', 'RED'];
    host.innerHTML = `<div class="sb-teams">${[0, 1].map((t) => `
      <table class="team${t}">
        <caption>${names[t]}</caption>
        ${head}${makeRows(rows.filter((r) => r.team === t))}
      </table>
    `).join('')}</div>`;
  } else {
    host.innerHTML = `<table>${head}${makeRows(rows)}</table>`;
  }
}

function animateEndCounters() {
  document.querySelectorAll('#end-stats b[data-target]').forEach((el) => {
    const target = Number(el.dataset.target) || 0;
    const start = performance.now();
    const dur = 520;
    const step = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(target * ease));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

game.onEnd = (res) => {
  const prevKills = profile.kills;
  profile.xp += res.xp;
  profile.kills += res.kills;
  profile.deaths += res.deaths;
  profile.headshots += res.headshots;
  profile.bestStreak = Math.max(profile.bestStreak, res.bestStreak);
  profile.matches++;
  if (res.won) profile.wins++;
  saveProfile();

  const endEl = $('end');
  const isDraw = /DRAW/i.test(res.title || '');
  endEl.classList.remove('victory', 'defeat', 'draw');
  endEl.classList.add(isDraw ? 'draw' : (res.won ? 'victory' : 'defeat'));

  const { level, pct } = getLevelInfo(profile.xp);
  $('end-title').textContent = res.title;
  $('end-place').textContent = res.teams
    ? (isDraw ? 'Match ended in a draw.' : (res.won ? 'Your squad claimed victory!' : 'Better luck next deployment.'))
    : `Finished ${ordinal(res.place)} of ${res.total}`;

  $('end-stats').innerHTML = [
    ['💀', 'Kills', res.kills],
    ['🎯', 'Deaths', res.deaths],
    ['🤝', 'Assists', res.assists],
    ['⌖', 'Headshots', res.headshots],
    ['🔥', 'Best Streak', res.bestStreak],
  ].map(([ico, k, v], i) => `<div class="end-stat" style="--stat-i:${i}"><em class="es-ico">${ico}</em><span>${esc(k)}</span><b data-target="${esc(v)}">0</b></div>`).join('');

  const lvlBadge = $('end-lvl-badge');
  if (lvlBadge) lvlBadge.textContent = String(level);
  $('end-level').textContent = `Level ${level}`;
  $('end-xpgain').textContent = `+${res.xp} XP`;
  const xpFill = $('end-xpbar');
  xpFill.style.width = '0%';
  setTimeout(() => { xpFill.style.width = `${pct.toFixed(1)}%`; }, 180);

  const newlyUnlocked = CAMOS.filter((c) => prevKills < c.unlock && profile.kills >= c.unlock);
  const nextLocked = CAMOS.find((c) => profile.kills < c.unlock);
  $('end-unlock').textContent = newlyUnlocked.length
    ? `Unlocked Camo: ${newlyUnlocked.map((c) => c.name).join(', ')}!`
    : nextLocked
      ? `Next Camo [${nextLocked.name}]: ${profile.kills} / ${nextLocked.unlock} kills`
      : 'All camos unlocked!';

  renderEndBoard(res.rows, res.teams, res.mode);
  renderPlayerChip();
  renderCareer();
  renderCamos();
  $('btn-again').style.display = net.role === 'client' ? 'none' : '';
  $('end-client-note').classList.toggle('hidden', net.role !== 'client');
  $('btn-menu').textContent = net.role === 'client' ? 'Back to Room' : 'Main Menu';
  endEl.classList.remove('hidden');
  animateEndCounters();
  if (res.won) sound.streak();
};

/* ============================== FRIENDS / ROOM LOBBY ============================== */

function flashCopyBtn(btn, label) {
  const prev = btn.textContent;
  btn.textContent = label;
  btn.disabled = true;
  setTimeout(() => {
    btn.textContent = prev;
    btn.disabled = false;
  }, 1500);
}

async function copyText(text, btn, label = 'Copied!') {
  try {
    await navigator.clipboard.writeText(text);
    flashCopyBtn(btn, label);
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand('copy');
    tmp.remove();
    flashCopyBtn(btn, label);
  }
}

$('btn-host').addEventListener('click', () => {
  uiClick();
  net.hostRoom('ffa');
});

$('btn-host-tdm').addEventListener('click', () => {
  uiClick();
  net.hostRoom('tdm');
});

$('btn-host-tva').addEventListener('click', () => {
  uiClick();
  net.hostRoom('tva');
});

$('btn-host-gg').addEventListener('click', () => {
  uiClick();
  net.hostRoom('gungame');
});

$('btn-quick-ffa')?.addEventListener('click', () => {
  uiClick();
  net.quickPlayGlobal('ffa');
});

$('btn-quick-tdm')?.addEventListener('click', () => {
  uiClick();
  net.quickPlayGlobal('tdm');
});

$('btn-quick-tva')?.addEventListener('click', () => {
  uiClick();
  net.quickPlayGlobal('tva');
});

$('btn-quick-gg')?.addEventListener('click', () => {
  uiClick();
  net.quickPlayGlobal('gungame');
});

function submitJoin() {
  const input = $('room-join-input');
  uiClick();
  net.joinRoom(input.value);
}

$('btn-join').addEventListener('click', submitJoin);
$('room-join-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    submitJoin();
  }
});

$('btn-copy-code').addEventListener('click', () => {
  if (!net.roomCode) return;
  uiClick();
  copyText(net.roomCode, $('btn-copy-code'));
});

$('btn-copy-link').addEventListener('click', () => {
  if (!net.roomCode) return;
  uiClick();
  copyText(getInviteUrl(net.roomCode), $('btn-copy-link'));
});

$('btn-pause-copy').addEventListener('click', () => {
  if (!net.roomCode) return;
  uiClick();
  copyText(getInviteUrl(net.roomCode), $('btn-pause-copy'));
});

$('btn-leave-room').addEventListener('click', () => {
  uiClick();
  net.leaveRoom();
});

const origQuit = $('btn-quit').onclick;
$('btn-quit').onclick = () => {
  if (net.role === 'client') {
    net.leaveRoom();
    return;
  }
  if (origQuit) origQuit();
};

let playFlow = null; // null | 'global' | 'friends' | 'bots'

function updatePlayLayout(st = net.getState()) {
  if (st.role !== 'solo') {
    playFlow = st.isGlobal ? 'global' : 'friends';
  }
  const choosing = playFlow === null;
  $('play-choice').classList.toggle('hidden', !choosing);
  $('play-flow-bar').classList.toggle('hidden', choosing);

  const isMulti = playFlow === 'global' || playFlow === 'friends';
  $('friends-box').classList.toggle('hidden', !isMulti);
  const inRoom = st.role !== 'solo';
  $('global-idle')?.classList.toggle('hidden', playFlow !== 'global' || inRoom);
  $('friends-idle')?.classList.toggle('hidden', playFlow !== 'friends' || inRoom);
  $('friends-hint').classList.toggle('hidden', !isMulti || inRoom);
  $('play-setup').classList.toggle('hidden', choosing || (isMulti && !inRoom));

  const isBots = playFlow === 'bots';
  $('s-bots-row')?.classList.toggle('hidden', !isBots);
  $('s-diff-row')?.classList.toggle('hidden', !isBots);

  const lbl = $('play-flow-label');
  if (playFlow === 'global') {
    lbl.textContent = '🌐 GLOBAL PLAYERS';
    lbl.className = 'play-flow-mode global';
    $('btn-switch-play').textContent = 'Switch to Private Room';
  } else if (playFlow === 'friends') {
    lbl.textContent = '🔒 PRIVATE ROOM';
    lbl.className = 'play-flow-mode friends';
    $('btn-switch-play').textContent = 'Switch to VS Bots';
  } else {
    lbl.textContent = '🤖 VS BOTS';
    lbl.className = 'play-flow-mode';
    $('btn-switch-play').textContent = 'Switch to Global Players';
  }
}

function setPlayFlow(next) {
  if (next !== 'friends' && next !== 'global' && net.role !== 'solo') {
    net.leaveRoom(true);
  }
  playFlow = next;
  if (next === 'bots') {
    botsInput.min = '1';
    if (cfg.bots === 0) {
      cfg.bots = 7;
      botsInput.value = '7';
      botsVal.textContent = '7';
    }
  } else {
    // For global and friends: NO BOTS!
    cfg.bots = 0;
    botsInput.min = '0';
    botsInput.value = '0';
    botsVal.textContent = '0';
  }
  updatePlayLayout(net.getState());
}

$('choose-global')?.addEventListener('click', () => {
  uiClick();
  setPlayFlow('global');
});

$('choose-bots').addEventListener('click', () => {
  uiClick();
  setPlayFlow('bots');
});

$('choose-friends').addEventListener('click', () => {
  uiClick();
  setPlayFlow('friends');
});

$('btn-back-choice').addEventListener('click', () => {
  uiClick();
  setPlayFlow(null);
});

$('btn-switch-play').addEventListener('click', () => {
  uiClick();
  if (playFlow === 'global') setPlayFlow('friends');
  else if (playFlow === 'friends') setPlayFlow('bots');
  else setPlayFlow('global');
});

function renderRoomState(st) {
  updatePlayLayout(st);
  const inRoom = st.role !== 'solo';
  $('global-idle')?.classList.toggle('hidden', inRoom || playFlow !== 'global');
  $('friends-idle')?.classList.toggle('hidden', inRoom || playFlow !== 'friends');
  $('room-lobby').classList.toggle('hidden', !inRoom);
  $('pause-room').classList.toggle('hidden', !inRoom);
  if (inRoom) {
    $('room-code').textContent = st.roomCode;
    $('pause-room-code').textContent = st.roomCode;
    const badgeLabel = $('room-badge-label');
    if (badgeLabel) badgeLabel.textContent = st.isGlobal ? 'GLOBAL MATCH' : 'ROOM CODE';
    $('btn-copy-code')?.classList.toggle('hidden', Boolean(st.isGlobal));
    $('btn-copy-link')?.classList.toggle('hidden', Boolean(st.isGlobal));
  }

  const statusEl = $('room-status');
  statusEl.textContent = st.error || st.status || '';
  statusEl.classList.toggle('err', Boolean(st.error));

  const isClient = st.role === 'client';
  const modePillsEl = $('room-mode-pills');
  modePillsEl.innerHTML = MODES.map((m) => `
    <button type="button" class="room-mode-pill ${cfg.mode === m.id ? 'active' : ''}"
      data-rmode="${m.id}" ${isClient ? 'disabled' : ''}>${esc(m.name)}</button>
  `).join('');
  if (!isClient) {
    modePillsEl.querySelectorAll('[data-rmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiClick();
        cfg.mode = btn.dataset.rmode;
        cfg.bots = 0; // Strictly 0 bots in multiplayer!
        net.broadcastLobby();
      });
    });
  }

  const mapName = (MAPS.find((m) => m.id === cfg.mapId) || MAPS[0]).name;
  const activeMuts = MUTATORS.filter((m) => cfg.mutators[m.key]).map((m) => m.label);
  const metaTags = [
    mapName,
    inRoom ? 'Online Players · 0 Bots' : `${cfg.bots} Bots`,
    cfg.mode === 'gungame' ? '16 Weapons' : `${cfg.scoreLimit} Kills`,
    `${Math.round(cfg.timeLimit / 60)} min`,
  ];
  $('room-meta').innerHTML = [
    ...metaTags.map((t) => `<span class="room-meta-tag">${esc(t)}</span>`),
    ...activeMuts.map((m) => `<span class="room-meta-tag mut">${esc(m)}</span>`),
  ].join('');

  const membersEl = $('room-members');
  const isTeam = cfg.mode === 'tdm' || cfg.mode === 'tva';
  const teamTag = (team) => (cfg.mode === 'tva' ? (team === 0 ? 'AT' : 'T') : (team === 0 ? 'BLUE' : 'RED'));
  membersEl.innerHTML = (st.members || []).map((m) => `
    <button type="button" class="member-pill ${m.isHost ? 'host' : ''} ${isTeam ? `team${m.team}` : ''}"
      data-mid="${m.id}" ${st.role === 'host' && isTeam ? 'title="Click to swap team"' : ''}>
      ${isTeam ? `<em>${teamTag(m.team)}</em>` : ''}
      <span>${esc(m.name)}</span>
      ${m.isHost ? '<small>HOST</small>' : ''}
    </button>
  `).join('');

  if (st.role === 'host' && isTeam) {
    membersEl.querySelectorAll('[data-mid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiClick();
        net.swapMemberTeam(Number(btn.dataset.mid));
      });
    });
  }

  botsInput.value = String(cfg.bots);
  botsVal.textContent = String(cfg.bots);
  scoreSel.value = String(cfg.scoreLimit);
  timeSel.value = String(cfg.timeLimit);
  botsInput.disabled = isClient;
  scoreSel.disabled = isClient;
  timeSel.disabled = isClient;

  $('modes').classList.toggle('play-locked', isClient);
  $('maps').classList.toggle('play-locked', isClient);
  $('opt-diff').classList.toggle('play-locked', isClient);
  $('mutators').classList.toggle('play-locked', isClient);

  const deployBtn = $('deploy');
  deployBtn.disabled = isClient;
  deployBtn.innerHTML = isClient ? 'Waiting for Host…' : 'Deploy <span>▶</span>';
  $('btn-restart').style.display = isClient ? 'none' : '';
  $('btn-quit').textContent = isClient ? 'Leave Match' : 'Quit to Menu';

  renderModes();
  renderTeamSelector();
  renderMaps();
  renderDiff();
  renderMutators();
}

net.onChange(renderRoomState);

window.addEventListener('resize', () => {
  if (activeTab === 'loadout' && previewState) {
    resizePreview();
  }
});

/* ============================== PRE-MATCH COOLDOWN & TEAM SELECTION ============================== */

let cooldownTimer = null;
let cooldownSecondsLeft = 5;

function renderCooldownRoster() {
  const atHost = $('cd-roster-at');
  const tHost = $('cd-roster-t');
  if (!atHost || !tHost) return;

  const playerName = profile.name || 'You';
  const isAT = cfg.team === 0;

  // 4v4 roster for Anti-Terrorists (Blue)
  let atHtml = '';
  if (isAT) {
    atHtml += `<div class="cd-slot you"><span class="slot-tag">YOU</span> <b>${esc(playerName)}</b> <small class="slot-role">Player</small></div>`;
    atHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Teammate (Echo)</b></div>`;
    atHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Teammate (Delta)</b></div>`;
    atHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Teammate (Bravo)</b></div>`;
  } else {
    atHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Alpha)</b></div>`;
    atHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Echo)</b></div>`;
    atHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Delta)</b></div>`;
    atHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Bravo)</b></div>`;
  }
  atHost.innerHTML = atHtml;

  // 4v4 roster for Terrorists (Red)
  let tHtml = '';
  if (!isAT) {
    tHtml += `<div class="cd-slot you"><span class="slot-tag you-t">YOU</span> <b>${esc(playerName)}</b> <small class="slot-role">Player</small></div>`;
    tHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Teammate (Reaper)</b></div>`;
    tHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Teammate (Ghost)</b></div>`;
    tHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Teammate (Viper)</b></div>`;
  } else {
    tHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Havoc)</b></div>`;
    tHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Reaper)</b></div>`;
    tHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Ghost)</b></div>`;
    tHtml += `<div class="cd-slot bot"><span class="slot-tag bot">BOT</span> <b>AI Opponent (Viper)</b></div>`;
  }
  tHost.innerHTML = tHtml;
}

function renderCooldownView() {
  const titleEl = $('cd-mode-title');
  const atTitle = $('cd-title-at');
  const tTitle = $('cd-title-t');
  const atBadge = $('cd-badge-at');
  const tBadge = $('cd-badge-t');
  const atCard = $('cd-card-at');
  const tCard = $('cd-card-t');
  const atBtn = $('cd-btn-at');
  const tBtn = $('cd-btn-t');

  if (titleEl) {
    titleEl.textContent = cfg.mode === 'tva'
      ? '4v4 TERRORISTS VS ANTI-TERRORISTS'
      : '4v4 TEAM DEATHMATCH';
  }

  if (cfg.mode === 'tdm') {
    if (atTitle) atTitle.textContent = 'BLUE SQUAD';
    if (atBadge) atBadge.textContent = 'ANTI-TERRORISTS';
    if (tTitle) tTitle.textContent = 'RED SQUAD';
    if (tBadge) tBadge.textContent = 'TERRORISTS';
  } else {
    if (atTitle) atTitle.textContent = 'ANTI-TERRORISTS';
    if (atBadge) atBadge.textContent = 'DEFENDERS';
    if (tTitle) tTitle.textContent = 'TERRORISTS';
    if (tBadge) tBadge.textContent = 'ATTACKERS';
  }

  const isAT = cfg.team === 0;
  if (atCard) atCard.classList.toggle('active', isAT);
  if (tCard) tCard.classList.toggle('active', !isAT);

  if (atBtn) atBtn.textContent = isAT ? '✓ SELECTED (YOU)' : 'JOIN ANTI-TERRORISTS';
  if (tBtn) tBtn.textContent = !isAT ? '✓ SELECTED (YOU)' : 'JOIN TERRORISTS';

  renderCooldownRoster();
}

function launchGame() {
  if (cooldownTimer) {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
  }
  const cooldownModal = $('prematch-cooldown');
  if (cooldownModal) cooldownModal.classList.add('hidden');
  $('menu').style.display = 'none';
  $('end').classList.add('hidden');
  $('pause').classList.add('hidden');
  game.start(cfg);
}

function selectTeam(teamId) {
  cfg.team = teamId;
  if (net.role === 'host') {
    net.hostTeam = cfg.team;
    net.broadcastLobby();
  }
  sound.ensure();
  sound.ui();
  renderTeamSelector();
  renderCooldownView();
}

function startPrematchCooldown() {
  $('menu').style.display = 'none';
  $('end').classList.add('hidden');
  $('pause').classList.add('hidden');

  if (cooldownTimer) {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
  }

  cfg.team = cfg.team !== undefined ? Number(cfg.team) : 0;
  cooldownSecondsLeft = 5;

  const timerEl = $('cd-timer-count');
  if (timerEl) timerEl.textContent = '5';
  const fillEl = $('cd-progress-fill');
  if (fillEl) fillEl.style.width = '100%';

  const overlay = $('prematch-cooldown');
  if (overlay) overlay.classList.remove('hidden');

  renderCooldownView();
  sound.ensure();
  sound.ui();

  const startTime = Date.now();
  const duration = 5000;

  cooldownTimer = setInterval(() => {
    const elapsed = Date.now() - startTime;
    const remaining = Math.max(0, duration - elapsed);
    const secs = Math.ceil(remaining / 1000);

    if (secs !== cooldownSecondsLeft && secs > 0) {
      cooldownSecondsLeft = secs;
      if (timerEl) timerEl.textContent = String(secs);
      sound.ensure();
      sound.ui();
    }

    const progress = Math.max(0, Math.min(100, (remaining / duration) * 100));
    if (fillEl) fillEl.style.width = progress + '%';

    if (remaining <= 0) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
      launchGame();
    }
  }, 50);
}

function triggerMatchStart() {
  if (cfg.mode === 'tva' || cfg.mode === 'tdm') {
    startPrematchCooldown();
  } else {
    launchGame();
  }
}

// Bind cooldown UI buttons
const cdCardAt = $('cd-card-at');
const cdBtnAt = $('cd-btn-at');
if (cdCardAt) cdCardAt.addEventListener('click', () => selectTeam(0));
if (cdBtnAt) cdBtnAt.addEventListener('click', (e) => { e.stopPropagation(); selectTeam(0); });

const cdCardT = $('cd-card-t');
const cdBtnT = $('cd-btn-t');
if (cdCardT) cdCardT.addEventListener('click', () => selectTeam(1));
if (cdBtnT) cdBtnT.addEventListener('click', (e) => { e.stopPropagation(); selectTeam(1); });

const cdDeployBtn = $('cd-btn-deploy');
if (cdDeployBtn) {
  cdDeployBtn.addEventListener('click', () => {
    sound.ensure();
    sound.ui();
    launchGame();
  });
}

const cdCancelBtn = $('cd-btn-cancel');
if (cdCancelBtn) {
  cdCancelBtn.addEventListener('click', () => {
    if (cooldownTimer) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
    const overlay = $('prematch-cooldown');
    if (overlay) overlay.classList.add('hidden');
    $('menu').style.display = '';
    uiClick();
  });
}

// Keyboard shortcuts during cooldown
window.addEventListener('keydown', (e) => {
  const cdOverlay = $('prematch-cooldown');
  if (!cdOverlay || cdOverlay.classList.contains('hidden')) return;

  if (e.key === '1') {
    e.preventDefault();
    selectTeam(0);
  } else if (e.key === '2') {
    e.preventDefault();
    selectTeam(1);
  } else if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    sound.ensure();
    sound.ui();
    launchGame();
  } else if (e.code === 'Escape') {
    e.preventDefault();
    if (cooldownTimer) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
    cdOverlay.classList.add('hidden');
    $('menu').style.display = '';
  }
});

// Override match start entry points
$('deploy').onclick = triggerMatchStart;
$('btn-again').onclick = triggerMatchStart;
$('btn-restart').onclick = triggerMatchStart;
vf.startMatch = triggerMatchStart;

/* ============================== INIT ============================== */

renderPlayerChip();
renderModes();
renderTeamSelector();
renderMaps();
renderDiff();
renderMutators();
renderLoadoutMini();
renderWeaponList();
renderWeaponDetail();
renderCamos();
renderCareer();
renderCrosshairSwatches();
renderQualityButtons();
renderTouchButtons();
touchCtrl.init();
renderRoomState(net.getState());

const urlRoom = new URLSearchParams(window.location.search).get('room');
let pendingUrlRoom = urlRoom ? urlRoom.trim() : '';

function openTagPrompt(inviteCode = '') {
  const modal = $('tag-modal');
  const input = $('tag-input');
  const errEl = $('tag-err');
  errEl.classList.add('hidden');
  errEl.textContent = '';
  $('tag-subtitle').textContent = inviteCode
    ? `Joining room ${inviteCode.toUpperCase()} — enter your player tag first.`
    : 'Your username shown in-game, in rooms, killfeed, and scoreboards.';
  input.value = profile.name;
  modal.classList.remove('hidden');
  setTimeout(() => {
    input.focus();
    input.select();
  }, 0);
}

$('chip-tag-btn').addEventListener('click', () => {
  uiClick();
  openTagPrompt('');
});

$('tag-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('tag-input');
  const errEl = $('tag-err');
  if (!applyPlayerName(input.value, true)) {
    errEl.textContent = 'Please enter a player tag.';
    errEl.classList.remove('hidden');
    input.focus();
    return;
  }
  uiClick();
  errEl.classList.add('hidden');
  $('tag-modal').classList.add('hidden');
  if (pendingUrlRoom) {
    const code = pendingUrlRoom;
    pendingUrlRoom = '';
    setPlayFlow('friends');
    $('room-join-input').value = code;
    net.joinRoom(code);
  }
});

openTagPrompt(pendingUrlRoom);
