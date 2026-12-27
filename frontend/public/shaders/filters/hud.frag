#version 300 es
precision highp float;

// "hud" — gamified lens: the UI reads like a game menu running in-engine.
// A gentle grade lifts contrast and saturation, bright accents (buttons,
// links) bloom violet, a rarity-style sheen sweeps the screen every few
// seconds, a thin energy border pulses at the viewport edge, and HUD corner
// brackets breathe in the app's accent color. Nothing bends or pixelates
// geometry — every effect is additive light or a grade, so text stays crisp.

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

// distance from p to segment ab (bracket strokes)
float seg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  // scene sample stays straight so the passthrough is pixel-exact
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);

  float aspect = u_res.x / u_res.y;
  float l = dot(scene, vec3(0.299, 0.587, 0.114));
  vec3 col = scene;

  // 1) in-engine grade: slight saturation + contrast lift — text keeps its
  //    shape, the palette just pops a little more
  col = mix(vec3(l), col, 1.12);
  col = clamp((col - 0.5) * 1.06 + 0.5, 0.0, 1.0);

  // 2) bloom: bright UI elements (accent buttons, the logo) glow violet
  float thr = 0.55;
  vec2 px = 3.0 / u_res;
  vec3 bloom = vec3(0.0);
  bloom += max(texture(u_scene, uv + vec2( px.x, 0.0)).rgb - thr, 0.0);
  bloom += max(texture(u_scene, uv + vec2(-px.x, 0.0)).rgb - thr, 0.0);
  bloom += max(texture(u_scene, uv + vec2(0.0,  px.y)).rgb - thr, 0.0);
  bloom += max(texture(u_scene, uv + vec2(0.0, -px.y)).rgb - thr, 0.0);
  bloom += max(texture(u_scene, uv + px).rgb - thr, 0.0);
  bloom += max(texture(u_scene, uv - px).rgb - thr, 0.0);
  bloom += max(texture(u_scene, uv + vec2( px.x, -px.y)).rgb - thr, 0.0);
  bloom += max(texture(u_scene, uv + vec2(-px.x,  px.y)).rgb - thr, 0.0);
  bloom /= 8.0;
  col += bloom * 0.30 * vec3(0.90, 0.85, 1.05);

  // 3) rarity sheen: a diagonal shine sweeps the table every ~9 s, brighter
  //    on bright cards — reads as loot, never washes text out (alpha ≤ ~0.1)
  float d = (uv.x * aspect + uv.y) / (aspect + 1.0);
  float t = fract(u_time / 9.0);
  float band = smoothstep(0.0, 0.10, t - d) * smoothstep(0.30, 0.14, t - d);
  col += band * 0.08 * (0.5 + l * 0.8) * vec3(1.0, 0.98, 0.92);

  // 4) game-viewport vignette — edges sink, the table stays lit
  vec2 vp = (uv - 0.5) * vec2(aspect, 1.0);
  col *= 1.0 - 0.20 * smoothstep(0.55, 1.05, length(vp));

  // 5) energy border: a thin accent line pulsing just inside the edge
  vec3 accent = vec3(0.486, 0.424, 1.0); // app accent #7c6cff
  float pulse = 0.70 + 0.30 * sin(u_time * 1.8);
  vec2 b2 = min(uv, 1.0 - uv);
  float eb = min(b2.x, b2.y);
  float line = 1.0 - smoothstep(0.0018, 0.0042, eb);
  col += accent * line * 0.45 * pulse;

  // 6) HUD corner brackets, breathing slowly
  vec2 q = abs(vec2((uv.x - 0.5) * 2.0 * aspect, (uv.y - 0.5) * 2.0));
  float m = 0.030 + 0.006 * sin(u_time * 1.2);
  float L = 0.055;
  vec2 c = vec2(aspect - m, 1.0 - m);
  float d1 = seg(q, c, c - vec2(L, 0.0));
  float d2 = seg(q, c, c - vec2(0.0, L));
  float br = 1.0 - smoothstep(0.0, 0.005, min(d1, d2));
  col += accent * br * (0.55 + 0.25 * sin(u_time * 1.8));

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
