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
 * Pass chain: the engine can run several filters back to back. Pass 0
 * samples the DOM raster; every later pass samples the previous pass's
 * offscreen buffer; only the last pass draws to the screen. The default
 * chain is `crt → dreamwave` — crt is the house look, dreamwave swells in
 * while the house is working (see u_loading). Each pass keeps its own
 * knobs; the panel prefixes rows with the pass name when chaining.
 *
 * u_loading: an engine-driven uniform (not a knob) that eases 0→1 while
 * `setShaderLoading(true)` is held — App raises it while connecting,
 * forging and sending. Shaders that declare `uniform float u_loading`
 * (dreamwave) scale themselves by it, so the effect is a swell, not a
 * switch. A `?filter=<name>` preview forces it to 1 so single filters
 * still show themselves standalone.
 *
 * Defaults ON — no URL param needed. Safety rails:
 *  - the filter canvas hides only after fading to passthrough, so "off"
 *    reveals the live DOM, never a frozen frame;
 *  - repeated capture failures or a lost GL context "eject": the canvases
 *    are removed and the plain DOM UI carries the page (the stage survives
 *    as a fixed div, so React's portal keeps working untouched);
 *  - `?nofilter` skips the engine entirely; `?filter=<name>` previews a
 *    single filter (missing file there still ejects). A chain frag that
 *    goes missing after pass 0 is dropped, never fatal.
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

/** raise or lower the engine's loading swell (dreamwave reads u_loading) */
export function setShaderLoading(on: boolean) {
  loadingWanted = on;
}

/* ---------- knobs ---------- */

/**
 * A knob is a uniform a shader declares in its comment header:
 *
 *   // @knob u_speed 1.0 0..4 speed
 *
 * name, default, min..max, optional human label. The engine parses these
 * after fetching the .frag, uploads them every frame, and the panel gives
 * each one a slider. Values persist to localStorage per pass and a presets
 * file can override the defaults (see loadPresets).
 */
export type Knob = {
  name: string;
  label: string;
  def: number;
  min: number;
  max: number;
  step: number;
  /** the pass this knob belongs to (set when the chain is flattened) */
  pass?: string;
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

/** the default chain — the house look, always on unless ?nofilter */
const DEFAULT_CHAIN = ["crtwave"];

/** one link in the chain: a compiled filter and its render target */
type Pass = {
  name: string;
  prog: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
  knobLocs: Record<string, WebGLUniformLocation | null>;
  knobs: Knob[];
  knobValues: Record<string, number>;
  /** non-null when the shader declares `uniform float u_loading` */
  loadingLoc: WebGLUniformLocation | null;
  /** null on the last pass (draws to the screen); others render here */
  fbo: WebGLFramebuffer | null;
  /** the buffer the next pass samples; null on the last pass */
  outTex: WebGLTexture | null;
};

class ShaderFilterEngine {
  private dom: FilterDom;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  /** the DOM raster, re-uploaded every frame — pass 0's input */
  private tex: WebGLTexture | null = null;
  private passes: Pass[] = [];
  private chainNames: string[] = DEFAULT_CHAIN;
  /** 0..1 swell toward loadingWanted, smoothed so effects dissolve */
  private loadingAmt = 0;
  /** ?filter=<name> previews force the swell to 1 (standalone testing) */
  private forceLoading: number | null = null;
  private bgColor: [number, number, number] = [0.055, 0.059, 0.075];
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
    // escape hatch: ?knobreset wipes every saved knob tweak (all filters)
    // before anything loads — recovery when old slider values flatten the
    // look and the knobs panel is out of reach
    if (q.has("knobreset")) {
      try {
        const stale: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key?.startsWith("shader-knobs:")) stale.push(key);
        }
        for (const key of stale) localStorage.removeItem(key);
      } catch {
        /* private mode — nothing to wipe anyway */
      }
    }
    const name = q.get("filter");
    // default chain when no param; ?filter=<name> previews a single filter
    this.chainNames = name ? [name] : DEFAULT_CHAIN;
    if (name) this.forceLoading = 1;
    // the pill remembers the on/off across reloads (default: on)
    this.enabled = localStorage.getItem("shaders:enabled") !== "0";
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
    this.syncSize();
    this.presets = await loadPresets();
    if (this.disposed || this.ejected) return;
    this.buildChain()
      .then((ok) => {
        if (!ok || this.disposed || this.ejected) return; // eject already fired
        this.statusCb?.({ state: "running", filter: this.chainLabel() });
        this.emitKnobs();
        this.start();
      })
      .catch(() => this.eject("filter load failed"));

    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("resize", this.onResize);
  }

  private chainLabel() {
    return this.chainNames.length > 1 ? this.chainNames.join(" + ") : (this.chainNames[0] ?? "");
  }

  private fragUrlFor(name: string) {
    return `/shaders/filters/${encodeURIComponent(name)}.frag`;
  }

  /** compile every pass in the chain; a dead pass >0 is dropped, pass 0 is fatal */
  private async buildChain(): Promise<boolean> {
    for (let i = 0; i < this.chainNames.length; i++) {
      const name = this.chainNames[i];
      const pass = await this.compilePass(name);
      if (pass) {
        this.passes.push(pass);
      } else if (i === 0) {
        return false; // compilePass already ejected (or used the fallback)
      } else {
        console.warn(`[shader-filter] dropping "${name}" from the chain — continuing without it`);
      }
    }
    if (this.passes.length === 0) {
      this.eject("no filters could be loaded");
      return false;
    }
    this.setupTargets();
    return true;
  }

  /** fetch + compile one .frag into a Pass (no render target yet) */
  private async compilePass(name: string): Promise<Pass | null> {
    let src: string;
    try {
      const res = await fetch(this.fragUrlFor(name));
      if (!res.ok) throw new Error(String(res.status));
      src = await res.text();
    } catch {
      if (name === "overlay-test") src = FALLBACK_FRAG;
      else {
        // pass 0 missing is fatal; the caller decides (drop vs eject)
        if (this.passes.length === 0) this.eject(`filter "${name}" not found`);
        return null;
      }
    }
    const gl = this.gl;
    if (!gl) return null;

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
      if (this.passes.length === 0) this.eject("shader compile failed");
      return null;
    }
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("[shader-filter]", gl.getProgramInfoLog(prog));
      if (this.passes.length === 0) this.eject("shader link failed");
      return null;
    }
    gl.useProgram(prog);

    // knobs: declared in the .frag header, overridden by presets file,
    // then by localStorage tweaks (live panel edits)
    const knobs = parseKnobs(src);
    const saved = storeLoad(`shader-knobs:${name}`);
    const preset = this.presets[name] ?? {};
    const knobValues: Record<string, number> = {};
    const knobLocs: Record<string, WebGLUniformLocation | null> = {};
    for (const k of knobs) {
      const v = saved?.[k.name] ?? preset[k.name] ?? k.def;
      knobValues[k.name] = Math.min(k.max, Math.max(k.min, v));
      knobLocs[k.name] = gl.getUniformLocation(prog, k.name);
    }

    return {
      name,
      prog,
      uniforms: {
        u_scene: gl.getUniformLocation(prog, "u_scene"),
        u_res: gl.getUniformLocation(prog, "u_res"),
        u_time: gl.getUniformLocation(prog, "u_time"),
        u_intensity: gl.getUniformLocation(prog, "u_intensity"),
        u_flip: gl.getUniformLocation(prog, "u_flip"),
        u_bg: gl.getUniformLocation(prog, "u_bg"),
      },
      knobLocs,
      knobs,
      knobValues,
      loadingLoc: gl.getUniformLocation(prog, "u_loading"),
      fbo: null,
      outTex: null,
    };
  }

  /** offscreen buffers for every pass but the last (which draws to screen) */
  private setupTargets() {
    const gl = this.gl!;
    const w = Math.max(1, this.dom.filterCanvas.width);
    const h = Math.max(1, this.dom.filterCanvas.height);
    for (let i = 0; i < this.passes.length - 1; i++) {
      const p = this.passes[i];
      p.outTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, p.outTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      p.fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, p.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, p.outTex, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.passes[0].prog);
    gl.uniform1i(this.passes[0].uniforms.u_scene, 0);
  }

  /* ----- knobs ----- */

  /** live slider drag — updates the pass uniform and remembers the tweak */
  setKnob(pass: string, name: string, value: number) {
    const p = this.passes.find((pp) => pp.name === pass);
    if (!p) return;
    p.knobValues[name] = value;
    storeSave(`shader-knobs:${pass}`, p.knobValues);
  }

  /** restore one knob to its declared default */
  resetKnob(pass: string, name: string) {
    const p = this.passes.find((pp) => pp.name === pass);
    const k = p?.knobs.find((kk) => kk.name === name);
    if (p && k) this.setKnob(pass, name, k.def);
  }

  /** reset every knob of every pass in the chain */
  resetAllKnobs() {
    for (const p of this.passes) for (const k of p.knobs) this.setKnob(p.name, k.name, k.def);
  }

  /** flatten the chain for the panel; values keyed "pass.knob" */
  private emitKnobs() {
    const flat: Knob[] = [];
    const values: Record<string, number> = {};
    for (const p of this.passes) {
      for (const k of p.knobs) {
        flat.push({ ...k, pass: p.name });
        values[`${p.name}.${k.name}`] = p.knobValues[k.name];
      }
    }
    this.onKnobsCb?.(flat, values);
  }

  /** the panel's "copy config" payload — paste this back to the agent */
  exportConfig(): string {
    const knobs: Record<string, Record<string, number>> = {};
    for (const p of this.passes) knobs[p.name] = { ...p.knobValues };
    return JSON.stringify({ chain: this.chainNames, knobs }, null, 2);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (on) {
      this.dom.filterCanvas.style.display = "";
      this.start();
    }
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
    let resized = false;
    if (captureCanvas.width !== w || captureCanvas.height !== h) {
      captureCanvas.width = w;
      captureCanvas.height = h;
    }
    if (filterCanvas.width !== w || filterCanvas.height !== h) {
      filterCanvas.width = w;
      filterCanvas.height = h;
      resized = true;
    }
    // keep the offscreen chain buffers at the canvas size
    if (resized && this.gl && this.passes.length > 0) {
      const gl = this.gl;
      gl.viewport(0, 0, w, h);
      for (const p of this.passes) {
        if (!p.outTex) continue;
        gl.bindTexture(gl.TEXTURE_2D, p.outTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
    }
  }

  /** raster the stage into the capture canvas, upload as pass 0's u_scene */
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

    // the loading swell eases in and out so effects dissolve, not snap
    if (this.forceLoading === null) {
      const loadTarget = loadingWanted ? 1 : 0;
      this.loadingAmt += (loadTarget - this.loadingAmt) * 0.08;
      if (Math.abs(this.loadingAmt - loadTarget) < 0.004) this.loadingAmt = loadTarget;
    }

    this.syncSize();
    this.capture();

    const gl = this.gl!;
    const w = this.dom.filterCanvas.width;
    const h = this.dom.filterCanvas.height;
    const now = (performance.now() - this.t0) * 0.001;
    const loading = this.forceLoading ?? this.loadingAmt;

    for (let i = 0; i < this.passes.length; i++) {
      const p = this.passes[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, p.fbo); // null on the last pass → screen
      gl.useProgram(p.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, i === 0 ? this.tex : this.passes[i - 1].outTex);
      gl.uniform2f(p.uniforms.u_res, w, h);
      gl.uniform1f(p.uniforms.u_time, now);
      gl.uniform1f(p.uniforms.u_intensity, this.intensity);
      gl.uniform1f(p.uniforms.u_flip, 0.0); // flip handled at upload
      gl.uniform3f(p.uniforms.u_bg, ...this.bgColor);
      if (p.loadingLoc) gl.uniform1f(p.loadingLoc, loading);
      for (const k of p.knobs) {
        const loc = p.knobLocs[k.name];
        if (loc) gl.uniform1f(loc, p.knobValues[k.name]);
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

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
    if (this.running || this.ejected || this.disposed || !this.gl || this.passes.length === 0) return;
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
    // free the chain's offscreen targets
    if (this.gl) {
      for (const p of this.passes) {
        if (p.fbo) this.gl.deleteFramebuffer(p.fbo);
        if (p.outTex) this.gl.deleteTexture(p.outTex);
      }
    }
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
  // `?nofilter` is the kill switch; anything else boots the default chain
  // (crt + dreamwave) or a single-filter preview via `?filter=<name>`.
  const bypass = new URLSearchParams(window.location.search).has("nofilter");
  const [status, setStatus] = useState<FilterStatus>({ state: "loading" });
  // the pill remembers the on/off across reloads (engine checks the same key)
  const [on, setOn] = useState(() => localStorage.getItem("shaders:enabled") !== "0");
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
      ? on
        ? `shaders: ${status.filter}`
        : "shaders: off"
      : status.state === "passthrough"
        ? `passthrough — ${status.reason}`
        : "shaders loading…";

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
              // remember the choice across reloads
              try {
                localStorage.setItem("shaders:enabled", next ? "1" : "0");
              } catch {
                /* private mode */
              }
              engineRef.current?.setEnabled(next);
            }}
          >
            {on ? "shaders on" : "shaders off"}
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
          <div className="filter-knobs-head machine">
            knobs — {status.state === "running" ? status.filter : ""}
          </div>
          {knobs.map((k) => {
            const key = `${k.pass}.${k.name}`;
            const multi = status.state === "running" && status.filter.includes(" + ");
            return (
              <label key={key} className="filter-knob">
                <span className="filter-knob-label">
                  {multi ? `${k.pass} · ` : ""}
                  {k.label}
                </span>
                <input
                  type="range"
                  min={k.min}
                  max={k.max}
                  step={k.step}
                  value={values[key] ?? k.def}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setValues((prev) => ({ ...prev, [key]: v }));
                    engineRef.current?.setKnob(k.pass ?? "", k.name, v);
                  }}
                />
                <span className="filter-knob-value machine">{(values[key] ?? k.def).toFixed(2)}</span>
              </label>
            );
          })}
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
