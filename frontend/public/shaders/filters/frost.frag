#version 300 es
precision highp float;

// "frost" — frosted glass lens: slow-drifting blur, a cold blue tint, and
// frost creeping in from the edges. Calm and wintry; the UI reads through
// the haze like a letter under ice.

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2  u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3  u_bg;

vec3 sampleScene(sampler2D tex, vec2 uv, float flip, vec3 bg) {
  vec2 suv = vec2(uv.x, mix(uv.y, 1.0 - uv.y, flip));
  vec4 s = texture(tex, suv);
  return mix(bg, s.rgb, s.a);
}

void main() {
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec3 scene = sampleScene(u_scene, uv, u_flip, u_bg);

  // 9-tap blur, radius wobbling slowly over time
  float r = 0.0022 + 0.0008 * sin(u_time * 0.4);
  vec2 px = r / u_res;
  vec3 blurred = scene * 0.25;
  blurred += sampleScene(u_scene, uv + vec2( px.x,  px.y), u_flip, u_bg) * 0.125;
  blurred += sampleScene(u_scene, uv + vec2(-px.x,  px.y), u_flip, u_bg) * 0.125;
  blurred += sampleScene(u_scene, uv + vec2( px.x, -px.y), u_flip, u_bg) * 0.125;
  blurred += sampleScene(u_scene, uv + vec2(-px.x, -px.y), u_flip, u_bg) * 0.125;
  blurred += sampleScene(u_scene, uv + vec2( px.x * 1.8, 0.0), u_flip, u_bg) * 0.0625;
  blurred += sampleScene(u_scene, uv + vec2(-px.x * 1.8, 0.0), u_flip, u_bg) * 0.0625;
  blurred += sampleScene(u_scene, uv + vec2(0.0,  px.y * 1.8), u_flip, u_bg) * 0.0625;
  blurred += sampleScene(u_scene, uv + vec2(0.0, -px.y * 1.8), u_flip, u_bg) * 0.0625;

  vec3 col = blurred;

  // cold tint — push toward icy blue
  col = mix(col, col * vec3(0.92, 0.97, 1.10), 0.5);
  col += vec3(0.015, 0.03, 0.055); // frost haze lift

  // frost creeping from the edges: crystalline noise, stronger at corners
  vec2 p = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float edge = smoothstep(0.35, 0.95, length(p));
  vec2 fp = uv * u_res * 0.12 + vec2(u_time * 0.01, -u_time * 0.008);
  float crystals = fract(sin(dot(floor(fp), vec2(127.1, 311.7))) * 43758.5453);
  col = mix(col, vec3(0.88, 0.94, 1.0), edge * crystals * 0.35);

  // soft white vignette — the frosted rim
  col = mix(col, vec3(0.93, 0.96, 1.0), edge * 0.18);

  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
