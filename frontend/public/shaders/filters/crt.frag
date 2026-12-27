#version 300 es
precision highp float;

// crt — curved-glass tube: barrel distortion, phosphor mask, scanlines,
// screen-door texture, glass glare, a slow flicker. Sits over the UI like
// an old monitor bolted onto the page.
//
//   // @knob <uniform> <default> <min> <max> [label]

// @knob u_curve    1.0  0..2     curve
// @knob u_scan     1.0  0..2     scanlines
// @knob u_mask     1.0  0..2     phosphor mask
// @knob u_flicker  0.35 0..1     flicker
// @knob u_speed    1.0  0..4     speed
// @knob u_glare    0.5  0..1     glare

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

uniform float u_curve;
uniform float u_scan;
uniform float u_mask;
uniform float u_flicker;
uniform float u_speed;
uniform float u_glare;

// hash without sine — stable across GPUs
float hash(vec2 q) {
  return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  float t = u_time * u_speed;

  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));

  // barrel distortion — the tube bulges toward the viewer
  vec2 c = uv - 0.5;
  float r2 = dot(c, c);
  vec2 fuv = uv + c * r2 * 0.22 * u_curve;

  // outside the bent glass: black bezel
  if (fuv.x < 0.0 || fuv.x > 1.0 || fuv.y < 0.0 || fuv.y > 1.0) {
    fragColor = vec4(mix(vec3(0.0), u_bg, 1.0 - u_intensity), 1.0);
    return;
  }

  vec4 s = texture(u_scene, fuv);
  vec3 col = mix(u_bg, s.rgb, s.a);

  // aperture-grille phosphor mask: rgb stripes, sub-pixel width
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

  // glass glare — a diagonal sheen that doesn't move with the tube
  float glare = smoothstep(0.55, 1.0, dot(normalize(vec2(u_res.x / u_res.y, 1.0)), uv - vec2(0.15, 0.85))) * u_glare;
  col += vec3(0.9, 0.95, 1.0) * glare * 0.12;

  // tube flicker: fast shimmer + slow mains hum
  float flick = 1.0 - u_flicker * (0.04 * hash(vec2(floor(t * 24.0), 3.7)) + 0.03 * sin(t * 47.0));
  col *= flick * scan * door;

  vec3 scene = mix(u_bg, texture(u_scene, uv).rgb, texture(u_scene, uv).a);
  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
