#version 300 es
precision highp float;

// inkflow — the UI as wet ink on paper: paper grain, ink bleed at the
// edges of dark strokes, a slow water stain wandering through, and a
// subtle warmth shift. The room becomes a printed page.
//
//   // @knob <uniform> <default> <min> <max> [label]

// @knob u_bleed    1.0  0..3     bleed
// @knob u_stain    1.0  0..2     water stain
// @knob u_grain    1.0  0..2     paper grain
// @knob u_warmth   0.5  0..1     warmth
// @knob u_speed    1.0  0..4     speed

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

uniform float u_bleed;
uniform float u_stain;
uniform float u_grain;
uniform float u_warmth;
uniform float u_speed;

float hash(vec2 q) {
  return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  float t = u_time * u_speed;

  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec2 p = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);

  // ink bleed: dark strokes wick outward — sample offset pushed by darkness
  vec4 s = texture(u_scene, uv);
  float lum = dot(s.rgb, vec3(0.299, 0.587, 0.114));
  vec2 bleedDir = vec2(
    noise(uv * 9.0 + t * 0.05) - 0.5,
    noise(uv * 9.0 - t * 0.04 + 7.3) - 0.5
  );
  vec4 s2 = texture(u_scene, uv + bleedDir * 0.006 * u_bleed * (1.0 - lum));
  vec3 col = mix(u_bg, s2.rgb, s2.a);

  // paper grain
  float g = hash(gl_FragCoord.xy + fract(t * 0.1) * 61.7);
  col += (g - 0.5) * 0.05 * u_grain;

  // water stain: a slow blot drifting through the page
  float blot = noise(p * 2.2 + vec2(t * 0.11, t * 0.07));
  float stain = smoothstep(0.55, 0.9, blot) * u_stain;
  vec3 stainCol = vec3(0.76, 0.66, 0.5); // dried tea on cream paper
  col = mix(col, col * stainCol + vec3(0.05, 0.03, 0.0), stain * 0.45);

  // warmth: press toward lamp-lit cream
  vec3 warm = vec3(1.04, 1.0, 0.92);
  vec3 cool = vec3(0.96, 0.98, 1.06);
  col *= mix(cool, warm, u_warmth);

  // soft vignette like a page photographed under a lamp
  col *= 1.0 - 0.18 * smoothstep(0.55, 1.05, length(p));

  fragColor = vec4(mix(mix(u_bg, s.rgb, s.a), col, u_intensity), 1.0);
}
