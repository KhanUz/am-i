import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * ShaderFilter — a lens over the whole app.
 *
 * Wraps the existing UI (children) in a `content="drawable"` canvas
 * (https://html-in-canvas.dev). The browser lays the UI out for real — hit
 * testing, focus, a11y all stay live — but the pixels on top come from this
 * engine: every frame the UI is rastered into a texture (2d
 * `drawElementImage` — Chrome 159 has no `texElementImage2D` yet) and
 * redrawn through a fullscreen WebGL2 fragment shader on a canvas stacked
 * above it. The pointer goes to the DOM, never to the filter canvas.
 *
 * Safety rails:
 *  - the filter canvas hides only after fading to passthrough, so "off"
 *    reveals the live DOM, never a frozen frame;
 *  - repeated capture failures or a lost GL context "eject": the canvases
 *    are removed and the plain DOM UI carries the page (the stage survives
 *    as a fixed div, so React's portal keeps working untouched);
 *  - strictly opt-in: the engine boots ONLY when the URL carries
 *    `?filter=<name>` (a .frag in /shaders/filters/); `?nofilter` also
 *    skips it. No param — plain DOM, no canvases, no GL.
 *
 * Verified on Chrome 159 (see public/shaders/filters/README.md): both
 * `content="drawable"` and `layoutsubtree` must be set, and the first
 * frames throw "No cached paint record" until the child's first paint —
 * retried per frame here instead of killing the loop.
 */

/* ---------- the shader sources ---------- */

const VERT = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 v = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = v;
  gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0);
}`;

/** used only if the .frag file can't be fetched — pixel-exact passthrough */
const FALLBACK_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_scene;
uniform vec2 u_res;
uniform float u_time;
uniform float u_intensity;
uniform float u_flip;
uniform vec3 u_bg;
void main() {
  vec2 uv = vec2(v_uv.x, mix(v_uv.y, 1.0 - v_uv.y, u_flip));
  fragColor = vec4(texture(u_scene, uv).rgb, 1.0);
}`;

export type FilterStatus =
  | { state: "loading" }
  | { state: "running"; filter: string }
  | { state: "passthrough"; reason: string };

/* ---------- the loading swell ---------- */

/** module-level: App holds this true while connecting/forging/sending */
let loadingWanted = false;
/** until when a transition pulse holds the swell at full (ms timestamp) */
let pulseUntil = 0;

/** raise or lower the held swell (crtmosh reads u_loading) */
export function setShaderLoading(on: boolean) {
  loadingWanted = on;
}

/** kick the mosh to full for ~ms, then decay back to the held level —
 *  the corruption IS the cut between table states (reveal, new round…) */
export function pulseShaderMosh(ms = 1200) {
  pulseUntil = performance.now() + ms;
}

/* ---------- knobs ---------- */

/**
 * A knob is a uniform a shader declares in its comment header:
 *
 *   // @knob u_speed 1.0 0..4 speed
 *
 * name, default, min..max, optional human label. The engine parses these
 * after fetching the .frag, uploads them every frame, and the panel gives
 * each one a slider. Values persist to localStorage and a presets file can
 * override the defaults (see loadPresets).
 */
export type Knob = {
  name: string;
  label: string;
  def: number;
  min: number;
  max: number;
  step: number;
};

const KNOB_RE = /^\s*\/\/\s*@knob\s+([A-Za-z_]\w*)\s+(-?[\d.]+)\s+(-?[\d.]+)\.\.\s*(-?[\d.]+)(?:\s+(.*?))?\s*$/gm;

function parseKnobs(src: string): Knob[] {
  const knobs: Knob[] = [];
  for (const m of src.matchAll(KNOB_RE)) {
    const [, name, def, min, max, label] = m;
    const lo = Number(min);
    const hi = Number(max);
    if (Number.isNaN(Number(def)) || lo >= hi) continue;
    knobs.push({
      name,
      label: (label ?? name.replace(/^u_/, "")).trim(),
      def: Number(def),
      min: lo,
      max: hi,
      step: Math.max((hi - lo) / 200, 0.001),
    });
  }
  return knobs;
}

/* ---------- knob persistence ---------- */

function storeLoad(key: string): Record<string, number> | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, number>) : null;
  } catch {
    return null;
  }
}

function storeSave(key: string, values: Record<string, number>) {
  try {
    localStorage.setItem(key, JSON.stringify(values));
  } catch {
    /* private mode — knobs just don't persist */
  }
}

/**
 * Presets file: public/shaders/filters/presets.json — saved configs from
 * the tuning panel ("copy config" → agent saves them here). Missing file
 * or missing entry just means "use the shader's declared defaults".
 *
 * {
 *   "overlay-test": { "u_warp": 1.4, "u_speed": 0.8 },
 *   "crt": { "u_curve": 1.6, "u_flicker": 0.2 }
 * }
 */
async function loadPresets(): Promise<Record<string, Record<string, number>>> {
  try {
    const res = await fetch("/shaders/filters/presets.json", { cache: "no-store" });
    if (!res.ok) return {};
    return (await res.json()) as Record<string, Record<string, number>>;
  } catch {
    return {};
  }
}

/* ---------- the engine (framework-agnostic) ---------- */

type FilterDom = {
  captureCanvas: HTMLCanvasElement;
  filterCanvas: HTMLCanvasElement;
  stage: HTMLDivElement;
};

function createFilterDom(): FilterDom {
  // both spellings: each build ignores the attribute it doesn't know
  const captureCanvas = document.createElement("canvas");
  captureCanvas.className = "filter-capture";
  captureCanvas.setAttribute("content", "drawable");
  captureCanvas.setAttribute("layoutsubtree", "");

  const stage = document.createElement("div");
  stage.className = "filter-stage";
  stage.setAttribute("drawable", "");
  captureCanvas.appendChild(stage);

  const filterCanvas = document.createElement("canvas");
  filterCanvas.className = "filter-canvas";
  filterCanvas.setAttribute("aria-hidden", "true");

  return { captureCanvas, filterCanvas, stage };
}

/** Chrome 159 ships drawElementImage but @types/lib.dom hasn't caught up */
declare global {
  interface CanvasRenderingContext2D {
    drawElementImage(el: Element, x?: number, y?: number): DOMMatrix | undefined;
  }
}

class ShaderFilterEngine {
  private dom: FilterDom;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private prog: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private filterName = "overlay-test";
  private bgColor: [number, number, number] = [0.055, 0.059, 0.075];
  private knobs: Knob[] = [];
  private knobValues: Record<string, number> = {};
  private knobLocs: Record<string, WebGLUniformLocation | null> = {};
  private loadingLoc: WebGLUniformLocation | null = null;
  /** 0..1 swell toward loadingWanted, smoothed so effects dissolve */
  private loadingAmt = 0;
  /** ?filter=<name> previews force the swell to 1 (standalone testing) */
  private forceLoading: number | null = null;
  private presets: Record<string, Record<string, number>> = {};
  private onKnobsCb: ((knobs: Knob[], values: Record<string, number>) => void) | null = null;

  private raf = 0;
  private running = false;
  private enabled = true;
  private intensity = 0; // faded toward enabled ? 1 : 0
  private t0 = performance.now();
  private failures = 0;
  private ejected = false;
  private disposed = false;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private statusCb: ((s: FilterStatus) => void) | null;

  constructor(
    dom: FilterDom,
    statusCb?: (s: FilterStatus) => void,
    onKnobs?: (knobs: Knob[], values: Record<string, number>) => void,
  ) {
    this.dom = dom;
    this.statusCb = statusCb ?? null;
    this.onKnobsCb = onKnobs ?? null;
    const q = new URLSearchParams(window.location.search);
    const name = q.get("filter");
    // opt-in only: no ?filter= in the URL means the engine never boots
    if (!name) this.eject("no ?filter= param — opt-in via ?filter=<name>");
    this.filterName = name ?? "";
    // pin the loading swell ONLY when asked (?filter=crtmosh&loading=1) —
    // a tuning aid; by default the swell follows the real game state so
    // the datamosh layer wakes only while the house actually works
    if (q.has("loading")) this.forceLoading = 1;
  }

  /** mount the canvases, boot GL, start the loop */
  async init() {
    if (this.gl || this.ejected) return; // idempotent (StrictMode remounts)
    const { captureCanvas, filterCanvas, stage } = this.dom;

    // after a destroy() the stage sits in the body — move it back in
    // (appendChild moves; drawElementImage needs it as a canvas child)
    if (stage.parentElement !== captureCanvas) captureCanvas.appendChild(stage);
    document.body.appendChild(captureCanvas);
    document.body.appendChild(filterCanvas);

    // u_bg: composite color for transparent scene pixels, from the page
    const m = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g);
    if (m) this.bgColor = m.slice(0, 3).map((v) => Number(v) / 255) as [number, number, number];

    this.ctx2d = captureCanvas.getContext("2d", { alpha: true });
    const gl = filterCanvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      powerPreference: "low-power",
    });
    if (!gl || !this.ctx2d) {
      this.eject("no webgl2 — running unfiltered");
      return;
    }
    this.gl = gl;
    filterCanvas.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault();
        this.eject("GL context lost — running unfiltered");
      },
      false,
    );

    this.buildTexture();
    this.presets = await loadPresets();
    if (this.disposed || this.ejected) return;
    this.loadAndCompile(this.fragUrlFor(this.filterName))
      .then((ok) => {
        if (!ok) return; // eject already fired
        this.statusCb?.({ state: "running", filter: this.filterName });
        this.start();
      })
      .catch(() => this.eject("filter load failed"));

    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("resize", this.onResize);
  }

  private fragUrl() {
    return `/shaders/filters/${encodeURIComponent(this.filterName)}.frag`;
  }

  /** hot-swap to another .frag by name in /shaders/filters/ */
  async setFilter(name: string) {
    if (this.ejected) return;
    const ok = await this.loadAndCompile(this.fragUrlFor(name));
    if (ok) {
      this.filterName = name;
      this.statusCb?.({ state: "running", filter: name });
      this.start();
    }
  }

  private fragUrlFor(name: string) {
    return `/shaders/filters/${encodeURIComponent(name)}.frag`;
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (on) {
      this.dom.filterCanvas.style.display = "";
      this.start();
    }
  }

  /* ----- knobs ----- */

  /** live slider drag — updates the uniform and remembers the tweak */
  setKnob(name: string, value: number) {
    this.knobValues[name] = value;
    storeSave(`shader-knobs:${this.filterName}`, this.knobValues);
  }

  /** restore one knob to its declared default */
  resetKnob(name: string) {
    const k = this.knobs.find((kk) => kk.name === name);
    if (!k) return;
    this.setKnob(name, k.def);
  }

  /** reset every knob of the current filter */
  resetAllKnobs() {
    for (const k of this.knobs) this.setKnob(k.name, k.def);
  }

  /** the panel's "copy config" payload — paste this back to the agent */
  exportConfig(): string {
    return JSON.stringify({ filter: this.filterName, knobs: this.knobValues }, null, 2);
  }

  get knobList() {
    return this.knobs;
  }

  get currentKnobValues() {
    return this.knobValues;
  }

  /** give up on filtering: remove canvases, plain DOM carries the page */
  private eject(reason: string) {
    if (this.ejected) return;
    this.ejected = true;
    this.stop();
    this.statusCb?.({ state: "passthrough", reason });
    this.dom.captureCanvas.remove();
    this.dom.filterCanvas.remove();
    // the stage survives: move it to the body so the portal keeps working
    document.body.appendChild(this.dom.stage);
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("resize", this.onResize);
  }

  /* ----- GL setup ----- */

  private buildTexture() {
    const gl = this.gl!;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private async loadAndCompile(url: string): Promise<boolean> {
    let src: string;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      src = await res.text();
    } catch {
      if (this.filterName === "overlay-test") src = FALLBACK_FRAG;
      else {
        this.eject(`filter "${this.filterName}" not found`);
        return false;
      }
    }
    // knobs: declared in the .frag header, overridden by presets file,
    // then by localStorage tweaks (live panel edits)
    this.knobs = parseKnobs(src);
    const saved = storeLoad(`shader-knobs:${this.filterName}`);
    const preset = this.presets[this.filterName] ?? {};
    this.knobValues = {};
    for (const k of this.knobs) {
      const v = saved?.[k.name] ?? preset[k.name] ?? k.def;
      this.knobValues[k.name] = Math.min(k.max, Math.max(k.min, v));
    }
    this.onKnobsCb?.(this.knobs, this.knobValues);

    const gl = this.gl;
    if (!gl) return false;

    const compile = (type: number, source: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("[shader-filter]", gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, src);
    if (!vs || !fs) {
      this.eject("shader compile failed");
      return false;
    }
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("[shader-filter]", gl.getProgramInfoLog(prog));
      this.eject("shader link failed");
      return false;
    }
    if (this.prog) gl.deleteProgram(this.prog);
    this.prog = prog;
    gl.useProgram(prog);
    this.uniforms = {
      u_scene: gl.getUniformLocation(prog, "u_scene"),
      u_res: gl.getUniformLocation(prog, "u_res"),
      u_time: gl.getUniformLocation(prog, "u_time"),
      u_intensity: gl.getUniformLocation(prog, "u_intensity"),
      u_flip: gl.getUniformLocation(prog, "u_flip"),
      u_bg: gl.getUniformLocation(prog, "u_bg"),
    };
    gl.uniform1i(this.uniforms.u_scene, 0);
    gl.uniform1f(this.uniforms.u_flip, 0.0); // flip handled at upload
    gl.uniform3f(this.uniforms.u_bg, ...this.bgColor);
    // the loading gate: only wired when the shader declares the uniform
    this.loadingLoc = gl.getUniformLocation(prog, "u_loading");
    // knob locations — a missing uniform just yields null and is skipped
    this.knobLocs = {};
    for (const k of this.knobs) {
      if (gl.getUniformLocation(prog, k.name) === null && !src.includes(k.name)) {
        console.warn(`[shader-filter] knob ${k.name} declared but not used in ${this.filterName}.frag`);
      }
      this.knobLocs[k.name] = gl.getUniformLocation(prog, k.name);
    }
    return true;
  }

  /* ----- per-frame work ----- */

  private onResize = () => {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
  };

  private onVisibility = () => {
    if (document.hidden) this.stop();
    else if (this.enabled) this.start();
  };

  private syncSize() {
    const { captureCanvas, filterCanvas } = this.dom;
    const w = Math.max(1, Math.round(window.innerWidth * this.dpr));
    const h = Math.max(1, Math.round(window.innerHeight * this.dpr));
    if (captureCanvas.width !== w || captureCanvas.height !== h) {
      captureCanvas.width = w;
      captureCanvas.height = h;
    }
    if (filterCanvas.width !== w || filterCanvas.height !== h) {
      filterCanvas.width = w;
      filterCanvas.height = h;
      this.gl?.viewport(0, 0, w, h);
    }
  }

  /** raster the stage into the capture canvas, upload as u_scene */
  private capture() {
    const { captureCanvas, stage } = this.dom;
    try {
      const ctx = this.ctx2d!;
      ctx.reset();
      // drawElementImage maps CSS px → canvas grid px itself (S_css_to_grid
      // in the spec; measured on Chrome 159 at dpr=2: identity CTM paints a
      // 100-css-px probe at exactly 100·dpr grid px, a dpr-CTM double-scales
      // it). A dpr transform here zooms the lens — keep the CTM at identity.
      ctx.drawElementImage(stage, 0, 0);
      const gl = this.gl!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, captureCanvas);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      this.failures = 0;
    } catch (e) {
      // "No cached paint record" until the child's first paint — normal at
      // startup. Persistent failure means the API isn't really available.
      this.failures++;
      if (this.failures === 1) console.warn("[shader-filter] capture:", (e as Error).message);
      if (this.failures > 120) this.eject("capture kept failing: " + (e as Error).message);
    }
  }

  private frame = () => {
    if (!this.running) return;
    const target = this.enabled ? 1 : 0;
    this.intensity += (target - this.intensity) * 0.14;
    if (Math.abs(this.intensity - target) < 0.004) this.intensity = target;

    // the loading swell eases in and out so effects dissolve, not snap —
    // a transition pulse pins it to full until pulseUntil, then decays
    if (this.forceLoading === null) {
      const held = loadingWanted || performance.now() < pulseUntil;
      const loadTarget = held ? 1 : 0;
      this.loadingAmt += (loadTarget - this.loadingAmt) * (held ? 0.3 : 0.05);
      if (Math.abs(this.loadingAmt - loadTarget) < 0.004) this.loadingAmt = loadTarget;
    }

    this.syncSize();
    this.capture();

    const gl = this.gl!;
    gl.uniform2f(this.uniforms.u_res, this.dom.filterCanvas.width, this.dom.filterCanvas.height);
    gl.uniform1f(this.uniforms.u_time, (performance.now() - this.t0) * 0.001);
    gl.uniform1f(this.uniforms.u_intensity, this.intensity);
    if (this.loadingLoc) gl.uniform1f(this.loadingLoc, this.forceLoading ?? this.loadingAmt);
    for (const k of this.knobs) {
      const loc = this.knobLocs[k.name];
      if (loc) gl.uniform1f(loc, this.knobValues[k.name]);
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // faded fully out → hide the canvas (the live DOM shows through) and
    // stop the loop; setEnabled(true) unhides and restarts
    if (!this.enabled && this.intensity === 0) {
      this.dom.filterCanvas.style.display = "none";
      this.running = false;
      return;
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private start() {
    if (this.running || this.ejected || this.disposed || !this.gl || !this.prog) return;
    this.running = true;
    this.raf = requestAnimationFrame(this.frame);
  }

  private stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** stop everything; the stage node is reused, so keep it connected */
  destroy() {
    this.disposed = true;
    this.stop();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("resize", this.onResize);
    this.dom.captureCanvas.remove();
    this.dom.filterCanvas.remove();
    // if we never ejected, keep the stage in the body for the portal
    if (!this.ejected && !this.dom.stage.isConnected) document.body.appendChild(this.dom.stage);
  }
}

/* ---------- React wrapper ---------- */

export default function ShaderFilter({
  children,
  showStatus = true,
}: {
  children: ReactNode;
  showStatus?: boolean;
}) {
  // opt-in gate: the engine runs only with `?filter=<name>`; `?nofilter`
  // also forces plain UI. No param — no canvases, no GL, no status pill.
  const bypass =
    !new URLSearchParams(window.location.search).get("filter") ||
    new URLSearchParams(window.location.search).has("nofilter");
  const [status, setStatus] = useState<FilterStatus>({ state: "loading" });
  const [on, setOn] = useState(true);
  const [knobs, setKnobs] = useState<Knob[]>([]);
  const [values, setValues] = useState<Record<string, number>>({});
  const [panelOpen, setPanelOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // the DOM skeleton is created once and kept across remounts
  const [dom] = useState(createFilterDom);
  const engineRef = useRef<ShaderFilterEngine | null>(null);

  useLayoutEffect(() => {
    if (bypass) return;
    const engine = new ShaderFilterEngine(dom, setStatus, (kk, vv) => {
      setKnobs(kk);
      setValues({ ...vv });
    });
    engineRef.current = engine;
    engine.init();
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [bypass, dom]);

  if (bypass) return <>{children}</>;

  const label =
    status.state === "running"
      ? `filter: ${status.filter}`
      : status.state === "passthrough"
        ? `passthrough — ${status.reason}`
        : "filter loading…";

  const copyConfig = () => {
    const text = engineRef.current?.exportConfig() ?? "";
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      },
      () => window.setTimeout(() => setCopied(false), 0),
    );
  };

  return (
    <>
      {createPortal(children, dom.stage)}
      {showStatus && status.state !== "passthrough" && (
        <div className="filter-status">
          <span className="filter-status-label machine">{label}</span>
          <button
            className={`btn subtle ${on ? "" : "danger"}`}
            onClick={() => {
              const next = !on;
              setOn(next);
              engineRef.current?.setEnabled(next);
            }}
          >
            {on ? "filter on" : "filter off"}
          </button>
          {knobs.length > 0 && (
            <button className="btn subtle" onClick={() => setPanelOpen(!panelOpen)}>
              knobs
            </button>
          )}
        </div>
      )}
      {showStatus && panelOpen && knobs.length > 0 && (
        <div className="filter-knobs">
          <div className="filter-knobs-head machine">knobs — {status.state === "running" ? status.filter : ""}</div>
          {knobs.map((k) => (
            <label key={k.name} className="filter-knob">
              <span className="filter-knob-label">{k.label}</span>
              <input
                type="range"
                min={k.min}
                max={k.max}
                step={k.step}
                value={values[k.name] ?? k.def}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setValues((prev) => ({ ...prev, [k.name]: v }));
                  engineRef.current?.setKnob(k.name, v);
                }}
              />
              <span className="filter-knob-value machine">{(values[k.name] ?? k.def).toFixed(2)}</span>
            </label>
          ))}
          <div className="filter-knobs-foot">
            <button className="btn subtle" onClick={() => engineRef.current?.resetAllKnobs()}>
              reset
            </button>
            <button className="btn subtle" onClick={copyConfig}>
              {copied ? "copied!" : "copy config"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
