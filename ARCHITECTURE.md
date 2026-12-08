# Architecture

How Attacca (this repo's DNA music player) is put together, for reading the code without help. [README.md](README.md) covers running it; [the design write-up](DNA%20Music%20Player%20App%20Design%20Write-up.md) the ideas behind it; [CHANGELOG.md](CHANGELOG.md) what changed when. This file explains **how the code works**.

**Suggested reading order:**

1. This file.
2. [src/core/types.ts](src/core/types.ts): `NoteEvent` is the idea everything else hangs on.
3. [src/core/mappings.ts](src/core/mappings.ts) and [src/core/playhead.ts](src/core/playhead.ts): DNA becomes notes, and notes become a position in the DNA again.
4. [src/audio/engine.ts](src/audio/engine.ts): playback and the one clock.
5. [src/main.ts](src/main.ts), section by section (it's split by `// ----------` headings).
6. One scene: [src/visual/helix.ts](src/visual/helix.ts) is the simplest; [towerScene.ts](src/visual/towerScene.ts) the richest.

---

## 1. The big picture

A **single-page browser app** with no server. A DNA sequence goes in (a built-in sample, pasted text or a FASTA file); music and a 3D scene come out, kept in time by one shared playhead. Nothing is uploaded.

```mermaid
flowchart LR
  input["Sample gene,<br/>pasted text or FASTA file"] --> fasta["fasta.ts<br/>parse + clean to A/C/G/T/N"]
  fasta --> seq["sequence"]
  seq --> sig["signature.ts<br/>picks key, scale, tempo,<br/>instrument, beat"]
  seq --> map["mappings.ts<br/>sequence → NoteEvent[]"]
  sig --> map
  seq --> protein["protein.ts + fold.ts<br/>protein, rough fold"]
  map --> engine["audio/engine.ts<br/>Tone.js transport = the clock"]
  map --> drums["core/drums.ts → audio/drums.ts"]
  drums --> engine
  engine -- "currentBeat() every frame" --> playhead["playhead.ts<br/>beat → base position"]
  playhead --> views["visual/*<br/>helix, gene → protein, tower"]
  playhead --> strip["ui/strip.ts<br/>sequence strip"]
  protein --> views
```

| Folder | What it holds | Depends on |
|---|---|---|
| [src/core](src/core) | Pure logic: parsing, genetic code, music theory, mappings, signature, drums patterns, protein, fold, playhead maths. All unit tested | nothing (no browser, no libraries) |
| [src/audio](src/audio) | Playback with Tone.js: the engine, instruments, drum kit, the iOS audio unlock | core, Tone.js |
| [src/visual](src/visual) | Three.js scenes and the shared look (colours, materials) | core, three.js |
| [src/ui](src/ui) | The scrolling sequence strip | core |
| [src/main.ts](src/main.ts) | Wires it all together: state, controls, loading, the render loop | everything |
| `@jchalmers811/*` | Your component library (buttons, selects, tokens, brands), from GitHub Packages | |

The split matters: **`core` knows nothing about sound or pictures**. That's why it can be tested in Node, and why a new mapping or scene doesn't touch the others.

---

## 2. Folder map

```
index.html               the page: controls, scene container, settings panel
src/
  main.ts                wiring (sections: Look, DOM, State, Views, Sequence loading,
                         Sound signature, Mapping, Playback, Render loop, Events, Settings, Start)
  core/
    types.ts             Base, NoteEvent, MusicSettings, MappingResult
    fasta.ts             FASTA / plain text → cleaned records
    genetics.ts          codon table, amino acids, start/stop codons
    music.ts             scales, keys, MIDI note maths
    mappings.ts          the three mappings: base, codon, amino acid
    signature.ts         the sequence chooses its own sound
    drums.ts             drum patterns and where hits fall
    playhead.ts          beat ↔ event ↔ base position (binary searches)
    protein.ts           translation, rough secondary structure, property classes
    fold.ts              an illustrative 3D fold with a recorded trajectory
    samples.ts           built-in genes (insulin etc.)
    *.test.ts            Vitest unit tests
  audio/
    engine.ts            AudioEngine: load, play, pause, seek, currentBeat
    instruments.ts       synth voices
    drums.ts             drum synths
    unlock.ts            iOS silent-switch workaround
  visual/
    helix.ts             the double helix view
    geneScene.ts         gene → protein view (2.5D)
    towerScene.ts        3D tower view; towerLooks.ts holds its swappable looks
    proteinChain.ts      the growing, folding protein shared by both protein views
    machines.ts          RNA polymerase and ribosome models
    look.ts              how DNA is coloured: classic, ember, spectral
    sceneUtils.ts        shared three.js helpers
  ui/strip.ts            scrolling sequence strip
prototypes/              standalone HTML experiments (not part of the build)
```

---

## 3. The central idea: one playhead

Everything in sync comes down to one rule: **the audio transport is the only clock, and every picture is a function of it.** No timers or frame counters drive the visuals.

```mermaid
sequenceDiagram
  participant RAF as requestAnimationFrame
  participant E as AudioEngine
  participant P as playhead.ts
  participant V as Active view
  participant S as Strip

  loop every frame
    RAF->>E: currentBeat()
    E-->>RAF: beat (from Tone's transport)
    RAF->>P: positionAt(events, beat, readingStart)
    P-->>RAF: { pos (base index), index (event), sinceOnset }
    RAF->>V: render(pos, highlight, time)
    RAF->>S: update(pos, highlight)
  end
```

Why this works:

- **Every `NoteEvent` remembers its source bases** (`start`, `length`). So "which note is playing" and "which base is under the playhead" are the same question.
- **Times are in beats, not seconds.** Changing tempo just changes how fast the transport moves; no events are rebuilt.
- **Seeking is free.** Jump the transport and the next frame draws the scene for that position, because every scene is computed from `pos`. Only ambient motion (sway, orbit, drift) uses wall-clock time.
- **Lookups are binary searches** in [playhead.ts](src/core/playhead.ts), so a long gene costs no more per frame than a short one.
- **The engine schedules lazily** ([engine.ts](src/audio/engine.ts)): it looks one sixteenth-note cell ahead at a time, so a long sequence isn't scheduled all at once.

---

## 4. From DNA to music

```mermaid
flowchart TB
  seq["cleaned sequence"] --> frame{"mapping uses<br/>a reading frame?"}
  frame -- "base mode" --> base["one note per base<br/>(A, C, G, T → scale degrees)"]
  frame -- "codon / amino-acid mode" --> start["resolveReadingStart:<br/>first ATG, or frame 1–3"]
  start --> codon["one note per codon<br/>(64 codons or 20 amino acids → scale)"]
  base & codon --> events["NoteEvent[] in beats"]
  sig["sound signature"] -- "key, scale, tempo,<br/>instrument, beat" --> events
  events --> engine["AudioEngine"]
  events --> drumhits["drumHits(beat pattern, events)"] --> engine
```

- **Mappings** ([mappings.ts](src/core/mappings.ts)) are pure functions `(sequence, settings) → MappingResult`. Adding one means adding an entry to `MAPPINGS`; audio and visuals don't change.
- **The sound signature** ([signature.ts](src/core/signature.ts)) lets each sequence pick its own sound from measurable properties (GC content, amino-acid make-up…). It's designed so **similar sequences sound similar**: smooth properties rather than a checksum, option lists ordered so neighbours sound alike, and cut-offs taken from how real human genes spread. Each choice comes with a reason, shown in "Why it sounds like this". The user can override any of them.
- **Drums** follow the mapping, sequence and key, so they're rebuilt whenever those change ([core/drums.ts](src/core/drums.ts) decides where hits go; [audio/drums.ts](src/audio/drums.ts) makes the sounds).

---

## 5. From DNA to pictures

Three views share one container; only the active one renders.

| View | File | What it shows |
|---|---|---|
| **Helix** | [helix.ts](src/visual/helix.ts) | An idealised B-DNA double helix, drawn as instanced meshes in a sliding window around the playhead |
| **Gene → protein** (default) | [geneScene.ts](src/visual/geneScene.ts) | DNA → RNA polymerase → mRNA → ribosome → a protein that grows and folds |
| **Tower** | [towerScene.ts](src/visual/towerScene.ts) | The same story as a 3D tower: upright supercoiled DNA, mRNA spiralling down, a circling camera |

- **The protein** comes from translating the reading frame ([protein.ts](src/core/protein.ts)). [fold.ts](src/core/fold.ts) makes a rough, deterministic fold (one bead per amino acid, a small simulation) and **records the whole trajectory**, so the scene can show the fold at any playhead position. It's illustrative, not a structure prediction. Folds are cached per sequence.
- **Looks** ([look.ts](src/visual/look.ts)): classic (solid beads, the default), ember and spectral (glass looks for the dark theme), designed in the 3D Effect Lab repo. `?look=` in the URL overrides the saved choice.
- **Brand and theme** come from the component library's tokens; `?brand=` and `?theme=light` try others.

---

## 6. State and controls

There's no framework: [main.ts](src/main.ts) holds one `state` object and plain functions that update the page.

```mermaid
flowchart LR
  ctrl["Control changed<br/>(mapping, key, tempo, beat…)"] --> st["update state"]
  st --> remap["remap(keepPosition)"]
  remap --> res["mapping.map() → result"]
  res --> eng["engine.load(events)<br/>engine.loadDrums(...)"]
  res --> vis["helix markers, strip data,<br/>protein chain"]
  remap --> sync["syncControls(): labels, biology panel,<br/>'Why it sounds like this'"]
```

- `remap(true)` keeps the playhead on the same base when a setting changes, by finding the event that contains it and seeking there.
- The view and look choices are remembered in `localStorage`; nothing else is stored.
- **Audio start-up**: browsers only allow audio after a user gesture. On the first tap or key press anywhere, the engine wakes the audio output and builds its synths, so pressing Play starts straight away. [unlock.ts](src/audio/unlock.ts) also stops the iPhone silent switch from muting it.

---

## 7. Input safety

The app takes text from files and the clipboard, so:

- [fasta.ts](src/core/fasta.ts) keeps only A, C, G, T, N (U becomes T; ambiguous IUPAC codes become N). Everything else is counted and reported, never kept.
- Only the cleaned sequence and the app's own labels are ever inserted as HTML. A FASTA header (free text from the file) is shown through `textContent` or the component library's templates, which escape it.
- Files over 300 MB are refused, and very long sequences are truncated with a warning.

---

## 8. Build, test and deploy

- **Vite** builds `index.html` + `src/main.ts` into `dist/`, with relative paths so it works under GitHub Pages' `/<repo>/` sub-path ([vite.config.ts](vite.config.ts)).
- **Vitest** runs the `src/**/*.test.ts` unit tests in Node: mappings, playhead, signature, drums, protein ([core.test.ts](src/core/core.test.ts) and friends). The scenes and audio are checked by eye and ear.
- **GitHub Actions** ([deploy.yml](.github/workflows/deploy.yml)): every pull request runs tests and the build; every push to `main` also deploys to GitHub Pages. Installing `@jchalmers811/*` needs this repo to have read access on each package's settings page.

---

## 9. Things to trace yourself

1. You press Play, then drag the progress bar to halfway. Follow the code from the drag to the helix redrawing: which functions run, and why doesn't anything get out of sync?
2. Change the tempo from 110 to 140 while playing. Which events are rebuilt, and which aren't?
3. Paste a sequence with no `ATG`. What reading frame does the amino-acid mapping use, and what does the biology panel say?
4. Change one base in the insulin sample. Which parts of the sound signature might change, and why only a little?
5. Add a fourth mapping. Which files need changing, and which don't?
6. Switch to the tower view mid-song. What decides what the protein looks like at that moment?

## Glossary

- **FASTA**: a plain-text format for sequences: a `>` header line, then the bases.
- **Codon**: three bases that code for one amino acid (or "stop"). **Reading frame**: which base the codons start counting from.
- **ATG**: the usual start codon.
- **NoteEvent**: one note (or rest) with its time in beats and the bases it came from.
- **Transport**: Tone.js's musical clock; here the single source of time.
- **Sound signature**: the key, scale, tempo, instrument and beat a sequence picks for itself.
- **Instanced mesh**: three.js drawing many copies of one shape in a single call; how the helix stays fast.
- **B-DNA**: the common right-handed form of the double helix.
