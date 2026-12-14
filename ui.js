(function () {
  'use strict';

  const { Simulation } = window.CocktailModel;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const TAU = Math.PI * 2;

  const randomSeed = () => (Math.random() * 0xFFFFFFFF) >>> 0;
  const formatSeed = (seed) => (seed >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const formatStep = (step) => String(step).padStart(4, '0');

  /* ------------------------------------------------------------------ */
  /* Palettes                                                           */
  /* ------------------------------------------------------------------ */

  const VOICE_STOPS = [
    { t: 0.00, c: [100, 116, 139] },
    { t: 0.30, c: [56, 189, 248] },
    { t: 0.60, c: [14, 165, 233] },
    { t: 0.82, c: [37, 99, 235] },
    { t: 1.00, c: [29, 78, 216] }
  ];

  function mixColor(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t)
    ];
  }

  function buildGradient(stops, steps) {
    const out = [];
    for (let i = 0; i < steps; i++) {
      const t = steps === 1 ? 0 : i / (steps - 1);
      let s0 = stops[0];
      let s1 = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k].t && t <= stops[k + 1].t) {
          s0 = stops[k];
          s1 = stops[k + 1];
          break;
        }
      }
      const span = Math.max(1e-9, s1.t - s0.t);
      out.push(mixColor(s0.c, s1.c, clamp((t - s0.t) / span, 0, 1)));
    }
    return out;
  }

  const voiceRGB = buildGradient(VOICE_STOPS, 40);
  const VOICE_PALETTE = voiceRGB.map((c) => ({
    r: c[0],
    g: c[1],
    b: c[2],
    css: `rgb(${c[0]},${c[1]},${c[2]})`,
    halo: `rgba(${c[0]},${c[1]},${c[2]},0.16)`,
    halo2: `rgba(${c[0]},${c[1]},${c[2]},0.28)`,
    ring: `rgba(${c[0]},${c[1]},${c[2]},0.55)`
  }));

  const GROUP_COLORS = [
    [125, 211, 252],
    [167, 139, 250],
    [251, 191, 36],
    [52, 211, 153],
    [244, 114, 182],
    [251, 146, 60],
    [34, 211, 238],
    [192, 132, 252]
  ];

  const NOISE_STOPS = [
    { t: 0.00, c: [6, 10, 16], a: 0 },
    { t: 0.06, c: [8, 20, 26], a: 20 },
    { t: 0.16, c: [10, 34, 40], a: 40 },
    { t: 0.30, c: [14, 44, 48], a: 60 },
    { t: 0.44, c: [40, 20, 22], a: 80 },
    { t: 0.58, c: [70, 18, 24], a: 100 },
    { t: 0.72, c: [105, 22, 28], a: 145 },
    { t: 0.86, c: [150, 30, 30], a: 165 },
    { t: 1.00, c: [205, 48, 38], a: 185 }
  ];

  function buildNoiseLUT() {
    const lut = [];
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = NOISE_STOPS[0];
      let s1 = NOISE_STOPS[NOISE_STOPS.length - 1];
      for (let k = 0; k < NOISE_STOPS.length - 1; k++) {
        if (t >= NOISE_STOPS[k].t && t <= NOISE_STOPS[k + 1].t) {
          s0 = NOISE_STOPS[k];
          s1 = NOISE_STOPS[k + 1];
          break;
        }
      }
      const span = Math.max(1e-9, s1.t - s0.t);
      const local = clamp((t - s0.t) / span, 0, 1);
      const c = mixColor(s0.c, s1.c, local);
      const alpha = Math.round(s0.a + (s1.a - s0.a) * local);
      lut.push([c[0], c[1], c[2], alpha]);
    }
    return lut;
  }

  const NOISE_LUT = buildNoiseLUT();

  /* ------------------------------------------------------------------ */
  /* UI state                                                           */
  /* ------------------------------------------------------------------ */

  const ui = {
    mode: 'extended',
    mobility: true,
    turnTaking: true,
    population: 44,
    influence: 100,
    snr: 20,
    gridSize: 100,
    groupRadius: 2,
    maxGroupSize: 4,
    earshotMargin: 2,
    maxHearing: 200,
    turnLength: 1,
    turnDurationMode: 'fixed',
    turnMin: 1,
    turnMax: 4,
    thresholdEnabled: false,
    threshold: 50,
    thresholdShare: 0.30,
    thresholdHysteresis: 5,
    thresholdSource: 'room',
    showNoise: true,
    showGrid: true,
    showGroups: true,
    showInterlocutors: true,
    showWaves: true,
    showTrails: true,
    trace: true,
    speed: 8,
    seed: 1,
    activePreset: 'extended'
  };

  let sim = null;
  let paused = false;
  let accumulator = 0;
  let lastFrame = performance.now();
  let lastUi = 0;
  let noiseDirty = true;
  let hoverCell = -1;
  let visualTime = 0;
  const trails = new Map();
  let pendingConfig = null;
  let mediaRecorder = null;
  let videoChunks = [];
  let recordingVideo = false;
  let recordingGif = false;
  let gifFrames = [];
  let gifW = 360;
  let gifH = 360;
  let gifLast = 0;
  let gifEncoding = false;
  let gifCanvas = null;
  let gifCtx = null;
  let exportCanvas = null;
  let exportCtx = null;
  let fullExport = null;
  let fullVideoRecorder = null;
  let fullVideoChunks = [];
  let fullGifFrames = [];
  let fullGifCanvas = null;
  let fullGifCtx = null;
  let fullGifW = 640;
  let fullGifH = 360;

  const APP_VERSION = '2.6.0';
  const GIF_FPS = 10;
  const GIF_MAX_FRAMES = 200;
  const GIF_WIDTH = 360;
  let view = { w: 1, h: 1, dpr: 1, scale: 1, offsetX: 0, offsetY: 0 };
  let noiseCanvas = null;
  let noiseCtx = null;
  let noiseImage = null;

  const canvas = $('#scene');
  const ctx = canvas.getContext('2d');
  const wrap = $('#canvasWrap');
  const tooltip = $('#tooltip');
  const pauseOverlay = $('#pauseOverlay');
  const regimePill = $('#regimePill');
  const regimeLabel = $('#regimeLabel');
  const livePill = $('#livePill');
  const liveLabel = $('#liveLabel');
  const playBtn = $('#playBtn');
  const stepBtn = $('#stepBtn');
  const resetBtn = $('#resetBtn');
  const reseedBtn = $('#reseedBtn');
  const sparkCanvas = $('#spark');
  const histCanvas = $('#hist');
  const groupHistCanvas = $('#groupHist');
  const attenuationCanvas = $('#attenuation');

  /* ------------------------------------------------------------------ */
  /* Config                                                             */
  /* ------------------------------------------------------------------ */

  function configFromUI() {
    const cfg = {
      mode: ui.mode,
      L: ui.gridSize,
      population: ui.population,
      influence: ui.influence,
      snr: ui.snr,
      seed: ui.seed,
      mobility: ui.mobility,
      turnTaking: ui.turnTaking,
      groupRadius: ui.groupRadius,
      maxGroupSize: ui.maxGroupSize,
      earshotMargin: ui.earshotMargin,
      moveMargin: 1,
      maxHearing: ui.maxHearing,
      turnLength: ui.turnLength,
      turnDurationMode: ui.turnDurationMode,
      turnMin: ui.turnMin,
      turnMax: ui.turnMax,
      thresholdEnabled: ui.thresholdEnabled,
      threshold: ui.threshold,
      thresholdShare: ui.thresholdShare,
      thresholdHysteresis: ui.thresholdHysteresis,
      thresholdSource: ui.thresholdSource,
      trace: ui.trace,
      traceLimit: 2000,
      audit: true,
      maxSteps: 10000,
      historyLimit: 2000
    };

    if (pendingConfig) {
      Object.assign(cfg, pendingConfig);
      pendingConfig = null;
    }

    return cfg;
  }

  /* ------------------------------------------------------------------ */
  /* Sizing                                                             */
  /* ------------------------------------------------------------------ */

  function resizeScene() {
    const rect = wrap.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));

    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    const L = sim ? sim.L : ui.gridSize;
    const scale = Math.min(w / L, h / L);
    view = {
      w,
      h,
      dpr,
      scale,
      offsetX: (w - L * scale) / 2,
      offsetY: (h - L * scale) / 2
    };
  }

  function fitCanvas(cv) {
    const rect = cv.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw;
      cv.height = ph;
    }
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: c, w, h };
  }

  function screenToCell(clientX, clientY) {
    if (!sim) return -1;
    const rect = wrap.getBoundingClientRect();
    const x = (clientX - rect.left - view.offsetX) / view.scale;
    const y = (clientY - rect.top - view.offsetY) / view.scale;
    if (x < 0 || y < 0 || x >= sim.L || y >= sim.L) return -1;
    return Math.floor(y) * sim.L + Math.floor(x);
  }

  function cellCenter(cell) {
    const x = (cell % sim.L) + 0.5;
    const y = Math.floor(cell / sim.L) + 0.5;
    return { x, y };
  }

  function cellScreenCenter(cell) {
    const c = cellCenter(cell);
    return {
      x: view.offsetX + c.x * view.scale,
      y: view.offsetY + c.y * view.scale
    };
  }

  /* ------------------------------------------------------------------ */
  /* Reset / simulation lifecycle                                       */
  /* ------------------------------------------------------------------ */

  function resetSim({ paused: nextPaused = false } = {}) {
    sim = new Simulation(configFromUI());
    paused = nextPaused;
    accumulator = 0;
    lastFrame = performance.now();
    lastUi = 0;
    noiseDirty = true;
    hoverCell = -1;
    visualTime = 0;
    trails.clear();
    hideTooltip();
    resizeScene();
    syncControls();
    updateUI(true);
    updateNoiseImage();
    render(visualTime);
  }

  function stepManual() {
    if (sim.stable || sim.limitReached) {
      resetSim({ paused: true });
    }
    paused = true;
    sim.step();
    noiseDirty = true;
    updateTrails();
    updateNoiseImage();
    updateUI(true);
    render(visualTime);
  }

  function togglePlay() {
    if (sim.stable || sim.limitReached) {
      resetSim({ paused: false });
      return;
    }
    paused = !paused;
    if (!paused) lastFrame = performance.now();
    updateUI(true);
  }

  /* ------------------------------------------------------------------ */
  /* Noise / power image                                                */
  /* ------------------------------------------------------------------ */

  function powerToT(p) {
    if (ui.mode === 'baseline') return clamp(p / 100, 0, 1);
    return clamp(Math.log1p(p) / Math.log1p(300), 0, 1);
  }

  function updateNoiseImage() {
    if (!sim) return;
    const L = sim.L;

    if (!noiseCanvas || noiseCanvas.width !== L || noiseCanvas.height !== L) {
      noiseCanvas = document.createElement('canvas');
      noiseCanvas.width = L;
      noiseCanvas.height = L;
      noiseCtx = noiseCanvas.getContext('2d');
      noiseImage = noiseCtx.createImageData(L, L);
    }

    const data = noiseImage.data;
    const power = sim.power;

    for (let i = 0; i < L * L; i++) {
      const c = NOISE_LUT[Math.round(powerToT(power[i]) * 255)];
      const j = i * 4;
      data[j] = c[0];
      data[j + 1] = c[1];
      data[j + 2] = c[2];
      data[j + 3] = c[3];
    }

    noiseCtx.putImageData(noiseImage, 0, 0);
    noiseDirty = false;
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                          */
  /* ------------------------------------------------------------------ */

  function drawGrid(scale) {
    const L = sim.L;
    const step = L <= 60 ? 5 : 10;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.018)';
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (let x = step; x < L; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, L);
    }
    for (let y = step; y < L; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(L, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function updateTrails() {
    if (!sim) return;
    if (!ui.showTrails) {
      trails.clear();
      return;
    }

    const seen = new Set();
    for (let i = 0; i < sim.agents.length; i++) {
      const a = sim.agents[i];
      seen.add(a.id);
      let t = trails.get(a.id);
      if (!t) {
        trails.set(a.id, { x: a.x, y: a.y, points: [] });
        continue;
      }
      if (t.x !== a.x || t.y !== a.y) {
        t.points.push([t.x, t.y]);
        if (t.points.length > 4) t.points.shift();
        t.x = a.x;
        t.y = a.y;
      }
    }
    for (const id of trails.keys()) {
      if (!seen.has(id)) trails.delete(id);
    }
  }

  function groupColour(groupId) {
    return GROUP_COLORS[groupId % GROUP_COLORS.length];
  }

  function convexHull(points) {
    if (points.length <= 1) return points.slice();
    const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) =>
      (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

    const lower = [];
    for (let i = 0; i < pts.length; i++) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pts[i]) <= 0) {
        lower.pop();
      }
      lower.push(pts[i]);
    }

    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) {
        upper.pop();
      }
      upper.push(pts[i]);
    }

    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function drawGroupHulls(scale, spotlight = -1) {
    if (!ui.showGroups || !sim.groups.length) return;

    ctx.save();
    for (let gi = 0; gi < sim.groups.length; gi++) {
      const group = sim.groups[gi];
      if (group.size < 3) continue;

      let cx = 0;
      let cy = 0;
      const points = [];
      for (let i = 0; i < group.agents.length; i++) {
        const a = sim.agents[group.agents[i]];
        const px = a.x + 0.5;
        const py = a.y + 0.5;
        points.push([px, py]);
        cx += px;
        cy += py;
      }
      cx /= group.agents.length;
      cy /= group.agents.length;

      let span = 0;
      for (let i = 0; i < points.length; i++) {
        span = Math.max(span, Math.hypot(points[i][0] - cx, points[i][1] - cy));
      }
      if (span > 8) continue;

      const hull = convexHull(points);
      if (hull.length < 2) continue;

      const expanded = hull.map((p) => {
        const dx = p[0] - cx;
        const dy = p[1] - cy;
        const d = Math.max(1e-6, Math.hypot(dx, dy));
        const k = (d + 1.15) / d;
        return [cx + dx * k, cy + dy * k];
      });

      const col = groupColour(group.id);
      const dim = spotlight >= 0 && group.id !== spotlight;
      const fillA = dim ? 0.018 : 0.055;
      const strokeA = dim ? 0.07 : 0.27;

      ctx.beginPath();
      ctx.moveTo(expanded[0][0], expanded[0][1]);
      for (let i = 1; i < expanded.length; i++) ctx.lineTo(expanded[i][0], expanded[i][1]);
      ctx.closePath();
      ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${fillA})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${strokeA})`;
      ctx.lineWidth = 1 / scale;
      ctx.stroke();

      // A wider, fainter halo makes the group boundary legible on the hot field.
      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${dim ? 0.025 : 0.075})`;
      ctx.lineWidth = 3 / scale;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTrails(scale, spotlight = -1) {
    if (!ui.showTrails) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < sim.agents.length; i++) {
      const a = sim.agents[i];
      const trail = trails.get(a.id);
      if (!trail || !trail.points.length) continue;

      let col;
      if (a.thresholdStopped) col = [251, 191, 36];
      else {
        const groupId = sim.groupOf[a.id];
        if (groupId >= 0) col = groupColour(groupId);
        else {
          const t = clamp((a.voice - 1) / 99, 0, 1);
          const pal = VOICE_PALETTE[Math.round(t * (VOICE_PALETTE.length - 1))];
          col = [pal.r, pal.g, pal.b];
        }
      }

      const dim = spotlight >= 0 && sim.groupOf[a.id] !== spotlight;
      const alpha = dim ? 0.035 : 0.20;

      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha})`;
      ctx.lineWidth = 0.16;
      ctx.beginPath();
      ctx.moveTo(trail.points[0][0] + 0.5, trail.points[0][1] + 0.5);
      for (let k = 1; k < trail.points.length; k++) {
        ctx.lineTo(trail.points[k][0] + 0.5, trail.points[k][1] + 0.5);
      }
      ctx.lineTo(a.x + 0.5, a.y + 0.5);
      ctx.stroke();

      ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${dim ? 0.04 : 0.22})`;
      for (let k = 0; k < trail.points.length; k++) {
        ctx.beginPath();
        ctx.arc(trail.points[k][0] + 0.5, trail.points[k][1] + 0.5, 0.12, 0, TAU);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  // Offset from a to b, taking the shorter way round the torus.
  function wrappedDelta(ax, ay, bx, by, L) {
    let dx = bx - ax;
    let dy = by - ay;
    if (dx > L / 2) dx -= L;
    else if (dx < -L / 2) dx += L;
    if (dy > L / 2) dy -= L;
    else if (dy < -L / 2) dy += L;
    return [dx, dy];
  }

  // One link per guest to its current interlocutor. A mutual choice is drawn
  // once (from the lower id); a one-way choice is drawn from the chooser.
  function drawInterlocutorLinks(scale, spotlight = -1) {
    if (!ui.showInterlocutors) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < sim.agents.length; i++) {
      const a = sim.agents[i];
      if (a.interlocutor < 0) continue;
      const b = sim.agents[a.interlocutor];
      if (b.interlocutor === a.id && b.id < a.id) continue;
      const aOut = !!a.thresholdStopped;
      const bOut = !!b.thresholdStopped;
      const bothOut = aOut && bOut;
      const oneOut = aOut || bOut;
      const groupId = !oneOut && sim.groupOf[a.id] >= 0 && sim.groupOf[a.id] === sim.groupOf[b.id]
        ? sim.groupOf[a.id]
        : -1;
      const baseCol = groupId >= 0
        ? groupColour(groupId)
        : (aOut ? [251, 191, 36] : [125, 211, 252]);
      const col = mixColor(baseCol, [235, 248, 255], 0.32);

      const dim = spotlight >= 0 && groupId !== spotlight;
      const alpha = (bothOut ? 0.05 : oneOut ? 0.12 : 0.28) * (dim ? 0.25 : 1);
      const L = sim.L;
      const [wdx, wdy] = wrappedDelta(a.x, a.y, b.x, b.y, L);
      const cross = Math.abs(b.x - a.x) > L / 2 || Math.abs(b.y - a.y) > L / 2;

      const segments = [{
        x1: a.x + 0.5,
        y1: a.y + 0.5,
        x2: a.x + 0.5 + wdx,
        y2: a.y + 0.5 + wdy
      }];

      if (cross) {
        const [wdx2, wdy2] = wrappedDelta(b.x, b.y, a.x, a.y, L);
        segments.push({
          x1: b.x + 0.5,
          y1: b.y + 0.5,
          x2: b.x + 0.5 + wdx2,
          y2: b.y + 0.5 + wdy2
        });
      }

      for (let sIdx = 0; sIdx < segments.length; sIdx++) {
        const seg = segments[sIdx];
        const ax = seg.x1;
        const ay = seg.y1;
        const bx = seg.x2;
        const by = seg.y2;
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.max(1e-6, Math.hypot(dx, dy));
        const curve = 1.0;
        const mx = (ax + bx) * 0.5 + (-dy / len) * curve;
        const my = (ay + by) * 0.5 + (dx / len) * curve;

        // A soft band groups the guest and its interlocutor; the thin arc carries the eye.
        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${(bothOut ? 0.025 : oneOut ? 0.05 : 0.10) * (dim ? 0.3 : 1)})`;
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();

        if (!oneOut) {
          ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.10 * (dim ? 0.35 : 1)})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(mx, my, bx, by);
          ctx.stroke();
        }

        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha})`;
        ctx.lineWidth = 0.22;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(mx, my, bx, by);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawSpeakerWaves(now, scale) {
    if (!ui.showWaves) return;

    ctx.save();
    ctx.lineCap = 'round';

    for (const id of sim.speakerSet) {
      const a = sim.agents[id];
      if (!a || a.voice <= 0) continue;

      const groupId = sim.groupOf[a.id];
      const col = groupId >= 0
        ? groupColour(groupId)
        : (() => {
            const t = clamp((a.voice - 1) / 99, 0, 1);
            const pal = VOICE_PALETTE[Math.round(t * (VOICE_PALETTE.length - 1))];
            return [pal.r, pal.g, pal.b];
          })();

      // A speaker broadcasts toward its interlocutor; turn-taking makes this
      // the clearest visual cue of who currently holds the floor.
      if (sim.config.turnTaking && a.interlocutor >= 0) {
        const b = sim.agents[a.interlocutor];
        if (b && !b.thresholdStopped) {
          const [bdx, bdy] = wrappedDelta(a.x, a.y, b.x, b.y, sim.L);
          ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.10)`;
          ctx.lineWidth = 1.9;
          ctx.beginPath();
          ctx.moveTo(a.x + 0.5, a.y + 0.5);
          ctx.lineTo(a.x + 0.5 + bdx, a.y + 0.5 + bdy);
          ctx.stroke();
        }
      }

      const waveCount = sim.config.turnTaking ? 2 : 1;
      const phase0 = a.phase !== undefined ? a.phase : (a.id * 0.61803398875) % 1;
      for (let k = 0; k < waveCount; k++) {
        const phase = (now * 0.48 + phase0 + k * 0.5) % 1;
        const radius = 1.1 + phase * 4.6;
        const alpha = (1 - phase) * (sim.config.turnTaking ? 0.45 : 0.16);
        ctx.beginPath();
        ctx.arc(a.x + 0.5, a.y + 0.5, radius, 0, TAU);
        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha})`;
        ctx.lineWidth = 0.20;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function drawAgents(scale, spotlight = -1, now = 0) {
    const agents = sim.agents;
    const speakerSet = sim.speakerSet;

    ctx.save();

    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      const cx = a.x + 0.5;
      const cy = a.y + 0.5;
      const dim = spotlight >= 0 && sim.groupOf[a.id] !== spotlight;
      ctx.globalAlpha = dim ? 0.32 : 1;

      if (a.thresholdStopped) {
        const col = [251, 191, 36];
        ctx.beginPath();
        ctx.arc(cx, cy, 1.15, 0, TAU);
        ctx.fillStyle = 'rgba(3,7,10,0.28)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, 1.15, 0, TAU);
        ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},0.10)`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, 0.72, 0, TAU);
        ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},0.55)`;
        ctx.fill();
        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.4)`;
        ctx.lineWidth = 0.7 / scale;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 1.22, 0, TAU);
        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.40)`;
        ctx.lineWidth = 0.8 / scale;
        ctx.setLineDash([0.18, 0.22]);
        ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }

      const t = clamp((a.voice - 1) / 99, 0, 1);
      const pal = VOICE_PALETTE[Math.round(t * (VOICE_PALETTE.length - 1))];
      const speaking = sim.config.mode === 'baseline' ? true : speakerSet.has(a.id);
      const phase0 = a.phase !== undefined ? a.phase : (a.id * 0.61803398875) % 1;
      const pulse = 1 + 0.04 * Math.sin(now * 2.6 + phase0);
      const halo = 0.62 * (1.9 + 1.1 * t) * (speaking ? 1.08 : 0.88) * pulse;

      ctx.beginPath();
      ctx.arc(cx, cy, 1.15 * pulse, 0, TAU);
      ctx.fillStyle = 'rgba(3,7,10,0.30)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, halo, 0, TAU);
      ctx.fillStyle = speaking ? pal.halo2 : pal.halo;
      ctx.fill();

      const groupId = sim.groupOf[a.id];
      const ringCol = groupId >= 0 ? groupColour(groupId) : [pal.r, pal.g, pal.b];
      ctx.beginPath();
      ctx.arc(cx, cy, 1.12 * pulse, 0, TAU);
      ctx.strokeStyle = `rgba(${ringCol[0]},${ringCol[1]},${ringCol[2]},0.68)`;
      ctx.lineWidth = 1.4 / scale;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 0.62 * pulse, 0, TAU);
      ctx.fillStyle = pal.css;
      ctx.fill();
      ctx.strokeStyle = 'rgba(2,6,12,0.75)';
      ctx.lineWidth = 0.9 / scale;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx - 0.12, cy - 0.12, 0.14, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fill();

      if (speaking) {
        ctx.beginPath();
        ctx.arc(cx, cy, 1.38 * pulse, 0, TAU);
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineWidth = 1.8 / scale;
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawHovered(scale) {
    if (hoverCell < 0 || !sim || hoverCell >= sim.N) return;
    const x = hoverCell % sim.L;
    const y = Math.floor(hoverCell / sim.L);

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x, y, 1, 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.4 / scale;
    ctx.strokeRect(x, y, 1, 1);
    ctx.restore();
  }

  function render(now) {
    if (!sim) return;
    const L = sim.L;
    const dpr = view.dpr;
    const scale = view.scale;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#040708';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const g = ctx.createRadialGradient(
      canvas.width * 0.5, canvas.height * 0.5, 0,
      canvas.width * 0.5, canvas.height * 0.5, Math.max(canvas.width, canvas.height) * 0.48
    );
    g.addColorStop(0, 'rgba(20,42,52,0.22)');
    g.addColorStop(1, 'rgba(4,7,8,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * view.offsetX, dpr * view.offsetY);

    ctx.fillStyle = '#050a0e';
    ctx.fillRect(0, 0, L, L);

    if (ui.showNoise && noiseCanvas) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(noiseCanvas, 0, 0, L, L);
    }

    if (ui.showGrid) drawGrid(scale);

    const hoveredAgent = hoverCell >= 0 ? sim.agentAt[hoverCell] : -1;
    const spotlight = hoveredAgent >= 0 && sim.groupOf[hoveredAgent] >= 0
      ? sim.groupOf[hoveredAgent]
      : -1;

    drawGroupHulls(scale, spotlight);
    drawTrails(scale, spotlight);
    drawInterlocutorLinks(scale, spotlight);
    drawSpeakerWaves(now, scale);
    drawAgents(scale, spotlight, now);
    drawHovered(scale);

    ctx.strokeStyle = 'rgba(125,211,252,0.20)';
    ctx.lineWidth = 1 / scale;
    ctx.strokeRect(0, 0, L, L);
  }

  /* ------------------------------------------------------------------ */
  /* Tooltip                                                            */
  /* ------------------------------------------------------------------ */

  function hideTooltip() {
    tooltip.classList.remove('visible');
    hoverCell = -1;
  }

  function showTooltip(cell) {
    if (!sim || cell < 0 || cell >= sim.N) {
      hideTooltip();
      return;
    }

    const L = sim.L;
    const x = cell % L;
    const y = Math.floor(cell / L);
    const power = sim.power[cell];
    const capped = Math.min(100, power);
    const agentId = sim.agentAt[cell];
    const rect = wrap.getBoundingClientRect();
    const screen = cellScreenCenter(cell);

    let title = `Empty cell · ${x + 1}, ${y + 1}`;
    let rows = `
      <div class="tt-row"><span>power</span><strong>${power.toFixed(1)}</strong></div>
      <div class="tt-row"><span>capped noise</span><strong>${capped.toFixed(1)}</strong></div>
    `;

    if (agentId >= 0) {
      const a = sim.agents[agentId];
      const other = a.interlocutor >= 0 ? sim.agents[a.interlocutor] : null;
      const groupId = sim.groupOf[a.id];
      const group = groupId >= 0 ? sim.groups[groupId] : null;
      const speaker = sim.speakerSet.has(a.id);
      const state = a.thresholdStopped
        ? 'threshold'
        : a.interlocutor < 0
          ? (a.tooLoud ? 'silent · walking away' : 'silent · no interlocutor')
          : speaker ? 'speaking' : 'listening';
      const heard = sim.heardAt(a, a.x, a.y);
      let viable = '—';

      if (other) {
        const d = sim.distance(a.x, a.y, other.x, other.y);
        const s = sim.interlocutorSignal(a);
        viable = `${s.viable ? 'yes' : 'no'} · ${s.signal} vs ${s.competing.toFixed(0)} · d=${d}`;
      }

      title = `Guest #${agentId + 1} · ${x + 1}, ${y + 1}`;
      rows = `
        <div class="tt-row"><span>state</span><strong>${state}</strong></div>
        <div class="tt-row"><span>voice</span><strong>${a.voice}</strong></div>
        <div class="tt-row"><span>power</span><strong>${power.toFixed(1)}</strong></div>
        <div class="tt-row"><span>capped noise</span><strong>${capped.toFixed(1)}</strong></div>
        <div class="tt-row"><span>hears</span><strong>${heard.toFixed(0)} / ${sim.config.maxHearing}${a.tooLoud ? ' · too loud' : ''}</strong></div>
        <div class="tt-row"><span>interlocutor</span><strong>${other ? '#' + (other.id + 1) : '—'}</strong></div>
        <div class="tt-row"><span>viable</span><strong>${viable}</strong></div>
        <div class="tt-row"><span>group</span><strong>${group ? `${group.size} guests` : '—'}</strong></div>
      `;
    }

    tooltip.innerHTML = `<div class="tt-title">${title}</div>${rows}`;

    const xPx = clamp(screen.x, 102, rect.width - 102);
    const yPx = screen.y;
    const below = yPx < 130;

    tooltip.classList.toggle('below', below);
    tooltip.style.left = `${xPx}px`;
    tooltip.style.top = `${below ? yPx + 16 : yPx - 10}px`;
    tooltip.classList.add('visible');
    hoverCell = cell;
  }

  /* ------------------------------------------------------------------ */
  /* Charts                                                             */
  /* ------------------------------------------------------------------ */

  function updateCharts() {
    if (!sim) return;
    drawSparkline();
    drawVoiceHistogram();
    drawGroupHistogram();
    drawAttenuation();
  }

  function drawSparkline() {
    const { ctx: c, w, h } = fitCanvas(sparkCanvas);
    if (w <= 0 || h <= 0) return;
    c.clearRect(0, 0, w, h);

    c.strokeStyle = 'rgba(255,255,255,0.05)';
    c.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = Math.round((h * i) / 4) + 0.5;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }

    const history = sim.getHistory();
    if (!history.length) return;
    const data = history.slice(-300);
    const n = data.length;
    const pad = 3;
    const chartH = h - pad * 2;

    const xAt = (i) => (n <= 1 ? 0 : (i / (n - 1)) * w);
    const yAt = (v) => pad + chartH - (clamp(v, 0, 100) / 100) * chartH;

    // Capped noise line.
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xAt(i);
      const y = yAt(data[i].meanCappedNoise || 0);
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.strokeStyle = 'rgba(251,113,133,0.8)';
    c.lineWidth = 1.3;
    c.stroke();

    // Voice line with a soft fill.
    c.beginPath();
    c.moveTo(0, h);
    for (let i = 0; i < n; i++) {
      c.lineTo(xAt(i), yAt(data[i].meanVoice || 0));
    }
    c.lineTo(w, h);
    c.closePath();
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(125,211,252,0.18)');
    grad.addColorStop(1, 'rgba(125,211,252,0)');
    c.fillStyle = grad;
    c.fill();

    c.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xAt(i);
      const y = yAt(data[i].meanVoice || 0);
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.strokeStyle = '#7dd3fc';
    c.lineWidth = 1.6;
    c.lineJoin = 'round';
    c.stroke();

    const lastX = xAt(n - 1);
    const lastY = yAt(data[n - 1].meanVoice || 0);
    c.beginPath();
    c.arc(lastX, lastY, 2.4, 0, TAU);
    c.fillStyle = '#e0f7ff';
    c.fill();
  }

  function drawVoiceHistogram() {
    const { ctx: c, w, h } = fitCanvas(histCanvas);
    if (w <= 0 || h <= 0) return;
    c.clearRect(0, 0, w, h);

    const bins = 20;
    const counts = new Array(bins).fill(0);
    for (let i = 0; i < sim.agents.length; i++) {
      const a = sim.agents[i];
      if (a.thresholdStopped) continue;
      const t = clamp((a.voice - 1) / 99, 0, 0.9999);
      counts[Math.floor(t * bins)]++;
    }

    let maxCount = 1;
    for (let i = 0; i < bins; i++) if (counts[i] > maxCount) maxCount = counts[i];

    const gap = 2;
    const bw = (w - gap * (bins - 1)) / bins;
    for (let b = 0; b < bins; b++) {
      const t = b / (bins - 1);
      const pal = VOICE_PALETTE[Math.round(t * (VOICE_PALETTE.length - 1))];
      const bh = (counts[b] / maxCount) * (h - 4);
      const x = b * (bw + gap);
      const y = h - bh;
      c.fillStyle = counts[b] ? pal.css : 'rgba(255,255,255,0.035)';
      c.globalAlpha = counts[b] ? 0.76 : 1;
      c.fillRect(x, y, bw, Math.max(1, bh));
      c.globalAlpha = 1;
    }
    c.fillStyle = 'rgba(255,255,255,0.08)';
    c.fillRect(0, h - 1, w, 1);
  }

  function drawGroupHistogram() {
    const { ctx: c, w, h } = fitCanvas(groupHistCanvas);
    if (w <= 0 || h <= 0) return;
    c.clearRect(0, 0, w, h);

    const maxSize = Math.max(2, sim.config.maxGroupSize);
    const counts = new Array(maxSize + 1).fill(0);
    for (let i = 0; i < sim.groups.length; i++) {
      counts[Math.min(maxSize, sim.groups[i].size)]++;
    }

    let maxCount = 1;
    for (let i = 1; i <= maxSize; i++) if (counts[i] > maxCount) maxCount = counts[i];

    const gap = 3;
    const bw = (w - gap * maxSize) / maxSize;
    for (let s = 1; s <= maxSize; s++) {
      const col = GROUP_COLORS[(s - 1) % GROUP_COLORS.length];
      const bh = (counts[s] / maxCount) * (h - 4);
      const x = (s - 1) * (bw + gap);
      const y = h - bh;
      c.fillStyle = counts[s] ? `rgba(${col[0]},${col[1]},${col[2]},0.78)` : 'rgba(255,255,255,0.035)';
      c.fillRect(x, y, bw, Math.max(1, bh));
    }
    c.fillStyle = 'rgba(255,255,255,0.08)';
    c.fillRect(0, h - 1, w, 1);
  }

  function drawAttenuation() {
    const { ctx: c, w, h } = fitCanvas(attenuationCanvas);
    if (w <= 0 || h <= 0) return;
    c.clearRect(0, 0, w, h);

    const I = sim.config.influence;
    const L = sim.L;
    const pad = 3;
    const chartH = h - pad * 2;

    c.strokeStyle = 'rgba(255,255,255,0.05)';
    c.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = Math.round(pad + (chartH * i) / 4) + 0.5;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }

    const points = [];
    const steps = Math.max(2, Math.floor(w));
    for (let i = 0; i <= steps; i++) {
      const d = 1 + (i / steps) * (L - 1);
      const received = Math.min(100, Math.trunc((100 * I) / 100.0 / d));
      const x = (i / steps) * w;
      const y = pad + chartH - (received / 100) * chartH;
      points.push([x, y]);
    }

    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(251,113,133,0.18)');
    grad.addColorStop(1, 'rgba(251,113,133,0)');

    c.beginPath();
    c.moveTo(0, h);
    for (let i = 0; i < points.length; i++) c.lineTo(points[i][0], points[i][1]);
    c.lineTo(w, h);
    c.closePath();
    c.fillStyle = grad;
    c.fill();

    c.beginPath();
    c.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) c.lineTo(points[i][0], points[i][1]);
    c.strokeStyle = '#fb7185';
    c.lineWidth = 1.5;
    c.stroke();

    const markerD = I > 0 ? Math.min(I, L) : 0;
    if (markerD >= 1) {
      const xMark = ((markerD - 1) / (L - 1)) * w;
      const level = Math.min(100, Math.trunc((100 * I) / 100.0 / markerD));
      const yMark = pad + chartH - (level / 100) * chartH;

      c.strokeStyle = 'rgba(251,191,36,0.45)';
      c.setLineDash([2, 3]);
      c.beginPath();
      c.moveTo(xMark, yMark);
      c.lineTo(xMark, h);
      c.stroke();
      c.setLineDash([]);

      c.beginPath();
      c.arc(xMark, yMark, 2.4, 0, TAU);
      c.fillStyle = '#fbbf24';
      c.fill();
    }

    $('#attenuationValue').textContent = `I = ${I}`;
    if (I <= 0) $('#attenuationAtOne').textContent = 'influence 0';
    else if (I <= L) $('#attenuationAtOne').textContent = `1 at d = ${I}`;
    else $('#attenuationAtOne').textContent = `at edge: ${Math.max(1, Math.trunc(I / L))}`;
  }

  /* ------------------------------------------------------------------ */
  /* UI updates                                                         */
  /* ------------------------------------------------------------------ */

  function regimeFor(metrics) {
    if (metrics.mode === 'baseline') {
      if (metrics.stable) return { key: 'stable', label: 'Stable' };
      if (metrics.limitReached) return { key: 'limit', label: 'Limit' };
      if (metrics.meanVoice > 90) return { key: 'surge', label: 'Shouting' };
      if (metrics.meanVoice > 60) return { key: 'loud', label: 'Loud' };
      if (metrics.meanVoice > 25) return { key: 'rising', label: 'Rising' };
      return { key: 'quiet', label: 'Quiet' };
    }

    if (metrics.limitReached) return { key: 'limit', label: 'Limit' };
    if (metrics.thresholdEnabled && metrics.thresholdStoppedFraction > 0.15) {
      return { key: 'threshold', label: 'Threshold' };
    }
    if (sim.config.turnTaking && metrics.groups > 1) return { key: 'turn-taking', label: 'Turn-taking' };
    if (metrics.meanVoice > 80) return { key: 'surge', label: 'Shouting' };
    if (metrics.meanGroupSize > 1.5) return { key: 'grouping', label: 'Grouping' };
    return { key: 'quiet', label: 'Quiet' };
  }

  function updateThresholdGauge(m) {
    const gauge = $('#thresholdGauge');
    if (!gauge) return;
    const maxScale = 200;
    const mean = clamp(m.meanPower, 0, maxScale);

    $('#thresholdGaugeFill').style.width = `${(mean / maxScale) * 100}%`;

    if (m.thresholdEnabled && m.thresholdSource === 'room') {
      gauge.classList.remove('off');
      const mark = clamp(m.threshold, 0, maxScale);
      const markEl = $('#thresholdGaugeMark');
      markEl.style.display = 'block';
      markEl.style.left = `${(mark / maxScale) * 100}%`;
      $('#thresholdGaugeValue').textContent = `${m.meanPower.toFixed(1)} / ${m.threshold}`;
    } else {
      gauge.classList.add('off');
      $('#thresholdGaugeMark').style.display = 'none';
      $('#thresholdGaugeValue').textContent = m.thresholdEnabled
        ? `${m.meanPower.toFixed(1)} · local`
        : `${m.meanPower.toFixed(1)} · off`;
    }
  }

  function updateUI(force = false) {
    if (!sim) return;
    const m = sim.getMetrics();

    $('#guestsValue').textContent = String(m.placed);
    $('#guestsTarget').textContent = `/${m.targetPopulation}`;
    $('#avgVoice').textContent = m.meanVoice.toFixed(1);
    $('#tooLoudPct').textContent = m.mode === 'baseline' ? '—' : String(Math.round(m.tooLoudFraction * 100));
    $('#tooLoudUnit').textContent = m.mode === 'baseline' ? '' : '%';
    $('#meanGroup').textContent = m.mode === 'baseline' ? '—' : m.meanGroupSize.toFixed(1);
    $('#groupUnit').textContent = m.mode === 'baseline' ? '' : 'guests';
    $('#speakersValue').textContent = String(m.mode === 'baseline' ? m.placed : m.speakers);
    $('#conversingPct').textContent = m.mode === 'baseline' ? '—' : Math.round(m.conversingFraction * 100);
    $('#conversingUnit').textContent = m.mode === 'baseline' ? '' : '%';
    $('#thresholdPct').textContent = m.mode === 'baseline' || !m.thresholdEnabled
      ? '—'
      : String(Math.round(m.thresholdStoppedFraction * 100));
    $('#thresholdUnit').textContent = m.mode === 'baseline' || !m.thresholdEnabled ? '' : '%';

    $('#stepReadout').textContent = formatStep(m.step);
    $('#seedReadout').textContent = formatSeed(sim.config.seed);
    $('#torusReadout').textContent = `${sim.L} × ${sim.L}`;
    $('#stepSummary').textContent = m.stable ? 'stable' : m.limitReached ? 'limit' : `step ${m.step}`;
    $('#sparkValue').textContent = `${m.meanVoice.toFixed(1)} / ${m.meanCappedNoise.toFixed(1)}`;
    $('#groupHistRange').textContent = sim.config.mode === 'baseline' ? 'baseline' : `1 → ${sim.config.maxGroupSize}`;

    const regime = regimeFor(m);
    regimePill.dataset.regime = regime.key;
    regimeLabel.textContent = regime.label;

    livePill.classList.toggle('paused', paused && !m.stable && !m.limitReached);
    livePill.classList.toggle('stable', m.stable);
    livePill.classList.toggle('limit', m.limitReached);
    liveLabel.textContent = m.stable ? 'Stable' : m.limitReached ? 'Limit' : paused ? 'Paused' : 'Live';

    if (m.stable || m.limitReached) playBtn.textContent = 'Restart';
    else if (paused) playBtn.textContent = 'Resume';
    else playBtn.textContent = 'Pause';

    pauseOverlay.classList.toggle('visible', paused);
    if (paused) {
      $('#pauseOverlay').firstElementChild.textContent = m.stable
        ? 'Stable — restart or change a parameter'
        : m.limitReached
          ? 'Step limit — restart to continue'
          : 'Paused — press space to resume';
    }

    // Audit panel.
    const auditOk = m.audit.violations === 0;
    const auditStatus = $('#auditStatus');
    auditStatus.textContent = auditOk ? 'OK' : `${m.audit.violations} violations`;
    auditStatus.classList.toggle('ok', auditOk);
    auditStatus.classList.toggle('bad', !auditOk);
    $('#auditHint').textContent = `checks ${m.audit.checks}`;
    $('#auditThreshold').textContent = m.mode === 'baseline' || !m.thresholdEnabled
      ? 'off'
      : `${m.thresholdHolders} holders · ${m.thresholdStopped} stopped`;
    $('#auditThresholdEvents').textContent = m.mode === 'baseline' || !m.thresholdEnabled
      ? '—'
      : `${m.thresholdStops} stops · ${m.thresholdResumes} resumes`;
    $('#thresholdHint').textContent = m.mode === 'baseline' || !m.thresholdEnabled
      ? 'off'
      : `${m.thresholdHolders} holders`;
    $('#auditTurn').textContent = m.mode === 'baseline'
      ? 'baseline'
      : sim.config.turnTaking
        ? `${m.speakers} / ${m.groups}`
        : `${m.speakers} speaking`;
    $('#auditTurnDuration').textContent = m.mode === 'baseline' || !sim.config.turnTaking
      ? '—'
      : m.turnDurationMode === 'random'
        ? `random ${m.turnMin}–${m.turnMax}`
        : `fixed ${m.turnLength}`;
    $('#auditEarshot').textContent = m.mode === 'baseline'
      ? '—'
      : `${m.conversing} / ${m.activeWithInterlocutor}`;
    $('#auditMoves').textContent = m.mode === 'baseline'
      ? `${m.events.moves} moves`
      : `${m.events.moves} moves · ${m.abandons} left`;
    $('#maxHearingHint').textContent = m.mode === 'baseline'
      ? 'off'
      : `${m.tooLoud} too loud`;
    $('#auditGroup').textContent = m.mode === 'baseline' || !sim.config.turnTaking
      ? '—'
      : `${Math.round(m.groupAudibility * 100)}%`;
    $('#auditDuty').textContent = m.mode === 'baseline'
      ? '—'
      : `${Math.round(m.meanDutyCycle * 100)}%`;
    const exportHint = $('#exportHint');
    if (exportHint && sim) exportHint.textContent = `${m.step} steps · ${sim.trace.length} traced`;
    $('#auditPower').textContent = m.meanPower.toFixed(1);
    $('#auditActiveVoice').textContent = m.meanVoiceActive.toFixed(1);
    updateThresholdGauge(m);

    if (force || (performance.now() - lastUi) > 90) {
      updateCharts();
      lastUi = performance.now();
    }

    if (hoverCell >= 0) {
      if (hoverCell >= sim.N) hideTooltip();
      else showTooltip(hoverCell);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Controls                                                           */
  /* ------------------------------------------------------------------ */

  function setSwitch(btn, on) {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  function formatControl(id, value) {
    if (id === 'groupRadius' || id === 'maxGroupSize' || id === 'earshotMargin' ||
        id === 'turnLength' || id === 'population' || id === 'influence' ||
        id === 'snr' || id === 'gridSize' || id === 'thresholdHysteresis' || id === 'maxHearing') {
      return `${Math.round(value)}`;
    }
    return `${value}`;
  }

  function setRangeUI(id, value) {
    const input = document.getElementById(id);
    const output = document.getElementById(`${id}Val`);
    if (!input || !output) return;
    const min = parseFloat(input.min);
    const max = parseFloat(input.max);
    input.value = value;
    input.style.setProperty('--pct', `${((value - min) / (max - min)) * 100}%`);
    output.textContent = formatControl(id, value);
  }

  function syncControls() {
    const baseline = ui.mode === 'baseline';

    $$('[data-mode]').forEach((b) => {
      const active = b.dataset.mode === ui.mode;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    $('#modeBadge').textContent = baseline ? '1:1' : 'EXT';
    $('#brandEyebrow').textContent = baseline ? 'Cocktail Party / Baseline' : 'Cocktail Party / Extended';
    $('#fieldModeLabel').textContent = baseline ? 'Baseline' : 'Extended';
    $('#experimentHint').textContent = baseline ? 'baseline' : 'extended';
    $('#subtitle').textContent = baseline
      ? 'The original Evolife model. Noise caps at 100, voices saturate, and the room stops after 41 quiet steps.'
      : 'Guests walk toward the loudest voice they hear, back away when it gets louder than they can bear, and share the floor when turn-taking is on.';

    $('#powerLegendTitle').textContent = baseline ? 'Noise' : 'Power';
    $('#powerMaxLabel').textContent = baseline ? '100' : '300';

    $$('.mechanism-row').forEach((row) => {
      const mech = row.dataset.mech;
      row.classList.toggle('disabled', baseline);
      const btn = row.querySelector('[data-mech-switch]');
      if (btn) {
        setSwitch(btn, baseline ? false : !!ui[mech]);
        btn.classList.toggle('disabled', baseline);
      }
    });

    setRangeUI('population', ui.population);
    setRangeUI('influence', ui.influence);
    setRangeUI('snr', ui.snr);
    setRangeUI('gridSize', ui.gridSize);
    setRangeUI('groupRadius', ui.groupRadius);
    setRangeUI('maxGroupSize', ui.maxGroupSize);
    setRangeUI('earshotMargin', ui.earshotMargin);
    setRangeUI('maxHearing', ui.maxHearing);
    if (ui.turnMin > ui.turnMax) ui.turnMax = ui.turnMin;
    setRangeUI('turnLength', ui.turnLength);
    setRangeUI('turnMin', ui.turnMin);
    setRangeUI('turnMax', ui.turnMax);
    $('#turnDurationMode').value = ui.turnDurationMode;
    $('#turnDurationModeVal').textContent = ui.turnDurationMode === 'random' ? 'random' : 'fixed';
    const randomTurns = ui.turnDurationMode === 'random';
    $('#turnFixedControl').hidden = randomTurns;
    $('#turnRandomControl').hidden = !randomTurns;
    $('#turnRandomMaxControl').hidden = !randomTurns;
    setRangeUI('threshold', ui.threshold);
    setRangeUI('thresholdHysteresis', ui.thresholdHysteresis);
    const shareInput = $('#thresholdShare');
    shareInput.value = Math.round(ui.thresholdShare * 100);
    shareInput.style.setProperty('--pct', `${ui.thresholdShare * 100}%`);
    $('#thresholdShareVal').textContent = `${Math.round(ui.thresholdShare * 100)}%`;
    $('#thresholdSource').value = ui.thresholdSource;
    $('#thresholdSourceVal').textContent = ui.thresholdSource === 'local' ? 'local' : 'room mean';

    setSwitch($('#noiseToggle'), ui.showNoise);
    setSwitch($('#gridToggle'), ui.showGrid);
    setSwitch($('#groupsToggle'), ui.showGroups);
    setSwitch($('#interlocutorsToggle'), ui.showInterlocutors);
    setSwitch($('#wavesToggle'), ui.showWaves);
    setSwitch($('#trailsToggle'), ui.showTrails);
    setSwitch($('#traceToggle'), ui.trace);

    $$('[data-speed]').forEach((b) => {
      const active = Number(b.dataset.speed) === ui.speed;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    $$('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === ui.activePreset);
    });
  }

  function clearPresetActive() {
    ui.activePreset = null;
    $$('[data-preset]').forEach((b) => b.classList.remove('active'));
  }

  const PRESETS = {
    extended: { mode: 'extended', mobility: true, turnTaking: true },
    baseline: { mode: 'baseline' },
    mobility: { mode: 'extended', mobility: true, turnTaking: false },
    turn: { mode: 'extended', mobility: false, turnTaking: true },
    noTurn: { mode: 'extended', mobility: true, turnTaking: false },
    threshold: { mode: 'extended', mobility: false, turnTaking: false, thresholdEnabled: true, threshold: 40, thresholdShare: 0.50 },
    allThreshold: { mode: 'extended', mobility: true, turnTaking: true, thresholdEnabled: true, threshold: 40, thresholdShare: 0.30 },
    randomTurns: { mode: 'extended', mobility: true, turnTaking: true, turnDurationMode: 'random', turnMin: 2, turnMax: 6 },
    longTurns: { mode: 'extended', mobility: true, turnTaking: true, turnDurationMode: 'fixed', turnLength: 4 }
  };

  function applyPreset(name) {
    const p = PRESETS[name];
    if (!p) return;

    ui.mode = p.mode || 'extended';
    if (p.mobility !== undefined) ui.mobility = p.mobility;
    if (p.turnTaking !== undefined) ui.turnTaking = p.turnTaking;

    ui.population = 44;
    ui.influence = 100;
    ui.snr = 20;
    ui.gridSize = 100;

    ui.groupRadius = 2;
    ui.maxGroupSize = 4;
    ui.earshotMargin = 2;
    ui.maxHearing = 200;
    ui.turnLength = 1;
    ui.turnDurationMode = 'fixed';
    ui.turnMin = 1;
    ui.turnMax = 4;
    ui.thresholdEnabled = false;
    ui.threshold = 50;
    ui.thresholdShare = 0.30;
    ui.thresholdHysteresis = 5;
    ui.thresholdSource = 'room';

    if (p.turnDurationMode !== undefined) ui.turnDurationMode = p.turnDurationMode;
    if (p.turnLength !== undefined) ui.turnLength = p.turnLength;
    if (p.turnMin !== undefined) ui.turnMin = p.turnMin;
    if (p.turnMax !== undefined) ui.turnMax = p.turnMax;
    if (p.thresholdEnabled !== undefined) ui.thresholdEnabled = p.thresholdEnabled;
    if (p.threshold !== undefined) ui.threshold = p.threshold;
    if (p.thresholdShare !== undefined) ui.thresholdShare = p.thresholdShare;
    if (p.thresholdSource !== undefined) ui.thresholdSource = p.thresholdSource;

    ui.activePreset = name;
    resetSim({ paused: false });
  }

  function bindRange(id, key, { clearPreset = true } = {}) {
    const input = document.getElementById(id);
    const output = document.getElementById(`${id}Val`);
    if (!input || !output) return;

    const updateOutput = () => {
      const value = parseFloat(input.value);
      const min = parseFloat(input.min);
      const max = parseFloat(input.max);
      output.textContent = formatControl(id, value);
      input.style.setProperty('--pct', `${((value - min) / (max - min)) * 100}%`);
    };

    input.addEventListener('input', () => {
      updateOutput();
      if (clearPreset) clearPresetActive();
    });

    input.addEventListener('change', () => {
      ui[key] = parseFloat(input.value);
      updateOutput();
      resetSim({ paused: false });
    });
  }

  function bindUI() {
    bindRange('population', 'population');
    bindRange('influence', 'influence');
    bindRange('snr', 'snr');
    bindRange('gridSize', 'gridSize');
    bindRange('groupRadius', 'groupRadius');
    bindRange('maxGroupSize', 'maxGroupSize');
    bindRange('earshotMargin', 'earshotMargin');
    bindRange('maxHearing', 'maxHearing');
    bindRange('turnLength', 'turnLength');
    bindRange('turnMin', 'turnMin');
    bindRange('turnMax', 'turnMax');

    const turnModeSelect = $('#turnDurationMode');
    turnModeSelect.addEventListener('change', () => {
      ui.turnDurationMode = turnModeSelect.value === 'random' ? 'random' : 'fixed';
      clearPresetActive();
      resetSim({ paused: false });
    });
    bindRange('threshold', 'threshold');
    bindRange('thresholdHysteresis', 'thresholdHysteresis');

    const shareInput = $('#thresholdShare');
    const updateShare = () => {
      const pct = Number(shareInput.value);
      $('#thresholdShareVal').textContent = `${pct}%`;
      shareInput.style.setProperty('--pct', `${pct}%`);
    };
    shareInput.addEventListener('input', () => {
      updateShare();
      clearPresetActive();
    });
    shareInput.addEventListener('change', () => {
      ui.thresholdShare = Number(shareInput.value) / 100;
      updateShare();
      resetSim({ paused: false });
    });

    const sourceSelect = $('#thresholdSource');
    sourceSelect.addEventListener('change', () => {
      ui.thresholdSource = sourceSelect.value;
      $('#thresholdSourceVal').textContent = ui.thresholdSource === 'local' ? 'local' : 'room mean';
      clearPresetActive();
      resetSim({ paused: false });
    });

    $('#videoBtn').addEventListener('click', () => startFullExport('video'));
    $('#gifBtn').addEventListener('click', () => startFullExport('gif'));

    const exportSteps = $('#exportSteps');
    if (exportSteps) {
      const updateExportSteps = () => {
        $('#exportStepsVal').textContent = `${exportSteps.value} steps`;
      };
      exportSteps.addEventListener('change', updateExportSteps);
      updateExportSteps();
    }
    $('#jsonBtn').addEventListener('click', exportJson);
    $('#csvBtn').addEventListener('click', exportCsv);
    $('#loadRun').addEventListener('change', async (event) => {
      const file = event.target.files && event.target.files[0];
      if (file) await loadRunFile(file);
      event.target.value = '';
    });

    $$('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.mode = btn.dataset.mode;
        clearPresetActive();
        resetSim({ paused: false });
      });
    });

    $$('[data-mech-switch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (ui.mode === 'baseline') return;
        const mech = btn.dataset.mechSwitch;
        ui[mech] = !ui[mech];
        clearPresetActive();
        resetSim({ paused: false });
      });
    });

    $$('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
    });

    playBtn.addEventListener('click', togglePlay);
    stepBtn.addEventListener('click', stepManual);
    resetBtn.addEventListener('click', () => resetSim({ paused: false }));
    reseedBtn.addEventListener('click', () => {
      ui.seed = randomSeed();
      clearPresetActive();
      resetSim({ paused: false });
    });

    $$('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.speed = Number(btn.dataset.speed);
        syncControls();
      });
    });

    const bindToggle = (id, key, onChange) => {
      const btn = $(id);
      if (!btn) return;
      btn.addEventListener('click', () => {
        ui[key] = !ui[key];
        setSwitch(btn, ui[key]);
        if (onChange) onChange();
        render(visualTime);
      });
    };

    bindToggle('#noiseToggle', 'showNoise', () => { noiseDirty = true; });
    bindToggle('#gridToggle', 'showGrid');
    bindToggle('#groupsToggle', 'showGroups');
    bindToggle('#interlocutorsToggle', 'showInterlocutors');
    bindToggle('#wavesToggle', 'showWaves');
    bindToggle('#trailsToggle', 'showTrails', () => trails.clear());
    bindToggle('#traceToggle', 'trace', () => resetSim({ paused: false }));

    canvas.addEventListener('pointermove', (e) => {
      const cell = screenToCell(e.clientX, e.clientY);
      if (cell < 0) hideTooltip();
      else showTooltip(cell);
    });

    canvas.addEventListener('pointerdown', (e) => {
      const cell = screenToCell(e.clientX, e.clientY);
      if (cell >= 0) showTooltip(cell);
    });

    canvas.addEventListener('pointerleave', hideTooltip);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
          tag === 'BUTTON' || tag === 'SUMMARY' || (e.target && e.target.isContentEditable)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'KeyS') {
        e.preventDefault();
        stepManual();
      } else if (e.code === 'KeyR') {
        resetSim({ paused: false });
      } else if (e.code === 'KeyN') {
        ui.showNoise = !ui.showNoise;
        setSwitch($('#noiseToggle'), ui.showNoise);
        noiseDirty = true;
        render(visualTime);
      } else if (e.code === 'KeyG') {
        ui.showGrid = !ui.showGrid;
        setSwitch($('#gridToggle'), ui.showGrid);
        render(visualTime);
      }
    });

    const ro = new ResizeObserver(() => {
      resizeScene();
      updateCharts();
      render(visualTime);
    });
    ro.observe(wrap);

    window.addEventListener('resize', () => {
      resizeScene();
      updateCharts();
      render(visualTime);
    });
  }


  /* ------------------------------------------------------------------ */
  /* Export: video, GIF, deep log, replay                               */
  /* ------------------------------------------------------------------ */

  function setExportStatus(text) {
    const el = $('#exportStatus');
    if (el) el.textContent = text;
  }

  function setRecIndicator(text) {
    const el = $('#recIndicator');
    const label = $('#recLabel');
    if (!el || !label) return;
    if (text) {
      label.textContent = text;
      el.classList.add('on');
    } else {
      el.classList.remove('on');
    }
  }

  function stamp() {
    return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function startVideo() {
    if (recordingVideo) return;
    if (recordingGif || gifEncoding) {
      setExportStatus('stop / finish the GIF first');
      return;
    }
    if (!canvas.captureStream || !window.MediaRecorder) {
      setExportStatus('WebM recording is not supported in this browser');
      return;
    }

    let stream;
    try {
      stream = canvas.captureStream(30);
    } catch (e) {
      setExportStatus(`video capture failed: ${e.message}`);
      return;
    }

    const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    let mime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    try {
      mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      setExportStatus(`MediaRecorder failed: ${e.message}`);
      return;
    }

    videoChunks = [];
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size) videoChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(videoChunks, { type: mime || 'video/webm' });
      videoChunks = [];
      recordingVideo = false;
      setRecIndicator(null);
      $('#videoBtn').textContent = 'Record video';
      stream.getTracks().forEach((t) => t.stop());
      if (!blob.size) {
        setExportStatus('video stopped — no frames captured');
        return;
      }
      downloadBlob(blob, `ecs-run-${sim ? sim.config.seed : 0}-${stamp()}.webm`);
      setExportStatus(`WebM downloaded · ${(blob.size / 1e6).toFixed(1)} MB`);
    };

    mediaRecorder.start(1000);
    recordingVideo = true;
    $('#videoBtn').textContent = 'Stop video';
    setRecIndicator('REC video');
    setExportStatus('recording WebM from the field canvas…');
  }

  function stopVideo() {
    if (!recordingVideo || !mediaRecorder) return;
    recordingVideo = false;
    setRecIndicator('finishing video');
    setExportStatus('finishing WebM…');
    try {
      mediaRecorder.stop();
    } catch (e) {
      setRecIndicator(null);
      setExportStatus(`video stop failed: ${e.message}`);
    }
  }

  function captureGifFrame() {
    if (!gifCanvas) {
      gifCanvas = document.createElement('canvas');
      gifCtx = gifCanvas.getContext('2d');
    }
    if (!gifFrames.length) {
      gifW = GIF_WIDTH;
      gifH = Math.max(2, Math.round(GIF_WIDTH * canvas.height / Math.max(1, canvas.width)));
      gifCanvas.width = gifW;
      gifCanvas.height = gifH;
    }
    gifCtx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, gifW, gifH);
    const data = gifCtx.getImageData(0, 0, gifW, gifH).data;
    gifFrames.push(new Uint8ClampedArray(data));
    setRecIndicator(`REC GIF ${gifFrames.length}`);
    setExportStatus(`recording GIF · ${gifFrames.length}/${GIF_MAX_FRAMES} frames`);
  }

  function startGif() {
    if (recordingGif || gifEncoding) return;
    if (recordingVideo) {
      setExportStatus('stop the video first');
      return;
    }
    recordingGif = true;
    gifFrames = [];
    gifLast = 0;
    gifCanvas = null;
    gifCtx = null;
    $('#gifBtn').textContent = 'Stop GIF';
    captureGifFrame();
  }

  function maybeCaptureGif(now) {
    if (!recordingGif || gifEncoding) return;
    if (gifFrames.length >= GIF_MAX_FRAMES) {
      stopGif();
      return;
    }
    if (now - gifLast < 1000 / GIF_FPS) return;
    gifLast = now;
    captureGifFrame();
    if (gifFrames.length >= GIF_MAX_FRAMES) stopGif();
  }

  async function stopGif() {
    if (gifEncoding) return;
    if (!recordingGif && !gifFrames.length) return;
    recordingGif = false;
    gifEncoding = true;
    $('#gifBtn').textContent = 'Encoding GIF…';
    setRecIndicator('encoding GIF');
    const frames = gifFrames;
    gifFrames = [];

    if (!frames.length) {
      gifEncoding = false;
      $('#gifBtn').textContent = 'Record GIF';
      setRecIndicator(null);
      setExportStatus('GIF stopped — no frames captured');
      return;
    }

    setExportStatus(`encoding GIF · 0% · ${frames.length} frames`);
    try {
      const blob = await encodeGif(frames, gifW, gifH, GIF_FPS, (p) => {
        setExportStatus(`encoding GIF · ${Math.round(p * 100)}% · ${frames.length} frames`);
      });
      downloadBlob(blob, `ecs-run-${sim ? sim.config.seed : 0}-${stamp()}.gif`);
      setExportStatus(`GIF downloaded · ${frames.length} frames · ${(blob.size / 1e6).toFixed(1)} MB`);
    } catch (e) {
      setExportStatus(`GIF encoding failed: ${e.message}`);
    }

    gifEncoding = false;
    $('#gifBtn').textContent = 'Record GIF';
    setRecIndicator(null);
  }

  function buildGifPalette() {
    const pal = new Uint8Array(256 * 3);
    for (let i = 0; i < 216; i++) {
      const r = Math.floor(i / 36);
      const g = Math.floor((i % 36) / 6);
      const b = i % 6;
      pal[i * 3] = r * 51;
      pal[i * 3 + 1] = g * 51;
      pal[i * 3 + 2] = b * 51;
    }
    for (let i = 0; i < 40; i++) {
      const v = Math.round(i * 255 / 39);
      const idx = 216 + i;
      pal[idx * 3] = v;
      pal[idx * 3 + 1] = v;
      pal[idx * 3 + 2] = v;
    }
    return pal;
  }

  function gifIndex(r, g, b) {
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (mx - mn < 16) {
      const v = Math.round(((r + g + b) / 3) / 255 * 39);
      return 216 + (v < 0 ? 0 : v > 39 ? 39 : v);
    }
    return Math.round(r / 51) * 36 + Math.round(g / 51) * 6 + Math.round(b / 51);
  }

  function gifLzw(indices, minCodeSize = 8) {
    const clear = 1 << minCodeSize;
    const end = clear + 1;
    let codeSize = minCodeSize + 1;
    let next = end + 1;
    let maxcode = (1 << codeSize) - 1;
    let dict = new Map();
    let prefix = indices[0];
    const out = [];
    let cur = 0;
    let bits = 0;

    const write = (code) => {
      cur |= code << bits;
      bits += codeSize;
      while (bits >= 8) {
        out.push(cur & 255);
        cur >>= 8;
        bits -= 8;
      }
      if (next > maxcode && codeSize < 12) {
        codeSize++;
        maxcode = codeSize === 12 ? 4096 : (1 << codeSize) - 1;
      }
    };

    const reset = () => {
      dict = new Map();
      codeSize = minCodeSize + 1;
      maxcode = (1 << codeSize) - 1;
      next = end + 1;
    };

    write(clear);
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
        continue;
      }
      write(prefix);
      if (next < 4096) {
        dict.set(key, next);
        next++;
      } else {
        write(clear);
        reset();
      }
      prefix = k;
    }
    write(prefix);
    write(end);
    if (bits > 0) out.push(cur & 255);
    return out;
  }

  function appendGifSubBlocks(out, bytes) {
    for (let i = 0; i < bytes.length; i += 255) {
      const n = Math.min(255, bytes.length - i);
      out.push(n);
      for (let j = 0; j < n; j++) out.push(bytes[i + j]);
    }
    out.push(0);
  }

  async function encodeGif(frames, w, h, fps, onProgress) {
    const pal = buildGifPalette();
    const out = [];
    const writeU16 = (v) => out.push(v & 255, (v >> 8) & 255);
    const str = (s) => {
      for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    };

    str('GIF89a');
    writeU16(w);
    writeU16(h);
    out.push(0xF7, 0, 0);
    for (let i = 0; i < 768; i++) out.push(pal[i]);

    out.push(0x21, 0xFF, 0x0B);
    str('NETSCAPE2.0');
    out.push(0x03, 0x01, 0x00, 0x00, 0x00);

    const delay = Math.max(2, Math.round(100 / fps));
    const indexedFrames = frames.length > 0 && frames[0].length === w * h;

    for (let f = 0; f < frames.length; f++) {
      let indices;
      if (indexedFrames) {
        indices = frames[f];
      } else {
        const data = frames[f];
        indices = new Uint8Array(w * h);
        for (let p = 0, q = 0; p < indices.length; p++, q += 4) {
          indices[p] = gifIndex(data[q], data[q + 1], data[q + 2]);
        }
      }
      const bytes = gifLzw(indices, 8);

      out.push(0x21, 0xF9, 0x04, 0x04, delay & 255, (delay >> 8) & 255, 0, 0);
      out.push(0x2C);
      writeU16(0);
      writeU16(0);
      writeU16(w);
      writeU16(h);
      out.push(0);
      out.push(8);
      appendGifSubBlocks(out, bytes);

      if (onProgress && (f % 4 === 0 || f === frames.length - 1)) {
        onProgress((f + 1) / frames.length);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    out.push(0x3B);
    return new Blob([Uint8Array.from(out)], { type: 'image/gif' });
  }

  function exportJson() {
    if (!sim) return;
    const log = sim.getRunLog();
    log.app = 'ecs-cocktail-party';
    log.appVersion = APP_VERSION;
    log.url = 'https://ecs.jo-s-eph.com';
    const blob = new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `ecs-run-${sim.config.seed}-${sim.stepIndex}-${stamp()}.json`);
    setExportStatus(`JSON · ${sim.stepIndex} steps · ${log.trace.length} snapshots · ${(blob.size / 1e6).toFixed(1)} MB`);
  }

  function csvCell(value) {
    const s = String(value === undefined || value === null ? '' : value);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function exportCsv() {
    if (!sim) return;
    const cols = [
      'step', 'meanVoice', 'meanVoiceActive', 'meanPower', 'meanCappedNoise',
      'tooLoud', 'thresholdStopped', 'speakers', 'groups', 'meanGroupSize',
      'conversing', 'groupAudibility'
    ];
    const lines = [cols.join(',')];
    for (let i = 0; i < sim.history.length; i++) {
      const row = sim.history[i];
      lines.push(cols.map((c) => csvCell(row[c])).join(','));
    }
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv' });
    downloadBlob(blob, `ecs-run-${sim.config.seed}-${sim.stepIndex}-${stamp()}-steps.csv`);
    setExportStatus(`CSV · ${sim.history.length} rows`);
  }

  function applyRunConfig(run) {
    const cfg = run.config;
    ui.mode = cfg.mode === 'baseline' ? 'baseline' : 'extended';
    ui.mobility = !!cfg.mobility;
    ui.turnTaking = !!cfg.turnTaking;
    ui.population = cfg.population;
    ui.influence = cfg.influence;
    ui.snr = cfg.snr;
    ui.gridSize = cfg.L;
    ui.groupRadius = cfg.groupRadius;
    ui.maxGroupSize = cfg.maxGroupSize;
    ui.earshotMargin = cfg.earshotMargin;
    ui.maxHearing = cfg.maxHearing === undefined ? 200 : cfg.maxHearing;
    ui.turnLength = cfg.turnLength;
    ui.turnDurationMode = cfg.turnDurationMode || 'fixed';
    ui.turnMin = cfg.turnMin;
    ui.turnMax = cfg.turnMax;
    ui.thresholdEnabled = !!cfg.thresholdEnabled;
    ui.threshold = cfg.threshold;
    ui.thresholdShare = cfg.thresholdShare;
    ui.thresholdSource = cfg.thresholdSource;
    ui.trace = cfg.trace !== false;
    ui.seed = cfg.seed;

    const steps = Math.max(1, Math.round(run.steps || cfg.maxSteps || 1));
    pendingConfig = Object.assign({}, cfg, { maxSteps: steps });

    clearPresetActive();
    syncControls();
    setExportStatus(`replaying ${steps} steps · seed ${ui.seed} · deterministic model replay`);
    resetSim({ paused: false });
    setExportStatus(`replaying ${steps} steps · seed ${ui.seed} · deterministic model replay`);
  }

  async function loadRunFile(file) {
    try {
      const text = await file.text();
      const run = JSON.parse(text);
      if (!run || run.format !== 'ecs-cocktail-run' || !run.config) {
        throw new Error('not an ecs-cocktail-run log');
      }
      applyRunConfig(run);
    } catch (e) {
      setExportStatus(`load failed: ${e.message}`);
    }
  }


  /* ------------------------------------------------------------------ */
  /* Full-run export: field + Room dynamics + metrics                   */
  /* ------------------------------------------------------------------ */

  function exportTargetSteps() {
    const el = $('#exportSteps');
    return Math.max(1, Math.min(2000, Number(el ? el.value : 300) || 300));
  }

  function setFullExportBusy(busy) {
    ['#videoBtn', '#gifBtn', '#loadRun'].forEach((sel) => {
      const el = $(sel);
      if (el) el.disabled = busy;
    });
    $('#videoBtn').textContent = busy ? 'Exporting…' : 'Full run video';
    $('#gifBtn').textContent = busy ? 'Exporting…' : 'Full run GIF';
  }

  function getExportCanvas() {
    if (!exportCanvas) {
      exportCanvas = document.createElement('canvas');
      exportCanvas.width = 1280;
      exportCanvas.height = 720;
      exportCtx = exportCanvas.getContext('2d');
    }
    return exportCanvas;
  }

  function roundedPath(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.lineTo(x + w - rr, y);
    c.quadraticCurveTo(x + w, y, x + w, y + rr);
    c.lineTo(x + w, y + h - rr);
    c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    c.lineTo(x + rr, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - rr);
    c.lineTo(x, y + rr);
    c.quadraticCurveTo(x, y, x + rr, y);
    c.closePath();
  }

  function drawChartInto(c, chart, x, y, w, h, stretch = false) {
    if (!chart || !chart.width || !chart.height) return;
    if (stretch) {
      c.drawImage(chart, x, y, w, h);
      return;
    }
    const scale = Math.min(w / chart.width, h / chart.height);
    const cw = chart.width * scale;
    const ch = chart.height * scale;
    c.drawImage(chart, x + (w - cw) / 2, y + (h - ch) / 2, cw, ch);
  }

  function exportStateDot(c, x, y, color, ring = false) {
    c.beginPath();
    c.arc(x, y, 3.5, 0, TAU);
    if (ring) {
      c.fillStyle = 'transparent';
      c.strokeStyle = color;
      c.lineWidth = 1.8;
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
  }

  function drawExportFrame() {
    if (!sim) return;
    const comp = getExportCanvas();
    const c = exportCtx;
    const W = comp.width;
    const H = comp.height;
    const m = sim.getMetrics();
    const baseline = m.mode === 'baseline';

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#05090c';
    c.fillRect(0, 0, W, H);

    const g = c.createRadialGradient(W * 0.38, H * 0.45, 10, W * 0.38, H * 0.45, W * 0.62);
    g.addColorStop(0, 'rgba(20,48,60,0.20)');
    g.addColorStop(1, 'rgba(5,9,12,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    c.fillStyle = '#eaf7ff';
    c.font = '600 26px "IBM Plex Sans", "DejaVu Sans", sans-serif';
    c.fillText('Cocktail Party', 26, 36);
    c.font = '9px "IBM Plex Mono", "DejaVu Sans Mono", monospace';
    c.fillStyle = '#6f8799';
    const run = fullExport;
    const target = run ? run.target : m.step;
    c.fillText(
      `FULL RUN · ${baseline ? 'BASELINE 1:1' : 'EXTENDED'} · step ${m.step} / ${target} · seed ${sim.config.seed}`,
      26,
      52
    );

    const fx = 24;
    const fy = 62;
    const fw = 610;
    const fh = 610;
    c.fillStyle = '#030708';
    roundedPath(c, fx, fy, fw, fh, 12);
    c.fill();
    c.strokeStyle = 'rgba(125,211,252,0.16)';
    c.lineWidth = 1;
    c.stroke();

    const src = canvas;
    const s = Math.min((fw - 4) / src.width, (fh - 4) / src.height);
    const dw = src.width * s;
    const dh = src.height * s;
    c.drawImage(src, fx + (fw - dw) / 2, fy + (fh - dh) / 2, dw, dh);

    const regime = regimeFor(m);
    const regimeText = regime.label.toUpperCase();
    c.font = '600 10px "IBM Plex Mono", monospace';
    const tw = c.measureText(regimeText).width + 26;
    const rx = fx + fw - tw - 12;
    const ry = fy + 12;
    c.fillStyle = regime.key === 'threshold' ? 'rgba(251,191,36,0.12)' : 'rgba(125,211,252,0.10)';
    roundedPath(c, rx, ry, tw, 22, 11);
    c.fill();
    c.strokeStyle = regime.key === 'threshold' ? 'rgba(251,191,36,0.45)' : 'rgba(125,211,252,0.28)';
    c.stroke();
    c.fillStyle = regime.key === 'threshold' ? '#fbbf24' : '#7dd3fc';
    c.fillText(regimeText, rx + 13, ry + 15);

    const dx = 648;
    const dy = 62;
    const dw2 = 608;
    const dh2 = 610;
    c.fillStyle = 'rgba(8,14,17,0.92)';
    roundedPath(c, dx, dy, dw2, dh2, 12);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.08)';
    c.stroke();

    c.fillStyle = '#d8edf8';
    c.font = '600 11px "IBM Plex Mono", monospace';
    c.fillText('ROOM DYNAMICS', dx + 16, dy + 24);
    c.textAlign = 'right';
    c.fillStyle = '#627a8b';
    c.fillText(`step ${m.step}`, dx + dw2 - 16, dy + 24);
    c.textAlign = 'left';

    c.fillStyle = '#688092';
    c.font = '8px "IBM Plex Mono", monospace';
    c.fillText('MEAN POWER', dx + 16, dy + 48);
    c.textAlign = 'right';
    c.fillStyle = '#b9cedb';
    c.fillText(
      m.thresholdEnabled ? `${m.meanPower.toFixed(1)} / ${m.threshold}` : `${m.meanPower.toFixed(1)} · off`,
      dx + dw2 - 16,
      dy + 48
    );
    c.textAlign = 'left';

    const gaugeX = dx + 16;
    const gaugeY = dy + 55;
    const gaugeW = dw2 - 32;
    const gaugeMax = 200;
    c.fillStyle = 'rgba(255,255,255,0.07)';
    roundedPath(c, gaugeX, gaugeY, gaugeW, 6, 3);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.10)';
    c.fillRect(gaugeX, gaugeY, gaugeW, 6);
    const meanW = Math.max(0, Math.min(1, m.meanPower / gaugeMax)) * gaugeW;
    const grad = c.createLinearGradient(gaugeX, 0, gaugeX + gaugeW, 0);
    grad.addColorStop(0, '#184648');
    grad.addColorStop(0.55, '#aa2c26');
    grad.addColorStop(1, '#ff6936');
    c.fillStyle = grad;
    c.fillRect(gaugeX, gaugeY, meanW, 6);
    if (m.thresholdEnabled && m.thresholdSource === 'room') {
      const markX = gaugeX + Math.max(0, Math.min(1, m.threshold / gaugeMax)) * gaugeW;
      c.fillStyle = '#fbbf24';
      c.fillRect(markX - 1, gaugeY - 3, 2, 12);
    }

    c.font = '8px "IBM Plex Mono", monospace';
    c.fillStyle = '#688092';
    c.fillText('POWER', dx + 16, dy + 78);
    c.fillStyle = '#688092';
    c.fillText('VOICE', dx + 90, dy + 78);
    const lg = c.createLinearGradient(dx + 50, 0, dx + 84, 0);
    lg.addColorStop(0, '#0a1c24');
    lg.addColorStop(0.5, '#8c2624');
    lg.addColorStop(1, '#e1502d');
    c.fillStyle = lg;
    c.fillRect(dx + 50, dy + 72, 32, 5);
    const vg = c.createLinearGradient(dx + 124, 0, dx + 158, 0);
    vg.addColorStop(0, '#64748b');
    vg.addColorStop(0.6, '#38bdf8');
    vg.addColorStop(1, '#1d4ed8');
    c.fillStyle = vg;
    c.fillRect(dx + 124, dy + 72, 32, 5);

    exportStateDot(c, dx + 20, dy + 94, '#f3fbff', true);
    c.fillStyle = '#8197a7';
    c.font = '8px "IBM Plex Mono", monospace';
    c.fillText('speaker', dx + 28, dy + 97);
    exportStateDot(c, dx + 83, dy + 94, '#7dd3fc');
    c.fillText('listener', dx + 91, dy + 97);
    exportStateDot(c, dx + 145, dy + 94, '#94a3b8');
    c.fillText('silent', dx + 153, dy + 97);
    exportStateDot(c, dx + 215, dy + 94, '#fbbf24');
    c.fillText('threshold', dx + 223, dy + 97);

    const panelX = dx + 16;
    const panelW = dw2 - 32;
    let panelY = dy + 108;
    const panelH = 180;
    c.fillStyle = 'rgba(4,8,11,0.78)';
    roundedPath(c, panelX, panelY, panelW, panelH, 8);
    c.fill();
    drawChartInto(c, sparkCanvas, panelX + 4, panelY + 4, panelW - 8, panelH - 8, true);
    c.fillStyle = '#688092';
    c.font = '8px "IBM Plex Mono", monospace';
    c.fillText('mean voice / capped noise', panelX + 2, panelY + panelH + 13);
    c.textAlign = 'right';
    c.fillStyle = '#b9cedb';
    c.fillText(`${m.meanVoice.toFixed(1)} / ${m.meanCappedNoise.toFixed(1)}`, panelX + panelW, panelY + panelH + 13);
    c.textAlign = 'left';

    panelY += panelH + 30;
    const histH = 76;
    c.fillStyle = 'rgba(4,8,11,0.78)';
    roundedPath(c, panelX, panelY, panelW, histH, 8);
    c.fill();
    drawChartInto(c, histCanvas, panelX + 4, panelY + 4, panelW - 8, histH - 8, true);
    c.fillStyle = '#688092';
    c.font = '8px "IBM Plex Mono", monospace';
    c.fillText('voice distribution', panelX + 2, panelY + histH + 13);
    c.textAlign = 'right';
    c.fillText('1 → 100', panelX + panelW, panelY + histH + 13);
    c.textAlign = 'left';

    panelY += histH + 30;
    c.fillStyle = 'rgba(4,8,11,0.78)';
    roundedPath(c, panelX, panelY, panelW, histH, 8);
    c.fill();
    drawChartInto(c, groupHistCanvas, panelX + 4, panelY + 4, panelW - 8, histH - 8, true);
    c.fillStyle = '#688092';
    c.font = '8px "IBM Plex Mono", monospace';
    c.fillText('group size distribution', panelX + 2, panelY + histH + 13);
    c.textAlign = 'right';
    c.fillText(`1 → ${sim.config.maxGroupSize}`, panelX + panelW, panelY + histH + 13);
    c.textAlign = 'left';

    const footerY = 686;
    c.strokeStyle = 'rgba(255,255,255,0.07)';
    c.beginPath();
    c.moveTo(24, footerY);
    c.lineTo(W - 24, footerY);
    c.stroke();

    const metrics = [
      ['GUESTS', `${m.placed}/${m.targetPopulation}`],
      ['MEAN VOICE', m.meanVoice.toFixed(1)],
      ['TOO LOUD', `${Math.round(m.tooLoudFraction * 100)}%`],
      ['MEAN GROUP', baseline ? '—' : m.meanGroupSize.toFixed(1)],
      ['SPEAKERS', `${m.mode === 'baseline' ? m.placed : m.speakers}`],
      ['CONVERSING', baseline ? '—' : `${Math.round(m.conversingFraction * 100)}%`],
      ['THRESHOLD', m.thresholdEnabled ? `${Math.round(m.thresholdStoppedFraction * 100)}%` : '—']
    ];
    const colW = (W - 48) / metrics.length;
    for (let i = 0; i < metrics.length; i++) {
      const x = 24 + i * colW;
      c.fillStyle = '#688092';
      c.font = '8px "IBM Plex Mono", monospace';
      c.fillText(metrics[i][0], x, footerY + 16);
      c.fillStyle = '#e3f3fb';
      c.font = '600 15px "IBM Plex Sans", sans-serif';
      c.fillText(metrics[i][1], x, footerY + 32);
    }
  }

  function captureFullGifFrame() {
    if (!exportCanvas) return;
    if (!fullGifCanvas) {
      fullGifCanvas = document.createElement('canvas');
      fullGifCanvas.width = fullGifW;
      fullGifCanvas.height = fullGifH;
      fullGifCtx = fullGifCanvas.getContext('2d');
    }
    fullGifCtx.drawImage(exportCanvas, 0, 0, exportCanvas.width, exportCanvas.height, 0, 0, fullGifW, fullGifH);
    const data = fullGifCtx.getImageData(0, 0, fullGifW, fullGifH).data;
    const indices = new Uint8Array(fullGifW * fullGifH);
    for (let p = 0, q = 0; p < indices.length; p++, q += 4) {
      indices[p] = gifIndex(data[q], data[q + 1], data[q + 2]);
    }
    fullGifFrames.push(indices);
  }

  function startFullExport(format) {
    if (fullExport || gifEncoding) return;
    if (format === 'video' && (!window.MediaRecorder || !canvas.captureStream)) {
      setExportStatus('WebM export is not supported in this browser');
      return;
    }

    const target = exportTargetSteps();
    const maxFrames = format === 'video' ? 300 : 160;
    const tickMs = format === 'video' ? 1000 / 30 : 1000 / 10;
    const stepsPerFrame = Math.max(1, Math.ceil(target / maxFrames));
    const totalFrames = Math.ceil(target / stepsPerFrame);

    paused = true;
    const base = configFromUI();
    pendingConfig = Object.assign({}, base, { maxSteps: target, seed: ui.seed, trace: true });
    resetSim({ paused: true });
    updateCharts();

    fullExport = {
      format,
      target,
      stepsPerFrame,
      tickMs,
      frame: 0,
      totalFrames
    };
    drawExportFrame();

    if (format === 'video') {
      let stream;
      try {
        stream = exportCanvas.captureStream(30);
      } catch (e) {
        fullExport = null;
        setExportStatus(`export canvas capture failed: ${e.message}`);
        return;
      }
      const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      const mime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      try {
        fullVideoRecorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
      } catch (e) {
        fullExport = null;
        stream.getTracks().forEach((t) => t.stop());
        setExportStatus(`MediaRecorder failed: ${e.message}`);
        return;
      }
      fullVideoChunks = [];
      fullVideoRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size) fullVideoChunks.push(e.data);
      };
      fullVideoRecorder.onstop = () => {
        const blob = new Blob(fullVideoChunks, { type: mime || 'video/webm' });
        fullVideoChunks = [];
        stream.getTracks().forEach((t) => t.stop());
        setFullExportBusy(false);
        setRecIndicator(null);
        if (!blob.size) {
          setExportStatus('full-run video stopped — no frames');
          return;
        }
        downloadBlob(blob, `ecs-full-${sim ? sim.config.seed : 0}-${target}-${stamp()}.webm`);
        setExportStatus(`full-run WebM downloaded · ${(blob.size / 1e6).toFixed(1)} MB`);
      };
      fullVideoRecorder.start(1000);
    } else {
      fullGifFrames = [];
      fullGifCanvas = null;
      fullGifCtx = null;
      captureFullGifFrame();
    }

    setFullExportBusy(true);
    setRecIndicator(`FULL RUN ${format}`);
    setExportStatus(`exporting full run · 0/${target} steps · ${format}`);
    setTimeout(exportTick, tickMs);
  }

  function exportTick() {
    if (!fullExport) return;
    const ex = fullExport;

    let advanced = 0;
    while (
      advanced < ex.stepsPerFrame &&
      sim.stepIndex < ex.target &&
      !sim.stable &&
      !sim.limitReached
    ) {
      sim.step();
      advanced++;
    }

    visualTime += ex.tickMs / 1000;
    noiseDirty = true;
    updateNoiseImage();
    updateTrails();
    render(visualTime);
    updateUI(true);
    updateCharts();
    drawExportFrame();
    if (ex.format === 'gif') captureFullGifFrame();
    ex.frame++;

    const pct = Math.min(100, Math.round((sim.stepIndex / ex.target) * 100));
    setRecIndicator(`FULL RUN ${ex.format} ${pct}%`);
    setExportStatus(`exporting full run · ${sim.stepIndex}/${ex.target} steps · ${ex.format}`);

    const done =
      sim.stepIndex >= ex.target ||
      sim.stable ||
      sim.limitReached ||
      ex.frame >= ex.totalFrames;

    if (done) {
      finishFullExport();
      return;
    }
    setTimeout(exportTick, ex.tickMs);
  }

  async function finishFullExport() {
    if (!fullExport) return;
    const ex = fullExport;
    fullExport = null;

    if (ex.format === 'video') {
      setRecIndicator('finishing full-run video');
      setExportStatus('finishing full-run WebM…');
      try {
        fullVideoRecorder.stop();
      } catch (e) {
        setFullExportBusy(false);
        setRecIndicator(null);
        setExportStatus(`video stop failed: ${e.message}`);
      }
      return;
    }

    setRecIndicator('encoding full-run GIF');
    setExportStatus(`encoding full-run GIF · ${fullGifFrames.length} frames`);
    const frames = fullGifFrames;
    fullGifFrames = [];
    try {
      const blob = await encodeGif(frames, fullGifW, fullGifH, 10, (p) => {
        setExportStatus(`encoding full-run GIF · ${Math.round(p * 100)}% · ${frames.length} frames`);
      });
      downloadBlob(blob, `ecs-full-${sim ? sim.config.seed : 0}-${ex.target}-${stamp()}.gif`);
      setExportStatus(`full-run GIF downloaded · ${frames.length} frames · ${(blob.size / 1e6).toFixed(1)} MB`);
    } catch (e) {
      setExportStatus(`GIF encoding failed: ${e.message}`);
    }
    setFullExportBusy(false);
    setRecIndicator(null);
  }

  /* ------------------------------------------------------------------ */
  /* Main loop                                                          */
  /* ------------------------------------------------------------------ */

  function frame(now) {
    if (fullExport) {
      lastFrame = now;
      requestAnimationFrame(frame);
      return;
    }

    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;

    if (sim && !paused) visualTime += dt;

    if (sim && !paused && !sim.stable && !sim.limitReached) {
      accumulator += dt * ui.speed;
      let steps = 0;

      while (accumulator >= 1 && steps < 20) {
        const r = sim.step();
        accumulator -= 1;
        steps++;
        if (r.done) {
          paused = true;
          break;
        }
      }

      if (steps > 0) noiseDirty = true;
      if (steps === 20) accumulator = 0;
    }

    if (sim && now - lastUi >= 100) {
      updateUI(true);
      lastUi = now;
    }

    if (noiseDirty) updateNoiseImage();
    updateTrails();
    render(visualTime);

    if (recordingGif) maybeCaptureGif(now);
    if ((recordingVideo || recordingGif) && sim && (sim.stable || sim.limitReached)) {
      if (recordingVideo) stopVideo();
      if (recordingGif) stopGif();
    }

    requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                               */
  /* ------------------------------------------------------------------ */

  function init() {
    ui.seed = 1;
    visualTime = 0;
    bindUI();
    resizeScene();
    resetSim({ paused: false });
    updateCharts();
    lastFrame = performance.now();
    lastUi = performance.now();
    requestAnimationFrame(frame);
  }

  init();
})();
