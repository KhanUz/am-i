#version 300 es
precision highp float;

// crtmosh — the house lens, fused: crt is the room's permanent look
// (curved glass, phosphor mask, scanlines, flicker) and datamosh lives
// inside it as the "the house is working" signal — block corruption,
// pixel sort, channel slam that swell in only while the engine's
// u_loading rises (connecting to a room, forging the bluff) and sink
// back to a clean tube at rest.
//
// Ported from the crtwave fusion (crt + dreamwave); datamosh replaces
// dreamwave as the loading mood. The loading gate rides the same
// engine-driven u_loading uniform; ?filter=crtmosh pins it to 1 for
// tuning.
//
// Knobs are declared in a comment header, parsed by the engine:
//   // @knob <uniform> <default> <min> <max> [label]

// @knob u_curve    1.0  0..2     curve
// @knob u_scan     1.0  0..2     scanlines
// @knob u_mask     1.0  0..2     phosphor mask
// @knob u_flicker  0.35 0..1     flicker
// @knob u_glare    0.5  0..1     glare
// @knob u_speed    1.0  0..4     speed
// @knob u_blocks   1.0  0..3     blocks
// @knob u_sort     1.0  0..2     pixel sort
// @knob u_slam     1.0  0..2     channel slam
// @knob u_hold     1.0  0..2     frame hold
// @knob u_jitter   1.0  0..2     jitter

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
uniform float u_blocks;
uniform float u_sort;
uniform float u_slam;
uniform float u_hold;
uniform float u_jitter;

// hash without sine — stable across GPUs
float hash(vec2 q) {
  return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  float t = u_time * u_speed;

  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s0 = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s0.rgb, s0.a);

  // how awake the datamosh layer is: zero at rest, full corruption while
  // the house works
  float wake = u_loading;

  // ---- crt geometry: the tube bulges toward the viewer ----
  vec2 c = uv - 0.5;
  float r2 = dot(c, c);
  vec2 fuv = uv + c * r2 * 0.22 * u_curve;

  // outside the bent glass: black bezel
  if (fuv.x < 0.0 || fuv.x > 1.0 || fuv.y < 0.0 || fuv.y > 1.0) {
    fragColor = vec4(mix(scene, vec3(0.0), u_intensity), 1.0);
    return;
  }

  // ---- datamosh displacement, riding the crt warp ----
  // frame hold: latch the distortion field for stretches of time
  float seg = floor(t * 2.0);
  float holdAmt = step(0.6, hash(vec2(seg, 9.1))) * u_hold * wake;
  float frozen = mix(t, seg, holdAmt);

  // block displacement: macroblocks slide on corruption beats
  vec2 block = floor(fuv * u_res / max(8.0, 24.0 - 8.0 * u_blocks));
  float jump = step(0.82 - 0.12 * u_blocks * wake, hash(block + vec2(frozen * 7.0, 1.3)));
  vec2 slide = vec2(hash(block + vec2(frozen, 4.2)) - 0.5, 0.0) * 0.05 * jump * wake;

  // horizontal tear bands
  float band = step(0.94 - 0.04 * u_blocks * wake, hash(vec2(floor(fuv.y * 24.0), frozen))) * wake;

  fuv += slide + vec2(band * (hash(vec2(frozen, 2.0)) - 0.5) * 0.12, 0.0);

  vec4 s = texture(u_scene, fuv);
  vec3 col = mix(u_bg, s.rgb, s.a);

  // pixel sort: smear bright rows horizontally
  float lum = dot(s.rgb, vec3(0.299, 0.587, 0.114));
  float streak = step(0.62, hash(vec2(floor(fuv.y * 90.0), floor(frozen * 3.0)))) * u_sort * wake;
  vec4 sorted = texture(u_scene, vec2(fuv.x + lum * 0.08 * streak, fuv.y));
  col = mix(col, mix(u_bg, sorted.rgb, sorted.a), 0.8);

  // channel slam: rgb planes kicked apart on glitch beats
  float beat = step(0.75, hash(vec2(floor(frozen * 6.0), 8.8))) * u_slam * wake;
  vec2 kick = vec2((hash(vec2(frozen, 5.5)) - 0.5), (hash(vec2(frozen, 6.6)) - 0.5)) * 0.02 * beat;
  vec3 kicked;
  kicked.r = mix(u_bg, texture(u_scene, fuv + kick).rgb, texture(u_scene, fuv + kick).a).r;
  kicked.g = mix(u_bg, texture(u_scene, fuv - kick * 0.5).rgb, texture(u_scene, fuv - kick * 0.5).a).g;
  kicked.b = mix(u_bg, texture(u_scene, fuv - kick).rgb, texture(u_scene, fuv - kick).a).b;
  col = mix(col, kicked, beat);

  // jitter quantize: posterize when jitter is up (and awake)
  float q = mix(255.0, 14.0, clamp(u_jitter - 1.0, 0.0, 1.0) * wake);
  col = floor(col * q) / q;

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

  // ---- crt glass: sheen + tube flicker (mains hum + shimmer) ----
  float glare = smoothstep(0.55, 1.0, dot(normalize(vec2(u_res.x / u_res.y, 1.0)), uv - vec2(0.15, 0.85))) * u_glare;
  col += vec3(0.9, 0.95, 1.0) * glare * 0.12;
  float flick = 1.0 - u_flicker * (0.04 * hash(vec2(floor(t * 24.0), 3.7)) + 0.03 * sin(t * 47.0));
  col *= flick * scan * door;

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
