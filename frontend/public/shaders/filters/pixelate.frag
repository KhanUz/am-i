#version 300 es
precision highp float;

// "pixelate" — the house sees you in chunks: the whole UI collapses into fat
// square pixels with a faint seam between cells and a light posterize, so
// flat fills read as quantized machine output. The cell size breathes
// slowly; it stays small enough that text remains guessable, never gone.

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

void main() {
  // scene sample stays straight so the passthrough is pixel-exact
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);

  // cell size in device pixels — breathes, but never enough to hide text
  float pxSize = 6.5 + 1.5 * sin(u_time * 0.35);

  // snap the sample to the center of each cell
  vec2 cells = u_res / pxSize;
  vec2 cellId = floor(uv * cells);
  vec2 cellUv = (cellId + 0.5) / cells;
  vec2 suv = vec2(cellUv.x, mix(cellUv.y, 1.0 - cellUv.y, u_flip));
  vec4 cs = texture(u_scene, suv);
  vec3 col = mix(u_bg, cs.rgb, cs.a);

  // light posterize — colors quantize along with the geometry
  float levels = 24.0;
  col = mix(col, floor(col * levels + 0.5) / levels, 0.4);

  // seam between cells — the gaps in an LED panel
  vec2 f = fract(uv * cells);
  float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  col *= 1.0 - 0.16 * (1.0 - smoothstep(0.0, 0.10, edge));

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
