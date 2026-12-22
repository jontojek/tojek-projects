// ============================================================================
// src/shaders.js — All Custom GLSL Shaders for Example 12 (Pure Three.js + CSM)
// NOTE: Never use early `return;` inside three-custom-shader-material fragment
//       shaders — always gate effects with `if (uRawMode == 0) { ... }` so
//       Three.js's downstream PBR lighting still executes in BEFORE mode!
// ============================================================================

const PCG_AND_CAUSTICS_GLSL = /* glsl */ `
uvec3 pcg3d_p(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
}
float hash21_p(vec2 p) {
    uvec3 h = pcg3d_p(uvec3(floatBitsToUint(p.x + 51.3), floatBitsToUint(p.y + 143.7), 0x9e3779b9u));
    return float(h.x) * (1.0 / 4294967296.0);
}
vec2 hash22_p(vec2 p) {
    uvec3 h = pcg3d_p(uvec3(floatBitsToUint(p.x + 17.3), floatBitsToUint(p.y + 89.1), 0x9e3779b9u));
    return vec2(h.xy) * (1.0 / 4294967296.0);
}
float vnoise_p(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
        mix(hash21_p(i + vec2(0.0, 0.0)), hash21_p(i + vec2(1.0, 0.0)), u.x),
        mix(hash21_p(i + vec2(0.0, 1.0)), hash21_p(i + vec2(1.0, 1.0)), u.x),
        u.y
    );
}
float fbm_p(vec2 p) {
    const mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise_p(p);
        p = R * p * 2.04 + vec2(11.3, 27.9);
        a *= 0.5;
    }
    return s;
}
float voronoiCaustic_p(vec2 p, float t) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    float d1 = 8.0, d2 = 8.0;
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(float(x), float(y));
            vec2 o = hash22_p(i + g);
            o = 0.5 + 0.42 * sin(t * 1.20 + 6.2831 * o);
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < d1) { d2 = d1; d1 = d; }
            else if (d < d2) { d2 = d; }
        }
    }
    float edge = sqrt(max(d2, 0.0)) - sqrt(max(d1, 0.0));
    return pow(max(1.0 - smoothstep(0.0, 0.15, edge), 0.0), 2.8);
}
float evalGoldenCaustics(vec2 xz, float depth, vec3 sunDir, float t) {
    float tm = mod(t, 3600.0);
    vec2 proj = xz + sunDir.xz * (depth / max(sunDir.y, 0.30));
    float c1 = voronoiCaustic_p(proj * 3.90 + vec2(tm * 0.12, -tm * 0.09), tm);
    float c2 = voronoiCaustic_p(proj * 5.80 + vec2(-tm * 0.14, tm * 0.11) + vec2(6.7, 2.9), tm * 1.12);
    float depthFade = smoothstep(0.0, 0.10, depth) * exp(-depth * 0.55);
    return (c1 * 0.62 + c2 * 0.48) * depthFade;
}
`;

// ============================================================================
// 1. KOI CSM SHADER (Radiant Bright Sunlit Gold Yamabuki & Vivid Kohaku!)
// ============================================================================
export const KOI_CSM_VERT = /* glsl */ `
attribute float aFinMask;
uniform float uTime;
uniform float uSwimFreq;
uniform float uPhase;
uniform float uTurnBend;

varying vec3 vKoiWorldPos;
varying vec3 vKoiWorldNorm;
varying vec2 vKoiUv;
varying float vFinMask;

void main() {
    vKoiUv = uv;
    vFinMask = aFinMask;

    float bodyT = clamp((0.48 - position.z) / 1.22, 0.0, 1.0);
    float amp = 0.010 + 0.148 * pow(bodyT, 1.85);
    float waveArg = uTime * uSwimFreq + uPhase - position.z * 5.4;
    float swimX = sin(waveArg) * amp;
    float dSwimDz = -5.4 * cos(waveArg) * amp;

    float turnX = uTurnBend * (bodyT * bodyT) * 0.30;
    float finWave = sin(uTime * uSwimFreq * 0.85 + uPhase + position.z * 3.2) * 0.018 * aFinMask;

    vec3 p = position;
    p.x += swimX + turnX;
    p.y += finWave;

    vec3 n = normalize(vec3(normal.x, normal.y, normal.z - normal.x * dSwimDz) + vec3(1e-6));

    csm_Position = p;
    csm_Normal = n;

    vec4 wp = modelMatrix * vec4(p, 1.0);
    vKoiWorldPos = wp.xyz;
    vKoiWorldNorm = normalize(mat3(modelMatrix) * n);
}
`;

export const KOI_CSM_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3  uSunDir;
uniform vec3  uSunColor;
uniform float uCausticsStrength;
uniform float uWaterClarity;
uniform float uWaterLevel;
uniform float uGoldBoost;
uniform float uMetallicHint;
uniform int   uRawMode;

varying vec3 vKoiWorldPos;
varying vec3 vKoiWorldNorm;
varying vec2 vKoiUv;
varying float vFinMask;

${PCG_AND_CAUSTICS_GLSL}

void main() {
    if (uRawMode == 0) {
        vec3 N = normalize(vKoiWorldNorm + vec3(1e-6));
        vec3 L = normalize(uSunDir + vec3(1e-6));
        float depth = max(uWaterLevel - vKoiWorldPos.y, 0.0);

        // Crisp overlapping fish-scale shimmer along body
        float s1 = sin(vKoiUv.x * 190.0);
        float s2 = sin(vKoiUv.y * 98.0 + sin(vKoiUv.x * 95.0) * 1.35);
        float scaleShimmer = (0.5 + 0.5 * s1 * s2) * (1.0 - vFinMask);

        vec3 baseCol = csm_DiffuseColor.rgb * (0.94 + 0.24 * scaleShimmer);
        float upMask = smoothstep(-0.15, 0.85, N.y);
        float caust = evalGoldenCaustics(vKoiWorldPos.xz, depth, L, uTime) * uCausticsStrength * upMask;

        // Physical Beer-Lambert depth absorption + murky blue-teal in-scattering fog!
        // Shallow koi shine vivid 24k gold; deeper koi genuinely recede into blue-teal pond depth!
        vec3 sigma = mix(vec3(1.65, 0.85, 0.72), vec3(0.55, 0.28, 0.22), uWaterClarity);
        vec3 transmit = exp(-sigma * depth * 1.35);
        vec3 deepWaterScatter = mix(vec3(0.022, 0.062, 0.074), vec3(0.012, 0.044, 0.060), uWaterClarity);

        vec3 koiLit = baseCol * mix(1.02, 1.32, uMetallicHint) * uGoldBoost;
        csm_DiffuseColor.rgb = mix(deepWaterScatter, koiLit, transmit);
        csm_DiffuseColor.a = mix(1.0, 0.76, vFinMask * 0.65);

        // Luminous sunlit dorsal radiance (attenuated by depth so deeper fish sit naturally underwater)
        vec3 sssGlow = baseCol * uSunColor * (0.24 * upMask + 0.28 * vFinMask) * uGoldBoost;
        vec3 causticLight = baseCol * uSunColor * (caust * 0.90);
        csm_Emissive = (sssGlow + causticLight) * transmit;
    }
}
`;

// ============================================================================
// 2. POND BED & MOSSY FOREST BANK CSM SHADER (Deep Rich Image-1 Tone!)
// ============================================================================
export const BED_CSM_VERT = /* glsl */ `
varying vec3 vBedWorldPos;
varying vec3 vBedWorldNorm;
varying vec2 vBedUv;

void main() {
    vBedUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vBedWorldPos = wp.xyz;
    vBedWorldNorm = normalize(mat3(modelMatrix) * normal);
}
`;

export const BED_CSM_FRAG = /* glsl */ `
uniform sampler2D uBankDiffMap;
uniform sampler2D uBankRoughMap;
uniform float uTime;
uniform vec3  uSunDir;
uniform vec3  uSunColor;
uniform float uCausticsStrength;
uniform float uWaterClarity;
uniform float uWaterLevel;
uniform vec4  uKoiPos[7];
uniform int   uRawMode;

varying vec3 vBedWorldPos;
varying vec3 vBedWorldNorm;
varying vec2 vBedUv;

${PCG_AND_CAUSTICS_GLSL}

void main() {
    vec2 xz = vBedWorldPos.xz;
    float y = vBedWorldPos.y;
    float depth = max(uWaterLevel - y, 0.0);
    vec3 L = normalize(uSunDir + vec3(1e-6));

    // Blend Poly Haven river_small_rocks (underwater) -> rich damp forest_leaves_04 + dark moss (outer bank)
    vec2 bankUv = xz * 0.42;
    vec3 bankAlb = texture2D(uBankDiffMap, bankUv).rgb * vec3(0.46, 0.44, 0.34);
    float bankRough = texture2D(uBankRoughMap, bankUv).r;

    float mossN = fbm_p(xz * 0.72 + vec2(3.1, -1.7));
    vec3 lushMoss = vec3(0.055, 0.095, 0.022);
    bankAlb = mix(bankAlb, bankAlb * 0.45 + lushMoss * 0.75, smoothstep(0.32, 0.74, mossN) * 0.72);

    float bankMask = smoothstep(-0.04, 0.14, y - uWaterLevel);
    // Deep, rich warm amber-olive river pebble floor (matches Image 1's dark glossy pond depth!)
    vec3 pebbleAlb = csm_DiffuseColor.rgb * vec3(0.44, 0.38, 0.25);
    vec3 albedo = mix(pebbleAlb, bankAlb, bankMask);

    // Darkened wet shoreline meniscus
    float wetBand = (1.0 - smoothstep(0.0, 0.18, abs(y - uWaterLevel))) * 0.58;
    albedo *= (1.0 - wetBand);

    if (uRawMode == 1) {
        csm_DiffuseColor.rgb = albedo;
    } else {
        // Dappled maple canopy shade falling over the back-right & back-center pond water (like Image 1!)
        float shN = fbm_p(xz * 0.85 + vec2(0.5, -0.3));
        float treeShade = smoothstep(-0.6, 1.8, xz.x * 0.55 - xz.y * 0.80) * smoothstep(0.25, 0.70, shN);
        float sunVis = mix(1.0, 0.32, treeShade);

        // Soft underwater drop shadows cast onto the sunlit pebbles directly beneath all 7 swimming koi!
        float koiShadow = 1.0;
        if (depth > 0.02) {
            for (int i = 0; i < 7; i++) {
                vec4 kp = uKoiPos[i];
                float dy = kp.y - y;
                if (dy > 0.02) {
                    vec2 shCenter = kp.xz - L.xz * (dy / max(L.y, 0.30));
                    vec2 delta = xz - shCenter;
                    float blurR = kp.w * (0.56 + dy * 0.34);
                    float d2 = dot(delta, delta) / max(blurR * blurR, 0.008);
                    float s = exp(-d2 * 2.2) * 0.74 * exp(-dy * 0.35);
                    koiShadow *= (1.0 - s);
                }
            }
        }

        // Delicate warm golden sunlit Voronoi caustics glowing on the sunlit pond gravel!
        float caust = 0.0;
        if (depth > 0.005) {
            caust = evalGoldenCaustics(xz, depth, L, uTime) * uCausticsStrength * sunVis * koiShadow;
        }

        // Rich deep blue-teal/olive Beer-Lambert water absorption + suspended silt in-scattering!
        vec3 transmit = vec3(1.0);
        vec3 deepBedScatter = mix(vec3(0.016, 0.048, 0.058), vec3(0.008, 0.032, 0.046), uWaterClarity);
        if (depth > 0.001) {
            vec3 sigma = mix(vec3(1.75, 0.95, 0.80), vec3(0.78, 0.42, 0.35), uWaterClarity);
            transmit = exp(-sigma * depth * 1.45);
        }

        // Smooth edge darkening into distant shaded woodland perimeter
        float edgeShade = 1.0 - smoothstep(3.8, 7.5, length(xz)) * 0.45;
        vec3 shadedAlb = albedo * edgeShade * mix(1.0, koiShadow * sunVis, step(0.01, depth));
        csm_DiffuseColor.rgb = (depth > 0.001) ? mix(deepBedScatter, shadedAlb, transmit) : shadedAlb;
        csm_Roughness = mix(mix(0.45, bankRough, bankMask), 0.14, wetBand);
        csm_Emissive = albedo * uSunColor * (caust * 1.15) * transmit;
    }
}
`;

// ============================================================================
// 3. MOSSY GRANITE BOULDERS & STACKED SLATE CSM SHADER (Deep Damp Stone + Lush Moss!)
// ============================================================================
export const ROCK_CSM_VERT = /* glsl */ `
varying vec3 vRockWorldPos;
varying vec3 vRockWorldNorm;

void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vRockWorldPos = wp.xyz;
    vRockWorldNorm = normalize(mat3(modelMatrix) * normal);
}
`;

export const ROCK_CSM_FRAG = /* glsl */ `
uniform float uWaterLevel;
uniform float uMossAmount;
uniform int   uRawMode;

varying vec3 vRockWorldPos;
varying vec3 vRockWorldNorm;

${PCG_AND_CAUSTICS_GLSL}

void main() {
    if (uRawMode == 0) {
        vec3 N = normalize(vRockWorldNorm + vec3(1e-6));
        float y = vRockWorldPos.y;
        vec2 xz = vRockWorldPos.xz;

        float n1 = fbm_p(xz * 2.10 + vec2(vRockWorldPos.y * 2.2));
        float n2 = fbm_p(xz * 7.20);
        float up = smoothstep(0.42, 0.84, N.y);
        float aboveWater = smoothstep(uWaterLevel + 0.03, uWaterLevel + 0.18, y);
        float mossMask = clamp(up * aboveWater * smoothstep(0.28, 0.70, n1 * 0.70 + n2 * 0.30) * uMossAmount, 0.0, 0.94);

        vec3 mossCol = mix(vec3(0.038, 0.088, 0.016), vec3(0.115, 0.175, 0.028), n2);
        vec3 col = mix(csm_DiffuseColor.rgb, mossCol, mossMask);

        // Dark slick wet stone skirt along & below pond waterline
        float wet = 1.0 - smoothstep(uWaterLevel - 0.05, uWaterLevel + 0.22, y);
        col *= (1.0 - wet * 0.66);

        csm_DiffuseColor.rgb = col;
        csm_Roughness = mix(mix(csm_Roughness, 0.92, mossMask), 0.14, wet);
    }
}
`;

// ============================================================================
// 4. WATER SURFACE VERTEX SHADER
// ============================================================================
export const WATER_VERT = /* glsl */ `
in vec3 position;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec2 vUv;
void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// ============================================================================
// 5. CINEMA POST EFFECT (Lens Distortion, CA, Auto-Exposure, AgX/ACES, TPDF, Wipe)
// ============================================================================
export const CINEMA_POST_FRAG = /* glsl */ `
uniform sampler2D uBeforeTex;
uniform float uLensDistortion;
uniform float uChromaticAberr;
uniform float uVignette;
uniform float uAutoExposureMult;
uniform float uExposureBias;
uniform float uSaturation;
uniform int   uTonemapMode;
uniform float uFilmGrain;
uniform float uTimeSec;
uniform int   uCompareMode;
uniform float uCompareSplit;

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
        val = pow(max(val, vec3(0.0)), vec3(1.24));
        val = vec3(luma) + 1.22 * (val - vec3(luma));
    }

    val = clamp(agxMatInv * val, 0.0, 1.0);
    return pow(max(val, vec3(0.0)), vec3(2.2));
}

vec3 tonemapACES_post(vec3 x) {
    x = max(x, vec3(0.0)) * 0.6;
    const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
    return clamp((x * (a * x + b)) / max(x * (c * x + d) + e, vec3(1e-5)), 0.0, 1.0);
}

vec3 linearToSrgb_post(vec3 lin) {
    vec3 c = max(lin, vec3(0.0));
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    float aspect = resolution.x / max(resolution.y, 1.0);
    bool showBefore = (uCompareMode == 1 && uv.x < uCompareSplit);

    vec3 displaySrgb;
    if (showBefore) {
        vec3 rawLin = texture2D(uBeforeTex, uv).rgb * 0.85;
        vec3 reinhard = rawLin / (rawLin + vec3(1.0));
        displaySrgb = linearToSrgb_post(reinhard);
    } else {
        vec2 uvG = distortUV_post(uv, uLensDistortion, aspect);
        vec2 ca  = (uvG - 0.5) * (uChromaticAberr * 0.0065);
        vec2 uvR = clamp(uvG + ca, vec2(0.0005), vec2(0.9995));
        vec2 uvB = clamp(uvG - ca, vec2(0.0005), vec2(0.9995));
        uvG      = clamp(uvG, vec2(0.0005), vec2(0.9995));

        vec3 hdr;
        hdr.r = texture2D(inputBuffer, uvR).r;
        hdr.g = texture2D(inputBuffer, uvG).g;
        hdr.b = texture2D(inputBuffer, uvB).b;

        vec3 lin = hdr * (uAutoExposureMult * pow(2.0, uExposureBias));

        vec2 vp = (uv - 0.5) * vec2(aspect, 1.0);
        float vig = clamp(1.0 - dot(vp, vp) * (0.42 * uVignette), 0.16, 1.0);
        lin *= vig * vig;

        float luma = dot(lin, vec3(0.2126, 0.7152, 0.0722));
        lin = max(mix(vec3(luma), lin, uSaturation), vec3(0.0));

        vec3 mapped;
        if (uTonemapMode == 0)      mapped = tonemapAgX_post(lin, false);
        else if (uTonemapMode == 1) mapped = tonemapAgX_post(lin, true);
        else                        mapped = tonemapACES_post(lin);

        displaySrgb = linearToSrgb_post(mapped);

        float g1 = hashGrain_post(gl_FragCoord.xy, uTimeSec);
        float g2 = hashGrain_post(gl_FragCoord.xy + vec2(37.0, 91.0), uTimeSec + 1.3);
        displaySrgb += (g1 + g2 - 1.0) * (0.5 / 255.0 + uFilmGrain * 0.015);
    }

    if (uCompareMode == 1) {
        float distPx = abs(uv.x - uCompareSplit) * resolution.x;
        if (distPx < 1.25) {
            displaySrgb = mix(displaySrgb, vec3(1.0), 0.90);
        }
    }

    outputColor = vec4(clamp(displaySrgb, 0.0, 1.0), 1.0);
}
`;
