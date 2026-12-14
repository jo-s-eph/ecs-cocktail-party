'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Simulation,
  attenuation,
  torusDistance
} = require('../model.js');

function run(sim, steps) {
  for (let i = 0; i < steps; i++) {
    const r = sim.step();
    if (r.done) break;
  }
  return sim.getMetrics();
}

test('baseline reproduces the Evolife saturation run', () => {
  const sim = new Simulation({
    mode: 'baseline',
    L: 100,
    population: 44,
    influence: 100,
    snr: 20,
    seed: 1,
    maxSteps: 300,
    audit: true
  });

  const m = run(sim, 300);

  assert.equal(m.stable, true);
  assert.equal(m.step, 99);
  assert.equal(m.placed, 44);
  assert.ok(m.meanVoice > 98, `mean voice ${m.meanVoice}`);
  assert.equal(m.peakVoice, 100);
  assert.ok(m.maxPower > 100, 'uncapped power should exceed the old cap');
  assert.equal(sim.config.mobility, false);
  assert.equal(sim.config.turnTaking, false);
  assert.equal(m.audit.violations, 0);
});

test('baseline history carries a usable noise curve', () => {
  const sim = new Simulation({
    mode: 'baseline',
    L: 50,
    population: 10,
    influence: 100,
    snr: 20,
    seed: 2,
    maxSteps: 80
  });
  run(sim, 20);
  const last = sim.getHistory()[sim.getHistory().length - 1];
  assert.ok(last.meanPower > 0, 'baseline meanPower should not stay at zero');
  assert.ok(last.meanCappedNoise > 0, 'baseline capped noise should not stay at zero');
});

test('attenuation and torus distance follow the Evolife rules', () => {
  assert.equal(attenuation(20, 100, 20), 1);
  assert.equal(attenuation(20, 100, 10), 2);
  assert.equal(attenuation(100, 100, 1), 100);
  assert.equal(attenuation(20, 100, 0), 0);

  assert.equal(torusDistance(0, 0, 99, 99, 100), 2);
  assert.equal(torusDistance(0, 0, 50, 0, 100), 50);
  assert.equal(torusDistance(0, 0, 49, 0, 100), 49);
});

test('two guests who hear each other clearly pick each other and stay grouped', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 50,
    population: 2,
    influence: 100,
    snr: 20,
    seed: 7,
    mobility: true,
    turnTaking: false,
    maxHearing: 300,
    audit: true,
    maxSteps: 200
  });

  sim.debugSetAgent(0, { x: 5, y: 5, voice: 20 });
  sim.debugSetAgent(1, { x: 12, y: 5, voice: 20 });

  const m = run(sim, 40);
  const d = sim.distance(sim.agents[0].x, sim.agents[0].y, sim.agents[1].x, sim.agents[1].y);

  assert.equal(sim.agents[0].interlocutor, 1);
  assert.equal(sim.agents[1].interlocutor, 0);
  assert.equal(d, 7, 'nothing competes, so the conversation is viable and nobody walks');
  assert.equal(m.events.moves, 0);
  assert.equal(sim.groupOf[0], sim.groupOf[1], 'viable pair shares a group');
  assert.equal(m.audit.violations, 0);
});

test('each guest picks the loudest voice it hears as interlocutor', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 50,
    population: 3,
    influence: 100,
    snr: 20,
    seed: 8,
    mobility: false,
    turnTaking: false,
    maxHearing: 300,
    maxSteps: 1
  });

  sim.debugSetAgent(0, { x: 10, y: 10, voice: 0 });
  sim.debugSetAgent(1, { x: 10, y: 12, voice: 40 }); // heard: 40 / 2 = 20
  sim.debugSetAgent(2, { x: 10, y: 13, voice: 90 }); // heard: 90 / 3 = 30

  assert.equal(sim.heardLevel(sim.agents[0], sim.agents[1]), 20);
  assert.equal(sim.heardLevel(sim.agents[0], sim.agents[2]), 30);

  sim.updateInterlocutors(sim.power);
  assert.equal(sim.agents[0].interlocutor, 2);
});

test('a guest does not step into a cell louder than its max hearing', () => {
  const make = (maxHearing) => {
    const sim = new Simulation({
      mode: 'extended',
      L: 50,
      population: 3,
      influence: 100,
      snr: 20,
      seed: 9,
      mobility: true,
      turnTaking: false,
      maxHearing,
      maxSteps: 1
    });
    // Agent 1 is the interlocutor (signal 100 / 8 = 12 at agent 0). Agent 2
    // competes (100 / 5 = 20), so the conversation is not viable and agent 0
    // wants to walk. Agents 1 and 2 hear each other clearly and stay put.
    sim.debugSetAgent(0, { x: 10, y: 10, voice: 0, interlocutor: 1 });
    sim.debugSetAgent(1, { x: 10, y: 18, voice: 100, interlocutor: 2 });
    sim.debugSetAgent(2, { x: 14, y: 11, voice: 100, interlocutor: 1 });
    sim.updateInterlocutors(sim.power);
    assert.equal(sim.agents[0].interlocutor, 1);
    assert.equal(sim.interlocutorSignal(sim.agents[0]).viable, false);
    sim.moveAgents();
    return sim.agents[0];
  };

  // Here: 12 + 20 = 32. The only step closer, (10, 11), would hear 14 + 25 = 39.
  const blocked = make(35);
  assert.deepEqual([blocked.x, blocked.y], [10, 10], 'step would exceed max hearing');

  const allowed = make(45);
  assert.deepEqual([allowed.x, allowed.y], [10, 11], 'step stays within max hearing');
});

test('above max hearing a guest abandons its interlocutor and steps toward quiet', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 50,
    population: 2,
    influence: 100,
    snr: 20,
    seed: 10,
    mobility: true,
    turnTaking: false,
    maxHearing: 50,
    audit: true,
    maxSteps: 1
  });

  sim.debugSetAgent(0, { x: 10, y: 10, voice: 0, interlocutor: 1 });
  sim.debugSetAgent(1, { x: 10, y: 11, voice: 100, interlocutor: 0 }); // heard at agent 0: 100

  sim.updateInterlocutors(sim.power);
  assert.equal(sim.agents[0].interlocutor, -1, 'interlocutor abandoned');
  assert.equal(sim.agents[0].tooLoud, 1);
  assert.equal(sim.events.abandons, 1);

  sim.moveAgents();
  const a = sim.agents[0];
  assert.equal(sim.distance(a.x, a.y, 10, 11), 2, 'stepped away to a quieter cell');

  // Without an interlocutor it stops talking and is in no group.
  sim.computePowerInto(sim.power);
  sim.buildGroups();
  sim.selectSpeakers();
  sim.updateVoices(sim.power);
  assert.equal(a.voice, 0, 'a guest walking away is silent');
  assert.equal(sim.groupOf[0], -1);
  assert.equal(sim.speakerSet.has(0), false);
});

test('turn-taking gives one speaker per group and a fair rotation', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    influence: 100,
    snr: 20,
    seed: 3,
    mobility: false,
    turnTaking: true,
    groupRadius: 5,
    maxGroupSize: 4,
    turnLength: 1,
    audit: true,
    maxSteps: 20
  });

  const positions = [[10, 10], [10, 11], [11, 10], [11, 11]];
  for (let i = 0; i < 4; i++) {
    sim.debugSetAgent(i, {
      x: positions[i][0],
      y: positions[i][1],
      voice: 20
    });
  }
  sim.updateInterlocutors(sim.power);
  sim.buildGroups();

  assert.equal(sim.groups.length, 1);
  assert.equal(sim.groups[0].size, 4);

  for (let i = 0; i < 4; i++) {
    sim.step();
    assert.equal(sim.speakers.length, 1, 'exactly one speaker in the group');
    assert.equal(sim.speakerSet.size, 1);
  }

  assert.deepEqual(sim.agents.map((a) => a.speakCount), [1, 1, 1, 1]);
  assert.equal(sim.getMetrics().audit.violations, 0);
});

test('turn-taking off makes every active agent speak', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    influence: 100,
    snr: 20,
    seed: 4,
    mobility: false,
    turnTaking: false,
    maxHearing: 1000,
    audit: true,
    maxSteps: 10
  });
  // Close enough that every guest hears someone and picks an interlocutor.
  const positions = [[10, 10], [10, 13], [13, 10], [13, 13]];
  for (let i = 0; i < 4; i++) {
    sim.debugSetAgent(i, { x: positions[i][0], y: positions[i][1], voice: 20 });
  }
  sim.step();
  assert.equal(sim.speakers.length, 4);
  assert.equal(sim.speakerSet.size, 4);
  assert.equal(sim.getMetrics().audit.violations, 0);
});

test('a guest in a viable conversation stops walking', () => {
  const make = (competingX) => {
    const sim = new Simulation({
      mode: 'extended',
      L: 50,
      population: 3,
      influence: 100,
      snr: 20,
      seed: 5,
      mobility: true,
      turnTaking: false,
      maxHearing: 100,
      audit: true,
      maxSteps: 1
    });
    sim.debugSetAgent(0, { x: 10, y: 10, voice: 0, interlocutor: 1 });
    sim.debugSetAgent(1, { x: 10, y: 14, voice: 100, interlocutor: 2 });     // signal at agent 0: 25
    sim.debugSetAgent(2, { x: competingX, y: 10, voice: 100, interlocutor: 1 }); // competing noise
    sim.updateInterlocutors(sim.power);
    assert.equal(sim.agents[0].interlocutor, 1);
    return sim;
  };

  // Competing source 4 cells away: competing 25 <= signal 25, viable -> stay.
  const viable = make(6);
  assert.equal(viable.interlocutorSignal(viable.agents[0]).viable, true);
  viable.moveAgents();
  assert.deepEqual([viable.agents[0].x, viable.agents[0].y], [10, 10], 'viable guest stays put');

  // Competing source 3 cells away: competing 33 > signal 25, not viable -> walk.
  const drowned = make(7);
  assert.equal(drowned.interlocutorSignal(drowned.agents[0]).viable, false);
  drowned.moveAgents();
  assert.deepEqual([drowned.agents[0].x, drowned.agents[0].y], [10, 11], 'non-viable guest walks closer');
});

test('a viable guest and its interlocutor share a group beyond the group radius', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 50,
    population: 2,
    influence: 100,
    snr: 20,
    seed: 6,
    mobility: false,
    turnTaking: true,
    groupRadius: 2,
    audit: true,
    maxSteps: 1
  });
  sim.debugSetAgent(0, { x: 10, y: 10, voice: 20, interlocutor: 1 });
  sim.debugSetAgent(1, { x: 10, y: 14, voice: 20, interlocutor: 0 });

  assert.equal(sim.interlocutorSignal(sim.agents[0]).viable, true);
  sim.buildGroups();
  assert.equal(sim.groups.length, 1, 'one group despite distance 4 > radius 2');
  assert.equal(sim.groupOf[0], sim.groupOf[1]);

  sim.selectSpeakers();
  sim.updateVoices(sim.power);
  sim.checkInvariants();
  assert.equal(sim.audit.violations, 0);
});

test('groups are bounded, disjoint, and cover every active guest', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 50,
    population: 20,
    influence: 100,
    snr: 20,
    seed: 11,
    mobility: false,
    turnTaking: true,
    groupRadius: 20,
    maxGroupSize: 4,
    audit: true,
    maxSteps: 20
  });

  run(sim, 5);
  const m = sim.getMetrics();
  assert.equal(m.audit.violations, 0);
  assert.ok(sim.groups.length > 0);
  for (const group of sim.groups) {
    assert.ok(group.size <= 4, `group size ${group.size}`);
  }

  for (const a of sim.agents) {
    if (!a.thresholdStopped) {
      assert.ok(sim.groupOf[a.id] >= 0, `active agent ${a.id} has no group`);
    }
  }
});

test('extended all-on run is audited clean over time', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 60,
    population: 30,
    influence: 100,
    snr: 20,
    seed: 13,
    mobility: true,
    turnTaking: true,
    audit: true,
    maxSteps: 250
  });
  const m = run(sim, 250);
  assert.equal(m.audit.violations, 0);
  assert.ok(m.groups > 0);
  assert.equal(m.speakers, m.groups);
  assert.ok(m.meanDutyCycle > 0 && m.meanDutyCycle < 1);
  assert.ok(m.groupAudibility >= 0 && m.groupAudibility <= 1);
});

test('extended with all mechanisms off reaches saturation', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 60,
    population: 44,
    influence: 100,
    snr: 20,
    seed: 17,
    mobility: false,
    turnTaking: false,
    audit: true,
    maxSteps: 300
  });
  const m = run(sim, 300);
  assert.ok(m.meanVoice > 90, `mean voice ${m.meanVoice}`);
  const talking = sim.agents.filter((a) => a.interlocutor >= 0).length;
  assert.equal(m.speakers, talking, 'every guest with an interlocutor speaks');
  assert.ok(sim.agents.filter((a) => a.interlocutor < 0).every((a) => a.voice === 0), 'guests with no interlocutor are silent');
  assert.equal(m.audit.violations, 0);
});

test('there are no fixed partners at startup', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 50,
    population: 10,
    seed: 21,
    maxSteps: 1
  });
  assert.equal(sim.pairs, undefined);
  for (const a of sim.agents) {
    assert.equal(a.interlocutor, -1);
    assert.equal(a.partner, undefined);
  }
});

test('conversing means signal >= competing, over all guests and over active guests', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    influence: 100,
    snr: 20,
    seed: 22,
    mobility: false,
    turnTaking: false,
    audit: false,
    maxSteps: 1
  });

  sim.debugSetAgent(0, { x: 10, y: 10, voice: 20, interlocutor: 1 });
  sim.debugSetAgent(1, { x: 10, y: 11, voice: 40, interlocutor: 0 });
  sim.debugSetAgent(2, { x: 20, y: 20, voice: 20 });
  sim.debugSetAgent(3, { x: 20, y: 21, hasThreshold: 1, thresholdStopped: 1 });

  // Agent 0 hears 40 from agent 1 and 1 from agent 2: viable.
  const s0 = sim.interlocutorSignal(sim.agents[0]);
  assert.equal(s0.signal, 40);
  assert.equal(s0.competing, 1);
  assert.equal(s0.viable, true);

  const m = sim.getMetrics();
  assert.equal(m.conversing, 2);
  assert.equal(m.conversingFraction, 2 / 4);
  assert.equal(m.conversingActiveFraction, 2 / 3);
});

test('threshold assignment respects the requested share exactly', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 50,
    population: 20,
    influence: 100,
    snr: 20,
    seed: 31,
    mobility: false,
    turnTaking: false,
    thresholdEnabled: true,
    threshold: 50,
    thresholdShare: 0.5,
    maxSteps: 1
  });

  const holders = sim.agents.filter((a) => a.hasThreshold).length;
  assert.equal(sim.thresholdHolders, 10);
  assert.equal(holders, 10);
  assert.equal(sim.thresholdStoppedCount, 0);
});

test('a threshold holder stops when the room mean crosses the threshold', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    influence: 100,
    snr: 20,
    seed: 32,
    mobility: false,
    turnTaking: false,
    thresholdEnabled: true,
    threshold: 10,
    thresholdShare: 1,
    thresholdSource: 'room',
    maxSteps: 4,
    audit: true
  });

  const positions = [[5, 5], [5, 6], [6, 5], [6, 6]];
  for (let i = 0; i < 4; i++) {
    sim.debugSetAgent(i, {
      x: positions[i][0],
      y: positions[i][1],
      voice: 100
    });
  }

  sim.step();
  assert.equal(sim.thresholdStoppedCount, 4);
  assert.equal(sim.getMetrics().thresholdStoppedFraction, 1);
  assert.equal(sim.getMetrics().audit.violations, 0);

  assert.equal(sim.events.thresholdResumes, 0);
});

test('a stopped holder resumes only once the input falls below threshold - hysteresis', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 2,
    influence: 100,
    snr: 20,
    seed: 34,
    mobility: false,
    turnTaking: false,
    thresholdEnabled: true,
    threshold: 10,
    thresholdShare: 1,
    thresholdHysteresis: 4,
    thresholdSource: 'room',
    audit: true
  });
  sim.debugSetAgent(0, { x: 5, y: 5, hasThreshold: 1 });
  sim.debugSetAgent(1, { x: 20, y: 20, hasThreshold: 1 });

  const field = new Float64Array(sim.N);
  const setRoomMean = (v) => field.fill(v);

  setRoomMean(12);
  sim.updateThresholdStop(field);
  assert.equal(sim.thresholdStoppedCount, 2, 'stops at or above the threshold');

  setRoomMean(8);
  sim.updateThresholdStop(field);
  assert.equal(sim.thresholdStoppedCount, 2, 'inside the hysteresis band: still stopped');
  assert.equal(sim.events.thresholdResumes, 0);

  setRoomMean(5.9);
  sim.updateThresholdStop(field);
  assert.equal(sim.thresholdStoppedCount, 0, 'below threshold - hysteresis: resumes');
  assert.equal(sim.events.thresholdResumes, 2);
});

test('guests without a threshold keep speaking when the room is loud', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    influence: 100,
    snr: 20,
    seed: 33,
    mobility: false,
    turnTaking: false,
    maxHearing: 1000,
    thresholdEnabled: true,
    threshold: 0,
    thresholdShare: 0.5,
    maxSteps: 4,
    audit: true
  });

  const positions = [[5, 5], [5, 6], [6, 5], [6, 6]];
  for (let i = 0; i < 4; i++) {
    sim.debugSetAgent(i, {
      x: positions[i][0],
      y: positions[i][1],
      voice: 100
    });
  }

  sim.step();
  assert.equal(sim.thresholdHolders, 2);
  assert.equal(sim.thresholdStoppedCount, 2);
  assert.equal(sim.getMetrics().active, 2);
  assert.equal(sim.speakers.length, 2);
  assert.equal(sim.getMetrics().audit.violations, 0);
});

test('fixed turn duration holds the floor for the configured number of steps', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    influence: 100,
    snr: 20,
    seed: 41,
    mobility: false,
    turnTaking: true,
    turnLength: 3,
    maxSteps: 8,
    audit: true
  });

  const positions = [[10, 10], [10, 11], [11, 10], [11, 11]];
  for (let i = 0; i < 4; i++) {
    sim.debugSetAgent(i, { x: positions[i][0], y: positions[i][1], voice: 20 });
  }

  const speakers = [];
  for (let step = 0; step < 4; step++) {
    sim.step();
    speakers.push(sim.speakers.slice().sort((a, b) => a - b).join(','));
  }

  assert.equal(speakers[0], speakers[1]);
  assert.equal(speakers[1], speakers[2]);
  assert.notEqual(speakers[2], speakers[3]);
  assert.equal(sim.getMetrics().audit.violations, 0);
});

test('random turn durations stay inside the requested range and vary', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    influence: 100,
    snr: 20,
    seed: 42,
    mobility: false,
    turnTaking: true,
    turnDurationMode: 'random',
    turnMin: 2,
    turnMax: 4,
    maxSteps: 60,
    audit: true
  });

  const positions = [[10, 10], [10, 11], [11, 10], [11, 11]];
  for (let i = 0; i < 4; i++) {
    sim.debugSetAgent(i, { x: positions[i][0], y: positions[i][1], voice: 20 });
  }

  const durations = new Set();
  for (let step = 0; step < 40; step++) {
    sim.step();
    for (const id of sim.speakerSet) {
      const d = sim.agents[id].turnDuration;
      assert.ok(d >= 2 && d <= 4, `duration ${d} outside 2..4`);
      durations.add(d);
    }
  }

  assert.ok(durations.size >= 2, 'random range should produce more than one duration');
  assert.equal(sim.getMetrics().audit.violations, 0);
});

test('deep trace records one replayable snapshot per step', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    seed: 44,
    maxSteps: 5,
    trace: true,
    audit: true
  });
  sim.run(3);

  const log = sim.getRunLog();
  assert.equal(log.format, 'ecs-cocktail-run');
  assert.equal(log.steps, 3);
  assert.equal(log.trace.length, 3);
  assert.equal(log.history.length, 3);
  assert.equal(log.trace[0].agents.length, 4);
  assert.equal(log.trace[0].agents[0].id, 0);
  assert.ok('power' in log.trace[0].agents[0]);
  assert.ok('group' in log.trace[0].agents[0]);
  assert.equal(log.config.seed, 44);
  assert.equal(log.audit.violations, 0);
});

test('trace can be disabled for lightweight runs', () => {
  const sim = new Simulation({
    mode: 'extended',
    L: 30,
    population: 4,
    seed: 45,
    maxSteps: 3,
    trace: false
  });
  sim.run(2);
  assert.equal(sim.getRunLog().trace.length, 0);
  assert.equal(sim.getRunLog().traceEnabled, false);
});
