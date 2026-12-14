#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { Simulation } = require('../model.js');

const { values } = parseArgs({
  options: {
    pops: { type: 'string', default: '20,40,60,80,100,120' },
    seeds: { type: 'string', default: '1,2,3' },
    steps: { type: 'string', default: '700' },
    window: { type: 'string', default: '100' },
    out: { type: 'string', default: 'results/sweep.csv' },
    'group-radius': { type: 'string', default: '2' },
    'max-group-size': { type: 'string', default: '4' },
    'earshot-margin': { type: 'string', default: '2' },
    'move-margin': { type: 'string', default: '1' },
    'max-hearing': { type: 'string', default: '200' },
    'turn-length': { type: 'string', default: '1' },
    'turn-duration-mode': { type: 'string', default: 'fixed' },
    'turn-min': { type: 'string', default: '1' },
    'turn-max': { type: 'string', default: '4' },
    'threshold-enabled': { type: 'boolean', default: false },
    threshold: { type: 'string', default: '50' },
    'threshold-share': { type: 'string', default: '0.3' },
    'threshold-hysteresis': { type: 'string', default: '5' },
    'threshold-source': { type: 'string', default: 'room' },
    conditions: { type: 'string', default: 'baseline,preplaced,mobility,turn,all,threshold,all_threshold' },
    audit: { type: 'boolean', default: false }
  },
  allowPositionals: false
});

const CONDITIONS = {
  baseline: { mode: 'baseline', mobility: false, turnTaking: false },
  preplaced: { mode: 'extended', mobility: false, turnTaking: false },
  mobility: { mode: 'extended', mobility: true, turnTaking: false },
  turn: { mode: 'extended', mobility: false, turnTaking: true },
  all: { mode: 'extended', mobility: true, turnTaking: true },
  threshold: { mode: 'extended', mobility: false, turnTaking: false, thresholdEnabled: true, threshold: 40, thresholdShare: 0.5 },
  all_threshold: { mode: 'extended', mobility: true, turnTaking: true, thresholdEnabled: true, threshold: 50, thresholdShare: 0.3 }
};

function parseList(s) {
  return s.split(',').map((x) => x.trim()).filter(Boolean);
}

function parseSeeds(s) {
  const out = [];
  for (const part of parseList(s)) {
    if (part.includes('-')) {
      const [a, b] = part.split('-').map(Number);
      for (let i = a; i <= b; i++) out.push(i);
    } else {
      out.push(Number(part));
    }
  }
  return out;
}

function average(history, windowSize, key) {
  if (!history.length) return 0;
  const tail = history.slice(-Math.min(windowSize, history.length));
  return tail.reduce((s, x) => s + (x[key] || 0), 0) / tail.length;
}

function csvEscape(v) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const pops = parseList(values.pops).map(Number).filter((x) => x > 0);
const seeds = parseSeeds(values.seeds);
const conditionNames = parseList(values.conditions);
const steps = Number(values.steps);
const windowSize = Number(values.window);

for (const name of conditionNames) {
  if (!CONDITIONS[name]) throw new Error(`Unknown condition: ${name}`);
}

const rows = [];
const base = {
  mode: 'extended',
  L: 100,
  influence: 100,
  snr: 20,
  groupRadius: Number(values['group-radius']),
  maxGroupSize: Number(values['max-group-size']),
  earshotMargin: Number(values['earshot-margin']),
  moveMargin: Number(values['move-margin']),
  maxHearing: Number(values['max-hearing']),
  turnLength: Number(values['turn-length']),
  turnDurationMode: values['turn-duration-mode'],
  turnMin: Number(values['turn-min']),
  turnMax: Number(values['turn-max']),
  thresholdEnabled: values['threshold-enabled'],
  threshold: Number(values.threshold),
  thresholdShare: Number(values['threshold-share']),
  thresholdHysteresis: Number(values['threshold-hysteresis']),
  thresholdSource: values['threshold-source'],
  audit: values.audit,
  maxSteps: steps
};

const started = process.hrtime.bigint();
let run = 0;
const total = conditionNames.length * pops.length * seeds.length;

for (const name of conditionNames) {
  const condition = CONDITIONS[name];
  for (const population of pops) {
    for (const seed of seeds) {
      const sim = new Simulation(Object.assign({}, base, condition, { population, seed }));
      for (let i = 0; i < steps; i++) {
        const r = sim.step();
        if (r.done) break;
      }
      const m = sim.getMetrics();
      const h = sim.getHistory();
      const maxGroup = m.groupSizeCounts.reduce((best, count, size) => count > 0 ? Math.max(best, size) : best, 0);
      const row = {
        condition: name,
        mode: m.mode,
        population,
        placed: m.placed,
        seed,
        steps: m.step,
        meanVoice: average(h, windowSize, 'meanVoice'),
        meanVoiceActive: average(h, windowSize, 'meanVoiceActive'),
        meanPower: average(h, windowSize, 'meanPower'),
        meanCappedNoise: average(h, windowSize, 'meanCappedNoise'),
        p95CappedNoise: m.p95CappedNoise,
        meanGroupSize: average(h, windowSize, 'meanGroupSize'),
        maxGroup,
        speakers: average(h, windowSize, 'speakers'),
        conversingFraction: average(h, windowSize, 'conversing'),
        groupAudibility: average(h, windowSize, 'groupAudibility'),
        withInterlocutor: m.withInterlocutor,
        meanInterlocutorDistance: m.meanInterlocutorDistance,
        interlocutorSameGroup: m.interlocutorSameGroup,
        tooLoudFraction: average(h, windowSize, 'tooLoud'),
        abandons: m.abandons,
        meanDutyCycle: m.meanDutyCycle,
        turnDurationMode: base.turnDurationMode,
        turnMin: base.turnMin,
        turnMax: base.turnMax,
        auditViolations: m.audit.violations,
        placementShortfall: m.placementShortfall,
        thresholdEnabled: m.thresholdEnabled,
        thresholdHolders: m.thresholdHolders,
        thresholdStopped: m.thresholdStopped,
        thresholdStoppedFraction: average(h, windowSize, 'thresholdStopped'),
        thresholdStops: m.thresholdStops,
        thresholdResumes: m.thresholdResumes
      };
      rows.push(row);
      run++;
      if (run % 10 === 0 || run === total) {
        process.stderr.write(`[${run}/${total}] ${name} P=${population} seed=${seed}\n`);
      }
    }
  }
}

const columns = Object.keys(rows[0]);
const outPath = path.resolve(values.out);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const csv = [columns.join(',')]
  .concat(rows.map((r) => columns.map((c) => csvEscape(r[c])).join(',')))
  .join('\n') + '\n';
fs.writeFileSync(outPath, csv);

const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
console.log(JSON.stringify({
  out: outPath,
  rows: rows.length,
  conditions: conditionNames,
  pops,
  seeds,
  steps,
  elapsedSeconds: Math.round(elapsedMs / 100) / 10
}, null, 2));
