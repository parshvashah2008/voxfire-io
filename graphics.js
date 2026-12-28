/**
 * VOXFIRE.io — Next-Gen WebGL2 Rendering Pipeline (graphics.js)
 *
 * Implements all 10 AAA rendering features cleanly over the existing engine:
 *  1. Procedural Noise Textures (tileable multi-octave fBm + grout/grain)
 *  2. Normal Mapping (Sobel tangent-space derivative normal maps)
 *  3. Roughness Mapping (paired PBR roughness maps per theme)
 *  4. Ambient Occlusion (crevice AO maps + world-space contact AO + screen AO)
 *  5. Soft Directional Shadows (PCFSoftShadowMap + tight frustum + normalBias + radius)
 *  6. Planar Reflection (mirrored virtual camera render pass + Schlick Fresnel floor)
 *  7. Depth of Field (real DepthTexture linearized CoC bokeh composite)
 *  8. Fresnel Rim Light (GLSL view-dependent rim injection via onBeforeCompile)
 *  9. Emissive Bloom (HDR bright-pass + separable 9-tap Gaussian blur H/V)
 * 10. ACES Filmic Tone Mapping (Narkowicz ACES curve in linear-to-sRGB composite)
 */

const vf = window.__VOXFIRE__;
if (!vf) {
  throw new Error('VOXFIRE engine must load before graphics.js');
}

const { game, profile, THREE } = vf;
const {
  Scene,
  PerspectiveCamera,
  Vector3,
  Vector2,
  Color,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
  PlaneGeometry,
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
    reflStrength: 0.22,
    reflDistort: 0.004,
    floorRoughness: 0.36,
    wallRoughness: 0.72,
    normalScale: 1.15,
    bloomThreshold: 0.88,
    bloomStrength: 0.42,
    exposure: 1.08,
    saturation: 1.08,
    contrast: 1.04,
  },
  dust: {
    rimColor: 0xffd28a,
    rimStrength: 0.45,
    rimPower: 2.6,
    reflStrength: 0.1,
    reflDistort: 0.006,
    floorRoughness: 0.78,
    wallRoughness: 0.85,
    normalScale: 1.35,
    bloomThreshold: 0.92,
    bloomStrength: 0.36,
    exposure: 1.04,
    saturation: 1.12,
    contrast: 1.05,
  },
  neon: {
    rimColor: 0xff2bd6,
    rimStrength: 0.78,
    rimPower: 2.4,
    reflStrength: 0.56,
    reflDistort: 0.003,
    floorRoughness: 0.18,
    wallRoughness: 0.38,
    normalScale: 1.25,
    bloomThreshold: 0.62,
    bloomStrength: 0.72,
    exposure: 1.18,
    saturation: 1.18,
    contrast: 1.07,
  },
  frost: {
    rimColor: 0xaee8ff,
    rimStrength: 0.52,
    rimPower: 2.7,
    reflStrength: 0.38,
    reflDistort: 0.003,
    floorRoughness: 0.22,
    wallRoughness: 0.52,
    normalScale: 1.05,
    bloomThreshold: 0.85,
    bloomStrength: 0.45,
    exposure: 1.05,
    saturation: 1.06,
    contrast: 1.04,
  },
};

function getThemeProfile(themeId) {
  return THEME_GFX[themeId] || THEME_GFX.blockcity;
}

/* ============================== 2. PROCEDURAL NOISE MAPS ============================== */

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

/**
 * Generates paired procedural Albedo, Normal (Sobel), Roughness, and Ambient Occlusion maps.
 */
function buildProceduralPBRSet({ size = 256, seed = 1337, isFloor = false, isNight = false, baseHex = 0x808080, accentHex = 0xffffff }) {
  const heights = new Float32Array(size * size);
  const seamMask = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      // Multi-octave tileable fBm procedural noise
      const nMacro = fbmTileable(u, v, 4, 4, seed);
      const nMicro = fbmTileable(u, v, 16, 2, seed + 511);

      // Grout / panel border bevel
      const edgeX = Math.min(x, size - 1 - x);
      const edgeY = Math.min(y, size - 1 - y);
      const edge = Math.min(edgeX, edgeY);
      const bevelWidth = isFloor ? 8 : 12;
      let bevel = 1.0;
      if (edge < bevelWidth) {
        bevel = 0.25 + 0.75 * (edge / bevelWidth);
      }

      // Subtle inner brick/panel sub-grooves
      let subGroove = 1.0;
      if (!isFloor) {
        const subY = Math.abs((y % (size / 2)) - 0);
        const subX = Math.abs(((x + (y >= size / 2 ? size / 4 : 0)) % (size / 2)) - 0);
        if (subY < 3 || subX < 3) subGroove = 0.55;
      }

      const seam = Math.min(bevel, subGroove);
      seamMask[idx] = seam;
      heights[idx] = (nMacro * 0.65 + nMicro * 0.35) * (0.4 + 0.6 * seam);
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

  const normalStrength = isFloor ? 3.2 : 4.2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const h = heights[idx];
      const seam = seamMask[idx];

      // 1. Albedo detail (modulated neutral white for walls so vertex/instance colors tint cleanly)
      let r; let g; let b;
      if (isFloor) {
        const tone = 0.72 + h * 0.42;
        if (isNight && seam < 0.45) {
          r = accCol.r * 0.85;
          g = accCol.g * 0.85;
          b = accCol.b * 0.85;
        } else {
          r = baseCol.r * tone * (0.72 + 0.28 * seam);
          g = baseCol.g * tone * (0.72 + 0.28 * seam);
          b = baseCol.b * tone * (0.72 + 0.28 * seam);
        }
      } else {
        const lum = isNight
          ? (seam < 0.4 ? 0.92 : 0.26 + h * 0.34)
          : (0.76 + h * 0.36) * (0.7 + 0.3 * seam);
        r = lum;
        g = lum;
        b = lum;
      }
      dMap.data[p] = Math.min(255, Math.max(0, Math.round(r * 255)));
      dMap.data[p + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      dMap.data[p + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      dMap.data[p + 3] = 255;

      // 2. Tangent-Space Normal Map (Sobel derivative)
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

      // 3. Roughness Map (seams rough, raised/wet patches smoother)
      let roughVal;
      if (isFloor) {
        const puddle = h < 0.42 ? 0.35 : 1.0;
        roughVal = (isNight ? 0.28 : 0.62) * puddle + (1.0 - seam) * 0.35;
      } else {
        roughVal = (isNight ? 0.42 : 0.72) + (0.5 - h) * 0.25 + (1.0 - seam) * 0.22;
      }
      const rByte = Math.min(255, Math.max(20, Math.round(roughVal * 255)));
      dRough.data[p] = rByte;
      dRough.data[p + 1] = rByte;
      dRough.data[p + 2] = rByte;
      dRough.data[p + 3] = 255;

      // 4. Ambient Occlusion Map (crevice & height cavity darkening)
      const aoVal = Math.min(1.0, Math.max(0.28, (0.52 + 0.48 * seam) * (0.76 + 0.24 * h)));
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

/* ============================== 3. GLSL SHADER INJECTION ============================== */

/**
 * Injects Fresnel rim lighting and world-space ground contact ambient occlusion
 * into any MeshStandardMaterial via onBeforeCompile.
 */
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
        `// World-space contact AO near arena floor
        if (uContactAO > 0.5) {
          float vfGroundAO = mix(0.68, 1.0, smoothstep(0.0, 1.45, vVfWorldPos.y));
          gl_FragColor.rgb *= vfGroundAO;
        }
        // View-dependent Fresnel Rim Light
        vec3 vfN = normalize(normal);
        vec3 vfV = normalize(vViewPosition);
        float vfRim = pow(clamp(1.0 - max(dot(vfN, vfV), 0.0), 0.0, 1.0), uRimPower);
        gl_FragColor.rgb += uRimColor * vfRim * uRimStrength;
        #include <dithering_fragment>`,
      );
  };
  mat.needsUpdate = true;
}

/* ============================== 4. POST-PROCESSING SHADERS ============================== */

const FULLSCREEN_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Emissive Bloom: soft-knee bright-pass extraction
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

// Emissive Bloom: separable 9-tap Gaussian blur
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

// Final Composite: Depth of Field + Emissive Bloom + Screen-Space Corner AO + ACES Filmic Tone Mapping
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

    // Circle of Confusion (DoF)
    float coc = 0.0;
    if (uDofMaxBlur > 0.001) {
      float diff = abs(dist - uDofFocus);
      coc = clamp((diff - uDofRange * 0.25) / max(uDofRange, 0.01), 0.0, 1.0);
      // Keep screen center razor sharp during active combat
      float radial = length(vUv - 0.5);
      coc *= mix(0.28, 1.0, smoothstep(0.12, 0.48, radial));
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

    // Additive Emissive Bloom
    vec3 bloom = texture2D(tBloom, vUv).rgb;
    col += bloom * uBloomStrength;

    // Subtle Screen-Space Radial Ambient Occlusion
    vec2 vigUv = (vUv - 0.5) * 1.45;
    float aoVig = 1.0 - smoothstep(0.55, 1.45, dot(vigUv, vigUv)) * uAOStrength;
    col *= aoVig;

    // Exposure + ACES Filmic Tone Mapping
    col *= uExposure;
    col = acesFilm(col);

    // Subtle Filmic Contrast & Saturation
    float gray = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(gray), col, uSaturation);
    col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

    // Linear -> sRGB encoding
    col = pow(col, vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }
`;

// Planar Reflection Overlay Shader (projective mirror UVs + Schlick Fresnel + ripple noise)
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
    // Flip Y for mirrored planar camera
    vec2 uv = vec2(ndc.x, 1.0 - ndc.y);

    // Subtle procedural ripple distortion
    float wave = sin(vWorldPos.x * 0.8 + uTime * 0.9) * cos(vWorldPos.z * 0.8 - uTime * 0.7);
    float fine = sin(vWorldPos.x * 2.7 - vWorldPos.z * 2.1 + uTime * 1.1) * 0.4;
    uv += vec2(wave + fine, wave - fine) * uDistort;
    uv = clamp(uv, 0.002, 0.998);

    vec3 refl = texture2D(tReflection, uv).rgb;

    // Schlick Fresnel grazing angle reflection falloff
    vec3 V = normalize(cameraPosition - vWorldPos);
    float NoV = clamp(V.y, 0.0, 1.0);
    float fresnel = 0.14 + 0.86 * pow(1.0 - NoV, 3.2);

    // Smooth edge fade inside arena bounds
    float fx = smoothstep(0.0, 4.0, vWorldPos.x) * smoothstep(60.0, 56.0, vWorldPos.x);
    float fz = smoothstep(0.0, 4.0, vWorldPos.z) * smoothstep(60.0, 56.0, vWorldPos.z);

    float alpha = clamp(uStrength * fresnel * fx * fz, 0.0, 0.78);
    gl_FragColor = vec4(refl * uTint, alpha);
  }
`;

/* ============================== 5. PIPELINE CONTROLLER ============================== */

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

    // Mirrored virtual camera for planar reflection
    this.reflCamera = new PerspectiveCamera(90, 1, 0.05, 600);
    this.reflPlane = null;
    this.reflMat = null;

    // Post-processing targets
    this.sceneRT = null;
    this.bloomA = null;
    this.bloomB = null;
    this.reflRT = null;

    // Fullscreen quad scenes
    this.quadGeo = new PlaneGeometry(2, 2);
    this.quadCam = new PerspectiveCamera(60, 1, 0.1, 10);

    this.extractMat = new ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_EXTRACT_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        uThreshold: { value: 0.85 },
      },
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
        uContrast: { value: 1.04 },
        uAOStrength: { value: 0.28 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.compositeScene = new Scene();
    this.compositeScene.add(new Mesh(this.quadGeo, this.compositeMat));

    this.checkCapabilities();
    this.initTargets();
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

    // 1. Main HDR Scene RenderTarget + real DepthTexture (for DoF)
    const depthTex = new DepthTexture(w, h);
    depthTex.type = UnsignedIntType;
    depthTex.minFilter = 1003; // NearestFilter
    depthTex.magFilter = 1003;

    this.sceneRT = new WebGLRenderTarget(w, h, {
      minFilter: LINEAR_FILTER,
      magFilter: LINEAR_FILTER,
      format: RGBAFormat,
      type: rtType,
      depthBuffer: true,
      depthTexture: depthTex,
    });

    // 2. Quarter-resolution Bloom ping-pong buffers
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

    // 3. Half-resolution Planar Reflection RenderTarget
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

  clearPBRSets() {
    for (const set of this.activePBRSets) {
      set.dispose();
    }
    this.activePBRSets = [];
    if (this.reflPlane && this.reflPlane.parent) {
      this.reflPlane.parent.remove(this.reflPlane);
    }
    this.reflPlane = null;
    if (this.reflMat) {
      this.reflMat.dispose();
      this.reflMat = null;
    }
  }

  /**
   * Upgrades the active map with Procedural Noise, Normal Maps, Roughness Maps,
   * Ambient Occlusion, Fresnel Rim Light, Soft Directional Shadows, and Planar Reflection.
   */
  upgradeCurrentMap() {
    if (!game.map || !game.map.group) return;
    this.clearPBRSets();

    const theme = game.map.theme;
    this.themeId = theme.id;
    const tCfg = getThemeProfile(theme.id);
    this.themeCfg = tCfg;

    const isMob = Boolean(game.isMobileDevice || game.touchActive);
    const texSize = isMob ? 128 : 256;

    // 1. Soft Directional Shadows tuning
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

    // 2. Generate Procedural Noise + Normal + Roughness + AO maps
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

    // 3. Upgrade arena InstancedMesh (blocks/buildings/crates) & floor plane to PBR + Fresnel + Contact AO
    game.map.group.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.isInstancedMesh) {
        const pbrWall = new MeshStandardMaterial({
          map: wallSet.map,
          normalMap: wallSet.normalMap,
          normalScale: new Vector2(tCfg.normalScale, tCfg.normalScale),
          roughnessMap: wallSet.roughnessMap,
          roughness: tCfg.wallRoughness,
          metalness: theme.night ? 0.32 : 0.08,
          aoMap: wallSet.aoMap,
          aoMapIntensity: 0.72,
        });
        if (theme.night) {
          pbrWall.emissiveMap = wallSet.map;
          pbrWall.emissive = new Color(theme.accent).lerp(new Color(0xffffff), 0.35);
          pbrWall.emissiveIntensity = 0.65;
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
            metalness: theme.night ? 0.42 : 0.12,
            aoMap: floorSet.aoMap,
            aoMapIntensity: 0.55,
          });
          if (theme.night) {
            pbrFloor.emissiveMap = floorSet.map;
            pbrFloor.emissive = new Color(theme.accent);
            pbrFloor.emissiveIntensity = 0.18;
          }
          if (!obj.geometry.attributes.uv1) {
            obj.geometry.setAttribute('uv1', obj.geometry.attributes.uv);
          }
          obj.material = pbrFloor;
          obj.receiveShadow = shadowsOn;
        }
      }
    });

    // 4. Add Live Planar Reflection Plane slightly above arena floor (y = 0.012)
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
    reflPlane.visible = false; // toggled visible only during main pass
    game.map.group.add(reflPlane);
    this.reflPlane = reflPlane;

    // 5. Update post-processing uniform profile for theme
    this.extractMat.uniforms.uThreshold.value = tCfg.bloomThreshold;
    this.compositeMat.uniforms.uBloomStrength.value = tCfg.bloomStrength;
    this.compositeMat.uniforms.uExposure.value = tCfg.exposure;
    this.compositeMat.uniforms.uSaturation.value = tCfg.saturation;
    this.compositeMat.uniforms.uContrast.value = tCfg.contrast;
  }

  /**
   * Renders the mirrored virtual camera into reflRT for true planar reflections.
   */
  renderPlanarReflection(timeSec) {
    if (!this.reflPlane || !this.reflRT || !this.isReflActive()) return;
    const cam = this.camera;
    const rCam = this.reflCamera;

    // Mirror camera position & orientation across horizontal floor plane y = 0
    rCam.fov = cam.fov;
    rCam.aspect = cam.aspect;
    rCam.near = cam.near;
    rCam.far = cam.far;
    rCam.updateProjectionMatrix();

    rCam.position.set(cam.position.x, -cam.position.y, cam.position.z);
    rCam.rotation.order = 'YXZ';
    rCam.rotation.set(-cam.rotation.x, cam.rotation.y, -cam.rotation.z);
    rCam.updateMatrixWorld(true);

    // Hide reflection plane itself while capturing reflection pass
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

  /**
   * Upgrades bot character materials with Fresnel rim light so enemies pop cleanly.
   */
  upgradeCharacters() {
    if (!game.chars) return;
    for (const ch of game.chars) {
      if (!ch.model || ch.model.__vfUpgraded) continue;
      ch.model.__vfUpgraded = true;
      for (const m of ch.model.mats || []) {
        applyFresnelAndContactAO(m, this.themeCfg, {
          contactAO: false,
          rimScale: 1.35,
          cacheTag: `char_${this.themeId}`,
        });
      }
    }
  }

  /**
   * Executes the full 10-feature render frame.
   */
  renderFrame(ms) {
    const timeSec = ms / 1000;
    this.upgradeCharacters();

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

    // 1. Planar Reflection Pass (half-res mirrored camera)
    if (this.isReflActive()) {
      this.renderPlanarReflection(timeSec);
    } else if (this.reflPlane) {
      this.reflPlane.visible = false;
    }

    // 2. Render Main HDR Scene into sceneRT (with DepthTexture for DoF)
    this.renderer.toneMapping = NO_TONE_MAPPING;
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // 3. Emissive Bloom — Bright-Pass Extract (quarter-res)
    this.extractMat.uniforms.tDiffuse.value = this.sceneRT.texture;
    this.renderer.setRenderTarget(this.bloomA);
    this.renderer.clear();
    this.renderer.render(this.extractScene, this.quadCam);

    // 4. Emissive Bloom — Separable Gaussian Blur (Horizontal + Vertical)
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

    // 5. Dynamic Depth of Field parameters based on game state
    const cu = this.compositeMat.uniforms;
    cu.tScene.value = this.sceneRT.texture;
    cu.tBloom.value = this.bloomA.texture;
    cu.tDepth.value = this.sceneRT.depthTexture;
    cu.uNear.value = this.camera.near;
    cu.uFar.value = this.camera.far;

    if (game.state === 'menu' || game.state === 'ended') {
      // Cinematic shallow DoF focused on arena center during menu orbit
      cu.uDofFocus.value = 42.0;
      cu.uDofRange.value = 26.0;
      cu.uDofMaxBlur.value = 2.6;
    } else if (game.adsT > 0.35) {
      // Subtle peripheral focus pull when aiming down sights
      cu.uDofFocus.value = 28.0;
      cu.uDofRange.value = 48.0;
      cu.uDofMaxBlur.value = 1.4 * game.adsT;
    } else {
      // Crisp center gameplay with gentle far-horizon DoF
      cu.uDofFocus.value = 24.0;
      cu.uDofRange.value = 95.0;
      cu.uDofMaxBlur.value = 0.65;
    }

    // 6. Final Composite Pass: DoF + Bloom + Screen AO + ACES Filmic Tone Mapping -> Screen
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.compositeScene, this.quadCam);

    // 7. Render First-Person Viewmodel crisp on top with ACES Filmic Tone Mapping
    if (game.state === 'playing' || game.state === 'paused') {
      this.renderer.toneMapping = ACES_TONE_MAPPING;
      this.renderer.toneMappingExposure = this.themeCfg.exposure;
      this.renderer.clearDepth();
      this.renderer.render(game.vm.scene, game.vm.camera);
    }
  }

  hookEngine() {
    // Hook resize
    const origResize = game.resize.bind(game);
    game.resize = () => {
      origResize();
      this.initTargets();
    };

    // Hook loadMap so theme switches rebuild procedural PBR maps & planar reflections
    const origLoadMap = game.loadMap.bind(game);
    game.loadMap = (id) => {
      origLoadMap(id);
      this.upgradeCurrentMap();
    };

    // Hook applySettings so quality switches update shadows/post-processing immediately
    const origApply = game.applySettings.bind(game);
    game.applySettings = () => {
      origApply();
      this.initTargets();
      this.upgradeCurrentMap();
    };

    // Replace game.frame() render tail with our full 10-feature pipeline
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
      this.renderFrame(t);
    };
  }
}

const pipeline = new GraphicsPipeline();
vf.graphics = pipeline;
export { pipeline };
