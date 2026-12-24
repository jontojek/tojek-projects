// ============================================================================
// src/shaders.js — Spider Swarm Museum Shaders:
//   1. SPIDER_CSM_VERT / SPIDER_CSM_FRAG:
//      - Slower, deliberate 8-leg alternating scurry
//      - Wide per-spider material/reflectivity randomness (matte/satin/glossy)
//   2. FLOOR_CSM_VERT / FLOOR_CSM_FRAG (optional procedural slab shader)
//   3. FULLSCREEN_VS / SHUTTER_ACCUM_FS / FINAL_GRADE_FS:
//      - Full Cinema Grading Stack in Scene-Linear HDR:
//        Exposure EV, 18%-Pivot Contrast, Rec.709 Saturation, White-Balance
//        Temperature, Cool Shadow Tint, Clamped 16-Tap Vogel Bloom, Optical
//        Distortion + Lateral CA + Vignette
//      - 3 Selectable Tone Mappers (`uTonemapMode`):
//        0 = ACES Filmic (Stephen Hill fitted RRT+ODT), 1 = AgX Punchy, 2 = AgX
//        (all output linear before the single explicit IEC 61966-2-1 sRGB encode!)
//      - Optional Before / After (`uCompareMode` + `uCompareSplit`) wipe
//      - PCG integer TPDF dither + optional subtle film grain
// ============================================================================

const PCG_NOISE_GLSL = /* glsl */ `
uvec3 pcg3d_g(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
}
float hash21_g(vec2 p) {
    uvec3 h = pcg3d_g(uvec3(floatBitsToUint(p.x + 31.7), floatBitsToUint(p.y + 119.3), 0x9e3779b9u));
    return float(h.x) * (1.0 / 4294967296.0);
}
float vnoise_g(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
        mix(hash21_g(i + vec2(0.0, 0.0)), hash21_g(i + vec2(1.0, 0.0)), u.x),
        mix(hash21_g(i + vec2(0.0, 1.0)), hash21_g(i + vec2(1.0, 1.0)), u.x),
        u.y
    );
}
float fbm_g(vec2 p) {
    const mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise_g(p);
        p = R * p * 2.03 + vec2(13.1, 29.7);
        a *= 0.5;
    }
    return s;
}
`;

// ============================================================================
// 1. SPIDER INSTANCED CSM SHADER
// ============================================================================
export const SPIDER_CSM_VERT = /* glsl */ `
attribute vec4 aLegData;     // (legIdx 0..7, reachT 0..1, sideSign, partType)
attribute vec4 aSpiderInst;  // (gaitPhase, speedNorm, tintSeed, roughSeed)

uniform float uLegLift;
uniform int   uRawMode;

varying float vPartType;
varying float vReachT;
varying float vTintSeed;
varying float vRoughSeed;
varying vec3  vLocalPos;

void main() {
    float legIdx   = aLegData.x;
    float reachT   = aLegData.y;
    float sideSign = aLegData.z;
    float partType = aLegData.w;

    float phase     = aSpiderInst.x;
    float spd       = clamp(aSpiderInst.y, 0.0, 1.35);
    float strideAmp = (uRawMode == 1) ? 0.0 : (0.06 + 0.88 * min(spd, 1.2));

    vec3 p = position;
    vec3 n = normal;

    if (partType > 0.5 && partType < 1.5) {
        float pair = floor(legIdx * 0.5);
        float sideIdx = mod(legIdx, 2.0);
        float groupPhase = mod(pair + sideIdx, 2.0) * 3.14159265;
        float lp = phase + groupPhase + pair * 0.48;

        float lift  = max(0.0, sin(lp));
        float sweep = cos(lp);

        p.z += sweep * 0.145 * reachT * strideAmp;
        p.y += lift  * 0.108 * pow(max(reachT, 0.0), 0.72) * strideAmp * uLegLift;
        p.x += sideSign * sin(lp * 0.5) * 0.028 * reachT * strideAmp;
    } else if (partType < 0.5) {
        p.y += sin(phase * 2.0) * 0.011 * strideAmp;
        p.x += cos(phase) * 0.008 * strideAmp;
    } else if (partType > 1.5 && partType < 2.5) {
        p.y += sin(phase * 2.0 - 0.6) * 0.015 * strideAmp;
        p.x -= cos(phase - 0.4) * 0.011 * strideAmp;
    } else {
        p.y += sin(phase * 1.4 + sideSign) * 0.010 * reachT * strideAmp;
    }

    csm_Position = p;
    csm_Normal   = n;

    vPartType  = partType;
    vReachT    = reachT;
    vTintSeed  = aSpiderInst.z;
    vRoughSeed = aSpiderInst.w;
    vLocalPos  = position;
}
`;

export const SPIDER_CSM_FRAG = /* glsl */ `
uniform int uRawMode;

varying float vPartType;
varying float vReachT;
varying float vTintSeed;
varying float vRoughSeed;
varying vec3  vLocalPos;

${PCG_NOISE_GLSL}

void main() {
    if (uRawMode == 0) {
        float mottle = fbm_g(vLocalPos.xz * 14.0 + vec2(vTintSeed * 37.0, vRoughSeed * 53.0));

        vec3 colCharcoal = vec3(0.018, 0.017, 0.019);
        vec3 colTaupe    = vec3(0.048, 0.036, 0.028);
        vec3 colEspresso = vec3(0.038, 0.022, 0.015);
        vec3 colMahogany = vec3(0.068, 0.028, 0.014);

        vec3 baseCol;
        if (vTintSeed < 0.35)      baseCol = mix(colCharcoal, colTaupe, vTintSeed / 0.35);
        else if (vTintSeed < 0.70) baseCol = mix(colTaupe, colEspresso, (vTintSeed - 0.35) / 0.35);
        else                       baseCol = mix(colEspresso, colMahogany, (vTintSeed - 0.70) / 0.30);

        baseCol *= mix(0.76, 1.24, mottle);

        float spiderRough;
        float spiderMetal = 0.0;
        if (vRoughSeed < 0.35) {
            spiderRough = mix(0.78, 0.94, vRoughSeed / 0.35);
        } else if (vRoughSeed < 0.75) {
            spiderRough = mix(0.44, 0.68, (vRoughSeed - 0.35) / 0.40);
            spiderMetal = 0.04;
        } else {
            spiderRough = mix(0.14, 0.28, (vRoughSeed - 0.75) / 0.25);
            spiderMetal = 0.12;
        }

        if (vPartType > 1.5 && vPartType < 2.5) {
            float topMask = smoothstep(0.18, 0.34, vLocalPos.y);
            float stripe = smoothstep(0.065, 0.014, abs(vLocalPos.x)) * smoothstep(-0.38, -0.14, vLocalPos.z);
            vec3 markCol = mix(vec3(0.095, 0.055, 0.032), vec3(0.16, 0.032, 0.016), vTintSeed);
            baseCol = mix(baseCol, markCol, topMask * stripe * 0.40 * smoothstep(0.25, 0.75, mottle));
            csm_Roughness = clamp(spiderRough + (mottle - 0.5) * 0.16, 0.12, 0.96);
            csm_Metalness = spiderMetal;
        } else if (vPartType > 0.5 && vPartType < 1.5) {
            float band = 0.5 + 0.5 * sin(vReachT * 18.84 + vTintSeed * 6.28);
            baseCol *= mix(0.68, 1.25, band);
            csm_Roughness = clamp(spiderRough + 0.18 + vReachT * 0.12, 0.32, 0.96);
            csm_Metalness = spiderMetal * 0.4;
        } else if (vPartType > 2.5) {
            baseCol = vec3(0.008, 0.007, 0.008);
            csm_Roughness = 0.08;
            csm_Metalness = 0.10;
        } else {
            csm_Roughness = clamp(spiderRough + 0.04, 0.14, 0.95);
            csm_Metalness = spiderMetal;
        }

        csm_DiffuseColor.rgb = baseCol;
    }
}
`;

// ============================================================================
// 2. OPTIONAL FLOOR CSM SHADER
// ============================================================================
export const FLOOR_CSM_VERT = /* glsl */ `
varying vec3 vFloorWorldPos;
void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vFloorWorldPos = wp.xyz;
}
`;

export const FLOOR_CSM_FRAG = /* glsl */ `
uniform int   uRawMode;
uniform float uFloorPolish;

varying vec3 vFloorWorldPos;

${PCG_NOISE_GLSL}

void main() {
    if (uRawMode == 0) {
        vec2 xz = vFloorWorldPos.xz;
        float wear = fbm_g(xz * 0.36 + vec2(2.3, -1.7));
        float fine = fbm_g(xz * 1.65);

        vec3 col = csm_DiffuseColor.rgb;
        col *= mix(0.88, 1.08, wear * 0.7 + fine * 0.3);

        float baseRough = mix(0.60, 0.28, uFloorPolish);
        csm_DiffuseColor.rgb = col;
        csm_Roughness = clamp(baseRough + (wear - 0.5) * 0.20, 0.22, 0.92);
    }
}
`;

// ============================================================================
// 3. FULLSCREEN CINEMA GRADING PASS (GLSL ES 3.00)
// ============================================================================
export const FULLSCREEN_VS = /* glsl */ `
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const SHUTTER_ACCUM_FS = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSubframeTex;
uniform float uWeight;

void main() {
    vec3 hdr = max(texture(uSubframeTex, vUv).rgb, vec3(0.0));
    fragColor = vec4(hdr * uWeight, 1.0);
}
`;

export const FINAL_GRADE_FS = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uAccumTex;
uniform vec2  uResolution;
uniform int   uTonemapMode;    // 0 = ACES Filmic, 1 = AgX Punchy, 2 = AgX
uniform float uExposureMult;
uniform float uExposureBias;   // EV stops (-2.0 .. +2.0)
uniform float uContrast;       // 18% mid-gray pivot contrast (0.70 .. 1.50)
uniform float uSaturation;     // Rec.709 luma saturation (0.25 .. 1.65)
uniform float uTemperature;    // Cool sapphire (-1.0) <-> Warm amber (+1.0)
uniform float uShadowTint;     // Cool cinema blue-teal shadow lift/grade (0.0 .. 1.0)
uniform float uLensDistortion;
uniform float uChromaticAberr;
uniform float uVignette;
uniform float uBloomStrength;
uniform float uFilmGrain;
uniform float uTimeSec;
uniform int   uCompareMode;    // 0 = Graded, 1 = Before (Raw) | After (Graded) split wipe
uniform float uCompareSplit;   // 0.0 .. 1.0 screen X split

uvec3 pcg3d_post(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
}

float hashGrain_post(vec2 px, float t) {
    uvec3 h = pcg3d_post(uvec3(uint(max(px.x, 0.0)), uint(max(px.y, 0.0)), uint(mod(t, 3600.0) * 60.0)));
    return float(h.x) * (1.0 / 4294967296.0);
}

vec2 distortUV_post(vec2 uv, float k, float aspect) {
    if (abs(k) < 1e-4) return uv;
    vec2 c = uv * 2.0 - 1.0;
    vec2 p = vec2(c.x * aspect, c.y);
    float maxR2 = aspect * aspect + 1.0;
    float fit = (k > 0.0) ? (1.0 / (1.0 + k * maxR2 * 0.42)) : 1.0;
    p *= fit;
    float r2 = dot(p, p);
    float rad = 1.0 + k * r2 * 0.42 + (k * k) * r2 * r2 * 0.08;
    vec2 w = p * rad;
    return vec2(w.x / max(aspect, 1e-4), w.y) * 0.5 + 0.5;
}

// Stephen Hill fitted ACES Filmic RRT+ODT (outputs linear [0..1] for single IEC sRGB encode)
vec3 tonemapACES_post(vec3 col) {
    const mat3 ACESInputMat = mat3(
        0.59719, 0.07600, 0.02840,
        0.35458, 0.90834, 0.13383,
        0.04823, 0.01566, 0.83777
    );
    const mat3 ACESOutputMat = mat3(
         1.60475, -0.10208, -0.00327,
        -0.53108,  1.10813, -0.07276,
        -0.07367, -0.00605,  1.07602
    );
    vec3 v = ACESInputMat * max(col, vec3(0.0));
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    v = a / max(b, vec3(1e-6));
    return clamp(ACESOutputMat * v, 0.0, 1.0);
}

vec3 agxContrast(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return + 15.5     * x4 * x2
           - 40.14    * x4 * x
           + 31.96    * x4
           - 6.868    * x2 * x
           + 0.4298   * x2
           + 0.1191   * x
           - 0.00232;
}

vec3 tonemapAgX_post(vec3 val, bool punchy) {
    const mat3 agxMat = mat3(
        0.842479062253094,  0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772,  0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104
    );
    const mat3 agxMatInv = mat3(
         1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433,  1.15107367264116
    );
    const float minEv = -12.47393;
    const float maxEv =   4.026069;

    val = agxMat * max(val, vec3(0.0));
    val = clamp(log2(max(val, vec3(1e-10))), minEv, maxEv);
    val = (val - minEv) / (maxEv - minEv);
    val = agxContrast(val);

    if (punchy) {
        vec3 lw = vec3(0.2126, 0.7152, 0.0722);
        float luma = dot(val, lw);
        val = pow(max(val, vec3(0.0)), vec3(1.20));
        val = vec3(luma) + 1.18 * (val - vec3(luma));
    }

    val = clamp(agxMatInv * val, 0.0, 1.0);
    // Critical anti-double-gamma: AgX curve outputs ~2.2 display-encoded -> back to linear before IEC sRGB!
    return pow(max(val, vec3(0.0)), vec3(2.2));
}

vec3 linearToSrgb_post(vec3 lin) {
    vec3 c = max(lin, vec3(0.0));
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

// Clamped 16-tap Vogel-disk Gaussian HDR bloom (zero ghost rings!)
vec3 evalVogelBloom(vec2 uv) {
    vec2 texel = 1.0 / max(uResolution, vec2(1.0));
    vec3 sum = vec3(0.0);
    float wSum = 0.0;
    const float GOLDEN_ANGLE = 2.39996323;
    for (int i = 0; i < 16; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(fi / 16.0) * 18.0;
        float a = fi * GOLDEN_ANGLE;
        vec2 off = vec2(cos(a), sin(a)) * r * texel;
        vec3 s = texture(uAccumTex, clamp(uv + off, vec2(0.001), vec2(0.999))).rgb;
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        float hi = smoothstep(0.85, 2.1, lum);
        float w = exp(-fi / 16.0 * 2.2);
        sum += min(s, vec3(6.0)) * hi * w;
        wSum += w;
    }
    return sum / max(wSum, 1e-4);
}

void main() {
    float aspect = uResolution.x / max(uResolution.y, 1.0);

    // Optional Before / After raw-vs-graded split wipe (left = Raw Linear->sRGB, right = Full Cinema Grade)
    if (uCompareMode == 1 && vUv.x < uCompareSplit) {
        vec3 rawLin = max(texture(uAccumTex, vUv).rgb, vec3(0.0));
        vec3 rawSrgb = linearToSrgb_post(clamp(rawLin, 0.0, 1.0));
        float lineDist = abs(vUv.x - uCompareSplit) * uResolution.x;
        if (lineDist < 1.5) rawSrgb = vec3(0.90, 0.66, 0.36);
        fragColor = vec4(rawSrgb, 1.0);
        return;
    }

    vec2 uvG = clamp(distortUV_post(vUv, uLensDistortion, aspect), vec2(0.0005), vec2(0.9995));
    vec2 ca  = (uvG - 0.5) * (uChromaticAberr * 0.0055);
    vec2 uvR = clamp(uvG + ca, vec2(0.0005), vec2(0.9995));
    vec2 uvB = clamp(uvG - ca, vec2(0.0005), vec2(0.9995));

    vec3 hdr;
    hdr.r = texture(uAccumTex, uvR).r;
    hdr.g = texture(uAccumTex, uvG).g;
    hdr.b = texture(uAccumTex, uvB).b;

    if (uBloomStrength > 0.001) {
        hdr += evalVogelBloom(uvG) * uBloomStrength;
    }

    // 1. Linear Exposure (EV stops)
    float totalExp = uExposureMult * pow(2.0, clamp(uExposureBias, -4.0, 4.0));
    vec3 lin = max(hdr, vec3(0.0)) * totalExp;

    // 2. White-Balance Temperature (luma-preserving cool sapphire <-> warm amber)
    if (abs(uTemperature) > 1e-4) {
        vec3 wb = vec3(
            1.0 + uTemperature * 0.24,
            1.0 + uTemperature * 0.03,
            1.0 - uTemperature * 0.26
        );
        wb = max(wb, vec3(0.35));
        float wbLuma = dot(wb, vec3(0.2126, 0.7152, 0.0722));
        lin *= wb / max(wbLuma, 1e-4);
    }

    // 3. Linear 18% Mid-Gray Pivot Contrast
    if (abs(uContrast - 1.0) > 1e-4) {
        const float pivot = 0.18;
        lin = pivot * pow(max(lin / pivot, vec3(1e-5)), vec3(uContrast));
    }

    // 4. Subtle Cinematic Cool Blue-Teal Shadow Grade in Darks
    if (uShadowTint > 1e-4) {
        float lumS = dot(lin, vec3(0.2126, 0.7152, 0.0722));
        float darkMask = exp(-lumS * 6.0);
        lin += vec3(-0.0035, 0.0045, 0.0145) * (uShadowTint * darkMask);
        lin = max(lin, vec3(0.0));
    }

    // 5. Optical cos^4-style Vignette
    vec2 vp = (vUv - 0.5) * vec2(aspect, 1.0);
    float vig = clamp(1.0 - dot(vp, vp) * (0.42 * uVignette), 0.10, 1.0);
    lin *= vig * vig;

    // 6. Rec.709 Linear Saturation
    float luma = dot(lin, vec3(0.2126, 0.7152, 0.0722));
    lin = max(mix(vec3(luma), lin, uSaturation), vec3(0.0));

    // 7. Selectable Cinema Tone Mapping (linear output)
    vec3 mapped;
    if (uTonemapMode == 0) {
        mapped = tonemapACES_post(lin);
    } else if (uTonemapMode == 1) {
        mapped = tonemapAgX_post(lin, true);
    } else {
        mapped = tonemapAgX_post(lin, false);
    }

    // 8. Single Explicit IEC 61966-2-1 sRGB Encode + PCG TPDF Dither & Subtle Grain
    vec3 displaySrgb = linearToSrgb_post(mapped);

    float g1 = hashGrain_post(gl_FragCoord.xy, uTimeSec);
    float g2 = hashGrain_post(gl_FragCoord.xy + vec2(37.0, 91.0), uTimeSec + 1.3);
    displaySrgb += (g1 + g2 - 1.0) * (0.5 / 255.0 + uFilmGrain * 0.016);

    if (uCompareMode == 1) {
        float lineDist = abs(vUv.x - uCompareSplit) * uResolution.x;
        if (lineDist < 1.5) displaySrgb = vec3(0.90, 0.66, 0.36);
    }

    fragColor = vec4(clamp(displaySrgb, 0.0, 1.0), 1.0);
}
`;
