# Shader filters

Drop-in fragment shaders for the ShaderFilter lens (`frontend/src/ShaderFilter.tsx`).
Each `.frag` here is hot-swappable at runtime via `?filter=<name>` in the URL
(no extension), and the toggle pill fades `u_intensity` between the clean DOM
raster and the filtered copy.

## Contract

Every filter receives:

| uniform      | meaning                                              |
|--------------|------------------------------------------------------|
| `u_scene`    | the captured UI raster (sampler2D)                   |
| `u_res`      | canvas size in pixels                                |
| `u_time`     | seconds since engine start                           |
| `u_intensity`| 0 = pixel-exact passthrough, 1 = full filter         |
| `u_flip`     | 1 when the source raster is top-down (DOM)           |
| `u_bg`       | page background color to composite transparent pixels over |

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
