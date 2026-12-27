#version 300 es
precision highp float;

// "crt" — curved-glass CRT lens: barrel distortion, aperture-grille pixels,
// a rolling scanline, and a soft phosphor glow. Strong retro; text stays
// readable because the distortion bends geometry, not legibility.

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

// sample the scene with the barrel curve applied; outside the glass = dark
vec3 sampleCurved(sampler2D scene, vec2 uv, float flip, vec3 bg, out float inside) {
  vec2 c = uv * 2.0 - 1.0;
  // barrel: push edges outward slightly
  vec2 curved = c * (1.0 + 0.045 * dot(c, c));
  vec2 cuv = curved * 0.5 + 0.5;
  inside = step(0.0, cuv.x) * step(cuv.x, 1.0) * step(0.0, cuv.y) * step(cuv.y, 1.0);
  vec2 suv = vec2(cuv.x, mix(cuv.y, 1.0 - cuv.y, flip));
  vec4 s = texture(scene, suv);
  return mix(bg, s.rgb, s.a);
}

void main() {
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);

  float inside;
  vec3 col = sampleCurved(u_scene, uv, u_flip, u_bg, inside);

  // aperture grille: RGB phosphor stripes, scaled to ~3px period
  float px = uv.x * u_res.x;
  vec3 grille = vec3(
    0.5 + 0.5 * sin(px * 2.094),
    0.5 + 0.5 * sin(px * 2.094 + 2.094),
    0.5 + 0.5 * sin(px * 2.094 + 4.189)
  );
  col *= 0.88 + 0.24 * grille;

  // rolling scanline — one slow bright band sweeping down the tube
  float roll = 0.04 * (0.5 + 0.5 * sin((uv.y + u_time * 0.05) * u_res.y * 0.5));
  // static scanlines
  float scan = 1.0 - 0.10 * (0.5 + 0.5 * sin(uv.y * u_res.y * 1.5));
  col *= scan + roll;

  // phosphor glow: brighten mid-tones slightly, like a warm tube
  col += 0.06 * smoothstep(0.2, 0.8, dot(col, vec3(0.33)));

  // glass edge falloff — past the curve, the tube is dead
  col *= inside;
  // faint bezel shadow just inside the glass edge
  vec2 c2 = uv * 2.0 - 1.0;
  col *= 1.0 - 0.30 * smoothstep(0.82, 1.0, max(abs(c2.x), abs(c2.y)));

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
