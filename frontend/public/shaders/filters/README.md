# Filters

Fullscreen WebGL2 shader passes meant to run **over the UI** — like a lens
sitting on top of the screen, not behind it. The DOM stays intact and
accessible underneath; the filter only changes what the user sees.

## Files

- `quad.vert` — shared vertex shader: fullscreen triangle from
  `gl_VertexID`, passes `v_uv` (0..1 screen coords) to the fragment stage.
- `overlay-test.frag` — simple test filter: wobble, chromatic aberration,
  scanlines, purple accent wash, vignette. Obviously-on when enabled.

## Wiring it up (HTML-in-Canvas flow)

Per https://html-in-canvas.dev/docs/overview/ — the UI is drawn into a
texture, the filter samples that texture, the filtered result is what's on
screen:

1. Mark the canvas and its UI child: `<canvas layoutsubtree
   content="drawable">` with a `drawable` attribute on the element you draw
   (Chrome 157+ spells it `content="drawable"`, older Chromium uses
   `layoutsubtree` — set both).
2. In `canvas.onpaint`, capture the UI into a texture:
   - WebGL: `gl.texElementImage2D(TEXTURE_2D, 0, RGBA, RGBA, UNSIGNED_BYTE, el)`
   - WebGPU: `queue.copyElementImageToTexture(el, destination)`
   - Or draw into a 2d canvas with `ctx.drawElementImage(el, 0, 0)` and
     upload that as the `u_scene` texture.
3. Keep DOM + pixels in sync with the returned transform:
   `el.style.transform = transform.toString()`.
4. Render `quad.vert` + the filter `.frag` with `u_scene` bound. Uniforms:
   `u_res` (canvas px), `u_time` (seconds).

Because CSS transforms on the drawn element are ignored for rendering but
still drive hit testing, the filter is purely visual — clicks land on the
real DOM underneath.

## Testing standalone

Any fullscreen-quad harness works: bind any texture (even a generated
checkerboard) as `u_scene` and you'll see the filter pass. Vite serves
these as static assets from `frontend/public/`, e.g.
`fetch('/shaders/filters/overlay-test.frag')`.
