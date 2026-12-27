#version 300 es
precision highp float;

// dreamwave — the house at work: slow color drift through the palette,
// soft ripple, bloom and a breathing pulse. In the default chain this pass
// swells in while the engine's u_loading rises (connecting / forging /
// sending) and sinks back to a whisper at idle — crt carries the look,
// dreamwave is the "the house is thinking" mood.
//
// Standalone (`?filter=dreamwave`) the engine pins u_loading to 1, so the
// full effect shows for tuning.
//
// Knobs are declared in a comment header, parsed by the engine:
//   // @knob <uniform> <default> <min> <max> [label]

// @knob u_speed    1.0  0..4     speed
// @knob u_ripple   1.0  0..3     ripple
// @knob u_bloom    1.0  0..2     bloom
// @knob u_drift    1.0  0..2     color drift
// @knob u_pulse    1.0  0..2     pulse
// @knob u_idle     0.15 0..1     idle glow

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;
uniform float u_loading; // engine-driven: 0 idle → 1 the house is working

uniform float u_speed;
uniform float u_ripple;
uniform float u_bloom;
uniform float u_drift;
uniform float u_pulse;
uniform float u_idle;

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
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);

  // how much of this pass is awake: idle glow when the table is quiet,
  // full swell while the house works
  float wake = mix(u_idle, 1.0, u_loading);

  // slow ripple through the sample — glassy water over the UI
  vec2 p = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  vec2 fuv = uv + 0.006 * u_ripple * wake * vec2(
    sin(p.y * 6.0 + t * 0.7),
    cos(p.x * 5.0 - t * 0.55)
  );

  vec4 s2 = texture(u_scene, fuv);
  vec3 col = mix(u_bg, s2.rgb, s2.a);

  // cheap bloom: bright areas bleed into a blurred wide sample
  vec3 blur = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854; // 8 taps around a circle
    blur += texture(u_scene, fuv + vec2(cos(a), sin(a)) * 0.012).rgb;
  }
  blur *= 0.125;
  vec3 bright = max(blur - 0.55, vec3(0.0));
  col += bright * 0.6 * u_bloom * wake;

  // color drift: hues wander through the house palette
  float band = noise(p * 1.5 + vec2(t * 0.08, -t * 0.05));
  vec3 accent = vec3(0.486, 0.424, 1.0); // #7c6cff
  vec3 win = vec3(0.298, 0.765, 0.541);  // #4cc38a
  vec3 lose = vec3(1.0, 0.42, 0.42);     // #ff6b6b
  vec3 tint = mix(accent, win, smoothstep(0.35, 0.7, band));
  tint = mix(tint, lose, smoothstep(0.72, 0.95, band));
  float breathe = (0.5 + 0.5 * sin(t * 0.4)) * u_pulse;
  col = mix(col, col * tint * 1.6 + tint * 0.12, u_drift * 0.35 * (0.4 + 0.6 * breathe) * wake);

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
