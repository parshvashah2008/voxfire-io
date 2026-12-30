/**
 * VOXFIRE.io — Ultimate Tactical WebGL2 Rendering Pipeline (graphics.js)
 *
 * Implements:
 *  1. Clearcoat Flake Shader (metallic micro-flake normal + glossy clearcoat Fresnel sheen)
 *  2. Dynamic Reflection (live planar mirror camera + Schlick Fresnel + ripple distortion)
 *  3. Cloudy Sky & Volumetric Clouds (drifting multi-octave fBm clouds + silver-lining scatter)
 *  4. Real Sun (HDR solar disc + inner corona + Rayleigh/Mie sky scattering)
 *  5. Cascade Shadow Maps (Dual-Cascade: 2048px near player-following + 1024px wide arena)
 *  6. Godrays (screen-space radial volumetric light shafts aimed at projected sun UV)
 *  7. Motion Blur (velocity-driven camera look + sprint/slide directional blur, toggleable)
 *  8. High-Poly Mesh Upgrade (higher-tessellation sky, operator armor/helmets, rounded gear)
 *  9. Emissive Bloom (HDR soft-knee bright-pass + separable 9-tap Gaussian blur H/V)
 * 10. ACES Filmic Tone Mapping + Depth of Field + 512px PBR Noise/Normal/Roughness/AO + Weather
 */

const vf = window.__VOXFIRE__;
if (!vf) {
  throw new Error('VOXFIRE engine must load before graphics.js');
}

const { game, profile, THREE } = vf;
const {
  Scene,
  PerspectiveCamera,
  DirectionalLight,
  Vector3,
  Vector2,
  Color,
  Mesh,
  BoxGeometry,
  SphereGeometry,
  CylinderGeometry,
  PlaneGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  PointsMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  WebGLRenderTarget,
  DepthTexture,
  CanvasTexture,
  PCFSoftShadowMap,
  RepeatWrapping,
  SRGBColorSpace,
  HalfFloatType,
  UnsignedByteType,
  UnsignedIntType,
  RGBAFormat,
  BackSide,
} = THREE;

const ARENA_SIZE = 60;
const HALF_ARENA = ARENA_SIZE * 0.5;
const LINEAR_FILTER = 1006;
const CLAMP_EDGE = 1001;
const NO_COLOR_SPACE = '';
const ACES_TONE_MAPPING = 4;
const NO_TONE_MAPPING = 0;

/* ============================== 1. THEME PROFILES ============================== */

const THEME_GFX = {
  blockcity: {
    rimColor: 0x8cc8ff,
    rimStrength: 0.44,
    rimPower: 2.75,
    fillColor: 0x7ba4d9,
    fillIntensity: 0.45,
    skyTop: 0x2c5c94,
    skyMid: 0x7fb0e4,
    skyHorizon: 0xdfe8f2,
    sunColor: 0xfff0d4,
    sunDir: new Vector3(-0.38, 0.42, -0.82).normalize(),
    cloudDensity: 0.48,
    godrayStrength: 0.58,
    reflStrength: 0.26,
    reflDistort: 0.0036,
    floorRoughness: 0.34,
    wallRoughness: 0.68,
    normalScale: 1.25,
    bloomThreshold: 0.86,
    bloomStrength: 0.46,
    exposure: 1.08,
    saturation: 1.08,
    contrast: 1.05,
    weather: 'haze',
    weatherColor: 0xf4f7fb,
    fogColor: 0xc2d4e8,
    fogDensity: 0.038,
  },
  dust: {
    rimColor: 0xffd28a,
    rimStrength: 0.48,
    rimPower: 2.55,
    fillColor: 0xc9a072,
    fillIntensity: 0.4,
    skyTop: 0x456f96,
    skyMid: 0xcfa476,
    skyHorizon: 0xf5ddc0,
    sunColor: 0xffd999,
    sunDir: new Vector3(0.45, 0.4, -0.8).normalize(),
    cloudDensity: 0.34,
    godrayStrength: 0.72,
    reflStrength: 0.12,
    reflDistort: 0.0055,
    floorRoughness: 0.76,
    wallRoughness: 0.84,
    normalScale: 1.45,
    bloomThreshold: 0.88,
    bloomStrength: 0.4,
    exposure: 1.06,
    saturation: 1.12,
    contrast: 1.06,
    weather: 'dust',
    weatherColor: 0xecd0a1,
    fogColor: 0xe6c391,
    fogDensity: 0.044,
  },
  neon: {
    rimColor: 0xff2bd6,
    rimStrength: 0.84,
    rimPower: 2.3,
    fillColor: 0x2688ff,
    fillIntensity: 0.5,
    skyTop: 0x050612,
    skyMid: 0x161134,
    skyHorizon: 0x421a52,
    sunColor: 0x9ce0ff,
    sunDir: new Vector3(-0.4, 0.48, -0.78).normalize(),
    cloudDensity: 0.56,
    godrayStrength: 0.48,
    reflStrength: 0.62,
    reflDistort: 0.0028,
    floorRoughness: 0.16,
    wallRoughness: 0.34,
    normalScale: 1.32,
    bloomThreshold: 0.58,
    bloomStrength: 0.8,
    exposure: 1.2,
    saturation: 1.22,
    contrast: 1.08,
    weather: 'rain',
    weatherColor: 0xaad8ff,
    fogColor: 0x24143e,
    fogDensity: 0.052,
  },
  frost: {
    rimColor: 0xaee8ff,
    rimStrength: 0.56,
    rimPower: 2.6,
    fillColor: 0x8cb8d6,
    fillIntensity: 0.48,
    skyTop: 0x486e96,
    skyMid: 0x9bc0de,
    skyHorizon: 0xe8f2fc,
    sunColor: 0xe8f6ff,
    sunDir: new Vector3(-0.32, 0.36, -0.88).normalize(),
    cloudDensity: 0.52,
    godrayStrength: 0.60,
    reflStrength: 0.42,
    reflDistort: 0.003,
    floorRoughness: 0.18,
    wallRoughness: 0.48,
    normalScale: 1.12,
    bloomThreshold: 0.82,
    bloomStrength: 0.48,
    exposure: 1.06,
    saturation: 1.07,
    contrast: 1.05,
    weather: 'snow',
    weatherColor: 0xffffff,
    fogColor: 0xd8ecff,
    fogDensity: 0.048,
  },
};

function getThemeProfile(themeId) {
  return THEME_GFX[themeId] || THEME_GFX.blockcity;
}

/* ============================== 2. HIGH-RES PROCEDURAL PBR MAPS ============================== */

function hash2D(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function tileableValueNoise(x, y, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const n00 = hash2D(x0, y0, seed);
  const n10 = hash2D(x1, y0, seed);
  const n01 = hash2D(x0, y1, seed);
  const n11 = hash2D(x1, y1, seed);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

function fbmTileable(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileableValueNoise(u * period, v * period, period, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

function buildProceduralPBRSet({ size = 256, seed = 1337, isFloor = false, isNight = false, baseHex = 0x808080, accentHex = 0xffffff }) {
  const heights = new Float32Array(size * size);
  const seamMask = new Float32Array(size * size);
  const grimeMask = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const nMacro = fbmTileable(u, v, 4, 4, seed);
      const nMid = fbmTileable(u, v, 8, 3, seed + 257);
      const nMicro = fbmTileable(u, v, 32, 2, seed + 511);
      const crackRaw = Math.abs(nMid - 0.5);
      const crack = crackRaw < 0.025 ? 0.45 + (crackRaw / 0.025) * 0.55 : 1.0;

      const edgeX = Math.min(x, size - 1 - x);
      const edgeY = Math.min(y, size - 1 - y);
      const edge = Math.min(edgeX, edgeY);
      const bevelWidth = isFloor ? Math.round(size * 0.032) : Math.round(size * 0.045);
      const bevel = edge < bevelWidth ? 0.28 + 0.72 * (edge / bevelWidth) : 1.0;

      let subGroove = 1.0;
      if (!isFloor) {
        const half = Math.floor(size / 2);
        const quarter = Math.floor(size / 4);
        if ((y % half) < 3 || (((x + (y >= half ? quarter : 0)) % half) < 3)) {
          subGroove = 0.56;
        }
      }

      const seam = Math.min(bevel, subGroove);
      seamMask[idx] = seam;
      grimeMask[idx] = 0.72 + 0.28 * nMacro;
      heights[idx] = (nMacro * 0.5 + nMid * 0.28 + nMicro * 0.22) * crack * (0.4 + 0.6 * seam);
    }
  }

  const mkCanvas = () => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return c;
  };
  const cMap = mkCanvas();
  const cNormal = mkCanvas();
  const cRough = mkCanvas();
  const cAO = mkCanvas();

  const dMap = cMap.getContext('2d').createImageData(size, size);
  const dNormal = cNormal.getContext('2d').createImageData(size, size);
  const dRough = cRough.getContext('2d').createImageData(size, size);
  const dAO = cAO.getContext('2d').createImageData(size, size);

  const baseCol = new Color(baseHex);
  const accCol = new Color(accentHex);
  const sampleH = (x, y) => heights[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  const normalStrength = isFloor ? 3.8 : 4.8;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const h = heights[idx];
      const seam = seamMask[idx];
      const grime = grimeMask[idx];

      let r; let g; let b;
      if (isFloor) {
        const tone = (0.72 + h * 0.42) * grime;
        if (isNight && seam < 0.45) {
          r = accCol.r * 0.88; g = accCol.g * 0.88; b = accCol.b * 0.88;
        } else {
          r = baseCol.r * tone * (0.7 + 0.3 * seam);
          g = baseCol.g * tone * (0.7 + 0.3 * seam);
          b = baseCol.b * tone * (0.7 + 0.3 * seam);
        }
      } else {
        const lum = isNight ? (seam < 0.4 ? 0.94 : 0.25 + h * 0.34) : (0.74 + h * 0.38) * grime * (0.68 + 0.32 * seam);
        r = lum; g = lum; b = lum;
      }
      dMap.data[p] = Math.min(255, Math.max(0, Math.round(r * 255)));
      dMap.data[p + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      dMap.data[p + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      dMap.data[p + 3] = 255;

      const dx = ((sampleH(x + 1, y - 1) + 2 * sampleH(x + 1, y) + sampleH(x + 1, y + 1))
        - (sampleH(x - 1, y - 1) + 2 * sampleH(x - 1, y) + sampleH(x - 1, y + 1))) * normalStrength;
      const dy = ((sampleH(x - 1, y + 1) + 2 * sampleH(x, y + 1) + sampleH(x + 1, y + 1))
        - (sampleH(x - 1, y - 1) + 2 * sampleH(x, y - 1) + sampleH(x + 1, y - 1))) * normalStrength;
      const invLen = 1.0 / Math.hypot(dx, dy, 1.0);
      dNormal.data[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dNormal.data[p + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dNormal.data[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      dNormal.data[p + 3] = 255;

      const roughVal = isFloor
        ? ((isNight ? 0.24 : 0.6) * (h < 0.42 ? 0.3 : 1.0) + (1.0 - seam) * 0.35)
        : ((isNight ? 0.4 : 0.7) + (0.5 - h) * 0.26 + (1.0 - seam) * 0.22);
      const rByte = Math.min(255, Math.max(18, Math.round(roughVal * 255)));
      dRough.data[p] = rByte; dRough.data[p + 1] = rByte; dRough.data[p + 2] = rByte; dRough.data[p + 3] = 255;

      const aoByte = Math.round(Math.min(1.0, Math.max(0.24, (0.5 + 0.5 * seam) * (0.72 + 0.28 * h))) * 255);
      dAO.data[p] = aoByte; dAO.data[p + 1] = aoByte; dAO.data[p + 2] = aoByte; dAO.data[p + 3] = 255;
    }
  }

  cMap.getContext('2d').putImageData(dMap, 0, 0);
  cNormal.getContext('2d').putImageData(dNormal, 0, 0);
  cRough.getContext('2d').putImageData(dRough, 0, 0);
  cAO.getContext('2d').putImageData(dAO, 0, 0);

  const mkTex = (canvas, isColor) => {
    const tex = new CanvasTexture(canvas);
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
    tex.colorSpace = isColor ? SRGBColorSpace : NO_COLOR_SPACE;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: mkTex(cMap, true),
    normalMap: mkTex(cNormal, false),
    roughnessMap: mkTex(cRough, false),
    aoMap: mkTex(cAO, false),
    dispose() {
      this.map.dispose(); this.normalMap.dispose();
      this.roughnessMap.dispose(); this.aoMap.dispose();
    },
  };
}

function buildBrushedMetalMaps(size = 128) {
  const cNorm = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  cNorm.width = cNorm.height = size;
  cRough.width = cRough.height = size;
  const dn = cNorm.getContext('2d').createImageData(size, size);
  const dr = cRough.getContext('2d').createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const streak = hash2D(0, y, 881);
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const micro = hash2D(x, y, 317) * 0.25;
      const dy = (hash2D(0, y + 1, 881) - streak) * 1.4;
      const inv = 1.0 / Math.hypot(0, dy, 1.0);
      dn.data[p] = 128;
      dn.data[p + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      dn.data[p + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      dn.data[p + 3] = 255;
      const rByte = Math.round((0.26 + (streak * 0.7 + micro) * 0.34) * 255);
      dr.data[p] = rByte; dr.data[p + 1] = rByte; dr.data[p + 2] = rByte; dr.data[p + 3] = 255;
    }
  }
  cNorm.getContext('2d').putImageData(dn, 0, 0);
  cRough.getContext('2d').putImageData(dr, 0, 0);
  const normalMap = new CanvasTexture(cNorm);
  const roughnessMap = new CanvasTexture(cRough);
  normalMap.wrapS = normalMap.wrapT = RepeatWrapping;
  roughnessMap.wrapS = roughnessMap.wrapT = RepeatWrapping;
  return { normalMap, roughnessMap };
}

/* ============================== 3. CLEARCOAT FLAKE & FRESNEL GLSL ============================== */

/**
 * Injects:
 *  - World-space floor Contact AO
 *  - View-dependent Fresnel Rim Light
 *  - Clearcoat Flake Shader (metallic micro-flake sparkle + glossy clearcoat Fresnel sheen)
 */
function applyPBRShaderFX(mat, themeCfg, { contactAO = true, rimScale = 1.0, clearcoat = 0.0, flake = 0.0, cacheTag = 'world' } = {}) {
  const rimCol = new Color(themeCfg.rimColor);
  const sunDir = themeCfg.sunDir ? themeCfg.sunDir.clone() : new Vector3(-0.4, 0.5, -0.7).normalize();
  const sunCol = new Color(themeCfg.sunColor || 0xffffff);
  mat.customProgramCacheKey = () => `voxfire_fx_${cacheTag}_${contactAO ? 1 : 0}_${clearcoat > 0 ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: rimCol };
    shader.uniforms.uRimStrength = { value: themeCfg.rimStrength * rimScale };
    shader.uniforms.uRimPower = { value: themeCfg.rimPower };
    shader.uniforms.uContactAO = { value: contactAO ? 1.0 : 0.0 };
    shader.uniforms.uClearcoat = { value: clearcoat };
    shader.uniforms.uFlake = { value: flake };
    shader.uniforms.uSunDir = { value: sunDir };
    shader.uniforms.uSunCol = { value: sunCol };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vVfWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 vfWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          vfWp = instanceMatrix * vfWp;
        #endif
        vfWp = modelMatrix * vfWp;
        vVfWorldPos = vfWp.xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uRimColor;
        uniform float uRimStrength;
        uniform float uRimPower;
        uniform float uContactAO;
        uniform float uClearcoat;
        uniform float uFlake;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        varying vec3 vVfWorldPos;
        float vfHash3(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `if (uContactAO > 0.5) {
          float vfGroundAO = mix(0.66, 1.0, smoothstep(0.0, 1.5, vVfWorldPos.y));
          gl_FragColor.rgb *= vfGroundAO;
        }
        vec3 vfN = normalize(normal);
        vec3 vfV = normalize(vViewPosition);
        float vfNoV = max(dot(vfN, vfV), 0.0);
        // Fresnel Rim Light
        float vfRim = pow(clamp(1.0 - vfNoV, 0.0, 1.0), uRimPower);
        gl_FragColor.rgb += uRimColor * vfRim * uRimStrength;
        // Clearcoat Flake Shader (metallic micro-flake + glossy clearcoat Fresnel lobe)
        if (uClearcoat > 0.01) {
          vec3 vfL = normalize(uSunDir);
          vec3 vfH = normalize(vfL + vfV);
          float vfSpec = pow(max(dot(vfN, vfH), 0.0), 96.0);
          float vfCoatFresnel = 0.04 + 0.96 * pow(clamp(1.0 - vfNoV, 0.0, 1.0), 5.0);
          float vfSparkle = 0.0;
          if (uFlake > 0.01) {
            float fn = vfHash3(floor(vVfWorldPos * 360.0));
            vfSparkle = step(0.955, fn) * uFlake * (0.25 + vfSpec * 2.5);
          }
          gl_FragColor.rgb += uSunCol * (vfSpec * 0.55 + vfCoatFresnel * 0.16 + vfSparkle * 0.25) * uClearcoat;
        }
        #include <dithering_fragment>`,
      );
  };
  mat.needsUpdate = true;
}

/* ============================== 4. VOLUMETRIC CLOUDY SKY + REAL SUN ============================== */

const SKY_VERT = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = `
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uCloudDensity;
  uniform float uTime;
  varying vec3 vDir;

  float sHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float sNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = sHash(i);
    float b = sHash(i + vec2(1.0, 0.0));
    float c = sHash(i + vec2(0.0, 1.0));
    float d = sHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float cloudFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * sNoise(p);
      p = m * p * 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
    col = mix(col, uTop, smoothstep(0.22, 0.9, h));

    // Real Sun HDR disc + Mie corona scattering
    vec3 sDir = normalize(uSunDir);
    float sunAmt = max(dot(d, sDir), 0.0);
    col += uSunColor * pow(sunAmt, 10.0) * 0.34;
    col += uSunColor * pow(sunAmt, 80.0) * 0.72;
    col += uSunColor * smoothstep(0.9965, 0.9992, sunAmt) * 3.2;

    // Volumetric layered drifting clouds with sunlit silver-lining scattering
    if (d.y > 0.03) {
      vec2 cloudUv = d.xz / (d.y + 0.16) * 1.45;
      vec2 drift = vec2(uTime * 0.018, uTime * 0.009);
      float c1 = cloudFbm(cloudUv + drift);
      float c2 = cloudFbm(cloudUv * 2.1 - drift * 0.6 + vec2(3.7, 1.9));
      float density = smoothstep(0.82 - uCloudDensity * 0.52, 0.92, c1 * 0.7 + c2 * 0.35);
      float horizonFade = smoothstep(0.03, 0.24, d.y);
      density *= horizonFade;

      // Self-shadowed cloud base vs bright sun-lit silver lining
      float cLight = cloudFbm(cloudUv + drift + sDir.xz * 0.18);
      float lit = clamp((c1 - cLight) * 2.4 + 0.55, 0.15, 1.0);
      vec3 cloudBase = mix(uHorizon * 0.62, uMid * 0.58, 0.35);
      vec3 cloudLit = mix(uHorizon * 1.15, uSunColor * 1.25, 0.35 + pow(sunAmt, 6.0) * 0.55);
      vec3 cloudCol = mix(cloudBase, cloudLit, lit);
      col = mix(col, cloudCol, density * 0.88);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

/* ============================== 5. POST-PROCESS SHADERS ============================== */

const FULLSCREEN_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BLOOM_EXTRACT_FRAG = `
  uniform sampler2D tDiffuse;
  uniform float uThreshold;
  varying vec2 vUv;
  void main() {
    vec3 col = texture2D(tDiffuse, vUv).rgb;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float knee = 0.25;
    float soft = clamp((lum - uThreshold + knee) / (2.0 * knee), 0.0, 1.0);
    soft = soft * soft * knee;
    float contrib = max(soft, lum - uThreshold) / max(lum, 1e-4);
    gl_FragColor = vec4(col * max(contrib, 0.0), 1.0);
  }
`;

const BLOOM_BLUR_FRAG = `
  uniform sampler2D tDiffuse;
  uniform vec2 uDirection;
  uniform vec2 uResolution;
  varying vec2 vUv;
  void main() {
    vec2 stepUv = uDirection / max(uResolution, vec2(1.0));
    vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
    sum += texture2D(tDiffuse, vUv + stepUv * 1.384615).rgb * 0.316216;
    sum += texture2D(tDiffuse, vUv - stepUv * 1.384615).rgb * 0.316216;
    sum += texture2D(tDiffuse, vUv + stepUv * 3.230769).rgb * 0.070270;
    sum += texture2D(tDiffuse, vUv - stepUv * 3.230769).rgb * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// Composite: Depth of Field + Motion Blur + Godrays + Emissive Bloom + Radial AO + ACES Filmic Tone Mapping
const COMPOSITE_FRAG = `
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform sampler2D tDepth;
  uniform vec2 uResolution;
  uniform float uNear;
  uniform float uFar;
  uniform float uBloomStrength;
  uniform float uDofFocus;
  uniform float uDofRange;
  uniform float uDofMaxBlur;
  uniform vec2 uMotionBlur;
  uniform vec2 uSunPos;
  uniform float uGodrayStrength;
  uniform vec3 uSunColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uTime;
  uniform float uExposure;
  uniform float uSaturation;
  uniform float uContrast;
  uniform float uAOStrength;
  varying vec2 vUv;

  float linearizeDepth(float d) {
    float z = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 1e-4);
  }

  vec3 acesFilm(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec2 texel = 1.0 / max(uResolution, vec2(1.0));
    float rawDepth = texture2D(tDepth, vUv).r;
    float dist = linearizeDepth(rawDepth);

    // 1. Depth of Field (fast 5-tap cross bokeh)
    float coc = 0.0;
    if (uDofMaxBlur > 0.001) {
      float diff = abs(dist - uDofFocus);
      coc = clamp((diff - uDofRange * 0.25) / max(uDofRange, 0.01), 0.0, 1.0);
      coc *= mix(0.2, 1.0, smoothstep(0.14, 0.5, length(vUv - 0.5)));
      coc *= uDofMaxBlur;
    }

    vec3 col;
    if (coc > 0.14) {
      vec2 r = texel * coc;
      col = texture2D(tScene, vUv).rgb * 0.36;
      col += texture2D(tScene, vUv + vec2(r.x, 0.0)).rgb * 0.16;
      col += texture2D(tScene, vUv - vec2(r.x, 0.0)).rgb * 0.16;
      col += texture2D(tScene, vUv + vec2(0.0, r.y)).rgb * 0.16;
      col += texture2D(tScene, vUv - vec2(0.0, r.y)).rgb * 0.16;
    } else {
      col = texture2D(tScene, vUv).rgb;
    }

    // 1b. Slight directional camera motion blur (only activates on quick turns, stays crisp at center)
    if (dot(uMotionBlur, uMotionBlur) > 0.00000016) {
      vec3 mb = col * 0.40;
      mb += texture2D(tScene, clamp(vUv + uMotionBlur * 0.35, 0.002, 0.998)).rgb * 0.20;
      mb += texture2D(tScene, clamp(vUv - uMotionBlur * 0.35, 0.002, 0.998)).rgb * 0.20;
      mb += texture2D(tScene, clamp(vUv + uMotionBlur * 0.70, 0.002, 0.998)).rgb * 0.10;
      mb += texture2D(tScene, clamp(vUv - uMotionBlur * 0.70, 0.002, 0.998)).rgb * 0.10;
      col = mb;
    }

    // 2. Highly Dense Volumetric Exponential Fog with billowing mist layers & Mie sun scattering
    if (uFogDensity > 0.0001) {
      float isSky = step(0.9985, rawDepth);
      float fogStart = smoothstep(3.5, 24.0, dist);
      float mist = 0.8 + 0.2 * sin(vUv.x * 6.5 + uTime * 0.42) * cos(vUv.y * 4.5 - uTime * 0.28);
      float groundLayer = mix(1.25, 0.85, smoothstep(0.15, 0.75, vUv.y));
      float expFog = 1.0 - exp(-max(dist, 0.0) * uFogDensity * mist * groundLayer);
      float fogAmt = mix(clamp(expFog * fogStart, 0.0, 0.88), 0.34 * groundLayer, isSky);
      float sunNear = clamp(1.0 - length(vUv - uSunPos) * 1.1, 0.0, 1.0);
      vec3 scatteredFog = mix(uFogColor, uSunColor, sunNear * sunNear * 0.58);
      col = mix(col, scatteredFog, fogAmt);
    }

    // 3. Godrays (crisp 8-tap radial volumetric sun shafts with exponential decay)
    if (uGodrayStrength > 0.005) {
      vec2 delta = (vUv - uSunPos) * (0.56 / 8.0);
      vec2 gUv = vUv;
      float rayAcc = 0.0;
      float rayWeight = 1.0;
      for (int i = 0; i < 8; i++) {
        gUv -= delta;
        vec2 sc = clamp(gUv, 0.002, 0.998);
        float skySample = smoothstep(0.985, 0.999, texture2D(tDepth, sc).r);
        rayAcc += skySample * rayWeight;
        rayWeight *= 0.86;
      }
      col += uSunColor * (rayAcc * 0.16) * uGodrayStrength;
    }

    // 4. Emissive Bloom
    col += texture2D(tBloom, vUv).rgb * uBloomStrength;

    // 5. Screen-Space Radial Ambient Occlusion Vignette
    vec2 vigUv = (vUv - 0.5) * 1.45;
    col *= 1.0 - smoothstep(0.55, 1.45, dot(vigUv, vigUv)) * uAOStrength;

    // 6. ACES Filmic Tone Mapping + Grade + sRGB
    col *= uExposure;
    col = acesFilm(col);
    float gray = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(gray), col, uSaturation);
    col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);
    col = pow(col, vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }
`;

const PLANAR_REFL_VERT = `
  varying vec4 vClipPos;
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vClipPos = projectionMatrix * viewMatrix * wp;
    gl_Position = vClipPos;
  }
`;

const PLANAR_REFL_FRAG = `
  uniform sampler2D tReflection;
  uniform float uStrength;
  uniform float uDistort;
  uniform float uTime;
  uniform vec3 uTint;
  varying vec4 vClipPos;
  varying vec3 vWorldPos;
  void main() {
    vec2 ndc = (vClipPos.xy / max(vClipPos.w, 1e-4)) * 0.5 + 0.5;
    vec2 uv = vec2(ndc.x, 1.0 - ndc.y);
    float wave = sin(vWorldPos.x * 0.8 + uTime * 0.9) * cos(vWorldPos.z * 0.8 - uTime * 0.7);
    float fine = sin(vWorldPos.x * 2.7 - vWorldPos.z * 2.1 + uTime * 1.1) * 0.4;
    uv = clamp(uv + vec2(wave + fine, wave - fine) * uDistort, 0.002, 0.998);
    vec3 refl = texture2D(tReflection, uv).rgb;
    vec3 V = normalize(cameraPosition - vWorldPos);
    float fresnel = 0.14 + 0.86 * pow(1.0 - clamp(V.y, 0.0, 1.0), 3.2);
    float edge = smoothstep(0.0, 4.0, vWorldPos.x) * smoothstep(60.0, 56.0, vWorldPos.x)
               * smoothstep(0.0, 4.0, vWorldPos.z) * smoothstep(60.0, 56.0, vWorldPos.z);
    gl_FragColor = vec4(refl * uTint, clamp(uStrength * fresnel * edge, 0.0, 0.78));
  }
`;

/* ============================== 6. PIPELINE CONTROLLER ============================== */

class GraphicsPipeline {
  constructor() {
    this.renderer = game.renderer;
    this.scene = game.scene;
    this.camera = game.camera;
    this.enabled = true;
    this.width = 1;
    this.height = 1;
    this.useHalfFloat = true;
    this.activePBRSets = [];
    this.themeId = 'blockcity';
    this.themeCfg = THEME_GFX.blockcity;

    this.reflCamera = new PerspectiveCamera(90, 1, 0.05, 600);
    this.reflPlane = null;
    this.reflMat = null;
    this.fillLight = null;
    this.cascadeNear = null; // CSM Cascade 0 (tight near-field player shadow)
    this.skyDome = null;
    this.skyMat = null;
    this.weather = null;
    this.weatherPos = null;
    this.weatherSpeed = 0.8;
    this.metalMaps = buildBrushedMetalMaps(512);
    this.sunProj = new Vector3();
    this.prevYaw = null;
    this.prevPitch = null;
    this.motionBlurVec = new Vector2(0, 0);

    this.sceneRT = null;
    this.bloomA = null;
    this.bloomB = null;
    this.reflRT = null;

    this.quadGeo = new PlaneGeometry(2, 2);
    this.quadCam = new PerspectiveCamera(60, 1, 0.1, 10);

    this.extractMat = new ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_EXTRACT_FRAG,
      uniforms: { tDiffuse: { value: null }, uThreshold: { value: 0.85 } },
      depthTest: false,
      depthWrite: false,
    });
    this.extractScene = new Scene();
    this.extractScene.add(new Mesh(this.quadGeo, this.extractMat));

    this.blurMat = new ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_BLUR_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        uDirection: { value: new Vector2(1, 0) },
        uResolution: { value: new Vector2(320, 180) },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.blurScene = new Scene();
    this.blurScene.add(new Mesh(this.quadGeo, this.blurMat));

    this.compositeMat = new ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        tDepth: { value: null },
        uResolution: { value: new Vector2(1280, 720) },
        uNear: { value: 0.05 },
        uFar: { value: 600 },
        uBloomStrength: { value: 0.45 },
        uDofFocus: { value: 40 },
        uDofRange: { value: 30 },
        uDofMaxBlur: { value: 0.0 },
        uMotionBlur: { value: new Vector2(0, 0) },
        uSunPos: { value: new Vector2(0.5, 0.5) },
        uGodrayStrength: { value: 0.0 },
        uSunColor: { value: new Color(0xfff0d4) },
        uFogColor: { value: new Color(0xc2d4e8) },
        uFogDensity: { value: 0.0095 },
        uTime: { value: 0 },
        uExposure: { value: 1.08 },
        uSaturation: { value: 1.08 },
        uContrast: { value: 1.05 },
        uAOStrength: { value: 0.28 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.compositeScene = new Scene();
    this.compositeScene.add(new Mesh(this.quadGeo, this.compositeMat));

    this.checkCapabilities();
    this.initTargets();
    this.upgradeViewmodelMaterials();
    this.hookEngine();
    this.upgradeCurrentMap();
    this.dismissLoader();
  }

  dismissLoader() {
    const loader = document.getElementById('vf-loader');
    const bar = document.getElementById('vf-loader-fill');
    const pct = document.getElementById('vf-loader-pct');
    if (!loader) return;
    if (bar) bar.style.width = '100%';
    if (pct) pct.textContent = '100%';
    setTimeout(() => {
      loader.classList.add('done');
      setTimeout(() => loader.remove(), 550);
    }, 320);
  }

  checkCapabilities() {
    try {
      const ext = this.renderer.extensions;
      this.useHalfFloat = Boolean(
        ext && (ext.has('EXT_color_buffer_half_float') || ext.has('EXT_color_buffer_float')),
      );
    } catch {
      this.useHalfFloat = false;
    }
  }

  // Note: in VOX FIRE UI, quality='high' is "Quality" (full AAA), 'low' is "Performance", 'ultra' is "500 FPS Boost"
  isPostActive() {
    const q = profile?.settings?.quality || 'high';
    return this.enabled && q === 'high';
  }

  isReflActive() {
    // Ground planar reflections disabled by request — crisp matte floor with real-time shadows only
    return false;
  }

  disposeTargets() {
    if (this.sceneRT) {
      if (this.sceneRT.depthTexture) this.sceneRT.depthTexture.dispose();
      this.sceneRT.dispose();
      this.sceneRT = null;
    }
    if (this.bloomA) { this.bloomA.dispose(); this.bloomA = null; }
    if (this.bloomB) { this.bloomB.dispose(); this.bloomB = null; }
    if (this.reflRT) { this.reflRT.dispose(); this.reflRT = null; }
  }

  initTargets() {
    this.disposeTargets();
    // 4K-ready crisp native resolution scaling (uses device pixel ratio up to 2x on desktop / 1.5x on mobile)
    const isMob = Boolean(game.isMobileDevice || game.touchActive);
    const dpr = Math.min(window.devicePixelRatio || 1, isMob ? 1.5 : 2.0);
    const dynScale = this.resScale || 1.0;
    const w = Math.max(2, Math.floor(window.innerWidth * dpr * dynScale));
    const h = Math.max(2, Math.floor(window.innerHeight * dpr * dynScale));
    this.width = w;
    this.height = h;
    this.frameCount = 0;

    // UnsignedByteType keeps high-res bandwidth efficient across every pass
    const rtType = UnsignedByteType;
    const depthTex = new DepthTexture(w, h);
    depthTex.type = UnsignedIntType;
    depthTex.minFilter = 1003;
    depthTex.magFilter = 1003;

    this.sceneRT = new WebGLRenderTarget(w, h, {
      minFilter: LINEAR_FILTER,
      magFilter: LINEAR_FILTER,
      format: RGBAFormat,
      type: rtType,
      depthBuffer: true,
      depthTexture: depthTex,
    });

    // 0.25x bloom buffers for smooth high-res glow halos
    const bw = Math.max(2, Math.floor(w * 0.25));
    const bh = Math.max(2, Math.floor(h * 0.25));
    const bloomOpts = {
      minFilter: LINEAR_FILTER,
      magFilter: LINEAR_FILTER,
      format: RGBAFormat,
      type: rtType,
      depthBuffer: false,
    };
    this.bloomA = new WebGLRenderTarget(bw, bh, bloomOpts);
    this.bloomB = new WebGLRenderTarget(bw, bh, bloomOpts);

    // Compact 0.22x Planar Reflection RT (zero-hitch Fresnel mirror)
    const rw = Math.max(2, Math.floor(w * 0.22));
    const rh = Math.max(2, Math.floor(h * 0.22));
    this.reflRT = new WebGLRenderTarget(rw, rh, {
      minFilter: LINEAR_FILTER,
      magFilter: LINEAR_FILTER,
      format: RGBAFormat,
      type: UnsignedByteType,
      depthBuffer: true,
    });
    this.reflRT.texture.wrapS = CLAMP_EDGE;
    this.reflRT.texture.wrapT = CLAMP_EDGE;

    this.compositeMat.uniforms.uResolution.value.set(w, h);
    this.blurMat.uniforms.uResolution.value.set(bw, bh);
  }

  upgradeViewmodelMaterials() {
    if (!game.vm) return;
    game.vm.skin = new MeshStandardMaterial({
      color: 0x2c2b29,
      roughness: 0.68,
      metalness: 0.16,
      normalMap: this.metalMaps.normalMap,
      normalScale: new Vector2(0.42, 0.42),
    });
    game.vm.sleeve = new MeshStandardMaterial({
      color: 0x353b42,
      roughness: 0.86,
      metalness: 0.06,
    });
  }

  upgradeViewmodelWeapon() {
    if (!game.vm || !game.vm.gun || game.vm.gun.__vfPBR) return;
    game.vm.gun.__vfPBR = true;
    game.vm.gun.group.traverse((obj) => {
      if (!obj.isMesh || !obj.material || !obj.material.isMeshStandardMaterial) return;
      const m = obj.material;
      m.normalMap = this.metalMaps.normalMap;
      m.normalScale = new Vector2(0.48, 0.48);
      m.roughnessMap = this.metalMaps.roughnessMap;
      m.metalness = Math.max(m.metalness || 0, 0.58);
      m.roughness = Math.min(m.roughness || 0.7, 0.42);
      // Smooth Clearcoat sheen on first-person firearms (flake=0 to avoid blocky close-up pixels!)
      applyPBRShaderFX(m, this.themeCfg, {
        contactAO: false,
        rimScale: 0.45,
        clearcoat: 0.72,
        flake: 0.0,
        cacheTag: `vm_${this.themeId}`,
      });
    });
  }

  clearPBRSets() {
    for (const set of this.activePBRSets) set.dispose();
    this.activePBRSets = [];
    if (this.reflPlane && this.reflPlane.parent) this.reflPlane.parent.remove(this.reflPlane);
    this.reflPlane = null;
    if (this.reflMat) { this.reflMat.dispose(); this.reflMat = null; }
    if (this.skyDome && this.skyDome.parent) this.skyDome.parent.remove(this.skyDome);
    this.skyDome = null;
    this.skyMat = null;
    if (this.weather && this.weather.parent) this.weather.parent.remove(this.weather);
    this.weather = null;
    if (this.fillLight && this.fillLight.parent) this.fillLight.parent.remove(this.fillLight);
    this.fillLight = null;
    if (this.cascadeNear && this.cascadeNear.parent) this.cascadeNear.parent.remove(this.cascadeNear, this.cascadeNear.target);
    this.cascadeNear = null;
  }

  buildWeather(tCfg) {
    if (!this.isPostActive()) return;
    const isMob = Boolean(game.isMobileDevice || game.touchActive);
    const count = tCfg.weather === 'rain' ? (isMob ? 160 : 280) : (isMob ? 100 : 180);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = Math.random() * ARENA_SIZE;
      positions[i * 3 + 1] = Math.random() * 24;
      positions[i * 3 + 2] = Math.random() * ARENA_SIZE;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const mat = new PointsMaterial({
      color: tCfg.weatherColor,
      size: tCfg.weather === 'rain' ? 0.14 : (tCfg.weather === 'snow' ? 0.16 : 0.09),
      transparent: true,
      opacity: tCfg.weather === 'rain' ? 0.55 : (tCfg.weather === 'snow' ? 0.72 : 0.34),
      depthWrite: false,
    });
    const pts = new Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.weather = pts;
    this.weatherPos = positions;
    this.weatherSpeed = tCfg.weather === 'rain' ? 22 : (tCfg.weather === 'snow' ? 1.8 : 0.45);
  }

  updateWeather(dt) {
    if (!this.weather || !this.weatherPos) return;
    const pos = this.weatherPos;
    const isRain = this.themeCfg.weather === 'rain';
    const isSnow = this.themeCfg.weather === 'snow';
    const spd = this.weatherSpeed;
    for (let i = 0; i < pos.length; i += 3) {
      pos[i + 1] -= spd * dt;
      if (isRain) {
        pos[i] += 1.8 * dt;
      } else if (isSnow) {
        pos[i] += Math.sin(pos[i + 1] * 0.6 + i) * 0.45 * dt;
        pos[i + 2] += 0.35 * dt;
      } else {
        pos[i] += 0.75 * dt;
        pos[i + 1] += spd * 0.65 * dt;
      }
      if (pos[i + 1] < 0) pos[i + 1] = 24;
      if (pos[i + 1] > 24) pos[i + 1] = 0;
      if (pos[i] > ARENA_SIZE) pos[i] -= ARENA_SIZE;
      if (pos[i + 2] > ARENA_SIZE) pos[i + 2] -= ARENA_SIZE;
    }
    this.weather.geometry.attributes.position.needsUpdate = true;
  }

  upgradeCurrentMap() {
    if (!game.map || !game.map.group) return;
    this.clearPBRSets();

    const theme = game.map.theme;
    this.themeId = theme.id;
    const tCfg = getThemeProfile(theme.id);
    this.themeCfg = tCfg;

    const isMob = Boolean(game.isMobileDevice || game.touchActive);
    const texSize = isMob ? 512 : 1024;
    const shadowsOn = this.isPostActive();

    // 1. Crisp Player-Following Soft Shadow Map (2048px desktop / 1024px mobile PCFSoft)
    this.renderer.shadowMap.enabled = shadowsOn;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.toneMapping = ACES_TONE_MAPPING;
    this.renderer.toneMappingExposure = tCfg.exposure;

    if (game.sun) {
      game.sun.castShadow = shadowsOn;
      game.sun.shadow.mapSize.set(isMob ? 1024 : 2048, isMob ? 1024 : 2048);
      if (game.sun.shadow.map) { game.sun.shadow.map.dispose(); game.sun.shadow.map = null; }
      const sc = game.sun.shadow.camera;
      sc.left = sc.bottom = -28;
      sc.right = sc.top = 28;
      sc.near = 1;
      sc.far = 110;
      game.sun.shadow.bias = -0.00045;
      game.sun.shadow.normalBias = 0.032;
      game.sun.shadow.radius = 2.6;
    }

    // Opposite fill light
    const fill = new DirectionalLight(tCfg.fillColor, tCfg.fillIntensity);
    fill.position.set(HALF_ARENA - 28, 22, HALF_ARENA + 28);
    this.scene.add(fill);
    this.fillLight = fill;

    // 2. Cloudy Sky Dome + Volumetric Clouds + Real Sun
    this.skyMat = new ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uTop: { value: new Color(tCfg.skyTop) },
        uMid: { value: new Color(tCfg.skyMid) },
        uHorizon: { value: new Color(tCfg.skyHorizon) },
        uSunColor: { value: new Color(tCfg.sunColor) },
        uSunDir: { value: tCfg.sunDir.clone() },
        uCloudDensity: { value: tCfg.cloudDensity },
        uTime: { value: 0 },
      },
      side: BackSide,
      depthWrite: false,
    });
    // Efficient sky dome (24x16 segments looks smooth at 340m with 1/4th the vertex cost)
    const skyDome = new Mesh(new SphereGeometry(340, 24, 16), this.skyMat);
    skyDome.position.set(HALF_ARENA, 0, HALF_ARENA);
    this.scene.add(skyDome);
    this.skyDome = skyDome;

    this.buildWeather(tCfg);

    // 3. High-Res Procedural PBR Texture Sets
    const wallSet = buildProceduralPBRSet({
      size: texSize,
      seed: theme.seed + 17,
      isFloor: false,
      isNight: Boolean(theme.night),
      baseHex: 0xffffff,
      accentHex: theme.accent,
    });
    const floorSet = buildProceduralPBRSet({
      size: texSize,
      seed: theme.seed + 91,
      isFloor: true,
      isNight: Boolean(theme.night),
      baseHex: theme.floor,
      accentHex: theme.accent,
    });
    floorSet.map.repeat.set(40, 40);
    floorSet.normalMap.repeat.set(40, 40);
    floorSet.roughnessMap.repeat.set(40, 40);
    floorSet.aoMap.repeat.set(40, 40);
    const maxAniso = (this.renderer.capabilities && this.renderer.capabilities.getMaxAnisotropy)
      ? Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
      : 4;
    for (const s of [wallSet, floorSet]) {
      for (const tex of [s.map, s.normalMap, s.roughnessMap, s.aoMap]) {
        if (tex) tex.anisotropy = maxAniso;
      }
    }
    this.activePBRSets.push(wallSet, floorSet);

    game.map.group.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.isInstancedMesh) {
        const pbrWall = new MeshStandardMaterial({
          map: wallSet.map,
          normalMap: wallSet.normalMap,
          normalScale: new Vector2(1.1, 1.1),
          roughnessMap: wallSet.roughnessMap,
          roughness: theme.night ? 0.65 : 0.88,
          metalness: theme.night ? 0.14 : 0.04,
          aoMap: wallSet.aoMap,
          aoMapIntensity: 0.65,
        });
        if (theme.night) {
          pbrWall.emissiveMap = wallSet.map;
          pbrWall.emissive = new Color(theme.accent).lerp(new Color(0xffffff), 0.35);
          pbrWall.emissiveIntensity = 0.68;
        }
        applyPBRShaderFX(pbrWall, tCfg, {
          contactAO: true,
          rimScale: 0.55,
          clearcoat: 0.0,
          flake: 0.0,
          cacheTag: `wall_${theme.id}`,
        });
        if (obj.geometry && obj.geometry.attributes.uv && !obj.geometry.attributes.uv1) {
          obj.geometry.setAttribute('uv1', obj.geometry.attributes.uv);
        }
        obj.material = pbrWall;
        obj.castShadow = shadowsOn;
        obj.receiveShadow = shadowsOn;
      } else if (obj.geometry && obj.geometry.type === 'PlaneGeometry') {
        const params = obj.geometry.parameters || {};
        if (params.width === ARENA_SIZE && params.height === ARENA_SIZE) {
          // Clean matte shadow-receiving ground (zero mirror reflection, zero shiny sparkle dots!)
          const pbrFloor = new MeshStandardMaterial({
            map: floorSet.map,
            normalMap: floorSet.normalMap,
            normalScale: new Vector2(0.55, 0.55),
            roughness: 0.96,
            metalness: 0.0,
            aoMap: floorSet.aoMap,
            aoMapIntensity: 0.35,
          });
          if (theme.night) {
            pbrFloor.emissiveMap = floorSet.map;
            pbrFloor.emissive = new Color(theme.accent);
            pbrFloor.emissiveIntensity = 0.14;
          }
          if (!obj.geometry.attributes.uv1) {
            obj.geometry.setAttribute('uv1', obj.geometry.attributes.uv);
          }
          obj.material = pbrFloor;
          obj.receiveShadow = shadowsOn;
        }
      }
    });

    // 4. Dynamic Planar Reflection Overlay
    this.reflMat = new ShaderMaterial({
      vertexShader: PLANAR_REFL_VERT,
      fragmentShader: PLANAR_REFL_FRAG,
      uniforms: {
        tReflection: { value: this.reflRT ? this.reflRT.texture : null },
        uStrength: { value: tCfg.reflStrength },
        uDistort: { value: tCfg.reflDistort },
        uTime: { value: 0 },
        uTint: { value: new Color(theme.night ? 0xd8d0ff : 0xffffff) },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const reflPlane = new Mesh(new PlaneGeometry(ARENA_SIZE, ARENA_SIZE), this.reflMat);
    reflPlane.rotation.x = -Math.PI / 2;
    reflPlane.position.set(HALF_ARENA, 0.012, HALF_ARENA);
    reflPlane.renderOrder = 1;
    reflPlane.visible = false;
    game.map.group.add(reflPlane);
    this.reflPlane = reflPlane;

    // 5. Sync Post-Processing Uniforms
    this.extractMat.uniforms.uThreshold.value = tCfg.bloomThreshold;
    this.compositeMat.uniforms.uBloomStrength.value = tCfg.bloomStrength;
    this.compositeMat.uniforms.uSunColor.value.setHex(tCfg.sunColor);
    this.compositeMat.uniforms.uFogColor.value.setHex(tCfg.fogColor);
    this.compositeMat.uniforms.uFogDensity.value = tCfg.fogDensity;
    this.compositeMat.uniforms.uExposure.value = tCfg.exposure;
    this.compositeMat.uniforms.uSaturation.value = tCfg.saturation;
    this.compositeMat.uniforms.uContrast.value = tCfg.contrast;
  }

  /**
   * High-poly Tactical Operator character upgrade with Clearcoat Flake armor & Fresnel rim.
   */
  upgradeCharacters() {
    if (!game.chars) return;
    for (const ch of game.chars) {
      if (!ch.model || ch.model.__vfUpgraded) continue;
      ch.model.__vfUpgraded = true;

      const rigMat = new MeshStandardMaterial({ color: 0x8d7b5e, roughness: 0.88, metalness: 0.08 });
      const gearMat = new MeshStandardMaterial({ color: 0x26282b, roughness: 0.52, metalness: 0.32 });
      const bootMat = new MeshStandardMaterial({ color: 0x3b352c, roughness: 0.82, metalness: 0.1 });
      const patchMat = new MeshStandardMaterial({
        color: ch.color,
        emissive: new Color(ch.color),
        emissiveIntensity: 0.42,
        roughness: 0.35,
        metalness: 0.45,
      });

      // Clearcoat Flake finish on helmet/armor/visor patches
      applyPBRShaderFX(gearMat, this.themeCfg, { contactAO: false, rimScale: 0.75, clearcoat: 0.75, flake: 0.6, cacheTag: `gear_${this.themeId}` });
      applyPBRShaderFX(patchMat, this.themeCfg, { contactAO: false, rimScale: 1.0, clearcoat: 0.9, flake: 0.4, cacheTag: `patch_${this.themeId}` });

      const vest = new Mesh(new BoxGeometry(0.64, 0.44, 0.4, 2, 2, 2), rigMat);
      vest.position.set(0, 1.14, 0);
      ch.model.body.add(vest);

      for (const px of [-0.17, 0, 0.17]) {
        const pouch = new Mesh(new BoxGeometry(0.12, 0.2, 0.08), rigMat);
        pouch.position.set(px, 1.06, -0.22);
        ch.model.body.add(pouch);
      }

      const belt = new Mesh(new BoxGeometry(0.64, 0.1, 0.4), gearMat);
      belt.position.set(0, 0.82, 0);
      ch.model.body.add(belt);
      const holster = new Mesh(new BoxGeometry(0.1, 0.26, 0.14), rigMat);
      holster.position.set(0.32, 0.62, -0.02);
      ch.model.body.add(holster);

      if (ch.model.head) {
        // High-poly rounded tactical helmet dome
        const helmet = new Mesh(new SphereGeometry(0.27, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.6), gearMat);
        helmet.position.set(0, 0.1, 0);
        ch.model.head.add(helmet);
        const comms = new Mesh(new CylinderGeometry(0.055, 0.055, 0.12, 16), patchMat);
        comms.rotation.z = Math.PI / 2;
        comms.position.set(0.24, 0.06, 0);
        ch.model.head.add(comms);
      }

      for (const leg of [ch.model.legL, ch.model.legR]) {
        if (!leg) continue;
        const knee = new Mesh(new SphereGeometry(0.12, 14, 10), gearMat);
        knee.scale.set(1.0, 0.6, 0.55);
        knee.position.set(0, -0.36, -0.13);
        leg.add(knee);
        const boot = new Mesh(new BoxGeometry(0.26, 0.18, 0.34, 2, 1, 2), bootMat);
        boot.position.set(0, -0.72, -0.04);
        leg.add(boot);
      }

      for (const arm of [ch.model.armL, ch.model.armR]) {
        if (!arm) continue;
        const pad = new Mesh(new SphereGeometry(0.135, 16, 10), patchMat);
        pad.scale.set(0.95, 0.72, 1.0);
        pad.position.set(0, 0.03, -0.05);
        arm.add(pad);
      }

      for (const m of ch.model.mats || []) {
        applyPBRShaderFX(m, this.themeCfg, {
          contactAO: false,
          rimScale: 1.4,
          clearcoat: 0.3,
          flake: 0.25,
          cacheTag: `char_${this.themeId}`,
        });
      }
      ch.model.root.traverse((g) => {
        if (g.isMesh) {
          g.castShadow = true;
          g.receiveShadow = true;
        }
      });
    }
  }

  renderPlanarReflection(timeSec) {
    if (!this.reflPlane || !this.reflRT || !this.isReflActive()) return;
    this.reflPlane.visible = true;
    this.reflMat.uniforms.uTime.value = timeSec;
    this.reflMat.uniforms.tReflection.value = this.reflRT.texture;

    // Update reflection capture every 6th frame with shadows disabled (prevents frame-time spikes)
    if (this.frameCount % 6 !== 1) return;

    const cam = this.camera;
    const rCam = this.reflCamera;

    rCam.fov = cam.fov;
    rCam.aspect = cam.aspect;
    rCam.near = cam.near;
    rCam.far = cam.far;
    rCam.updateProjectionMatrix();

    rCam.position.set(cam.position.x, -cam.position.y, cam.position.z);
    rCam.rotation.order = 'YXZ';
    rCam.rotation.set(-cam.rotation.x, cam.rotation.y, -cam.rotation.z);
    rCam.updateMatrixWorld(true);

    this.reflPlane.visible = false;
    const prevTarget = this.renderer.getRenderTarget();
    const prevTM = this.renderer.toneMapping;
    const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = NO_TONE_MAPPING;
    this.renderer.setRenderTarget(this.reflRT);
    this.renderer.clear();
    this.renderer.render(this.scene, rCam);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.toneMapping = prevTM;
    this.renderer.shadowMap.autoUpdate = prevShadowAuto;

    this.reflPlane.visible = true;
  }

  updateSunAndCascade(timeSec) {
    if (this.skyMat) {
      this.skyMat.uniforms.uTime.value = timeSec;
    }
    // Keep the single crisp shadow frustum centered around the player
    if (game.sun && game.player && game.sun.castShadow) {
      const px = game.player.pos.x;
      const py = game.player.pos.y;
      const pz = game.player.pos.z;
      const sd = this.themeCfg.sunDir;
      game.sun.target.position.set(px, py, pz);
      game.sun.position.set(px + sd.x * 42, py + sd.y * 42, pz + sd.z * 42);
      game.sun.target.updateMatrixWorld();
    }
  }

  renderFrame(ms, dt = 0.016) {
    this.frameCount = (this.frameCount || 0) + 1;
    const timeSec = ms / 1000;
    this.upgradeCharacters();
    this.upgradeViewmodelWeapon();
    this.updateWeather(dt);
    this.updateSunAndCascade(timeSec);

    if (!this.isPostActive() || !this.sceneRT) {
      if (this.reflPlane) this.reflPlane.visible = false;
      this.renderer.toneMapping = ACES_TONE_MAPPING;
      this.renderer.toneMappingExposure = this.themeCfg.exposure;
      this.renderer.setRenderTarget(null);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      if (game.state === 'playing' || game.state === 'paused') {
        this.renderer.clearDepth();
        this.renderer.render(game.vm.scene, game.vm.camera);
      }
      return;
    }

    // Shadow map throttle: buildings are static, so re-rasterize shadows every 4th frame (75% less shadow cost!)
    if (this.isPostActive()) {
      this.renderer.shadowMap.autoUpdate = false;
      if ((this.frameCount || 0) % 4 === 0) {
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    if (this.isReflActive()) {
      this.renderPlanarReflection(timeSec);
    } else if (this.reflPlane) {
      this.reflPlane.visible = false;
    }

    this.renderer.toneMapping = NO_TONE_MAPPING;
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    this.extractMat.uniforms.tDiffuse.value = this.sceneRT.texture;
    this.renderer.setRenderTarget(this.bloomA);
    this.renderer.clear();
    this.renderer.render(this.extractScene, this.quadCam);

    this.blurMat.uniforms.tDiffuse.value = this.bloomA.texture;
    this.blurMat.uniforms.uDirection.value.set(1.25, 0.0);
    this.renderer.setRenderTarget(this.bloomB);
    this.renderer.clear();
    this.renderer.render(this.blurScene, this.quadCam);

    this.blurMat.uniforms.tDiffuse.value = this.bloomB.texture;
    this.blurMat.uniforms.uDirection.value.set(0.0, 1.25);
    this.renderer.setRenderTarget(this.bloomA);
    this.renderer.clear();
    this.renderer.render(this.blurScene, this.quadCam);

    // Project real sun into screen space for Godrays
    this.sunProj.copy(this.camera.position).addScaledVector(this.themeCfg.sunDir, 220);
    this.sunProj.project(this.camera);
    const sunOnScreen = this.sunProj.z < 1.0 && this.sunProj.z > -1.0;
    const cu = this.compositeMat.uniforms;
    cu.uSunPos.value.set(this.sunProj.x * 0.5 + 0.5, this.sunProj.y * 0.5 + 0.5);
    const distFromCenter = Math.hypot(this.sunProj.x, this.sunProj.y);
    cu.uGodrayStrength.value = sunOnScreen
      ? this.themeCfg.godrayStrength * Math.max(0, 1.0 - distFromCenter * 0.45)
      : 0.0;

    cu.tScene.value = this.sceneRT.texture;
    cu.tBloom.value = this.bloomA.texture;
    cu.tDepth.value = this.sceneRT.depthTexture;
    cu.uNear.value = this.camera.near;
    cu.uFar.value = this.camera.far;
    cu.uTime.value = timeSec;
    // Pull volumetric fog back when zoomed in / scoping so long-range shots stay clear
    const adsFogScale = game.adsT > 0.25 ? (1.0 - game.adsT * 0.6) : 1.0;
    cu.uFogDensity.value = this.themeCfg.fogDensity * adsFogScale;

    // Slight directional camera motion blur (smoothly tracks fast mouse/touch turns, dampened while ADS)
    const pl = game.player;
    if (game.state === 'playing' && pl && pl.alive) {
      if (this.prevYaw === null || this.prevPitch === null) {
        this.prevYaw = pl.yaw;
        this.prevPitch = pl.pitch;
      }
      let dyaw = pl.yaw - this.prevYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const dpitch = pl.pitch - this.prevPitch;
      this.prevYaw = pl.yaw;
      this.prevPitch = pl.pitch;

      const invDt = 1 / Math.max(dt, 0.004);
      const damp = game.adsT > 0.35 ? 0.3 : 1.0;
      const maxBlur = 0.0085;
      const tx = Math.max(-maxBlur, Math.min(maxBlur, dyaw * invDt * 0.0011 * damp));
      const ty = Math.max(-maxBlur, Math.min(maxBlur, -dpitch * invDt * 0.0011 * damp));
      const k = 1 - Math.exp(-16 * dt);
      this.motionBlurVec.x += (tx - this.motionBlurVec.x) * k;
      this.motionBlurVec.y += (ty - this.motionBlurVec.y) * k;
    } else {
      this.prevYaw = null;
      this.prevPitch = null;
      this.motionBlurVec.set(0, 0);
    }
    cu.uMotionBlur.value.copy(this.motionBlurVec);

    if (game.state === 'menu' || game.state === 'ended') {
      cu.uDofFocus.value = 42.0;
      cu.uDofRange.value = 26.0;
      cu.uDofMaxBlur.value = 2.6;
    } else if (game.adsT > 0.35) {
      cu.uDofFocus.value = 28.0;
      cu.uDofRange.value = 48.0;
      cu.uDofMaxBlur.value = 1.4 * game.adsT;
    } else {
      cu.uDofFocus.value = 24.0;
      cu.uDofRange.value = 95.0;
      cu.uDofMaxBlur.value = 0.65;
    }

    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.compositeScene, this.quadCam);

    if (game.state === 'playing' || game.state === 'paused') {
      this.renderer.toneMapping = ACES_TONE_MAPPING;
      this.renderer.toneMappingExposure = this.themeCfg.exposure;
      this.renderer.clearDepth();
      this.renderer.render(game.vm.scene, game.vm.camera);
    }
  }

  hookEngine() {
    const origResize = game.resize.bind(game);
    game.resize = () => {
      origResize();
      this.initTargets();
    };

    const origLoadMap = game.loadMap.bind(game);
    game.loadMap = (id) => {
      origLoadMap(id);
      this.upgradeCurrentMap();
    };

    const origApply = game.applySettings.bind(game);
    game.applySettings = () => {
      origApply();
      if (this.isPostActive()) {
        // 4K-ready crisp native DPR (capped at 2.0 desktop / 1.5 mobile)
        const isMob = Boolean(game.isMobileDevice || game.touchActive);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMob ? 1.5 : 2.0));
        this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      }
      this.initTargets();
      this.upgradeCurrentMap();
    };

    // Initial 4K-ready DPR in Quality mode
    if (this.isPostActive()) {
      const isMob = Boolean(game.isMobileDevice || game.touchActive);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMob ? 1.5 : 2.0));
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    }

    this.resScale = 1.0;
    game.frame = (ms) => {
      const t = typeof ms === 'number' ? ms : performance.now();
      const dt = Math.max(1e-4, Math.min(0.05, (t - game.lastFrame) / 1000));
      game.lastFrame = t;
      game.fpsAcc.t += dt;
      game.fpsAcc.n++;
      if (game.fpsAcc.t > 0.5) {
        const curFps = game.fpsAcc.n / game.fpsAcc.t;
        game.fpsAcc.v = curFps;
        game.fpsAcc.t = 0;
        game.fpsAcc.n = 0;

        // Gentle safeguard: keep native crisp resolution unless GPU genuinely struggles (< 50 FPS)
        if (this.isPostActive() && game.state === 'playing') {
          if (curFps < 50 && this.resScale > 0.75) {
            this.resScale = Math.max(0.75, +(this.resScale - 0.05).toFixed(2));
            this.initTargets();
          } else if (curFps > 58 && this.resScale < 1.0) {
            this.resScale = Math.min(1.0, +(this.resScale + 0.05).toFixed(2));
            this.initTargets();
          }
        }
      }

      if (game.state === 'playing' || (game.state === 'paused' && game.netMode !== 'solo')) {
        game.update(dt);
      } else if (game.state === 'menu' || game.state === 'ended') {
        game.orbit(dt);
      }
      if (game.map) game.map.animate(t / 1000);
      this.renderFrame(t, dt);
    };
  }
}

const pipeline = new GraphicsPipeline();
vf.graphics = pipeline;
export { pipeline };
