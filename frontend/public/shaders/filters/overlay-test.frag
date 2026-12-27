#version 300 es
precision highp float;

// Test filter — an overlay over the UI, like a lens sitting on the screen.
// Meant for the HTML-in-Canvas flow (https://html-in-canvas.dev): the UI is
// captured into a texture (texElementImage2D / copyElementImageToTexture,
// or drawElementImage into a 2d canvas as the source), this shader samples
// it as u_scene and the filtered result is what the user sees — the DOM
// stays accessible underneath.
//
// It should be *obviously* on when enabled: wobble, RGB split, scanlines,
// a purple wash in the app's accent.

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene; // the captured UI
uniform vec2  u_res;       // canvas size in pixels
uniform float u_time;      // seconds since start

void main() {
  vec2 uv = v_uv;

  // gentle horizontal wobble — proves the filter is live
  uv.x += sin(uv.y * 9.0 + u_time * 1.4) * 0.0035;

  // chromatic aberration — reads as a lens over the UI
  float shift = 0.002 + 0.001 * sin(u_time * 0.6);
  vec3 col;
  col.r = texture(u_scene, uv + vec2(shift, 0.0)).r;
  col.g = texture(u_scene, uv).g;
  col.b = texture(u_scene, uv - vec2(shift, 0.0)).b;

  // scanlines — unmistakable proof the overlay is on
  float scan = 1.0 - 0.08 * (0.5 + 0.5 * sin(uv.y * u_res.y * 1.5));

  // slow purple breathing wash, in the app's accent (#7c6cff)
  vec3 accent = vec3(0.486, 0.424, 1.0);
  float wash = 0.10 + 0.06 * sin(u_time * 0.5);
  col = mix(col, accent, wash * (0.5 + 0.5 * sin(uv.y * 4.0 - u_time * 0.8)));

  // vignette — edges sink a touch, center stays readable
  vec2 p = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  col *= 1.0 - 0.25 * smoothstep(0.5, 0.9, length(p));

  fragColor = vec4(col * scan, 1.0);
}
