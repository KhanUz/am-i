#version 300 es
precision highp float;

// overlay-test — the first lens: wobble, RGB split, scanlines, purple wash.
//
// Knobs are declared in a comment header, parsed by the engine:
//   // @knob <uniform> <default> <min> <max> [label]

// @knob u_warp      1.0  0..3    warp
// @knob u_split     1.0  0..4    rgb split
// @knob u_scan      1.0  0..2    scanlines
// @knob u_wash      1.0  0..2    purple wash
// @knob u_speed     1.0  0..4    speed
// @knob u_scale     1.0  0.2..5  scale

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

// knobs (engine-driven)
uniform float u_warp;
uniform float u_split;
uniform float u_scan;
uniform float u_wash;
uniform float u_speed;
uniform float u_scale;

void main() {
  // u_time scaled by the speed knob — every effect reads the same clock
  float t = u_time * u_speed;

  // scene sample stays straight so the passthrough is pixel-exact
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);

  // filtered copy: gentle horizontal wobble — proves the filter is live
  vec2 fuv = uv;
  fuv.x += sin(uv.y * 9.0 * u_scale + t * 1.4) * 0.0035 * u_warp;

  // chromatic aberration — reads as a lens over the UI
  float shift = 0.002 * u_split * (1.0 + 0.5 * sin(t * 0.6));
  vec4 sr = texture(u_scene, fuv + vec2(shift, 0.0));
  vec4 sg = texture(u_scene, fuv);
  vec4 sb = texture(u_scene, fuv - vec2(shift, 0.0));
  vec3 col;
  col.r = mix(u_bg, sr.rgb, sr.a).r;
  col.g = mix(u_bg, sg.rgb, sg.a).g;
  col.b = mix(u_bg, sb.rgb, sb.a).b;

  // scanlines — unmistakable proof the overlay is on
  float scan = 1.0 - 0.08 * u_scan * (0.5 + 0.5 * sin(fuv.y * u_res.y * 1.5 * u_scale));

  // slow purple breathing wash, in the app's accent (#7c6cff)
  vec3 accent = vec3(0.486, 0.424, 1.0);
  float wash = (0.10 + 0.06 * sin(t * 0.5)) * u_wash;
  col = mix(col, accent, wash * (0.5 + 0.5 * sin(fuv.y * 4.0 * u_scale - t * 0.8)));

  // vignette — edges sink a touch, center stays readable
  vec2 p = (fuv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  col *= 1.0 - 0.25 * smoothstep(0.5, 0.9, length(p));

  col *= scan;
  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
