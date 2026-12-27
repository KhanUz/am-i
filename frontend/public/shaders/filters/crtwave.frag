#version 300 es
precision highp float;

// crtwave — the house lens, fused: crt is the room's permanent look
// (curved glass, phosphor mask, scanlines, flicker) and dreamwave lives
// inside it as the "the house is working" mood — ripple, bloom and color
// drift that swell in only while the engine's u_loading rises (connecting
// to a room, forging the bluff) and sink back to nothing at rest.
//
// Standalone (`?filter=crtwave`) the engine pins u_loading to 1, so the
// full swell shows for tuning; on the default boot it starts dormant.
//
// Knobs are declared in a comment header, parsed by the engine:
//   // @knob <uniform> <default> <min> <max> [label]

// @knob u_curve    1.0  0..2     curve
// @knob u_scan     1.0  0..2     scanlines
// @knob u_mask     1.0  0..2     phosphor mask
// @knob u_flicker  0.35 0..1     flicker
// @knob u_glare    0.5  0..1     glare
// @knob u_speed    1.0  0..4     speed
// @knob u_ripple   1.0  0..3     ripple
// @knob u_bloom    1.0  0..2     bloom
// @knob u_drift    1.0  0..2     color drift
// @knob u_pulse    1.0  0..2     pulse
// @knob u_idle     0.0  0..1     idle glow

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;
uniform float u_loading; // engine-driven: 0 at rest → 1 the house is working

uniform float u_curve;
uniform float u_scan;
uniform float u_mask;
uniform float u_flicker;
uniform float u_glare;
uniform float u_speed;
uniform float u_ripple;
uniform float u_bloom;
uniform float u_drift;
uniform float u_pulse;
uniform float u_idle;

// hash without sine — stable across GPUs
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
  vec4 s0 = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s0.rgb, s0.a);

  // how awake the dreamwave layer is: zero at rest by default, full swell
  // while the house works
  float wake = mix(u_idle, 1.0, u_loading);

  // ---- crt geometry: the tube bulges toward the viewer ----
  vec2 c = uv - 0.5;
  float r2 = dot(c, c);
  vec2 fuv = uv + c * r2 * 0.22 * u_curve;

  // outside the bent glass: black bezel
  if (fuv.x < 0.0 || fuv.x > 1.0 || fuv.y < 0.0 || fuv.y > 1.0) {
    fragColor = vec4(mix(scene, vec3(0.0), u_intensity), 1.0);
    return;
  }

  // dreamwave ripple rides the crt warp: glassy water over the tube
  vec2 p = (fuv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  fuv += 0.006 * u_ripple * wake * vec2(
    sin(p.y * 6.0 + t * 0.7),
    cos(p.x * 5.0 - t * 0.55)
  );

  vec4 s = texture(u_scene, fuv);
  vec3 col = mix(u_bg, s.rgb, s.a);

  // ---- crt surface: aperture-grille phosphor mask, sub-pixel lanes ----
  float lane = fract(gl_FragCoord.x / max(1.0, u_res.y * 0.0018));
  vec3 mask = vec3(
    smoothstep(0.66, 0.33, lane),
    smoothstep(0.33, 0.0, abs(lane - 0.5) * 2.0),
    smoothstep(0.33, 0.66, lane)
  );
  col *= mix(vec3(1.0), 0.55 + 0.75 * mask, u_mask);

  // scanlines, riding a slow roll like a camera pointed at a tube
  float roll = fract(fuv.y + t * 0.02);
  float scan = 1.0 - 0.10 * u_scan * (0.5 + 0.5 * sin(fuv.y * u_res.y * 1.7));
  scan *= 1.0 - 0.05 * u_scan * smoothstep(0.98, 1.0, roll);

  // screen-door: faint dark grid between pixels
  float door = 1.0 - 0.04 * u_mask * step(0.5, fract(fuv.y * u_res.y * 0.5));

  // ---- dreamwave bloom: bright areas bleed, only while awake ----
  vec3 blur = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854; // 8 taps around a circle
    blur += texture(u_scene, fuv + vec2(cos(a), sin(a)) * 0.012).rgb;
  }
  blur *= 0.125;
  vec3 bright = max(blur - 0.55, vec3(0.0));
  col += bright * 0.6 * u_bloom * wake;

  // ---- dreamwave color drift: hues wander through the house palette ----
  float band = noise(p * 1.5 + vec2(t * 0.08, -t * 0.05));
  vec3 accent = vec3(0.486, 0.424, 1.0); // #7c6cff
  vec3 win = vec3(0.298, 0.765, 0.541);  // #4cc38a
  vec3 lose = vec3(1.0, 0.42, 0.42);     // #ff6b6b
  vec3 tint = mix(accent, win, smoothstep(0.35, 0.7, band));
  tint = mix(tint, lose, smoothstep(0.72, 0.95, band));
  float breathe = (0.5 + 0.5 * sin(t * 0.4)) * u_pulse;
  col = mix(col, col * tint * 1.6 + tint * 0.12, u_drift * 0.35 * (0.4 + 0.6 * breathe) * wake);

  // ---- crt glass: sheen + tube flicker (mains hum + shimmer) ----
  float glare = smoothstep(0.55, 1.0, dot(normalize(vec2(u_res.x / u_res.y, 1.0)), uv - vec2(0.15, 0.85))) * u_glare;
  col += vec3(0.9, 0.95, 1.0) * glare * 0.12;
  float flick = 1.0 - u_flicker * (0.04 * hash(vec2(floor(t * 24.0), 3.7)) + 0.03 * sin(t * 47.0));
  col *= flick * scan * door;

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
