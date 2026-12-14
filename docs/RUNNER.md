# Headless runner

Both entry points import the same core as the browser (`model.js`), so a headless run
and a UI run with the same config and seed produce the same trace.

## Single run

```bash
node runner/run.js --population 44 --steps 700 --window 100
node runner/run.js --population 44 --steps 700 --max-hearing 250
node runner/run.js --population 44 --steps 700 --threshold-enabled --threshold 50 --threshold-share 0.3
node runner/run.js --population 44 --steps 700 --turn-duration-mode random --turn-min 2 --turn-max 6
```

The runner prints the final metrics and the audit summary as JSON.

## Ablation sweep

```bash
node runner/sweep.js \
  --pops 20,40,60,80,100,120,140 \
  --seeds 1-10 \
  --steps 700 \
  --window 100 \
  --out results/full-sweep.csv
```

Conditions: `baseline`, `preplaced`, `mobility`, `turn`, `all`, `threshold`,
`all_threshold`.

The repository ships [results/smoke.csv](../results/smoke.csv), a small reproducible
smoke sweep; larger sweeps are gitignored.

## Reading the sweep

- `baseline` uses progressive placement and the original stability stop.
- `preplaced` is the same pre-placed extended room with all mechanisms off.
- `conversingFraction` is over **all guests** (threshold-stopped guests count as
  non-conversing).
- `withInterlocutor`, `meanInterlocutorDistance`, `interlocutorSameGroup`,
  `tooLoudFraction` and `abandons` describe the walking rule. Set max hearing with
  `--max-hearing 200`. Below about 150 the Lombard rise in voices keeps every guest over
  max hearing, so no conversation settles; around 180–200 about a third of guests settle
  into viable groups of 2–3.
- `groupAudibility` is the fraction of group listeners who can hear the current speaker.
- `meanDutyCycle` is the average fraction of steps on which an agent speaks.
- `thresholdStoppedFraction` is the average fraction stopped by the personal threshold;
  `thresholdHolders`, `thresholdStops` and `thresholdResumes` report the count and
  events.
- Threshold flags: `--threshold-enabled`, `--threshold 50`, `--threshold-share 0.3`
  (0–1), `--threshold-hysteresis 5` (resume when the input drops below threshold −
  this), `--threshold-source room|local`.
- Turn flags: `--turn-length 1` (fixed) or `--turn-duration-mode random --turn-min 2
  --turn-max 6` (inclusive integer range).

## Reproducibility

A run is fully specified by its config and seed. The UI logs both and can replay a
logged JSON trace; `runner/run.js` accepts the same core options. Determinism is
covered by the test suite:

```bash
npm test
# or: node --test tests/*.test.js
```
