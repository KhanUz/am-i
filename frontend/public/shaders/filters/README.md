# Filters

Fullscreen WebGL2 shader passes meant to run **over the UI** — like a lens
sitting on top of the screen, not behind it. The DOM stays intact, live and
clickable underneath; the filter only changes what the user sees.

## Files

- `quad.vert` — shared vertex shader: fullscreen triangle from
  `gl_VertexID`, passes `v_uv` (0..1 screen coords) to the fragment stage.
- `overlay-test.frag` — simple test filter: wobble, chromatic aberration,
  scanlines, purple accent wash, vignette. Uniforms: `u_scene` (captured
  UI), `u_res`, `u_time`, `u_intensity` (0 = passthrough, 1 = full filter),
  `u_flip` (row-order fix), `u_bg` (composite color for transparent pixels).
- `demo.html` — working end-to-end demo (fake game UI + toggle + liveness
  proofs). Verified on Chrome 159 / sLim, 2026-12-27.

## The verified pipeline (Chrome 159)

Spec docs live at `docs/html-in-canvas-overview.md` (fetched from
https://html-in-canvas.dev/docs/overview/). Reality on Chrome 159 as
probed today:

- `<canvas content="drawable" layoutsubtree>` — **set both spellings**; each
  build ignores the one it doesn't know. Chrome 159 has `content` in the IDL
  but no `layoutsubtree`; missing either leaves the child un-laid-out and the
  capture blank.
- `ctx.drawElementImage(el, 0, 0)` on a 2d context **works**; it returns
  `undefined` in this build (spec says DOMMatrix) — don't rely on the return.
- `gl.texElementImage2D` **does not exist yet**; `captureElementImage()`
  returns an `ElementImage` that neither `texImage2D` nor `createImageBitmap`
  accepts. So capture = draw into the 2d canvas, then
  `gl.texImage2D(..., captureCanvas)` — with `UNPACK_FLIP_Y_WEBGL` (set
  `u_flip = 0` in the shader, or flip once, never twice).
- First frames throw `No cached paint record for element` until the browser
  has painted the drawable child once — retry per frame, never let it kill
  the loop.
- A child of a `content="drawable"` canvas behaves as if visible for layout
  and hit testing; the canvas element itself still renders empty, so the
  WebGL canvas on top can own all visible pixels. Keep it mounted and fade
  `u_intensity` for on/off — passthrough at 0 is pixel-exact.

## Wiring into the real app

Done — `frontend/src/ShaderFilter.tsx` is the engine, mounted once in
`main.tsx` around `<App />` (survives lobby→room phase changes):

1. Creates a `content="drawable" layoutsubtree` capture canvas + a
   `.filter-stage` div inside it (React portal target — the real UI lives
   there, laid out and clickable) + a fixed `.filter-canvas` on top (z-50).
2. Each frame: `drawElementImage(stage)` → `texImage2D` → shader pass.
3. Toggle pill bottom-left fades `u_intensity`; ejects to plain DOM on
   persistent failure. `?nofilter` bypasses, `?filter=<name>` swaps .frag.

Filters live here as `.frag` files; Vite serves the folder as static
assets — `fetch('/shaders/filters/<name>.frag')`.

## Run the demos

```sh
cd frontend && npm run dev   # then open
# http://localhost:5173/                      — real app under the filter
# http://localhost:5173/?nofilter             — engine bypassed
# http://localhost:5173/shaders/filters/demo.html — standalone demo
```

Toggle with the button top-right; type into the input to watch the DOM
update *through* the shader; click the pill to confirm pointer events land
on the DOM.
