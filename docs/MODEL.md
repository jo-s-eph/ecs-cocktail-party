# Model

Two modes share the same lattice and voice rule. The **Experiment** panel switches
mechanisms independently; the headless runner exposes the same options.

- **Baseline 1:1** — a faithful port of `Evolife/Apps/Cocktail/Cocktail.py`.
- **Extended** — the same voice rule, plus mobility, turn-taking and a personal
  noise-threshold stop.

The full step-by-step algorithm is in [PSEUDOCODE.md](PSEUDOCODE.md).

## Baseline — Evolife 1:1

- 100 × 100 torus, one guest per cell.
- One guest is added per step until `PopulationSize`.
- `voice = min(100, noise + SNR)`.
- Noise is the integer attenuation of every other voice:
  `int(voice × Influence / 100 / ManhattanDistance)`.
- The neighbourhood is `|dx|,|dy| ≤ R`, `R = int(Influence × voice / 100)` capped at
  `L/2 − 1`, with the four corners at `2R` removed.
- Noise is capped at 100.
- The run stops after 41 consecutive steps without a voice change.

At the default settings (`L=100`, `P=44`, `I=100`, `SNR=20`, seed 1) the baseline
saturates: the run stabilises at step 99 with a mean voice of 98.98 and a maximum
uncapped power of 305. Uniform saturation is the fixed point the extended model is
designed to escape.

## Extended

The extended mode keeps the voice rule but computes an **uncapped acoustic power** field
for movement, audibility, grouping and measurement. The population is pre-placed at
step 0. There are no fixed partners: each guest picks its own interlocutor as it goes.

### Step order

1. Update interlocutors (abandon above max hearing, otherwise keep or pick the loudest
   voice heard).
2. Move every guest at most one cell.
3. Recompute acoustic power.
4. Apply the noise-threshold stop.
5. Build conversation groups.
6. Select one speaker per group.
7. Update speaker voices.
8. Recompute final acoustic power.
9. Record metrics and run the rule audit.

### Interlocutor and viability

A guest with no interlocutor picks the loudest voice reaching its cell,
`heardLevel(other) = attenuation(other.voice, distance)` (ties: nearer, then lower id).
It keeps that choice until either the total sound at its own cell exceeds `maxHearing`
(default 200), in which case it abandons the interlocutor, or the interlocutor is
threshold-stopped. "Heard" always excludes the guest's own voice.

The conversation is **viable** when

```text
signal    = heardLevel(interlocutor)
competing = heard at own cell − signal
viable    = signal >= competing
```

### Mobility

One cell per step (4-neighbourhood), guests in random order.

- A guest whose own cell is above `maxHearing` steps to the quietest free neighbouring
  cell, if it is at least `moveMargin` quieter.
- Otherwise, a guest with an interlocutor more than one cell away steps to a free
  neighbouring cell that is closer to it, but only if the total sound heard there stays
  ≤ `maxHearing`; among those it picks the quieter one.
- If no step qualifies, it stays.

**No interlocutor, no talking.** A guest without an interlocutor is silent: voice 0, in
no group, never given the floor. It starts talking again as soon as it picks a new
interlocutor. If a guest's interlocutor was silent at the start of the step, the guest
drops it and picks the loudest voice it hears instead.

**Viable conversations stay put.** A guest whose conversation is viable
(`signal ≥ competing`) does not walk. It and its interlocutor are kept in the same
group, even if they stand further apart than `groupRadius`, so the pair keeps talking
instead of drifting apart. It walks again only when the conversation stops being viable
(it walks toward the interlocutor) or its cell goes over max hearing (it abandons the
interlocutor and steps toward quiet).

### Threshold stop

A configurable share of guests (default 30 %) receives a personal stop threshold. The
rest never use this rule. When the chosen input — room mean acoustic power (default) or
local power — reaches the threshold, a threshold holder stops speaking. They start
talking again once the input falls below `threshold − thresholdHysteresis` (default 5).
The gap damps flicker at the boundary; the audit exposes stop/resume counts so a limit
cycle is visible, and increasing the hysteresis reduces it.

The threshold is a personal "I stop talking when the room gets this loud" rule,
separate from max hearing, which only decides where a guest walks. The UI and CLI expose
both the threshold value and the percentage of guests who have one.

### Groups

A guest and its interlocutor seed a unit when the interlocutor is active and either
within `groupRadius` or in a viable conversation with the guest. Units are merged into
clusters bounded at `maxGroupSize` (default 4), only if every pair is within
`groupRadius` (default 2) Manhattan cells. The bound prevents a giant percolating group
from turning turn-taking into a global rule.

### Turn-taking

One speaker per active group, chosen by oldest `lastSpokeStep` (fair round-robin, ties
by lower id). The floor is held for a fixed `turnLength` or for a random integer drawn
per new turn in `[turnMin, turnMax]`; `turnDurationMode` selects the mode. Silent
guests have voice 0 and contribute no power. The UI exposes the mode and both range ends
in **Advanced rules**; the audit shows the active mode.

### Metrics

`Conversing` is the fraction of all guests that are active, have an interlocutor, and
are viable (`signal ≥ competing`). `Too loud` is the fraction of guests whose cell is
above max hearing, and `Threshold` is the fraction stopped by the personal noise
threshold (which excludes a guest from conversation).

The UI also reports active voice, mean power, mean group size, speakers, viable /
with-interlocutor counts, guests over max hearing, interlocutors abandoned, group
audibility, and duty cycle. The main preview and Room dynamics charts sit side by side
on desktop, so the plots stay visible without scrolling.

## Export and replay

The **Export & replay** panel provides:

- **Full run video** — resets the model to step 0 and records the stage composite
  (field + Room dynamics + footer metrics) to WebM at 30 fps, 1280×720. The **Full run
  length** selector chooses 100, 300, 600 or 1000 target steps; the exporter samples
  steps to cover the whole run in roughly 10 seconds of video, and stops early if the
  model stabilises.
- **Full run GIF** — the same stage composite at 10 fps, 640×360, capped at 160 frames.
  Frames are stored as indexed palette data, then encoded in-page. The whole target run
  is sampled across those frames.
- **Export run JSON** — a deep log containing the config, seed, history, per-step
  agent/group snapshots, cumulative events, final metrics and audit. Each trace snapshot
  contains position, voice, local power, partner, group, speaker state,
  withdrawal/threshold state, turn duration and counters. The trace is capped at 2000
  steps.
- **Export steps CSV** — the per-step summary table for quick plotting.
- **Load run JSON** — restores the logged config and seed, resets the model, and replays
  it deterministically. The trace remains the authoritative per-step record for external
  analysis if the code version changes.
- **Deep trace** — on by default; disabling it makes runs lighter and exports JSON
  without per-step snapshots.

Full-run exports include the field, the Room dynamics charts and the footer metrics, not
the control sidebar. The export resets the simulation to step 0; the JSON export
afterwards captures the exported run's deep trace.

![Export and replay panel](images/preview-export.png)

![Exported full-run stage: field, Room dynamics and metrics](images/preview-export-frame.png)

## Design notes and fidelity

- The **baseline** is the exact integer model: same attenuation, torus Manhattan
  distance, `free() = no voice`, progressive placement, and 41-step stop. It reproduces
  the original saturation run.
- The **extended** model deliberately uses uncapped power for decisions. With the
  original 100 cap, the saturated field is flat and "move to a quieter cell" has no
  gradient.
- The baseline voice target still uses the capped noise; the extended model only changes
  what is measured and what drives mobility, audibility and grouping.
- The deterministic order of noise accumulation is the agent creation order. The
  original Python uses a set; the arithmetic is the same, but cells already saturated at
  100 can differ marginally with order.
- The visual palette is adapted for readability: blue = voice, red = acoustic power,
  amber = threshold-stopped. The original Evolife display is white with red noise and
  blue agents.

## References that informed the design

- **The Roundtable** — abstract model of multi-party turn-taking, schisming, and
  unstable large groups: <https://arxiv.org/abs/1010.2943>
- **Conversation size limit** — empirical work on conversations around four
  participants: <https://www.sciencedirect.com/science/article/abs/pii/S1090513818301491>
- **Dyads in social life** — the prevalence of two-person conversations:
  <https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0244188>
- **Active space** — acoustic communication range and masking:
  <https://pubs.aip.org/asa/jasa/article/151/6/3703/2838342/>
- **Ideal free distribution** — movement and habitat selection under noisy sensing:
  <https://ieeexplore.ieee.org/document/1656534/>
- **Lombard effect** — noise-dependent vocal amplitude:
  <https://www.pnas.org/doi/10.1073/pnas.2117809119>
- **Collective signalling** — larger choruses raise noise and reduce communication
  network density: <https://royalsocietypublishing.org/rstb/article/379/1905/20230186/109544/>

The Cocktail Party model itself is by Jean-Louis Dessalles / [Evolife](https://evolife.telecom-paris.fr/);
see [../LICENSE.md](../LICENSE.md) and [../NOTICE.md](../NOTICE.md).
