#version 300 es
precision highp float;
precision highp int;

// ============================================================================
// pond_water.glsl — Natural Pond Water Surface (Blue-Teal Depth + Organic Film)
// Features:
//   - Real Poly Haven autumn_forest_04_2k.hdr equirectangular reflection
//   - Physical Schlick Fresnel + realistic deep blue-teal/olive pond body tint
//     so the water sheet clearly reads in front of the submerged golden koi
//   - Subtle organic drifting surface silt/pollen variation & shoreline meniscus
//   - Multi-octave PCG capillary ripples + concentric leaf-impact rings + GGX sun glint
// ============================================================================

in vec3 vWorldPos;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uEnvMap;
uniform float uTime;
uniform vec3  uCamPos;
uniform vec3  uSunDir;
uniform vec3  uSunColor;
uniform float uEnvRotation;
uniform float uWaterClarity;
uniform float uRippleAmp;
uniform float uReflectBoost;
uniform vec4  uRipple1;
uniform vec4  uRipple2;
uniform int   uRawMode;

const float PI = 3.14159265359;

uvec3 pcg3d(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
}

float hash21(vec2 p) {
    uvec3 h = pcg3d(uvec3(floatBitsToUint(p.x + 73.1), floatBitsToUint(p.y + 199.7), 0x9e3779b9u));
    return float(h.x) * (1.0 / 4294967296.0);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
        mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
        u.y
    );
}

float fbm(vec2 p) {
    const mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise(p);
        p = R * p * 2.05 + vec2(11.3, 27.9);
        a *= 0.5;
    }
    return s;
}

float ringWave(vec2 xz, vec4 rip, float t) {
    float age = t - rip.z;
    if (age < 0.0 || age > 4.4 || rip.w <= 0.001) return 0.0;
    float d = length(xz - rip.xy);
    float radius = age * 0.52;
    float band = exp(-pow((d - radius) * 4.5, 2.0));
    float env  = exp(-age * 0.92) * smoothstep(0.0, 0.12, age);
    return sin((d - radius) * 26.0) * band * env * rip.w * 0.018;
}

float waterHeight(vec2 xz, float t) {
    float tm = mod(t, 3600.0);
    float w = 0.0;
    w += (vnoise(xz * 2.35 + vec2(tm * 0.28, -tm * 0.17)) - 0.5) * 0.017;
    w += (vnoise(xz * 5.40 + vec2(-tm * 0.42, tm * 0.30)) - 0.5) * 0.008;
    w += (vnoise(xz * 12.2 + vec2(tm * 0.70,  tm * 0.52)) - 0.5) * 0.0028;
    w += ringWave(xz, uRipple1, tm);
    w += ringWave(xz, uRipple2, tm);
    return w * uRippleAmp;
}

vec3 calcWaterNormal(vec2 xz, float t) {
    const float e = 0.016;
    float hL = waterHeight(xz - vec2(e, 0.0), t);
    float hR = waterHeight(xz + vec2(e, 0.0), t);
    float hD = waterHeight(xz - vec2(0.0, e), t);
    float hU = waterHeight(xz + vec2(0.0, e), t);
    return normalize(vec3(hL - hR, 2.0 * e, hD - hU) + vec3(0.0, 1e-5, 0.0));
}

float D_GGX(float NoH, float a) {
    float a2 = max(a * a, 1e-4);
    float d = (NoH * a2 - NoH) * NoH + 1.0;
    return a2 / max(PI * d * d, 1e-6);
}

vec3 sampleEquirectEnv(vec3 dir, float rotY) {
    float c = cos(rotY), s = sin(rotY);
    vec3 d = normalize(vec3(c * dir.x - s * dir.z, dir.y, s * dir.x + c * dir.z) + vec3(1e-6));
    float u = (dot(d.xz, d.xz) > 1e-8) ? (atan(d.z, d.x) / (2.0 * PI) + 0.5) : 0.5;
    float v = asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5;
    return min(texture(uEnvMap, vec2(u, v)).rgb, vec3(8.0));
}

void main() {
    vec2 xz = vWorldPos.xz;
    float ang = (dot(xz, xz) > 1e-8) ? atan(xz.y, xz.x) : 0.0;
    float warp = 1.0 + 0.08 * sin(ang * 3.0 + 0.4) + 0.05 * cos(ang * 5.0 - 0.7);
    vec2 pNorm = vec2(xz.x / (2.82 * warp), xz.y / (2.15 * warp));
    float edgeR = length(pNorm);
    if (edgeR > 1.06) discard;

    vec3 V = normalize(uCamPos - vWorldPos + vec3(1e-6));
    vec3 L = normalize(uSunDir + vec3(1e-6));

    if (uRawMode == 1) {
        fragColor = vec4(vec3(0.06, 0.11, 0.12), 0.38);
        return;
    }

    float tm = mod(uTime, 3600.0);
    vec3 N = calcWaterNormal(xz, tm);
    float NoV = max(dot(N, V), 0.001);

    // Physical water Schlick Fresnel slightly lifted so the glossy liquid skin reads cleanly over the koi!
    float fresnel = 0.05 + 0.95 * pow(max(1.0 - NoV, 0.0), 3.4);

    // Sample real Poly Haven autumn woodland HDRI along reflection vector (deep dark-mirror exposure!)
    vec3 R = reflect(-V, N);
    R.y = max(R.y, 0.01);
    vec3 envRefl = sampleEquirectEnv(R, uEnvRotation) * (uReflectBoost * 0.44);

    // Subtle cool sky-blue lift + warm autumn maple canopy tint on the back-right reflection zone
    envRefl = mix(envRefl, envRefl * vec3(0.84, 1.02, 1.18), 0.26);
    float treeReflMask = smoothstep(-0.3, 1.6, xz.x * 0.65 - xz.y * 0.70);
    envRefl = mix(envRefl, envRefl * vec3(1.18, 0.86, 0.56), treeReflMask * 0.36);

    // Organic subtle floating pond silt / pollen / biofilm patches drifting slowly across the surface!
    float scumN = fbm(xz * 1.65 + vec2(tm * 0.035, -tm * 0.022));
    float fineDust = vnoise(xz * 14.0 + vec2(-tm * 0.06, tm * 0.04));
    float surfaceFilm = smoothstep(0.48, 0.82, scumN * 0.75 + fineDust * 0.25) * (1.0 - uWaterClarity * 0.55);
    vec3 filmCol = vec3(0.042, 0.064, 0.040);

    // Delicate shoreline foam/sediment meniscus clinging near bank rocks & wheel
    float shoreNoise = fbm(xz * 4.5 + vec2(tm * 0.05));
    float shoreScum = smoothstep(0.82, 0.96, edgeR) * smoothstep(0.38, 0.76, shoreNoise) * 0.38;

    // Crisp GGX golden sun specular sparkle on capillary wavelets
    vec3 H = normalize(V + L + vec3(1e-6));
    float NoH = max(dot(N, H), 0.0);
    float NoL = max(dot(N, L), 0.0);
    float spec = D_GGX(NoH, 0.028) * 0.032 * NoL;
    vec3 sunGlint = uSunColor * min(spec, 5.0);

    // Delicate ripple catchlight passing visibly over the swimming koi without milky washout
    float ringSlope = length(N.xz);
    vec3 ringSheen = (envRefl * 0.36 + uSunColor * 0.14) * smoothstep(0.06, 0.28, ringSlope) * 0.26;

    // Rich deep blue-teal pond liquid color (gives unmistakable depth & color without milky washout!)
    float centerDepth = clamp(1.0 - edgeR * edgeR, 0.0, 1.0);
    vec3 murkyBlueTeal = mix(vec3(0.012, 0.052, 0.066), vec3(0.008, 0.044, 0.074), centerDepth);
    vec3 clearBlueTeal = mix(vec3(0.008, 0.040, 0.054), vec3(0.005, 0.034, 0.062), centerDepth);
    vec3 waterTint = mix(murkyBlueTeal, clearBlueTeal, uWaterClarity);

    // Balanced liquid veil: koi stay unmistakably submerged while glowing vividly golden!
    float baseAlpha = mix(0.56, 0.18, uWaterClarity) + centerDepth * mix(0.14, 0.07, uWaterClarity);
    float alpha = clamp(
        baseAlpha + fresnel * mix(0.56, 0.46, uWaterClarity)
        + surfaceFilm * 0.20 + shoreScum * 0.30
        + smoothstep(0.07, 0.28, ringSlope) * 0.10,
        0.18, 0.88
    );
    float glintA = clamp(dot(sunGlint, vec3(0.2126, 0.7152, 0.0722)) * 0.35, 0.0, 0.60);
    alpha = clamp(alpha + glintA, 0.0, 0.94);

    float rimFade = 1.0 - smoothstep(0.96, 1.06, edgeR);
    vec3 col = mix(waterTint, envRefl, clamp(fresnel * 1.15, 0.0, 0.78));
    col = mix(col, filmCol, surfaceFilm * 0.55);
    col = mix(col, vec3(0.11, 0.13, 0.095), shoreScum * 0.55);
    col += sunGlint + ringSheen;

    fragColor = vec4(max(col, vec3(0.0)), alpha * rimFade);
}
