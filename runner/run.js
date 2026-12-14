#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const { Simulation } = require('../model.js');

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'extended' },
    L: { type: 'string', default: '100' },
    population: { type: 'string', default: '44' },
    influence: { type: 'string', default: '100' },
    snr: { type: 'string', default: '20' },
    seed: { type: 'string', default: '1' },
    steps: { type: 'string', default: '700' },
    window: { type: 'string', default: '100' },
    mobility: { type: 'boolean', default: true },
    'turn-taking': { type: 'boolean', default: true },
    'no-mobility': { type: 'boolean', default: false },
    'no-turn-taking': { type: 'boolean', default: false },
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
    audit: { type: 'boolean', default: false }
  },
  allowPositionals: false
});

const config = {
  mode: values.mode,
  L: Number(values.L),
  population: Number(values.population),
  influence: Number(values.influence),
  snr: Number(values.snr),
  seed: Number(values.seed),
  mobility: values.mobility && !values['no-mobility'],
  turnTaking: values['turn-taking'] && !values['no-turn-taking'],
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
  maxSteps: Number(values.steps)
};

function windowAverage(history, windowSize) {
  if (!history.length) return null;
  const tail = history.slice(-Math.min(windowSize, history.length));
  const keys = ['meanVoice', 'meanVoiceActive', 'meanPower', 'meanCappedNoise', 'meanGroupSize', 'conversing', 'groupAudibility', 'speakers', 'thresholdStopped', 'tooLoud'];
  const out = {};
  for (const key of keys) {
    out[key] = tail.reduce((s, x) => s + (x[key] || 0), 0) / tail.length;
  }
  out.samples = tail.length;
  return out;
}

const sim = new Simulation(config);
const started = process.hrtime.bigint();
for (let i = 0; i < config.maxSteps; i++) {
  const r = sim.step();
  if (r.done) break;
}
const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
const metrics = sim.getMetrics();
const window = windowAverage(sim.getHistory(), Number(values.window));

console.log(JSON.stringify({
  config: sim.config,
  metrics,
  window,
  elapsedMs: Math.round(elapsedMs)
}, null, 2));
