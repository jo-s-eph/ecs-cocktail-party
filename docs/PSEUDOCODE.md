# Cocktail party — pseudocode

Two algorithms are documented here:

1. the original **Evolife `Cocktail.py`** baseline, ported 1:1 in `mode = "baseline"`;
2. the **extended walking model** currently used in the app (`mode = "extended"`).

The extended model has **no fixed partners and no withdrawal state**. Guests choose an
interlocutor locally, walk toward it, abandon it above a personal hearing limit, and
share the floor through turn-taking. Both modes use the original wrap-around torus.

---

## 1. Evolife baseline — `Cocktail.py`

Parameters: `L = 100`, `PopulationSize = 44`, `Influence = 100`,
`SNR = 20`, `TimeLimit = 10000`.

```text
INIT
  torus grid (wrap-around)
  agents ← []; callsSinceLastChange ← 0

FOR step = 1 .. TimeLimit
  # one new guest per step, at a cell whose voice is zero
  IF size(agents) < PopulationSize
      cell ← random cell with voice == 0
      IF cell exists THEN add Agent(cell, voice = SNR)
  END IF

  # acoustic field
  noise[0 .. L*L-1] ← 0
  FOR EACH agent a IN agents
      R ← min(int(Influence * a.voice / 100), L/2 - 1)
      FOR dx = -R .. R
          FOR dy = -R .. R
              IF dx == 0 AND dy == 0       THEN continue
              IF |dx| == R AND |dy| == R   THEN continue   # four corners
              d  ← |dx| + |dy|
              tx ← (a.x + dx) mod L
              ty ← (a.y + dy) mod L
              noise[tx,ty] ← noise[tx,ty] + int(a.voice * Influence / 100 / d)
          END FOR
      END FOR
  END FOR

  changed ← false
  FOR EACH agent a IN agents
      perceived ← min(100, noise[a.x, a.y])
      next      ← min(100, perceived + SNR)
      IF next ≠ a.voice
          a.voice ← next
          changed ← true
      END IF
  END FOR

  IF changed THEN callsSinceLastChange ← 0
              ELSE callsSinceLastChange ← callsSinceLastChange + 1
  IF callsSinceLastChange > 40 THEN STOP
END FOR
```

At `seed = 1` this stops at step 99: mean voice 98.98, max uncapped power 305.

---

## 2. Extended walking model

### 2.1 Defaults

```text
L = 100; Population = 44; Influence = 100; SNR = 20; torus
mobility = true; turnTaking = true
groupRadius = 2; maxGroupSize = 4; moveMargin = 1; maxHearing = 200
turnDurationMode = "fixed"      # or "random"
turnLength = 1; turnMin = 1; turnMax = 4
thresholdEnabled = false; threshold = 50; thresholdShare = 0.30
thresholdHysteresis = 5; thresholdSource = "room"
audit = true; trace = true; traceLimit = 2000
```

Both modes use the original wrap-around torus: distance is the shorter way round, sound wraps at the edges, and movement wraps too.

### 2.2 Helpers

```text
distance(a,b) = Manhattan distance on the torus
                min(|dx|, L−|dx|) + min(|dy|, L−|dy|)

attenuation(v,d) = trunc(v * Influence / 100 / d)

power[c] = Σ over guests j with voice[j] > 0 of attenuation(voice[j], distance(c,j))
           # uncapped; own cell receives no self contribution

heardAt(a,x,y) = power[x,y] − attenuation(a.voice, distance((x,y),a.cell))
                 = everything a hears except its own voice

heardFrom(a,b) = attenuation(b.voice, distance(a,b))

signal(a)    = heardFrom(a, interlocutor(a))
competing(a) = max(0, power[a.cell] − signal(a))
viable(a)    = interlocutor exists, interlocutor not silent,
               signal(a) > 0, and signal(a) ≥ competing(a)

canSpeak(a)  = not thresholdStopped(a) and interlocutor(a) exists
```

### 2.3 Initialisation

```text
preplace Population guests on distinct random cells; voice = SNR
no partners at startup: interlocutor = -1 for every guest
thresholdHolders ← random subset of size round(Population * thresholdShare)
                   (all holders share the same threshold)

groups ← ∅; speakers ← ∅; tooLoud ← false for all; step ← 0
```

### 2.4 One step

```text
STEP
  step ← step + 1
  hadInterlocutor[i] ← (interlocutor(i) ≥ 0)   # snapshot before selection

  1) CHOOSE / DROP INTERLOCUTORS
     FOR EACH guest a
         IF a.interlocutor ≥ 0
             b ← a.interlocutor
             IF b is threshold-stopped OR NOT hadInterlocutor[b]
                 a.interlocutor ← -1
         END IF

         IF heardAt(a,a.cell) > maxHearing
             a.tooLoud ← true
             IF a.interlocutor ≥ 0
                 a.interlocutor ← -1
                 events.abandons ← events.abandons + 1
             END IF
             continue
         END IF

         a.tooLoud ← false
         IF a.interlocutor < 0
             a.interlocutor ← loudestHeard(a)
         END IF
     END FOR

     loudestHeard(a): among b ≠ a, b not silent, b.voice > 0,
                      heardFrom(a,b) > 0:
                      maximize heardFrom(a,b);
                      ties: smaller distance, then smaller id;
                      return -1 if none.

  2) MOVE (if mobility), in random order
     FOR EACH guest a
         here ← heardAt(a,a.cell)
         best ← none

         IF here > maxHearing
             # walk toward quiet
             FOR EACH free 4-neighbour c
                 IF heardAt(a,c) < here − moveMargin
                     best ← c with the lowest heardAt(a,c)
             END FOR
         ELSE IF a.interlocutor ≥ 0 AND NOT viable(a)
             b ← a.interlocutor
             dNow ← distance(a,b)
             IF dNow > 1
                 FOR EACH free 4-neighbour c
                     pd ← distance(c,b)
                     IF pd < dNow AND heardAt(a,c) ≤ maxHearing
                         best ← c with smallest pd, then lowest heardAt(a,c)
                 END FOR
             END IF
         END IF
         # a viable conversation stays put

         IF best exists THEN move a to best
     END FOR

  3) POWER
     decisionField ← power recomputed after moves
     # uncapped power; the voice rule later caps only the perceived noise

  4) THRESHOLD STOP (if enabled)
     IF thresholdSource == "room" THEN value ← mean(decisionField)
     FOR EACH holder a
         IF thresholdSource == "local" THEN value ← decisionField[a.cell]
         IF NOT a.thresholdStopped AND value ≥ threshold
             a.thresholdStopped ← true; a.voice ← 0
         ELSE IF a.thresholdStopped AND
                 value < threshold − thresholdHysteresis
             a.thresholdStopped ← false
         END IF
     END FOR

  5) GROUPS
     active ← guests with canSpeak(a)
     units  ← []
     FOR EACH active a, not yet assigned
         b ← a.interlocutor
         IF b active, unassigned, AND
            (distance(a,b) ≤ groupRadius OR viable(a))
             unit ← [a,b]
         ELSE
             unit ← [a]
         END IF
     END FOR

     greedily merge units while:
         group size + unit size ≤ maxGroupSize
         AND every cross-pair distance ≤ groupRadius
     assign groupOf[guest] ← group.id

  6) TURN-TAKING
     IF turnTaking
         FOR EACH group g
             speaker ← member that wasSpeaker last step AND
                       step − turnStartedStep < turnDuration
             IF none
                 speaker ← member with oldest lastSpokeStep
                           (ties: lower id)
                 lastSpokeStep   ← step
                 turnStartedStep ← step
                 IF turnDurationMode == "random"
                     turnDuration ← turnMin + floor(rng()*(turnMax−turnMin+1))
                 ELSE
                     turnDuration ← turnLength
                 END IF
             END IF
             speakers.add(speaker)
         END FOR
     ELSE
         every active guest speaks
     END IF

  7) VOICES
     FOR EACH guest a
         IF NOT canSpeak(a) OR (turnTaking AND a not in speakers)
             a.voice ← 0
         ELSE
             perceived ← min(100, decisionField[a.cell])
             a.voice   ← min(100, perceived + SNR)
         END IF
     END FOR

  8) FINAL POWER + METRICS + AUDIT + TRACE
     power ← recomputed with new voices
     metrics: meanVoice, meanPower, tooLoudFraction, withInterlocutor,
              conversingFraction, meanGroupSize, abandons, dutyCycle, ...
     audit: occupancy, voice grid, one speaker per group, group bounds,
            valid interlocutors, no talking guest without an interlocutor,
            silent threshold holders, group distance (viable link exempt)
     IF trace THEN append per-step agents/groups/speakers; cap at traceLimit
END STEP
```

### 2.5 Conversation metric

```text
conversing(guest) = canSpeak(guest) AND viable(guest)
conversingFraction = conversing guests / all guests
withInterlocutor = guests with interlocutor ≥ 0 / all guests
tooLoudFraction = guests with tooLoud / all guests
```

A threshold-stopped guest, a guest above max hearing, and a guest with no
interlocutor are all non-conversing and silent.

### 2.6 Turn duration

```text
fixed:  turnDuration = turnLength
random: turnDuration = turnMin + floor(rng()*(turnMax−turnMin+1))  # inclusive
```

The duration is drawn when a new speaker takes the floor and is held for that
many steps. Next speaker: oldest `lastSpokeStep`, tie lower id.

---

## 3. Differences from the original

| Original Evolife | Extended walking model |
|---|---|
| 100×100 torus | 100×100 torus |
| one guest added per step | population pre-placed |
| no partners | local interlocutor chosen by loudest audible voice |
| no walking | one-cell walking, max-hearing abandonment |
| no withdrawal | no interlocutor / threshold-stopped ⇒ silent |
| all guests always speak | one speaker per group; group cap 4 |
| no threshold | optional heterogeneous threshold with hysteresis |
| baseline stops after 41 quiet steps | extended runs to target; metrics/audit/trace |

The full original voice rule is preserved in both modes:
`voice = min(100, min(100, noise) + SNR)`.
