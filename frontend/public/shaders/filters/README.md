# Shader filters

Drop-in fragment shaders for the ShaderFilter lens (`frontend/src/ShaderFilter.tsx`).

**Default on**: with no URL param the engine boots the default chain
`crtwave` (the fused crt look with dreamwave's loading swell built in).
The status pill's **shaders on/off** button (and
`localStorage["shaders:enabled"]`) turns the whole lens off; `?nofilter`
skips the engine entirely.

`?filter=<name>` previews a single filter instead of the chain — handy for
tuning. In a preview the engine pins `u_loading` to 1 so standalone filters
that use it still show themselves.

## The chain and u_loading

Later passes sample the previous pass's buffer, so a chain is an effect
pipeline, not a blend. Every pass may declare `uniform float u_loading` —
the engine eases it 0→1 while the app holds `setShaderLoading(true)`
(App raises it while connecting and while the house forges its bluff).
`crtwave.frag` scales its dreamwave half by it: dormant at rest (see its
`u_idle` knob), full swell while the house works.

## Contract

Every filter receives:

| uniform      | meaning                                              |
|--------------|------------------------------------------------------|
| `u_scene`    | the captured UI raster, or the previous pass's buffer (sampler2D) |
| `u_res`      | canvas size in pixels                                |
| `u_time`     | seconds since engine start                           |
| `u_intensity`| 0 = pixel-exact passthrough, 1 = full filter         |
| `u_flip`     | 1 when the source raster is top-down (DOM)           |
| `u_bg`       | page background color to composite transparent pixels over |
| `u_loading`  | optional — 0 idle → 1 the house is working (engine-eased) |

Required boilerplate:

```glsl
#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
// ...uniforms...
void main() {
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  vec4 s = texture(u_scene, uv);
  vec3 scene = mix(u_bg, s.rgb, s.a);
  // ...filter math...
  fragColor = vec4(mix(scene, col, u_intensity), 1.0);
}
```

The passthrough path must stay pixel-exact (sample `u_scene` straight at the
corrected uv), so fading the toggle never shifts the UI.

## Shipped filters

- **`overlay-test`** — wobble + RGB split + scanlines + purple wash. The
  "obviously on" reference lens.
- **`ink`** — paper grain + drifting ink blotches + soft vignette. Subtle,
  matches the game's paper-and-ink theme.
- **`crt`** — curved-glass CRT: barrel distortion, aperture-grille pixels,
  rolling scanline, phosphor glow.
- **`frost`** — frosted glass: slow-drifting blur, cold blue tint, edge frost.
- **`pixelate`** — chunky square pixels with cell seams and light posterize;
  cell size breathes slowly while text stays guessable.
- **`hud`** — gamified lens: contrast/saturation grade, violet bloom on
  bright accents, a rarity sheen sweeping the screen, pulsing energy border
  and breathing HUD corner brackets. Geometry untouched — text stays crisp.
