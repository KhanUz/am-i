import { useEffect, useRef } from "react";

/**
 * The room itself — a fullscreen WebGL shader behind the game: slow purple
 * haze that breathes like felt under a lamp, film grain, and a vignette
 * pulling the eye to the cards. Colors come from the committed palette
 * (--bg #0e0f13, --accent #7c6cff, --win #4cc38a, --lose #ff6b6b) passed as
 * uniforms so the atmosphere follows the game:
 *
 *   idle/waiting — deep purple haze, barely awake
 *   question     — brighter violet, the house reading the hand
 *   guessing     — slow pulse while the caller deliberates
 *   reveal win   — green wash floods through the haze
 *   reveal loss  — red wash, the house collecting
 *
 * Phase changes lerp over ~2s so the room washes from mood to mood instead
 * of snapping. One authored moment, not scattered effects: the *room* is
 * alive, the UI on top stays calm. Falls back silently (canvas simply never
 * paints) on any WebGL failure — body's var(--bg) is always behind it.
 * Honors prefers-reduced-motion: renders a single still frame per phase.
 */

const VERT = `#version 300 es
void main() {
  // fullscreen triangle from gl_VertexID — no buffers needed
  vec2 v = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec2 u_res;
uniform float u_time;
uniform vec3 u_bg;      // base color (--bg)
uniform vec3 u_tint;    // phase tint (accent / win / lose)
uniform float u_pulse;  // 0 = calm breathing, 1 = deliberate pulsing
uniform float u_energy; // 0 = near-still haze, 1 = richer churn

float hash(vec2 q) {
  return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// three octaves drifting at different speeds — layered haze
float haze(vec2 q, float t) {
  float n = 0.0;
  n += 0.5  * noise(q * 3.0  + vec2(t * 0.06,  t * -0.04));
  n += 0.25 * noise(q * 6.0  + vec2(t * -0.09, t * 0.05));
  n += 0.125 * noise(q * 12.0 + vec2(t * 0.14, t * 0.07));
  return n;
}

void main() {
  // aspect-corrected coords centered at 0
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time;

  float h = haze(p * 1.4 + vec2(0.0, -0.15), t);
  float breathe = 0.5 + 0.5 * sin(t * 0.4);
  float intensity = mix(0.14, 0.30, breathe) + u_energy * 0.16;

  // phase pulse: a gentle swell while the caller deliberates (floor 0.55
  // keeps the room alive — never collapses to black)
  float pulse = mix(1.0, 0.55 + 0.45 * sin(t * 1.6), u_pulse);
  intensity *= pulse;

  // tinted haze over the base (h can dip below bg — that's depth)
  vec3 col = u_bg + u_tint * intensity * (h * 1.6 - 0.25);

  // soft pool of light behind the cards — the lamp over the table
  float lamp = exp(-dot(p, p) * 2.2);
  col += u_tint * lamp * 0.07;

  // vignette pulls the eye inward
  float vig = 1.0 - smoothstep(0.45, 1.25, length(p));
  col *= mix(0.78, 1.0, vig);

  // film grain — felt has texture, not flat paint
  float g = hash(gl_FragCoord.xy + fract(t) * 100.0);
  col += (g - 0.5) * 0.04;

  // stay inside the palette's range
  col = clamp(col, u_bg * 0.85, u_bg + u_tint * 0.55);
  fragColor = vec4(col, 1.0);
}`;

/** palette in linear rgb 0-1, matching the CSS custom properties */
const BG: [number, number, number] = [0.055, 0.059, 0.075]; // --bg #0e0f13
const MOODS: Record<string, { tint: [number, number, number]; pulse: number; energy: number }> = {
  idle: { tint: [0.486, 0.424, 1.0], pulse: 0, energy: 0.15 }, // --accent #7c6cff
  question: { tint: [0.616, 0.561, 1.0], pulse: 0, energy: 0.45 }, // --accent-2 #9d8fff
  guessing: { tint: [0.486, 0.424, 1.0], pulse: 1, energy: 0.5 },
  win: { tint: [0.298, 0.765, 0.541], pulse: 0, energy: 0.8 }, // --win #4cc38a
  lose: { tint: [1.0, 0.42, 0.42], pulse: 0, energy: 0.7 }, // --lose #ff6b6b
};

export default function ShaderBackground({ mood }: { mood: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // mood read through a ref so the render loop survives phase changes
  const moodRef = useRef(mood);
  moodRef.current = mood;
  const frameRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      powerPreference: "low-power",
    });
    if (!gl) return; // silent fallback: body bg shows

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("[shader]", gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("[shader]", gl.getProgramInfoLog(prog));
      return;
    }
    gl.useProgram(prog);

    const uRes = gl.getUniformLocation(prog, "u_res");
    const uTime = gl.getUniformLocation(prog, "u_time");
    const uBg = gl.getUniformLocation(prog, "u_bg");
    const uTint = gl.getUniformLocation(prog, "u_tint");
    const uPulse = gl.getUniformLocation(prog, "u_pulse");
    const uEnergy = gl.getUniformLocation(prog, "u_energy");

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    // current uniform state lerps toward the mood's target — the room washes
    // from one atmosphere to the next instead of snapping
    const start = MOODS[moodRef.current] ?? MOODS.idle;
    const cur = {
      tint: [...start.tint] as [number, number, number],
      pulse: start.pulse,
      energy: start.energy,
    };

    const draw = (time: number) => {
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, time);
      gl.uniform3f(uBg, BG[0], BG[1], BG[2]);
      gl.uniform3f(uTint, cur.tint[0], cur.tint[1], cur.tint[2]);
      gl.uniform1f(uPulse, cur.pulse);
      gl.uniform1f(uEnergy, cur.energy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    let raf = 0;
    const t0 = performance.now();

    if (reduced) {
      // one still frame per phase — no loop
      const target = MOODS[moodRef.current] ?? MOODS.idle;
      cur.tint = [...target.tint] as [number, number, number];
      cur.pulse = target.pulse;
      cur.energy = target.energy;
      draw(12.0);
    } else {
      const frame = () => {
        const target = MOODS[moodRef.current] ?? MOODS.idle;
        const k = 0.025; // per-frame lerp → ~2s wash between moods
        for (let i = 0; i < 3; i++) {
          cur.tint[i] += (target.tint[i] - cur.tint[i]) * k;
        }
        cur.pulse += (target.pulse - cur.pulse) * k;
        cur.energy += (target.energy - cur.energy) * k;
        draw((performance.now() - t0) * 0.001);
        raf = requestAnimationFrame(frame);
      };
      frameRef.current = frame;
      raf = requestAnimationFrame(frame);
    }

    const onVisibility = () => {
      if (reduced) return;
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(frameRef.current!);
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);

  return <canvas ref={canvasRef} className="shader-bg" aria-hidden="true" />;
}
