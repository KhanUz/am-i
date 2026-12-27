#version 300 es
precision highp float;

// "ink" — paper grain, drifting ink blotches, soft vignette.
// Subtle lens that matches the game's paper-and-ink theme: the UI looks
// printed, the paper breathes, edges sink gently. Never distorts text
// enough to hurt readability.

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

// cheap value noise — hash and a smooth interp
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
             u.y);
}

void main() {
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);

  // paper grain — fine, static, slight luminance jitter
  float grain = noise(uv * u_res * 0.7) - 0.5;

  // drifting ink blotches: two low-frequency noise fields sliding past each
  // other; darkened where they overlap, like watercolor pooling
  vec2 drift = vec2(u_time * 0.015, u_time * -0.010);
  float blotch = noise(uv * 3.0 + drift) * noise(uv * 4.5 - drift * 1.3);
  blotch = smoothstep(0.28, 0.62, blotch);

  // cool sepia shade for the blotches (ink on cream, not black)
  vec3 ink = vec3(0.23, 0.19, 0.30);

  vec3 col = scene;
  col += grain * 0.045;                           // paper tooth
  col = mix(col, col * ink * 2.4, blotch * 0.22); // pooled ink darkens

  // vignette: corners sink, center stays crisp
  vec2 p = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  col *= 1.0 - 0.18 * smoothstep(0.45, 0.95, length(p));

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
