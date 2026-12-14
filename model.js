/*
 * Cocktail Party — shared simulation core.
 *
 * UMD module: works as a browser classic script (window.CocktailModel) and as
 * a CommonJS module for the headless runner and tests.
 *
 * Two modes:
 *   - baseline: exact 1:1 port of Evolife/Apps/Cocktail/Cocktail.py
 *   - extended: baseline + interlocutor-seeking mobility, turn-taking and a
 *     noise-threshold stop
 *
 * There are no fixed partners. Each guest picks the loudest voice it hears
 * as its interlocutor and walks toward it, one cell per step, as long as the
 * next cell does not exceed its max hearing. Once the conversation is viable
 * (signal >= competing) it stops walking and stays grouped with its
 * interlocutor. If the sound at its own cell exceeds max hearing, it abandons
 * the interlocutor, stops talking and steps toward quiet. A guest without
 * an interlocutor is silent and starts talking again once it picks one.
 *
 * The extended model keeps the original voice rule `min(100, noise + SNR)`,
 * but computes an uncapped acoustic power field for movement, audibility,
 * grouping and measurement. The original noise cap is applied only when
 * reading the noise that drives a voice.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CocktailModel = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULTS = {
    mode: 'extended',
    L: 100,
    population: 44,
    influence: 100,
    snr: 20,
    seed: 1,

    mobility: true,
    turnTaking: true,

    groupRadius: 2,
    maxGroupSize: 4,
    earshotMargin: 2,
    moveMargin: 1,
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

    burnIn: 600,
    measureWindow: 200,
    maxSteps: 10000,
    historyLimit: 2000,
    audit: true,
    trace: true,
    traceLimit: 2000
  };

  const TAU = Math.PI * 2;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function toInt(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : fallback;
  }

  function toNumber(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleInPlace(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function torusDelta(a, b, L) {
    let d = Math.abs(a - b) % L;
    return Math.min(d, L - d);
  }

  function torusDistance(x1, y1, x2, y2, L) {
    return torusDelta(x1, x2, L) + torusDelta(y1, y2, L);
  }

  function attenuation(voice, influence, distance) {
    if (voice <= 0 || distance <= 0) return 0;
    return Math.trunc((voice * influence) / 100.0 / distance);
  }

  function meanOf(arr) {
    if (!arr.length) return 0;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  class Simulation {
    constructor(config = {}) {
      this.config = Object.assign({}, DEFAULTS);
      this.applyConfig(config);
      this.reset();
    }

    applyConfig(config = {}) {
      const c = this.config;
      const L = clamp(toInt(config.L, c.L), 20, 220);

      c.mode = config.mode === 'baseline' ? 'baseline' : (config.mode === 'extended' ? 'extended' : c.mode);
      c.L = L;
      c.population = clamp(toInt(config.population, c.population), 1, L * L);
      c.influence = clamp(toNumber(config.influence, c.influence), 0, 500);
      c.snr = clamp(toNumber(config.snr, c.snr), 1, 100);
      c.seed = (toInt(config.seed, c.seed) >>> 0);

      c.mobility = config.mobility === undefined ? c.mobility : !!config.mobility;
      c.turnTaking = config.turnTaking === undefined ? c.turnTaking : !!config.turnTaking;

      c.groupRadius = clamp(toInt(config.groupRadius, c.groupRadius), 1, 60);
      c.maxGroupSize = clamp(toInt(config.maxGroupSize, c.maxGroupSize), 2, 8);
      c.earshotMargin = clamp(toNumber(config.earshotMargin, c.earshotMargin), 0, 50);
      c.moveMargin = clamp(toNumber(config.moveMargin, c.moveMargin), 0, 50);
      c.maxHearing = clamp(toNumber(config.maxHearing, c.maxHearing), 0, 2000);


      c.turnLength = clamp(toInt(config.turnLength, c.turnLength), 1, 1000);
      c.turnDurationMode = config.turnDurationMode === 'random' ? 'random' : (config.turnDurationMode === 'fixed' ? 'fixed' : c.turnDurationMode);
      c.turnMin = clamp(toInt(config.turnMin, c.turnMin), 1, 1000);
      c.turnMax = clamp(toInt(config.turnMax, c.turnMax), 1, 1000);
      if (c.turnMin > c.turnMax) c.turnMax = c.turnMin;

      c.thresholdEnabled = config.thresholdEnabled === undefined ? c.thresholdEnabled : !!config.thresholdEnabled;
      c.threshold = clamp(toNumber(config.threshold, c.threshold), 0, 1000);
      c.thresholdShare = clamp(toNumber(config.thresholdShare, c.thresholdShare), 0, 1);
      c.thresholdHysteresis = clamp(toNumber(config.thresholdHysteresis, c.thresholdHysteresis), 0, 1000);
      c.thresholdSource = config.thresholdSource === 'local' ? 'local' : (config.thresholdSource === 'room' ? 'room' : c.thresholdSource);

      c.burnIn = clamp(toInt(config.burnIn, c.burnIn), 0, 100000);
      c.measureWindow = clamp(toInt(config.measureWindow, c.measureWindow), 1, 10000);
      c.maxSteps = clamp(toInt(config.maxSteps, c.maxSteps), 1, 100000);
      c.historyLimit = clamp(toInt(config.historyLimit, c.historyLimit), 100, 20000);
      c.audit = config.audit === undefined ? c.audit : !!config.audit;
      c.trace = config.trace === undefined ? c.trace : !!config.trace;
      c.traceLimit = clamp(toInt(config.traceLimit, c.traceLimit), 10, 20000);

      if (c.mode === 'baseline') {
        c.mobility = false;
        c.turnTaking = false;
        c.thresholdEnabled = false;
      }
    }

    reset(config = null) {
      if (config) this.applyConfig(config);

      const c = this.config;
      const L = c.L;
      const N = L * L;

      this.L = L;
      this.N = N;
      this.agents = [];
      this.agentAt = new Int32Array(N).fill(-1);
      this.voice = new Uint8Array(N);
      this.power = new Float64Array(N);
      this.powerAfterMove = new Float64Array(N);

      this.groups = [];
      this.groupOf = new Int32Array(c.population).fill(-1);
      this.speakers = [];
      this.speakerSet = new Set();

      this.stepIndex = 0;
      this.callsSinceLastChange = 0;
      this.stable = false;
      this.limitReached = false;
      this.thresholdHolders = 0;
      this.thresholdStoppedCount = 0;
      this.placementShortfall = 0;

      this.history = [];
      this.trace = [];
      this.events = {
        moves: 0,
        abandons: 0,
        turns: 0,
        thresholdStops: 0,
        thresholdResumes: 0,
        steps: 0
      };

      this.audit = {
        checks: 0,
        violations: 0,
        first: []
      };

      this.rng = mulberry32(c.seed || 1);

      this.buildAttenuationTable();

      if (c.mode === 'extended') {
        this.preplacePopulation();
        this.assignThresholds();
      }

      this.lastSummary = null;
      this.lastMetrics = null;
    }

    /* ------------------------------------------------------------------ */
    /* Geometry and acoustic tables                                       */
    /* ------------------------------------------------------------------ */

    buildAttenuationTable() {
      const L = this.L;
      const I = this.config.influence;
      const cap = Math.floor(L / 2) - 1;

      this.radiusByVoice = new Int32Array(101);
      this.contrib = new Float64Array(101 * (L + 1));

      for (let v = 0; v <= 100; v++) {
        let R = Math.floor((I * v) / 100);
        if (R > cap) R = cap;
        if (R < 0) R = 0;
        this.radiusByVoice[v] = R;

        const base = v * (L + 1);
        for (let d = 1; d <= L; d++) {
          this.contrib[base + d] = Math.trunc((v * I) / 100.0 / d);
        }
      }
    }

    idx(x, y) {
      return y * this.L + x;
    }

    attenuation(voice, distance) {
      if (voice <= 0 || distance <= 0) return 0;
      const v = clamp(Math.round(voice), 0, 100);
      if (distance > this.L) return Math.trunc((v * this.config.influence) / 100.0 / distance);
      return this.contrib[v * (this.L + 1) + distance];
    }

    // Manhattan distance on the torus (the room wraps around at its edges,
    // as in the original Evolife model).
    distance(x1, y1, x2, y2) {
      return torusDistance(x1, y1, x2, y2, this.L);
    }

    // The cell one step from (x, y), wrapping around the torus.
    neighbour(x, y, dx, dy) {
      const L = this.L;
      return { x: (x + dx + L) % L, y: (y + dy + L) % L };
    }

    /* ------------------------------------------------------------------ */
    /* Initial placement                                                  */
    /* ------------------------------------------------------------------ */

    findFreeCell() {
      const L = this.L;
      for (let outer = 0; outer < 10; outer++) {
        for (let inner = 0; inner < 10; inner++) {
          const x = Math.floor(this.rng() * L);
          const y = Math.floor(this.rng() * L);
          if (this.voice[this.idx(x, y)] === 0) return { x, y };
        }
      }
      return null;
    }

    createAgent(x, y, voice = this.config.snr) {
      const id = this.agents.length;
      const a = {
        id,
        x,
        y,
        voice: clamp(Math.round(voice), 0, 100),
        interlocutor: -1,
        tooLoud: 0,
        hasThreshold: 0,
        thresholdStopped: 0,
        lastSpokeStep: -1,
        turnStartedStep: -1,
        turnDuration: 1,
        wasSpeaker: false,
        speakCount: 0,
        moveCount: 0
      };
      this.agents.push(a);
      this.agentAt[this.idx(x, y)] = id;
      this.voice[this.idx(x, y)] = a.voice;
      return a;
    }

    preplacePopulation() {
      const target = this.config.population;
      let placed = 0;
      while (placed < target) {
        const pos = this.findFreeCell();
        if (!pos) break;
        this.createAgent(pos.x, pos.y, this.config.snr);
        placed++;
      }
      this.placementShortfall = Math.max(0, target - placed);
    }

    // Threshold heterogeneity: exactly round(P * share) guests receive the
    // same personal stop threshold; the others never stop for this reason.
    // Assignment happens after placement, so changing the threshold share
    // does not move initial positions for a fixed seed.
    assignThresholds() {
      const agents = this.agents;
      for (let i = 0; i < agents.length; i++) {
        agents[i].hasThreshold = 0;
        agents[i].thresholdStopped = 0;
      }
      this.thresholdHolders = 0;
      this.thresholdStoppedCount = 0;

      if (this.config.mode !== 'extended' || !this.config.thresholdEnabled) return;

      const n = Math.round(agents.length * this.config.thresholdShare);
      if (n <= 0) return;

      const ids = agents.map((a) => a.id);
      shuffleInPlace(ids, this.rng);
      for (let i = 0; i < n; i++) {
        agents[ids[i]].hasThreshold = 1;
      }
      this.thresholdHolders = n;
    }

    /* ------------------------------------------------------------------ */
    /* Power field                                                        */
    /* ------------------------------------------------------------------ */

    computePowerInto(target) {
      const L = this.L;
      const contrib = this.contrib;
      const radius = this.radiusByVoice;
      const agents = this.agents;

      target.fill(0);

      for (let ai = 0; ai < agents.length; ai++) {
        const agent = agents[ai];
        const v = agent.voice;
        if (v <= 0) continue;

        const R = radius[v];
        if (R <= 0) continue;

        const base = v * (L + 1);
        const ax = agent.x;
        const ay = agent.y;

        for (let dx = -R; dx <= R; dx++) {
          for (let dy = -R; dy <= R; dy++) {
            if (dx === 0 && dy === 0) continue;
            if (Math.abs(dx) + Math.abs(dy) === 2 * R) continue;

            const dist = Math.abs(dx) + Math.abs(dy);
            const add = contrib[base + dist];
            if (add <= 0) continue;

            const tx = (ax + dx + L) % L;
            const ty = (ay + dy + L) % L;
            target[ty * L + tx] += add;
          }
        }
      }
    }

    maskingAt(x, y, excludeA = -1, excludeB = -1, field = this.power) {
      let p = field[this.idx(x, y)];
      const exclusions = [excludeA, excludeB];

      for (let k = 0; k < exclusions.length; k++) {
        const id = exclusions[k];
        if (id < 0 || id >= this.agents.length) continue;
        const a = this.agents[id];
        if (a.voice <= 0) continue;
        const d = this.distance(a.x, a.y, x, y);
        p -= this.attenuation(a.voice, d);
      }

      return Math.max(0, p);
    }

    isSilent(a) {
      return !!a.thresholdStopped;
    }

    // A guest talks only while it has an interlocutor (and is not
    // threshold-stopped). A guest with no interlocutor (it heard nobody, or it
    // abandoned its interlocutor and is walking toward quiet) stays silent.
    canSpeak(a) {
      return !a.thresholdStopped && a.interlocutor >= 0;
    }

    // What `self` hears from `other` at self's cell (Evolife heardLevel).
    heardLevel(self, other) {
      const d = this.distance(self.x, self.y, other.x, other.y);
      return this.attenuation(other.voice, d);
    }

    // Total sound `a` would hear standing at (x, y): every voice except its
    // own. At a's current cell this is just the power field there.
    heardAt(a, x, y, field = this.power) {
      return this.maskingAt(x, y, a.id, -1, field);
    }

    // The interlocutor's signal versus everything else heard at a's cell.
    //   signal    = heardLevel(a, interlocutor)
    //   competing = heard at a's cell - signal
    //   viable    = signal >= competing
    interlocutorSignal(a, field = this.power) {
      if (a.interlocutor < 0) return { signal: 0, competing: 0, viable: false };
      const b = this.agents[a.interlocutor];
      const signal = this.heardLevel(a, b);
      const competing = Math.max(0, field[this.idx(a.x, a.y)] - signal);
      const viable = !this.isSilent(b) && signal > 0 && signal >= competing;
      return { signal, competing, viable };
    }

    // The loudest voice heard at a's cell; ties go to the nearer guest, then
    // the lower id. Returns -1 if nobody is audible.
    loudestHeard(a) {
      let best = -1;
      let bestSignal = 0;
      let bestDistance = Infinity;
      for (let i = 0; i < this.agents.length; i++) {
        const b = this.agents[i];
        if (b.id === a.id || this.isSilent(b) || b.voice <= 0) continue;
        const d = this.distance(a.x, a.y, b.x, b.y);
        const s = this.attenuation(b.voice, d);
        if (s <= 0) continue;
        if (s > bestSignal || (s === bestSignal && d < bestDistance)) {
          best = b.id;
          bestSignal = s;
          bestDistance = d;
        }
      }
      return best;
    }

    /* ------------------------------------------------------------------ */
    /* Interlocutor selection                                             */
    /* ------------------------------------------------------------------ */

    // Each guest checks the sound at its own cell. Above max hearing it
    // abandons its interlocutor (and will walk toward quiet). Otherwise it
    // keeps its interlocutor, or picks the loudest voice it hears if it has
    // none. An interlocutor who has left the conversation (threshold-stopped,
    // or had no interlocutor of its own at the start of this step, so it is
    // silent and walking away) is dropped and replaced by the loudest voice.
    updateInterlocutors(field = this.power) {
      const maxHearing = this.config.maxHearing;
      const hadInterlocutor = this.agents.map((b) => b.interlocutor >= 0);

      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];

        if (a.interlocutor >= 0) {
          const b = this.agents[a.interlocutor];
          if (this.isSilent(b) || !hadInterlocutor[b.id]) a.interlocutor = -1;
        }

        if (this.heardAt(a, a.x, a.y, field) > maxHearing) {
          a.tooLoud = 1;
          if (a.interlocutor >= 0) {
            a.interlocutor = -1;
            this.events.abandons++;
          }
          continue;
        }

        a.tooLoud = 0;
        if (a.interlocutor < 0) a.interlocutor = this.loudestHeard(a);
      }
    }

    /* ------------------------------------------------------------------ */
    /* Movement                                                           */
    /* ------------------------------------------------------------------ */

    // One cell per step (4-neighbourhood, torus), guests in random order.
    //   - Too loud here (> maxHearing): step to the quietest free neighbour,
    //     if it is at least moveMargin quieter than here.
    //   - In a viable conversation (signal >= competing): stay put.
    //   - Otherwise, with an interlocutor more than one cell away: step to a
    //     free neighbour that gets closer to it, but only if the sound heard
    //     there stays <= maxHearing. Among those, prefer the quieter cell.
    //   - Otherwise stay.
    moveAgents() {
      const L = this.L;
      const field = this.power;
      const maxHearing = this.config.maxHearing;
      const order = this.agents.map((a) => a.id);
      shuffleInPlace(order, this.rng);

      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1]
      ];

      for (let oi = 0; oi < order.length; oi++) {
        const a = this.agents[order[oi]];
        const here = this.heardAt(a, a.x, a.y, field);
        let best = null;

        if (here > maxHearing) {
          let bestHeard = here - this.config.moveMargin;
          for (let di = 0; di < dirs.length; di++) {
            const cell = this.neighbour(a.x, a.y, dirs[di][0], dirs[di][1]);
            if (!cell) continue;
            const nx = cell.x;
            const ny = cell.y;
            if (this.agentAt[this.idx(nx, ny)] !== -1) continue;
            const h = this.heardAt(a, nx, ny, field);
            if (h < bestHeard) {
              best = { x: nx, y: ny };
              bestHeard = h;
            }
          }
        } else if (a.interlocutor >= 0 && !this.interlocutorSignal(a, field).viable) {
          const b = this.agents[a.interlocutor];
          const dNow = this.distance(a.x, a.y, b.x, b.y);
          if (dNow > 1) {
            let bestDistance = dNow;
            let bestHeard = Infinity;
            for (let di = 0; di < dirs.length; di++) {
              const cell = this.neighbour(a.x, a.y, dirs[di][0], dirs[di][1]);
              if (!cell) continue;
              const nx = cell.x;
              const ny = cell.y;
              if (this.agentAt[this.idx(nx, ny)] !== -1) continue;
              const pd = this.distance(nx, ny, b.x, b.y);
              if (pd >= dNow) continue;
              const h = this.heardAt(a, nx, ny, field);
              if (h > maxHearing) continue;
              if (pd < bestDistance || (pd === bestDistance && h < bestHeard)) {
                best = { x: nx, y: ny };
                bestDistance = pd;
                bestHeard = h;
              }
            }
          }
        }

        if (!best) continue;

        const oldIdx = this.idx(a.x, a.y);
        const newIdx = this.idx(best.x, best.y);
        this.agentAt[oldIdx] = -1;
        this.voice[oldIdx] = 0;
        a.x = best.x;
        a.y = best.y;
        this.agentAt[newIdx] = a.id;
        this.voice[newIdx] = a.voice;
        a.moveCount++;
        this.events.moves++;
      }
    }

    updateThresholdStop(field) {
      const c = this.config;

      if (!c.thresholdEnabled) {
        if (this.thresholdStoppedCount > 0) {
          for (let i = 0; i < this.agents.length; i++) {
            const a = this.agents[i];
            if (a.thresholdStopped) {
              a.thresholdStopped = 0;
              a.voice = 0;
              this.voice[this.idx(a.x, a.y)] = 0;
            }
          }
          this.thresholdStoppedCount = 0;
        }
        return;
      }

      let roomMean = 0;
      if (c.thresholdSource === 'room') {
        let sum = 0;
        for (let i = 0; i < this.N; i++) sum += field[i];
        roomMean = sum / this.N;
      }

      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (!a.hasThreshold) continue;

        const value = c.thresholdSource === 'room'
          ? roomMean
          : field[this.idx(a.x, a.y)];

        if (!a.thresholdStopped) {
          if (value >= c.threshold) {
            a.thresholdStopped = 1;
            a.voice = 0;
            this.voice[this.idx(a.x, a.y)] = 0;
            this.thresholdStoppedCount++;
            this.events.thresholdStops++;
          }
        } else if (value < c.threshold - c.thresholdHysteresis) {
          // Resume only once the input drops clearly below the threshold, so
          // guests do not flicker on and off around the boundary.
          a.thresholdStopped = 0;
          a.voice = 0;
          this.voice[this.idx(a.x, a.y)] = 0;
          this.thresholdStoppedCount = Math.max(0, this.thresholdStoppedCount - 1);
          this.events.thresholdResumes++;
        }
      }
    }

    /* ------------------------------------------------------------------ */
    /* Groups and turn-taking                                             */
    /* ------------------------------------------------------------------ */

    buildGroups(field = this.power) {
      this.groups = [];
      this.groupOf.fill(-1);

      const active = this.agents.filter((a) => this.canSpeak(a));
      if (!active.length) return;

      const unitOf = new Int32Array(this.agents.length).fill(-1);
      const units = [];
      const R = this.config.groupRadius;
      const maxSize = this.config.maxGroupSize;

      // A guest and its interlocutor seed a unit together when the
      // interlocutor is active, still unassigned, and either within the group
      // radius or in a viable conversation with the guest (signal >=
      // competing). A viable pair is kept together even if it stands a little
      // further apart than the group radius.
      for (let i = 0; i < active.length; i++) {
        const a = active[i];
        if (unitOf[a.id] >= 0) continue;

        const b = a.interlocutor >= 0 ? this.agents[a.interlocutor] : null;
        if (b && this.canSpeak(b) && unitOf[b.id] < 0 &&
            (this.distance(a.x, a.y, b.x, b.y) <= R || this.interlocutorSignal(a, field).viable)) {
          const u = { id: units.length, agents: [a.id, b.id] };
          units.push(u);
          unitOf[a.id] = u.id;
          unitOf[b.id] = u.id;
        } else {
          const u = { id: units.length, agents: [a.id] };
          units.push(u);
          unitOf[a.id] = u.id;
        }
      }

      const assigned = new Uint8Array(units.length);

      for (let ui = 0; ui < units.length; ui++) {
        if (assigned[ui]) continue;

        assigned[ui] = 1;
        const groupAgents = units[ui].agents.slice();

        while (groupAgents.length < maxSize) {
          let bestUnit = -1;
          let bestDistance = Infinity;

          for (let uj = 0; uj < units.length; uj++) {
            if (assigned[uj]) continue;
            if (groupAgents.length + units[uj].agents.length > maxSize) continue;

            let ok = true;
            let minD = Infinity;

            for (let gi = 0; gi < groupAgents.length && ok; gi++) {
              const ga = this.agents[groupAgents[gi]];
              for (let ci = 0; ci < units[uj].agents.length; ci++) {
                const ca = this.agents[units[uj].agents[ci]];
                const d = this.distance(ga.x, ga.y, ca.x, ca.y);
                if (d > R) {
                  ok = false;
                  break;
                }
                if (d < minD) minD = d;
              }
            }

            if (ok && minD < bestDistance) {
              bestDistance = minD;
              bestUnit = uj;
            }
          }

          if (bestUnit < 0) break;
          assigned[bestUnit] = 1;
          groupAgents.push(...units[bestUnit].agents);
        }

        const group = {
          id: this.groups.length,
          agents: groupAgents,
          size: groupAgents.length
        };
        this.groups.push(group);
        for (let gi = 0; gi < groupAgents.length; gi++) {
          this.groupOf[groupAgents[gi]] = group.id;
        }
      }
    }

    selectSpeakers() {
      const wasSpeaker = new Uint8Array(this.agents.length);
      for (let i = 0; i < this.agents.length; i++) {
        wasSpeaker[i] = this.agents[i].wasSpeaker ? 1 : 0;
        this.agents[i].wasSpeaker = false;
      }

      this.speakers = [];
      this.speakerSet = new Set();

      if (this.config.turnTaking) {
        const c = this.config;

        for (let gi = 0; gi < this.groups.length; gi++) {
          const group = this.groups[gi];
          let speaker = null;

          for (let k = 0; k < group.agents.length; k++) {
            const id = group.agents[k];
            const a = this.agents[id];
            const hold = Math.max(1, a.turnDuration || 1);
            if (wasSpeaker[id] && this.stepIndex - a.turnStartedStep < hold) {
              speaker = a;
              break;
            }
          }

          if (!speaker) {
            let best = null;
            for (let k = 0; k < group.agents.length; k++) {
              const a = this.agents[group.agents[k]];
              if (!best ||
                  a.lastSpokeStep < best.lastSpokeStep ||
                  (a.lastSpokeStep === best.lastSpokeStep && a.id < best.id)) {
                best = a;
              }
            }
            speaker = best;
            speaker.lastSpokeStep = this.stepIndex;
            speaker.turnStartedStep = this.stepIndex;
            speaker.turnDuration = c.turnDurationMode === 'random'
              ? c.turnMin + Math.floor(this.rng() * (c.turnMax - c.turnMin + 1))
              : c.turnLength;
          }

          speaker.wasSpeaker = true;
          speaker.speakCount++;
          this.speakers.push(speaker.id);
          this.speakerSet.add(speaker.id);
          this.events.turns++;
        }
      } else {
        for (let i = 0; i < this.agents.length; i++) {
          const a = this.agents[i];
          if (!this.canSpeak(a)) continue;
          a.wasSpeaker = true;
          a.lastSpokeStep = this.stepIndex;
          a.turnStartedStep = this.stepIndex;
          a.speakCount++;
          this.speakers.push(a.id);
          this.speakerSet.add(a.id);
          this.events.turns++;
        }
      }
    }

    updateVoices(field) {
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        let v = 0;

        if (this.canSpeak(a) && (!this.config.turnTaking || this.speakerSet.has(a.id))) {
          const noise = Math.min(100, field[this.idx(a.x, a.y)]);
          v = Math.min(100, noise + this.config.snr);
        }

        if (v !== a.voice) {
          a.voice = v;
          this.voice[this.idx(a.x, a.y)] = v;
        }
      }
    }

    /* ------------------------------------------------------------------ */
    /* Step                                                               */
    /* ------------------------------------------------------------------ */

    baselineStep() {
      const c = this.config;
      this.stepIndex++;
      this.events.steps++;

      if (this.agents.length < c.population) {
        const pos = this.findFreeCell();
        if (pos) this.createAgent(pos.x, pos.y, c.snr);
      }

      const avgBefore = meanOf(this.agents.map((a) => a.voice));
      let basePowerSum = 0;
      let baseCappedSum = 0;
      for (let i = 0; i < this.N; i++) {
        const p = this.power[i];
        basePowerSum += p;
        baseCappedSum += Math.min(100, p);
      }
      this.history.push({
        step: this.stepIndex,
        meanVoice: avgBefore,
        meanVoiceActive: avgBefore,
        meanPower: basePowerSum / this.N,
        meanCappedNoise: baseCappedSum / this.N,
        speakers: this.agents.length,
        meanGroupSize: 0,
        conversing: 0,
        groupAudibility: 0,
        groups: 0
      });
      if (this.history.length > c.historyLimit) this.history.shift();

      this.callsSinceLastChange++;
      let changed = false;

      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        const noise = Math.min(100, this.power[this.idx(a.x, a.y)]);
        const next = Math.min(100, noise + c.snr);
        if (next !== a.voice) {
          a.voice = next;
          this.voice[this.idx(a.x, a.y)] = next;
          changed = true;
        }
      }

      if (changed) this.callsSinceLastChange = 0;

      if (this.callsSinceLastChange > 40) {
        this.stable = true;
        return this.finishStep();
      }

      this.computePowerInto(this.power);

      if (this.stepIndex >= c.maxSteps) this.limitReached = true;
      return this.finishStep();
    }

    extendedStep() {
      const c = this.config;
      this.stepIndex++;
      this.events.steps++;

      this.updateInterlocutors(this.power);
      if (c.mobility) this.moveAgents();

      let decisionField = this.power;
      if (c.mobility) {
        this.computePowerInto(this.powerAfterMove);
        decisionField = this.powerAfterMove;
      }

      this.updateThresholdStop(decisionField);
      this.buildGroups(decisionField);
      this.selectSpeakers();
      this.updateVoices(decisionField);
      this.computePowerInto(this.power);

      this.recordSummary();

      if (c.audit) this.checkInvariants();
      if (this.stepIndex >= c.maxSteps) this.limitReached = true;

      return this.finishStep();
    }

    finishStep() {
      this.lastSummary = this.history.length ? this.history[this.history.length - 1] : null;
      return {
        step: this.stepIndex,
        done: this.stable || this.limitReached,
        stable: this.stable,
        limitReached: this.limitReached
      };
    }

    step() {
      if (this.stable || this.limitReached) {
        return { step: this.stepIndex, done: true, stable: this.stable, limitReached: this.limitReached };
      }
      return this.config.mode === 'baseline' ? this.baselineStep() : this.extendedStep();
    }

    run(steps = null) {
      const n = steps === null ? this.config.maxSteps : Math.max(0, Math.round(steps));
      for (let i = 0; i < n; i++) {
        const r = this.step();
        if (r.done) break;
      }
      return this.getMetrics();
    }

    recordSummary() {
      const c = this.config;
      const agents = this.agents;
      const n = agents.length;
      let voiceSum = 0;
      let activeVoiceSum = 0;
      let activeCount = 0;

      for (let i = 0; i < n; i++) {
        const a = agents[i];
        voiceSum += a.voice;
        if (this.canSpeak(a)) {
          activeVoiceSum += a.voice;
          activeCount++;
        }
      }

      let powerSum = 0;
      let cappedSum = 0;
      for (let i = 0; i < this.N; i++) {
        const p = this.power[i];
        powerSum += p;
        cappedSum += Math.min(100, p);
      }

      let groupSum = 0;
      for (let i = 0; i < this.groups.length; i++) groupSum += this.groups[i].size;

      const conv = this.computeConversing(this.power);
      const groupAud = this.computeGroupAudibility(this.power);

      this.history.push({
        step: this.stepIndex,
        meanVoice: n ? voiceSum / n : 0,
        meanVoiceActive: activeCount ? activeVoiceSum / activeCount : 0,
        meanPower: powerSum / this.N,
        meanCappedNoise: cappedSum / this.N,
        speakers: this.speakers.length,
        meanGroupSize: this.groups.length ? groupSum / this.groups.length : 0,
        conversing: conv.fraction,
        groupAudibility: groupAud.fraction,
        thresholdStopped: n ? this.thresholdStoppedCount / n : 0,
        tooLoud: n ? agents.filter((a) => a.tooLoud).length / n : 0,
        groups: this.groups.length
      });

      if (this.history.length > c.historyLimit) this.history.shift();
      this.recordTrace();
    }

    recordTrace() {
      const c = this.config;
      if (!c.trace) return;

      const agents = new Array(this.agents.length);
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        agents[i] = {
          id: a.id,
          x: a.x,
          y: a.y,
          voice: a.voice,
          power: this.power[this.idx(a.x, a.y)],
          interlocutor: a.interlocutor,
          tooLoud: a.tooLoud,
          thresholdStopped: a.thresholdStopped,
          hasThreshold: a.hasThreshold,
          group: this.groupOf[a.id],
          speaker: this.speakerSet.has(a.id),
          lastSpokeStep: a.lastSpokeStep,
          turnStartedStep: a.turnStartedStep,
          turnDuration: a.turnDuration,
          speakCount: a.speakCount,
          moveCount: a.moveCount
        };
      }

      const groups = this.groups.map((g) => ({
        id: g.id,
        size: g.size,
        agents: g.agents.slice(),
        speaker: this.speakers.find((id) => g.agents.indexOf(id) >= 0)
      }));

      this.trace.push({
        step: this.stepIndex,
        agents,
        groups,
        speakers: this.speakers.slice(),
        thresholdStopped: this.thresholdStoppedCount,
        events: {
          moves: this.events.moves,
          abandons: this.events.abandons,
          turns: this.events.turns,
          thresholdStops: this.events.thresholdStops,
          thresholdResumes: this.events.thresholdResumes
        }
      });

      if (this.trace.length > c.traceLimit) this.trace.shift();
    }

    getRunLog() {
      return {
        format: 'ecs-cocktail-run',
        formatVersion: 1,
        createdAt: new Date().toISOString(),
        seed: this.config.seed,
        config: Object.assign({}, this.config),
        steps: this.stepIndex,
        history: this.history.slice(),
        trace: this.config.trace ? this.trace.slice() : [],
        traceEnabled: !!this.config.trace,
        traceLimit: this.config.traceLimit,
        events: Object.assign({}, this.events),
        metrics: this.getMetrics(),
        audit: {
          checks: this.audit.checks,
          violations: this.audit.violations,
          first: this.audit.first.slice()
        }
      };
    }

    // A guest is conversing when it is active, has an interlocutor, and that
    // interlocutor's signal at its cell is at least the competing sound.
    computeConversing(field = this.power) {
      const n = this.agents.length;
      let active = 0;
      let withInterlocutor = 0;
      let conversing = 0;

      for (let i = 0; i < n; i++) {
        const a = this.agents[i];
        if (this.isSilent(a)) continue;
        active++;
        if (a.interlocutor < 0) continue;
        withInterlocutor++;
        if (this.interlocutorSignal(a, field).viable) conversing++;
      }

      return {
        active,
        withInterlocutor,
        conversing,
        fraction: n ? conversing / n : 0,
        activeFraction: active ? conversing / active : 0
      };
    }

    // Fraction of group members who can hear the current speaker. This is a
    // validation metric: a spatial group is not a conversation group if its
    // members cannot hear the person holding the floor.
    computeGroupAudibility(field = this.power) {
      if (!this.config.turnTaking || !this.speakers.length || !this.groups.length) {
        return { audible: 0, listeners: 0, fraction: 0 };
      }

      let audible = 0;
      let listeners = 0;
      const margin = this.config.earshotMargin;

      for (let gi = 0; gi < this.groups.length; gi++) {
        const group = this.groups[gi];
        let speaker = null;
        for (let k = 0; k < group.agents.length; k++) {
          if (this.speakerSet.has(group.agents[k])) {
            speaker = this.agents[group.agents[k]];
            break;
          }
        }
        if (!speaker || speaker.voice <= 0) continue;

        for (let k = 0; k < group.agents.length; k++) {
          const listener = this.agents[group.agents[k]];
          if (listener.id === speaker.id) continue;
          listeners++;
          const d = this.distance(speaker.x, speaker.y, listener.x, listener.y);
          const signal = this.attenuation(speaker.voice, d);
          const mask = this.maskingAt(listener.x, listener.y, speaker.id, listener.id, field);
          if (signal > mask + margin) audible++;
        }
      }

      return {
        audible,
        listeners,
        fraction: listeners ? audible / listeners : 0
      };
    }

    /* ------------------------------------------------------------------ */
    /* Invariants / audit                                                 */
    /* ------------------------------------------------------------------ */

    checkInvariants() {
      const c = this.config;
      const L = this.L;
      const violations = [];

      const push = (msg) => {
        if (violations.length < 5) violations.push(msg);
      };

      const seen = new Uint8Array(this.N);
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (!Number.isInteger(a.x) || !Number.isInteger(a.y) ||
            a.x < 0 || a.y < 0 || a.x >= L || a.y >= L) {
          push(`agent ${i} out of bounds`);
          continue;
        }
        const idx = this.idx(a.x, a.y);
        if (seen[idx]) push(`two agents at cell ${a.x},${a.y}`);
        seen[idx] = 1;
        if (this.agentAt[idx] !== i) push(`agentAt mismatch for agent ${i}`);
        if (this.voice[idx] !== a.voice) push(`voice grid mismatch for agent ${i}`);
        if (a.thresholdStopped && a.voice !== 0) push(`threshold-stopped agent ${i} still has voice`);
        if (a.thresholdStopped && !a.hasThreshold) push(`threshold-stopped agent ${i} has no threshold`);
        if (a.interlocutor === i) push(`agent ${i} is its own interlocutor`);
        if (c.mode === 'extended' && a.interlocutor < 0 && a.voice !== 0) push(`agent ${i} has no interlocutor but is talking`);
        if (a.interlocutor >= this.agents.length) push(`agent ${i} has an invalid interlocutor`);
        if (a.tooLoud && a.interlocutor >= 0) push(`agent ${i} is over max hearing but kept its interlocutor`);
      }

      if (this.agents.length && c.mode === 'extended') {
        for (let i = 0; i < this.agents.length; i++) {
          const a = this.agents[i];
          if (this.canSpeak(a) && this.groupOf[i] < 0) push(`active agent ${i} has no group`);
          if (!this.canSpeak(a) && this.groupOf[i] >= 0) push(`silent agent ${i} is in a group`);
        }
      }

      for (let gi = 0; gi < this.groups.length; gi++) {
        const g = this.groups[gi];
        if (g.size > c.maxGroupSize) push(`group ${gi} exceeds max size`);
        if (g.size <= 0) push(`group ${gi} is empty`);

        for (let i = 0; i < g.agents.length; i++) {
          const a = this.agents[g.agents[i]];
          if (!this.canSpeak(a)) push(`silent agent ${a.id} in group ${gi}`);
          if (this.groupOf[a.id] !== gi) push(`groupOf mismatch for agent ${a.id}`);
        }

        for (let i = 0; i < g.agents.length; i++) {
          for (let j = i + 1; j < g.agents.length; j++) {
            const ai = g.agents[i];
            const aj = g.agents[j];
            // A guest and its interlocutor may be grouped beyond R_group when
            // their conversation is viable.
            if (this.agents[ai].interlocutor === aj || this.agents[aj].interlocutor === ai) continue;
            const d = this.distance(this.agents[ai].x, this.agents[ai].y, this.agents[aj].x, this.agents[aj].y);
            if (d > c.groupRadius) push(`group ${gi} contains agents farther than R_group`);
          }
        }
      }

      if (c.mode === 'extended') {
        if (c.turnTaking) {
          if (this.speakers.length !== this.groups.length) push('speaker count != group count');
          for (let gi = 0; gi < this.groups.length; gi++) {
            let count = 0;
            for (let k = 0; k < this.groups[gi].agents.length; k++) {
              if (this.speakerSet.has(this.groups[gi].agents[k])) count++;
            }
            if (count !== 1) push(`group ${gi} does not have exactly one speaker`);
          }
        } else {
          let active = 0;
          for (let i = 0; i < this.agents.length; i++) {
            if (this.canSpeak(this.agents[i])) active++;
          }
          if (this.speakers.length !== active) push('speaker count != active count');
        }

        for (let i = 0; i < this.agents.length; i++) {
          const a = this.agents[i];
          if (!this.speakerSet.has(a.id) && a.voice !== 0) {
            push(`silent agent ${i} has voice`);
          }
        }
      }

      this.audit.checks++;
      if (violations.length) {
        this.audit.violations += violations.length;
        for (let i = 0; i < violations.length && this.audit.first.length < 8; i++) {
          this.audit.first.push(`step ${this.stepIndex}: ${violations[i]}`);
        }
      }
    }

    /* ------------------------------------------------------------------ */
    /* Metrics                                                            */
    /* ------------------------------------------------------------------ */

    getMetrics() {
      const c = this.config;
      const N = this.N;
      const agents = this.agents;

      let voiceSum = 0;
      let activeVoiceSum = 0;
      let activeCount = 0;
      let peakVoice = 0;
      let atMax = 0;
      let speakCountSum = 0;

      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        voiceSum += a.voice;
        if (this.canSpeak(a)) {
          activeVoiceSum += a.voice;
          activeCount++;
        }
        if (a.voice > peakVoice) peakVoice = a.voice;
        if (a.voice >= 100) atMax++;
        speakCountSum += a.speakCount;
      }

      let powerSum = 0;
      let powerSqSum = 0;
      let maxPower = 0;
      let cappedSum = 0;
      let atCap = 0;
      const cappedHist = new Uint32Array(101);

      for (let i = 0; i < N; i++) {
        const p = this.power[i];
        powerSum += p;
        powerSqSum += p * p;
        if (p > maxPower) maxPower = p;
        const capped = Math.min(100, p);
        cappedSum += capped;
        if (p >= 100) atCap++;
        cappedHist[Math.round(capped)]++;
      }

      const meanPower = powerSum / N;
      const meanCappedNoise = cappedSum / N;
      const variance = Math.max(0, powerSqSum / N - meanPower * meanPower);
      const noiseCV = meanPower > 0 ? Math.sqrt(variance) / meanPower : 0;

      let p95CappedNoise = 0;
      const target = Math.round(N * 0.95);
      let cumulative = 0;
      for (let i = 0; i <= 100; i++) {
        cumulative += cappedHist[i];
        if (cumulative >= target) {
          p95CappedNoise = i;
          break;
        }
      }

      let groupSum = 0;
      const groupSizeCounts = new Uint32Array(c.maxGroupSize + 1);
      for (let i = 0; i < this.groups.length; i++) {
        groupSum += this.groups[i].size;
        groupSizeCounts[this.groups[i].size]++;
      }

      let interlocutorDistanceSum = 0;
      let interlocutorSameGroup = 0;
      let tooLoud = 0;

      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        if (a.tooLoud) tooLoud++;
        if (a.interlocutor < 0) continue;
        const b = agents[a.interlocutor];
        interlocutorDistanceSum += this.distance(a.x, a.y, b.x, b.y);
        if (this.groupOf[a.id] >= 0 && this.groupOf[a.id] === this.groupOf[b.id]) {
          interlocutorSameGroup++;
        }
      }

      const conv = this.computeConversing(this.power);
      const withInterlocutor = agents.filter((a) => a.interlocutor >= 0).length;
      const groupAud = this.computeGroupAudibility(this.power);

      return {
        step: this.stepIndex,
        mode: c.mode,
        placed: agents.length,
        targetPopulation: c.population,
        placementShortfall: this.placementShortfall || 0,
        active: activeCount,
        turnTaking: c.turnTaking,
        turnLength: c.turnLength,
        turnDurationMode: c.turnDurationMode,
        turnMin: c.turnMin,
        turnMax: c.turnMax,
        thresholdEnabled: c.thresholdEnabled,
        threshold: c.threshold,
        thresholdShare: c.thresholdShare,
        thresholdHysteresis: c.thresholdHysteresis,
        thresholdSource: c.thresholdSource,
        thresholdHolders: this.thresholdHolders,
        thresholdStopped: this.thresholdStoppedCount,
        thresholdStoppedFraction: agents.length ? this.thresholdStoppedCount / agents.length : 0,
        meanVoice: agents.length ? voiceSum / agents.length : 0,
        meanVoiceActive: activeCount ? activeVoiceSum / activeCount : 0,
        peakVoice,
        atMaxFraction: agents.length ? atMax / agents.length : 0,
        meanPower,
        p95CappedNoise,
        meanCappedNoise,
        maxPower,
        fracNoiseAtCap: atCap / N,
        noiseCV,
        speakers: c.mode === 'baseline' ? agents.length : this.speakers.length,
        groups: this.groups.length,
        meanGroupSize: this.groups.length ? groupSum / this.groups.length : 0,
        groupSizeCounts: Array.from(groupSizeCounts),
        maxHearing: c.maxHearing,
        withInterlocutor,
        activeWithInterlocutor: conv.withInterlocutor,
        conversing: conv.conversing,
        conversingFraction: conv.fraction,
        conversingActiveFraction: conv.activeFraction,
        meanInterlocutorDistance: withInterlocutor ? interlocutorDistanceSum / withInterlocutor : 0,
        interlocutorSameGroup,
        tooLoud,
        tooLoudFraction: agents.length ? tooLoud / agents.length : 0,
        abandons: this.events.abandons,
        groupAudibility: groupAud.fraction,
        groupAudibleListeners: groupAud.listeners,
        meanDutyCycle: c.mode === 'baseline'
          ? (agents.length ? 1 : 0)
          : (agents.length && this.stepIndex > 0 ? speakCountSum / agents.length / this.stepIndex : 0),
        stable: this.stable,
        limitReached: this.limitReached,
        audit: {
          checks: this.audit.checks,
          violations: this.audit.violations,
          first: this.audit.first.slice()
        },
        thresholdStops: this.events.thresholdStops,
        thresholdResumes: this.events.thresholdResumes,
        events: Object.assign({}, this.events),
        config: Object.assign({}, c)
      };
    }

    getSummary() {
      return this.lastSummary || (this.history.length ? this.history[this.history.length - 1] : null);
    }

    getHistory() {
      return this.history;
    }

    /* ------------------------------------------------------------------ */
    /* Test/debug helper                                                  */
    /* ------------------------------------------------------------------ */

    debugSetAgent(id, patch = {}) {
      const a = this.agents[id];
      if (!a) return;

      const oldIdx = this.idx(a.x, a.y);

      if (patch.x !== undefined) a.x = patch.x;
      if (patch.y !== undefined) a.y = patch.y;
      if (patch.interlocutor !== undefined) a.interlocutor = patch.interlocutor;
      if (patch.hasThreshold !== undefined) a.hasThreshold = patch.hasThreshold ? 1 : 0;
      if (patch.thresholdStopped !== undefined) {
        const next = patch.thresholdStopped ? 1 : 0;
        if (next !== a.thresholdStopped) {
          this.thresholdStoppedCount = Math.max(0, this.thresholdStoppedCount + (next - a.thresholdStopped));
        }
        a.thresholdStopped = next;
        if (a.thresholdStopped) a.voice = 0;
      }
      if (patch.voice !== undefined) a.voice = clamp(Math.round(patch.voice), 0, 100);
      if (a.thresholdStopped) a.voice = 0;

      const newIdx = this.idx(a.x, a.y);
      if (oldIdx !== newIdx) {
        this.agentAt[oldIdx] = -1;
        this.voice[oldIdx] = 0;
        this.agentAt[newIdx] = id;
      }
      this.voice[newIdx] = a.voice;

      this.computePowerInto(this.power);
      if (this.config.mode === 'extended') this.buildGroups();
    }
  }

  return {
    Simulation,
    DEFAULTS,
    mulberry32,
    torusDistance,
    attenuation
  };
});
