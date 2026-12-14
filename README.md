# Cocktail Party — an Evolife model, extended

[![CI](https://github.com/jo-s-eph/ecs-cocktail-party/actions/workflows/ci.yml/badge.svg)](https://github.com/jo-s-eph/ecs-cocktail-party/actions/workflows/ci.yml)
[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/license-CC%20BY--NC--SA%204.0-lightgrey.svg)](LICENSE.md)

A browser-based implementation of the [Evolife](https://evolife.telecom-paris.fr/)
Cocktail Party model: 100 guests share a noisy 100×100 torus, each raising their voice
to be heard over the room.

The baseline is a faithful 1:1 port of `Evolife/Apps/Cocktail/Cocktail.py`. On top of it,
three mechanisms can be switched on independently — **mobility**, **turn-taking** and a
**personal noise threshold** — so a run can be compared against the original model or
against any ablation.

**Live demo:** <https://ecs.jo-s-eph.com>

![Extended interface](docs/images/preview.png)

## Quick start

No build step: the page uses classic scripts and also runs from `file://`.

```bash
python3 -m http.server 8091   # open http://127.0.0.1:8091
npm test                      # 24 unit tests
```

Headless runs:

```bash
node runner/run.js --population 44 --steps 700 --window 100
node runner/sweep.js --pops 20,40,60 --seeds 1-5 --steps 700 --out results/sweep.csv
```

Flags and sweep output are documented in [docs/RUNNER.md](docs/RUNNER.md).

## Mechanisms

| Mode | What it does |
|---|---|
| **Baseline 1:1** | Faithful port of Evolife `Cocktail.py`: progressive placement, capped noise, saturation stop. |
| **Mobility** | Guests walk toward the loudest voice they hear, then stop once their conversation is viable. |
| **Turn-taking** | One speaker per conversation group, rotated fairly; silent guests contribute no power. |
| **Threshold** | A configurable share of guests stops speaking above a personal noise threshold, with hysteresis. |

Each mechanism has an independent switch in the **Experiment** panel, an ablation preset,
a dedicated unit test and live counters in the **Mechanism audit** panel. Baseline and
extended rules are specified in [docs/MODEL.md](docs/MODEL.md); the complete algorithm is
in [docs/PSEUDOCODE.md](docs/PSEUDOCODE.md).

## Exports

The **Export & replay** panel records the stage composite (field + Room dynamics +
metrics) to WebM or GIF, exports a deep JSON trace and a per-step CSV, and replays a
logged run deterministically from its config and seed. See
[docs/MODEL.md](docs/MODEL.md#export-and-replay).

## Validation

The step loop runs a rule audit continuously: occupancy, voice-grid consistency,
interlocutor validity, group bounds, threshold state and exactly one speaker per group.
Runs are deterministic for a given config and seed, and the deep trace can be replayed.

```bash
npm test        # 24 tests
```

The suite covers the baseline saturation run, attenuation and torus distance,
interlocutor choice, mobility, viability, groups and turn-taking, the threshold
stop/resume and hysteresis, and trace export/replay. CI runs the tests and a headless
smoke run on Node 20 and 22.

## Repository layout

```text
.
├── index.html                  # UI shell
├── model.js                    # simulation core (UMD: browser + Node)
├── ui.js                       # rendering, charts, audit, exports
├── runner/
│   ├── run.js                  # single headless run
│   └── sweep.js                # ablation / population sweep
├── tests/model.test.js         # 24 unit tests
├── docs/                       # model, runner, pseudocode
├── results/smoke.csv           # small reproducible sweep
├── package.json
├── LICENSE.md
└── NOTICE.md
```

## Documentation

| Document | Contents |
|---|---|
| [docs/MODEL.md](docs/MODEL.md) | Baseline and extended rules, step order, exports, design notes |
| [docs/RUNNER.md](docs/RUNNER.md) | Headless CLI, sweeps, how to read the CSV output |
| [docs/PSEUDOCODE.md](docs/PSEUDOCODE.md) | Full baseline and extended pseudocode |

## License and attribution

This project is released under **CC BY-NC-SA 4.0**. The Cocktail Party model and its
reference implementation are by **Jean-Louis Dessalles** /
[**Evolife**](https://evolife.telecom-paris.fr/) (Télécom Paris), also under
CC BY-NC-SA 4.0.

This repository is an independent browser implementation: it preserves the algorithm,
credits the original in the interface and documentation, and adapts the visual language
for readability (blue = voice, red = acoustic power). See [LICENSE.md](LICENSE.md) for
the license terms and [NOTICE.md](NOTICE.md) for the full attribution.
