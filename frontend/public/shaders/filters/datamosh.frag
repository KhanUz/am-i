#version 300 es
precision highp float;

// datamosh — the house's signal breaks up: blocky encoder corruption,
// pixel sorting, occasional frame-hold glitches, color channel slam.
// Aggressive by design; the UI stays legible at low intensity.
//
//   // @knob <uniform> <default> <min> <max> [label]

// @knob u_blocks   1.0  0..3     blocks
// @knob u_sort     1.0  0..2     pixel sort
// @knob u_slam     1.0  0..2     channel slam
// @knob u_hold     1.0  0..2     frame hold
// @knob u_speed    1.0  0..4     speed
// @knob u_jitter   1.0  0..2     jitter

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

uniform float u_blocks;
uniform float u_sort;
uniform float u_slam;
uniform float u_hold;
uniform float u_speed;
uniform float u_jitter;

float hash(vec2 q) {
  return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  float t = u_time * u_speed;

  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));

  // frame hold: latch the distortion field for stretches of time
  float seg = floor(t * 2.0);
  float holdAmt = step(0.6, hash(vec2(seg, 9.1))) * u_hold;
  float frozen = mix(t, seg, holdAmt);

  // block displacement: 16px-ish macroblocks slide on corruption beats
  vec2 block = floor(uv * u_res / max(8.0, 24.0 - 8.0 * u_blocks));
  float jump = step(0.82 - 0.12 * u_blocks, hash(block + vec2(frozen * 7.0, 1.3)));
  vec2 slide = vec2(hash(block + vec2(frozen, 4.2)) - 0.5, 0.0) * 0.05 * jump;

  // horizontal tear bands
  float band = step(0.94 - 0.04 * u_blocks, hash(vec2(floor(uv.y * 24.0), frozen)));

  vec2 fuv = uv + slide + vec2(band * (hash(vec2(frozen, 2.0)) - 0.5) * 0.12, 0.0);

  // pixel sort: smear bright rows horizontally
  vec4 base = texture(u_scene, fuv);
  float lum = dot(base.rgb, vec3(0.299, 0.587, 0.114));
  float streak = step(0.62, hash(vec2(floor(fuv.y * 90.0), floor(frozen * 3.0)))) * u_sort;
  vec4 sorted = texture(u_scene, vec2(fuv.x + lum * 0.08 * streak, fuv.y));

  vec3 col = mix(u_bg, sorted.rgb, sorted.a);

  // channel slam: rgb planes kicked apart on glitch beats
  float beat = step(0.75, hash(vec2(floor(frozen * 6.0), 8.8))) * u_slam;
  vec2 kick = vec2((hash(vec2(frozen, 5.5)) - 0.5), (hash(vec2(frozen, 6.6)) - 0.5)) * 0.02 * beat;
  vec3 kicked;
  kicked.r = mix(u_bg, texture(u_scene, fuv + kick).rgb, texture(u_scene, fuv + kick).a).r;
  kicked.g = mix(u_bg, texture(u_scene, fuv - kick * 0.5).rgb, texture(u_scene, fuv - kick * 0.5).a).g;
  kicked.b = mix(u_bg, texture(u_scene, fuv - kick).rgb, texture(u_scene, fuv - kick).a).b;
  col = mix(col, kicked, beat);

  // jitter quantize: posterize when jitter is up
  float q = mix(255.0, 14.0, clamp(u_jitter - 1.0, 0.0, 1.0));
  col = floor(col * q) / q;

  vec3 scene = mix(u_bg, base.rgb, base.a);
  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
