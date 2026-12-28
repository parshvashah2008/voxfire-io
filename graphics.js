/**
 * VOXFIRE.io — Next-Gen Tactical WebGL2 Rendering Pipeline (graphics.js)
 *
 * Implements:
 *  1. High-Resolution Procedural PBR Textures (512px desktop / 256px mobile fBm + cracks + weathering)
 *  2. Tangent-Space Normal Mapping (Sobel derivatives)
 *  3. Roughness & Ambient Occlusion Mapping (+ world-space floor contact AO + screen radial AO)
 *  4. Real-Time Soft Directional Shadows (PCFSoftShadowMap + 3-point lighting fill)
 *  5. Realistic Planar Floor Reflections (mirrored virtual camera + Schlick Fresnel + ripples)
 *  6. Dynamic Sky Dome & Atmospheric Weather (Rain / Snow / Desert Dust / Sunlit Haze)
 *  7. Tactical Operator Character Upgrade (Plate carrier, mag pouches, helmet/beanie, holster, boots)
 *  8. Tactical Gunmetal PBR Viewmodel & Padded Gloves
 *  9. Depth of Field (real DepthTexture linearized CoC bokeh)
 * 10. Fresnel Rim Light + Emissive Bloom + ACES Filmic Tone Mapping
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
  Group,
  BoxGeometry,
  SphereGeometry,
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

const ARENA_SIZE = 60; // 40 cells * 1.5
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
    rimStrength: 0.42,
    rimPower: 2.8,
    fillColor: 0x7ba4d9,
    fillIntensity: 0.42,
    skyTop: 0x3b6ea5,
    skyMid: 0x8bb8e8,
    skyHorizon: 0xdbe6f2,
    sunColor: 0xfff3dc,
    sunDir: new Vector3(-0.35, 0.52, -0.78).normalize(),
    reflStrength: 0.24,
    reflDistort: 0.0038,
    floorRoughness: 0.36,
    wallRoughness: 0.72,
    normalScale: 1.25,
    bloomThreshold: 0.88,
    bloomStrength: 0.44,
    exposure: 1.08,
    saturation: 1.08,
    contrast: 1.05,
    weather: 'haze',
    weatherColor: 0xf4f7fb,
  },
  dust: {
    rimColor: 0xffd28a,
    rimStrength: 0.46,
    rimPower: 2.6,
    fillColor: 0xc9a072,
    fillIntensity: 0.38,
    skyTop: 0x4f789e,
    skyMid: 0xcfa97e,
    skyHorizon: 0xf3dcc0,
    sunColor: 0xffdfa8,
    sunDir: new Vector3(0.45, 0.48, -0.75).normalize(),
    reflStrength: 0.1,
    reflDistort: 0.0055,
    floorRoughness: 0.78,
    wallRoughness: 0.85,
    normalScale: 1.45,
    bloomThreshold: 0.9,
    bloomStrength: 0.38,
    exposure: 1.05,
    saturation: 1.12,
    contrast: 1.06,
    weather: 'dust',
    weatherColor: 0xecd0a1,
  },
  neon: {
    rimColor: 0xff2bd6,
    rimStrength: 0.82,
    rimPower: 2.35,
    fillColor: 0x2688ff,
    fillIntensity: 0.48,
    skyTop: 0x060714,
    skyMid: 0x161233,
    skyHorizon: 0x3b184a,
    sunColor: 0x7fd4ff,
    sunDir: new Vector3(-0.4, 0.6, -0.7).normalize(),
    reflStrength: 0.58,
    reflDistort: 0.0028,
    floorRoughness: 0.18,
    wallRoughness: 0.36,
    normalScale: 1.3,
    bloomThreshold: 0.6,
    bloomStrength: 0.76,
    exposure: 1.2,
    saturation: 1.2,
    contrast: 1.08,
    weather: 'rain',
    weatherColor: 0xaad8ff,
  },
  frost: {
    rimColor: 0xaee8ff,
    rimStrength: 0.54,
    rimPower: 2.65,
    fillColor: 0x8cb8d6,
    fillIntensity: 0.46,
    skyTop: 0x4f759c,
    skyMid: 0x9ec0de,
    skyHorizon: 0xe6f0fa,
    sunColor: 0xe8f6ff,
    sunDir: new Vector3(-0.3, 0.42, -0.85).normalize(),
    reflStrength: 0.4,
    reflDistort: 0.003,
    floorRoughness: 0.2,
    wallRoughness: 0.5,
    normalScale: 1.1,
    bloomThreshold: 0.84,
    bloomStrength: 0.46,
    exposure: 1.06,
    saturation: 1.07,
    contrast: 1.05,
    weather: 'snow',
    weatherColor: 0xffffff,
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

      // Subtle ridge weathering / micro cracks
      const crackRaw = Math.abs(nMid - 0.5);
      const crack = crackRaw < 0.025 ? 0.45 + (crackRaw / 0.025) * 0.55 : 1.0;

      // Grout / panel border bevel
      const edgeX = Math.min(x, size - 1 - x);
      const edgeY = Math.min(y, size - 1 - y);
      const edge = Math.min(edgeX, edgeY);
      const bevelWidth = isFloor ? Math.round(size * 0.032) : Math.round(size * 0.045);
      const bevel = edge < bevelWidth ? 0.28 + 0.72 * (edge / bevelWidth) : 1.0;

      let subGroove = 1.0;
      if (!isFloor) {
        const half = Math.floor(size / 2);
        const quarter = Math.floor(size / 4);
        const subY = y % half;
        const subX = (x + (y >= half ? quarter : 0)) % half;
        if (subY < 3 || subX < 3) subGroove = 0.56;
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

  const sampleH = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };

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
          r = accCol.r * 0.88;
          g = accCol.g * 0.88;
          b = accCol.b * 0.88;
        } else {
          r = baseCol.r * tone * (0.7 + 0.3 * seam);
          g = baseCol.g * tone * (0.7 + 0.3 * seam);
          b = baseCol.b * tone * (0.7 + 0.3 * seam);
        }
      } else {
        const lum = isNight
          ? (seam < 0.4 ? 0.94 : 0.25 + h * 0.34)
          : (0.74 + h * 0.38) * grime * (0.68 + 0.32 * seam);
        r = lum;
        g = lum;
        b = lum;
      }
      dMap.data[p] = Math.min(255, Math.max(0, Math.round(r * 255)));
      dMap.data[p + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      dMap.data[p + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      dMap.data[p + 3] = 255;

      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const ri = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const bo = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dx = ((tr + 2 * ri + br) - (tl + 2 * l + bl)) * normalStrength;
      const dy = ((bl + 2 * bo + br) - (tl + 2 * t + tr)) * normalStrength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);
      dNormal.data[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dNormal.data[p + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dNormal.data[p + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dNormal.data[p + 3] = 255;

      let roughVal;
      if (isFloor) {
        const puddle = h < 0.42 ? 0.3 : 1.0;
        roughVal = (isNight ? 0.24 : 0.6) * puddle + (1.0 - seam) * 0.35;
      } else {
        roughVal = (isNight ? 0.4 : 0.7) + (0.5 - h) * 0.26 + (1.0 - seam) * 0.22;
      }
      const rByte = Math.min(255, Math.max(18, Math.round(roughVal * 255)));
      dRough.data[p] = rByte;
      dRough.data[p + 1] = rByte;
      dRough.data[p + 2] = rByte;
      dRough.data[p + 3] = 255;

      const aoVal = Math.min(1.0, Math.max(0.24, (0.5 + 0.5 * seam) * (0.72 + 0.28 * h)));
      const aoByte = Math.round(aoVal * 255);
      dAO.data[p] = aoByte;
      dAO.data[p + 1] = aoByte;
      dAO.data[p + 2] = aoByte;
      dAO.data[p + 3] = 255;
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
      this.map.dispose();
      this.normalMap.dispose();
      this.roughnessMap.dispose();
      this.aoMap.dispose();
    },
  };
}

/**
 * Generates brushed gunmetal normal & roughness textures for realistic firearms (HK416/AK/SCAR style).
 */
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
      const h = streak * 0.7 + micro;
      const dy = (hash2D(0, y + 1, 881) - streak) * 1.4;
      const inv = 1.0 / Math.hypot(0, dy, 1.0);
      dn.data[p] = 128;
      dn.data[p + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      dn.data[p + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      dn.data[p + 3] = 255;

      const rByte = Math.round((0.28 + h * 0.34) * 255);
      dr.data[p] = rByte;
      dr.data[p + 1] = rByte;
      dr.data[p + 2] = rByte;
      dr.data[p + 3] = 255;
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

/* ============================== 3. GLSL SHADERS ============================== */

function applyFresnelAndContactAO(mat, themeCfg, { contactAO = true, rimScale = 1.0, cacheTag = 'world' } = {}) {
  const rimCol = new Color(themeCfg.rimColor);
  mat.customProgramCacheKey = () => `voxfire_pbr_${cacheTag}_${contactAO ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: rimCol };
    shader.uniforms.uRimStrength = { value: themeCfg.rimStrength * rimScale };
    shader.uniforms.uRimPower = { value: themeCfg.rimPower };
    shader.uniforms.uContactAO = { value: contactAO ? 1.0 : 0.0 };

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
        varying vec3 vVfWorldPos;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `if (uContactAO > 0.5) {
          float vfGroundAO = mix(0.66, 1.0, smoothstep(0.0, 1.5, vVfWorldPos.y));
          gl_FragColor.rgb *= vfGroundAO;
        }
        vec3 vfN = normalize(normal);
        vec3 vfV = normalize(vViewPosition);
        float vfRim = pow(clamp(1.0 - max(dot(vfN, vfV), 0.0), 0.0, 1.0), uRimPower);
        gl_FragColor.rgb += uRimColor * vfRim * uRimStrength;
        #include <dithering_fragment>`,
      );
  };
  mat.needsUpdate = true;
}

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
  varying vec3 vDir;

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
    col = mix(col, uTop, smoothstep(0.22, 0.9, h));

    // Atmospheric sun/moon glow disk
    float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
    col += uSunColor * pow(sunAmt, 12.0) * 0.26;
    col += uSunColor * pow(sunAmt, 220.0) * 1.1;

    gl_FragColor = vec4(col, 1.0);
  }
`;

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

    float coc = 0.0;
    if (uDofMaxBlur > 0.001) {
      float diff = abs(dist - uDofFocus);
      coc = clamp((diff - uDofRange * 0.25) / max(uDofRange, 0.01), 0.0, 1.0);
      float radial = length(vUv - 0.5);
      coc *= mix(0.25, 1.0, smoothstep(0.12, 0.48, radial));
      coc *= uDofMaxBlur;
    }

    vec3 col;
    if (coc > 0.08) {
      vec2 r = texel * coc;
      col = texture2D(tScene, vUv).rgb * 0.22;
      col += texture2D(tScene, vUv + vec2(r.x, 0.0)).rgb * 0.13;
      col += texture2D(tScene, vUv - vec2(r.x, 0.0)).rgb * 0.13;
      col += texture2D(tScene, vUv + vec2(0.0, r.y)).rgb * 0.13;
      col += texture2D(tScene, vUv - vec2(0.0, r.y)).rgb * 0.13;
      col += texture2D(tScene, vUv + vec2(r.x, r.y) * 0.72).rgb * 0.065;
      col += texture2D(tScene, vUv + vec2(-r.x, r.y) * 0.72).rgb * 0.065;
      col += texture2D(tScene, vUv + vec2(r.x, -r.y) * 0.72).rgb * 0.065;
      col += texture2D(tScene, vUv + vec2(-r.x, -r.y) * 0.72).rgb * 0.065;
    } else {
      col = texture2D(tScene, vUv).rgb;
    }

    col += texture2D(tBloom, vUv).rgb * uBloomStrength;

    vec2 vigUv = (vUv - 0.5) * 1.45;
    float aoVig = 1.0 - smoothstep(0.55, 1.45, dot(vigUv, vigUv)) * uAOStrength;
    col *= aoVig;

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
    uv += vec2(wave + fine, wave - fine) * uDistort;
    uv = clamp(uv, 0.002, 0.998);

    vec3 refl = texture2D(tReflection, uv).rgb;
    vec3 V = normalize(cameraPosition - vWorldPos);
    float NoV = clamp(V.y, 0.0, 1.0);
    float fresnel = 0.14 + 0.86 * pow(1.0 - NoV, 3.2);

    float fx = smoothstep(0.0, 4.0, vWorldPos.x) * smoothstep(60.0, 56.0, vWorldPos.x);
    float fz = smoothstep(0.0, 4.0, vWorldPos.z) * smoothstep(60.0, 56.0, vWorldPos.z);

    float alpha = clamp(uStrength * fresnel * fx * fz, 0.0, 0.78);
    gl_FragColor = vec4(refl * uTint, alpha);
  }
`;

/* ============================== 4. PIPELINE CONTROLLER ============================== */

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
    this.skyDome = null;
    this.weather = null;
    this.weatherPos = null;
    this.weatherSpeed = 0.8;
    this.metalMaps = buildBrushedMetalMaps(128);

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

  isPostActive() {
    const q = profile?.settings?.quality || 'high';
    return this.enabled && q !== 'low';
  }

  isReflActive() {
    const q = profile?.settings?.quality || 'high';
    const isMob = Boolean(game.isMobileDevice || game.touchActive);
    if (!this.enabled || q === 'low' || (isMob && q !== 'ultra')) return false;
    return this.themeCfg.reflStrength > 0.05;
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
    const dpr = Math.min(this.renderer.getPixelRatio ? this.renderer.getPixelRatio() : 1, 2);
    const w = Math.max(2, Math.floor(window.innerWidth * dpr));
    const h = Math.max(2, Math.floor(window.innerHeight * dpr));
    this.width = w;
    this.height = h;

    const rtType = this.useHalfFloat ? HalfFloatType : UnsignedByteType;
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

    const rw = Math.max(2, Math.floor(w * 0.5));
    const rh = Math.max(2, Math.floor(h * 0.5));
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

  /**
   * Upgrades first-person viewmodel hands/gloves to tactical padded combat gloves & dark jacket sleeves.
   */
  upgradeViewmodelMaterials() {
    if (!game.vm) return;
    // Tactical combat gloves (charcoal fabric with subtle leather sheen)
    game.vm.skin = new MeshStandardMaterial({
      color: 0x2c2b29,
      roughness: 0.72,
      metalness: 0.14,
      normalMap: this.metalMaps.normalMap,
      normalScale: new Vector2(0.4, 0.4),
    });
    // Dark tactical slate sleeve
    game.vm.sleeve = new MeshStandardMaterial({
      color: 0x353b42,
      roughness: 0.88,
      metalness: 0.05,
    });
  }

  /**
   * Applies brushed gunmetal PBR normal/roughness maps and Fresnel rim glow to active viewmodel weapon.
   */
  upgradeViewmodelWeapon() {
    if (!game.vm || !game.vm.gun || game.vm.gun.__vfPBR) return;
    game.vm.gun.__vfPBR = true;
    game.vm.gun.group.traverse((obj) => {
      if (!obj.isMesh || !obj.material || !obj.material.isMeshStandardMaterial) return;
      const m = obj.material;
      m.normalMap = this.metalMaps.normalMap;
      m.normalScale = new Vector2(0.45, 0.45);
      m.roughnessMap = this.metalMaps.roughnessMap;
      m.metalness = Math.max(m.metalness || 0, 0.52);
      m.roughness = Math.min(m.roughness || 0.7, 0.48);
      applyFresnelAndContactAO(m, this.themeCfg, {
        contactAO: false,
        rimScale: 0.55,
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
    if (this.weather && this.weather.parent) this.weather.parent.remove(this.weather);
    this.weather = null;
    if (this.fillLight && this.fillLight.parent) this.fillLight.parent.remove(this.fillLight);
    this.fillLight = null;
  }

  buildWeather(tCfg) {
    const q = profile?.settings?.quality || 'high';
    if (q === 'low') return;
    const isMob = Boolean(game.isMobileDevice || game.touchActive);
    const count = tCfg.weather === 'rain' ? (isMob ? 350 : 900) : (isMob ? 180 : 420);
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
      opacity: tCfg.weather === 'rain' ? 0.55 : (tCfg.weather === 'snow' ? 0.72 : 0.32),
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
    const texSize = isMob ? 256 : 512;

    // 1. Real-time Soft Directional Shadows + Three-Point Fill Light
    const q = profile?.settings?.quality || 'high';
    const shadowsOn = q !== 'low';
    this.renderer.shadowMap.enabled = shadowsOn;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.toneMapping = ACES_TONE_MAPPING;
    this.renderer.toneMappingExposure = tCfg.exposure;

    if (game.sun) {
      game.sun.castShadow = shadowsOn;
      const smSize = isMob ? 1024 : 2048;
      if (game.sun.shadow.mapSize.x !== smSize) {
        game.sun.shadow.mapSize.set(smSize, smSize);
        if (game.sun.shadow.map) {
          game.sun.shadow.map.dispose();
          game.sun.shadow.map = null;
        }
      }
      game.sun.shadow.bias = -0.00045;
      game.sun.shadow.normalBias = 0.035;
      game.sun.shadow.radius = 3.0;
    }

    // Opposite cool/warm fill directional light for dramatic AAA contrast
    const fill = new DirectionalLight(tCfg.fillColor, tCfg.fillIntensity);
    fill.position.set(HALF_ARENA - 28, 22, HALF_ARENA + 28);
    this.scene.add(fill);
    this.fillLight = fill;

    // 2. Atmospheric Sky Dome with Sun/Moon Disk
    const skyMat = new ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uTop: { value: new Color(tCfg.skyTop) },
        uMid: { value: new Color(tCfg.skyMid) },
        uHorizon: { value: new Color(tCfg.skyHorizon) },
        uSunColor: { value: new Color(tCfg.sunColor) },
        uSunDir: { value: tCfg.sunDir.clone() },
      },
      side: BackSide,
      depthWrite: false,
    });
    const skyDome = new Mesh(new SphereGeometry(320, 24, 16), skyMat);
    skyDome.position.set(HALF_ARENA, 0, HALF_ARENA);
    this.scene.add(skyDome);
    this.skyDome = skyDome;

    // 3. Dynamic Weather / Environmental Particles
    this.buildWeather(tCfg);

    // 4. High-Res Procedural PBR Texture Sets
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
    this.activePBRSets.push(wallSet, floorSet);

    game.map.group.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.isInstancedMesh) {
        const pbrWall = new MeshStandardMaterial({
          map: wallSet.map,
          normalMap: wallSet.normalMap,
          normalScale: new Vector2(tCfg.normalScale, tCfg.normalScale),
          roughnessMap: wallSet.roughnessMap,
          roughness: tCfg.wallRoughness,
          metalness: theme.night ? 0.34 : 0.1,
          aoMap: wallSet.aoMap,
          aoMapIntensity: 0.78,
        });
        if (theme.night) {
          pbrWall.emissiveMap = wallSet.map;
          pbrWall.emissive = new Color(theme.accent).lerp(new Color(0xffffff), 0.35);
          pbrWall.emissiveIntensity = 0.68;
        }
        applyFresnelAndContactAO(pbrWall, tCfg, { contactAO: true, rimScale: 0.85, cacheTag: `wall_${theme.id}` });
        if (obj.geometry && obj.geometry.attributes.uv && !obj.geometry.attributes.uv1) {
          obj.geometry.setAttribute('uv1', obj.geometry.attributes.uv);
        }
        obj.material = pbrWall;
        obj.castShadow = shadowsOn;
        obj.receiveShadow = shadowsOn;
      } else if (obj.geometry && obj.geometry.type === 'PlaneGeometry') {
        const params = obj.geometry.parameters || {};
        if (params.width === ARENA_SIZE && params.height === ARENA_SIZE) {
          const pbrFloor = new MeshStandardMaterial({
            map: floorSet.map,
            normalMap: floorSet.normalMap,
            normalScale: new Vector2(tCfg.normalScale * 0.9, tCfg.normalScale * 0.9),
            roughnessMap: floorSet.roughnessMap,
            roughness: tCfg.floorRoughness,
            metalness: theme.night ? 0.45 : 0.14,
            aoMap: floorSet.aoMap,
            aoMapIntensity: 0.6,
          });
          if (theme.night) {
            pbrFloor.emissiveMap = floorSet.map;
            pbrFloor.emissive = new Color(theme.accent);
            pbrFloor.emissiveIntensity = 0.2;
          }
          if (!obj.geometry.attributes.uv1) {
            obj.geometry.setAttribute('uv1', obj.geometry.attributes.uv);
          }
          obj.material = pbrFloor;
          obj.receiveShadow = shadowsOn;
        }
      }
    });

    // 5. Planar Reflection Floor Overlay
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

    // 6. Sync Post-Processing Uniforms
    this.extractMat.uniforms.uThreshold.value = tCfg.bloomThreshold;
    this.compositeMat.uniforms.uBloomStrength.value = tCfg.bloomStrength;
    this.compositeMat.uniforms.uExposure.value = tCfg.exposure;
    this.compositeMat.uniforms.uSaturation.value = tCfg.saturation;
    this.compositeMat.uniforms.uContrast.value = tCfg.contrast;
  }

  /**
   * Upgrades bots & remote players into detailed Tactical Operators
   * (plate carrier, tan mag pouches, shoulder pads, utility belt, thigh holster, boots, gloves).
   */
  upgradeCharacters() {
    if (!game.chars) return;
    for (const ch of game.chars) {
      if (!ch.model || ch.model.__vfUpgraded) continue;
      ch.model.__vfUpgraded = true;

      const rigMat = new MeshStandardMaterial({ color: 0x8d7b5e, roughness: 0.9, metalness: 0.05 });
      const gearMat = new MeshStandardMaterial({ color: 0x26282b, roughness: 0.78, metalness: 0.18 });
      const bootMat = new MeshStandardMaterial({ color: 0x3b352c, roughness: 0.85, metalness: 0.08 });
      const patchMat = new MeshStandardMaterial({
        color: ch.color,
        emissive: new Color(ch.color),
        emissiveIntensity: 0.35,
        roughness: 0.5,
        metalness: 0.2,
      });

      // Plate carrier / tactical chest rig
      const vest = new Mesh(new BoxGeometry(0.64, 0.44, 0.4), rigMat);
      vest.position.set(0, 1.14, 0);
      ch.model.body.add(vest);

      // 3 front ammo mag pouches
      for (const px of [-0.17, 0, 0.17]) {
        const pouch = new Mesh(new BoxGeometry(0.12, 0.2, 0.08), rigMat);
        pouch.position.set(px, 1.06, -0.22);
        ch.model.body.add(pouch);
      }

      // Utility belt + thigh sidearm holster
      const belt = new Mesh(new BoxGeometry(0.64, 0.1, 0.4), gearMat);
      belt.position.set(0, 0.82, 0);
      ch.model.body.add(belt);
      const holster = new Mesh(new BoxGeometry(0.1, 0.26, 0.14), rigMat);
      holster.position.set(0.32, 0.62, -0.02);
      ch.model.body.add(holster);

      // Tactical helmet/beanie brim detail + side comms
      if (ch.model.head) {
        const helmet = new Mesh(new BoxGeometry(0.48, 0.16, 0.48), gearMat);
        helmet.position.set(0, 0.18, 0);
        ch.model.head.add(helmet);
        const comms = new Mesh(new BoxGeometry(0.06, 0.14, 0.12), patchMat);
        comms.position.set(0.24, 0.06, 0);
        ch.model.head.add(comms);
      }

      // Combat boots & knee pads
      for (const leg of [ch.model.legL, ch.model.legR]) {
        if (!leg) continue;
        const knee = new Mesh(new BoxGeometry(0.26, 0.14, 0.06), gearMat);
        knee.position.set(0, -0.36, -0.14);
        leg.add(knee);
        const boot = new Mesh(new BoxGeometry(0.26, 0.18, 0.34), bootMat);
        boot.position.set(0, -0.72, -0.04);
        leg.add(boot);
      }

      // Team shoulder patches
      for (const arm of [ch.model.armL, ch.model.armR]) {
        if (!arm) continue;
        const pad = new Mesh(new BoxGeometry(0.22, 0.16, 0.22), patchMat);
        pad.position.set(0, 0.02, -0.06);
        arm.add(pad);
      }

      // Fresnel rim light on character base materials
      for (const m of ch.model.mats || []) {
        applyFresnelAndContactAO(m, this.themeCfg, {
          contactAO: false,
          rimScale: 1.4,
          cacheTag: `char_${this.themeId}`,
        });
      }
      ch.model.root.traverse((g) => {
        if (g.isMesh) g.castShadow = true;
      });
    }
  }

  renderPlanarReflection(timeSec) {
    if (!this.reflPlane || !this.reflRT || !this.isReflActive()) return;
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
    this.reflMat.uniforms.uTime.value = timeSec;
    this.reflMat.uniforms.tReflection.value = this.reflRT.texture;

    const prevTarget = this.renderer.getRenderTarget();
    const prevTM = this.renderer.toneMapping;
    this.renderer.toneMapping = NO_TONE_MAPPING;
    this.renderer.setRenderTarget(this.reflRT);
    this.renderer.clear();
    this.renderer.render(this.scene, rCam);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.toneMapping = prevTM;

    this.reflPlane.visible = true;
  }

  renderFrame(ms, dt = 0.016) {
    const timeSec = ms / 1000;
    this.upgradeCharacters();
    this.upgradeViewmodelWeapon();
    this.updateWeather(dt);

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

    const cu = this.compositeMat.uniforms;
    cu.tScene.value = this.sceneRT.texture;
    cu.tBloom.value = this.bloomA.texture;
    cu.tDepth.value = this.sceneRT.depthTexture;
    cu.uNear.value = this.camera.near;
    cu.uFar.value = this.camera.far;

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
      this.initTargets();
      this.upgradeCurrentMap();
    };

    game.frame = (ms) => {
      const t = typeof ms === 'number' ? ms : performance.now();
      const dt = Math.max(1e-4, Math.min(0.05, (t - game.lastFrame) / 1000));
      game.lastFrame = t;
      game.fpsAcc.t += dt;
      game.fpsAcc.n++;
      if (game.fpsAcc.t > 0.5) {
        game.fpsAcc.v = game.fpsAcc.n / game.fpsAcc.t;
        game.fpsAcc.t = 0;
        game.fpsAcc.n = 0;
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
