#version 300 es
precision highp float;

// Test filter — an overlay over the UI, like a lens sitting on the screen.
// Meant for the HTML-in-Canvas flow (https://html-in-canvas.dev): the UI is
// rastered into a texture (drawElementImage into a capture canvas, then
// texImage2D — texElementImage2D itself is not shipped in Chrome 159 yet),
// this shader samples it as u_scene and the filtered result is what the
// user sees — the DOM stays live underneath.
//
// It should be *obviously* on when enabled: wobble, RGB split, scanlines,
// a purple wash in the app's accent. u_intensity fades between the clean
// scene and the filtered one; u_flip compensates for the texture's row
// order; u_bg is what transparent scene pixels composite over.

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;    // the captured UI
uniform vec2  u_res;          // canvas size in pixels
uniform float u_time;         // seconds since start
uniform float u_intensity;    // 0 = passthrough, 1 = full filter
uniform float u_flip;         // 1 = source raster is top-down (DOM)
uniform vec3  u_bg;           // page background behind transparent pixels

void main() {
  // scene sample stays straight so the passthrough is pixel-exact
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);

  // filtered copy: gentle horizontal wobble — proves the filter is live
  vec2 fuv = uv;
  fuv.x += sin(uv.y * 9.0 + u_time * 1.4) * 0.0035;

  // chromatic aberration — reads as a lens over the UI
  float shift = 0.002 + 0.001 * sin(u_time * 0.6);
  vec4 sr = texture(u_scene, fuv + vec2(shift, 0.0));
  vec4 sg = texture(u_scene, fuv);
  vec4 sb = texture(u_scene, fuv - vec2(shift, 0.0));
  vec3 col;
  col.r = mix(u_bg, sr.rgb, sr.a).r;
  col.g = mix(u_bg, sg.rgb, sg.a).g;
  col.b = mix(u_bg, sb.rgb, sb.a).b;

  // scanlines — unmistakable proof the overlay is on
  float scan = 1.0 - 0.08 * (0.5 + 0.5 * sin(fuv.y * u_res.y * 1.5));

  // slow purple breathing wash, in the app's accent (#7c6cff)
  vec3 accent = vec3(0.486, 0.424, 1.0);
  float wash = 0.10 + 0.06 * sin(u_time * 0.5);
  col = mix(col, accent, wash * (0.5 + 0.5 * sin(fuv.y * 4.0 - u_time * 0.8)));

  // vignette — edges sink a touch, center stays readable
  vec2 p = (fuv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  col *= 1.0 - 0.25 * smoothstep(0.5, 0.9, length(p));

  col *= scan;
  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
