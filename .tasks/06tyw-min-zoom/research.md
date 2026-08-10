# Research: Fixed Minimum Width Under Timeline Zoom

## Summary

The regression is isolated to `src/components/timelineGeometry.ts`. The current
implementation builds a minimum-constrained 1x layout and then multiplies every
segment width by zoom. That makes the nominal 16px minimum behave as 32px at 2x,
64px at 4x, and 512px at 32x, even when a clip's duration-proportional share of
the zoomed timeline would be smaller than that multiplied width.

The recommended change is to retain the established total timeline budget:

```text
baseContentWidthPx = max(16px * clipCount, viewportWidthPx)
contentWidthPx = baseContentWidthPx * zoom
```

but run the floor-constrained allocation directly against `contentWidthPx`.
The 16px floor is then applied after zoom determines the available budget. A
clip uses its natural duration-proportional width whenever that share is at
least 16px; only clips below 16px are frozen and the remaining width is
redistributed. This is the smallest change that satisfies the new brief while
preserving the preceding task's content-width, scroll, zoom-control, and ruler
contracts.

No edit-domain, playback, export, native, toolbar, or persistence change is
needed. The piecewise time/pixel conversion remains necessary because some
clips can still be held at the fixed 16px floor.

## Repository State

The worktree contains the complete but uncommitted implementations for
`.tasks/06tx4-squished` and `.tasks/06txe-tl-zoom`. The present task is a direct
revision to the latter and must build on those changes without reverting them.

The current baseline was verified during research:

- `pnpm test`: 9 test files and 44 tests passed.
- `pnpm build`: TypeScript and the Vite production build passed.
- `git diff --check`: passed.

No repository `AGENTS.md` files are present. No external facts or dependencies
are needed for this frontend geometry change.

## Current Behavior

### The allocator already supports a fixed floor

`src/components/timelineGeometry.ts:28-58` contains an iterative
floor-constrained allocator. For a supplied width budget it:

1. Finds unresolved clips whose proportional share is below 16px.
2. Freezes those clips at 16px.
3. Removes their durations and widths from the remaining budget.
4. Repeats until all other clips can use their natural proportional shares.
5. Applies the floating-point correction to the final segment.

This is already the desired allocation behavior. The defect is which budget is
passed to it, followed by the extra scaling step.

### Zoom currently scales a layout whose floor has already been applied

`src/components/timelineGeometry.ts:79-86` calculates the 1x base budget, calls
`fittedWidths` with that base budget, and then multiplies every resulting width
by `zoom`:

```text
baseWidths = fittedWidths(durations, baseContentWidthPx)
widths = baseWidths * zoom
```

Once a short clip has been frozen at 16px, the multiplication turns that floor
into `16px * zoom`. The implementation therefore preserves the 1x distortion
at every zoom level instead of letting extra zoom budget restore the clip's
natural duration-proportional share.

For example, with output durations `[300_000, 9_700_000]`, a 200px viewport,
and 4x zoom:

```text
current 1x allocation:  [16, 184]
current 4x allocation:  [64, 736]
natural 4x shares:      [24, 776]
recommended allocation: [24, 776]
```

The first clip naturally exceeds 16px at 4x, but the current algorithm forces
it to 64px. This is the behavior described by the task.

### Total width and coordinate consumers are already centralized

`Timeline` creates one layout from clip output durations, measured track width,
and zoom (`src/components/Timeline.tsx:34-41`). It uses the layout for:

- ruler tick density and positions (`src/components/Timeline.tsx:42-50`),
- zoom scroll anchoring and playhead reveal (`src/components/Timeline.tsx:84-120`),
- pointer-to-output-time scrubbing (`src/components/Timeline.tsx:122-133`),
- the ruler and clip-strip widths (`src/components/Timeline.tsx:135-170`), and
- clip widths and playhead placement (`src/components/Timeline.tsx:172-191`).

Changing the pure layout is therefore sufficient to propagate the new
geometry consistently. A separate CSS calculation would reintroduce the
rendering/seeking mismatch fixed by `.tasks/06tx4-squished`.

### Zoom anchoring does not require uniform segment scaling

The current anchoring implementation does not actually depend on multiplying
old coordinates by a zoom ratio. When the playhead was visible, it calculates
the old playhead's viewport offset and subtracts that offset from the new
layout's playhead position (`src/components/Timeline.tsx:92-101`). When the
playhead was offscreen, it converts the old viewport center from pixel to time
and that time back through the new layout (`src/components/Timeline.tsx:102-108`).

Those conversions remain correct when individual clips change by different
amounts as they cross the 16px threshold. The component should retain this
time-aware anchoring logic.

### Existing tests encode the behavior being replaced

The following assertions deliberately require uniform multiplication and must
be revised:

- `src/components/timelineGeometry.test.ts:66-82` expects `[16, 184]` at 1x to
  become `[32, 368]` at 2x and every 32x segment to be exactly 32 times its 1x
  segment.
- `src/components/Timeline.test.tsx:136-168` expects the short clip and its
  boundary to move from 16px to 32px at 2x, including a 16px scroll adjustment.
- `src/components/Timeline.test.tsx:237-253` expects a short clip and its ruler
  boundary at 512px under 32x zoom.
- `src/components/timelineRuler.test.ts:47-66` expects the same 2x boundary at
  32px.
- `tests/e2e/editor.spec.ts:53-65` expects the real short clip to double from
  16px to 32px at 2x, and `tests/e2e/editor.spec.ts:113-115` expects 512px at
  32x.

The total-content-width assertions remain valid. At 2x the content still has
twice the established base budget even when a floored segment remains 16px.

## Recommended Geometry

### Allocate once using the final zoomed budget

Keep the existing validation and returned layout shape, then calculate:

```text
minimumContentWidthPx = clipCount * 16px
baseContentWidthPx = max(minimumContentWidthPx, viewportWidthPx)
contentWidthPx = baseContentWidthPx * zoom
widths = fittedWidths(durationsUs, totalDurationUs, contentWidthPx)
```

The existing `fittedWidths` function is safe to use because
`contentWidthPx >= 16px * clipCount` for every valid zoom. Its iterative floor
allocation therefore always has a feasible budget. The final segment
correction should target `contentWidthPx` inside that allocator; a second
post-scaling correction is no longer needed.

The helper parameter currently named `viewportWidthPx` is misleading when the
helper receives a zoomed content budget. Rename that private parameter to
`allocationWidthPx` or `contentWidthPx` so viewport measurement and allocation
budget are not conflated.

### Preserve the total-width contract from the zoom task

This task objects to scaling the minimum-constrained segment widths, not to the
preceding task's explicit total zoom budget. Retain:

```text
contentWidthPx = zoom * max(16px * clipCount, viewportWidthPx)
```

For ordinary timelines where `viewportWidthPx` is the larger term, this is
equivalent to zooming the measured track width. For timelines already
overflowing at 1x because there are many clips, it also preserves the existing
meaning of 2x through 32x and avoids a separate change to scrollbar extent.

### Keep piecewise conversions authoritative

High zoom can release a clip from the floor, but it does not guarantee that all
clips are natural. For `[100_000, 9_900_000]` in a 200px viewport:

```text
1x budget 200px:  [16, 184]
2x budget 400px:  [16, 384]
4x budget 800px:  [16, 784]
32x budget 6400px: [64, 6336]
```

The first clip remains at 16px until its natural share reaches that value, then
grows proportionally. `outputTimeToPixel` and `pixelToOutputTime` must continue
to consume the resulting segments. No globally linear percentage shortcut is
valid while any floor remains active.

The explicit `minWidth: 16` rendered by `TimelineClip` should remain as a
defensive presentation constraint. Correct geometry will always supply widths
at or above that value, so CSS should not alter the calculated row.

## Ruler and Interaction Effects

The ruler code needs no algorithm change. `selectTimelineTickIntervalUs` uses
the least-dense segment scale, and `createTimelineTicks` maps each exact tick
through `outputTimeToPixel`. Both automatically adapt to the reallocated
segments.

Expected tick intervals or coordinates can change because the least-dense
segment may receive a different width. Tests should assert alignment with the
new layout rather than retain old uniformly-scaled coordinates. The tick
formatting, visible-range cap, and ruler/track scroll synchronization are
unaffected.

Zoom anchoring can also yield different numeric `scrollLeft` values. For a
clip that remains 16px from 1x to 2x, a playhead at its boundary stays at the
same content coordinate, so preserving its viewport coordinate requires no
16px scroll shift. Tests should verify preserved time or viewport position,
not the old assumption that every coordinate doubles.

## Alternatives Considered

### Scale the 1x layout and clamp each result to at least 16px

This is the current behavior for all valid zoom values because scaled widths
are already at least `16px * zoom`. Applying `max(16, baseWidth * zoom)` cannot
release a clip from the inflated floor and does not solve the task.

### Multiply natural widths, then clamp each independently

Calculating `max(16px, durationShare * contentWidthPx)` for every clip is
simple, but the widths can sum to more than `contentWidthPx`. That changes the
scroll budget and leaves the final timeline boundary inconsistent. The existing
iterative allocator is preferable because it redistributes space from longer
clips and preserves the exact content total.

### Change total width to `max(16px * clipCount, zoom * viewportWidthPx)`

This formula treats the minimum-only overflow budget as invariant under zoom.
It is a coherent alternative, but it changes behavior beyond the reported
problem: when `16px * clipCount` exceeds the viewport, early zoom levels could
produce no size change at all. It also replaces the explicit total-width
contract from `.tasks/06txe-tl-zoom`. The current brief only asks to keep the
per-slice floor at 16px, so retaining the existing total budget is the safer
and narrower choice.

### Use globally proportional geometry once zoom is above 1x

This would make duration ratios natural but allow sufficiently short clips to
fall below 16px, directly violating the task. The floor-constrained piecewise
model is still required at every zoom.

### Implement the minimum only in CSS

CSS `min-width` would change the rendered clips without updating the playhead,
ruler, scrub inverse, or scroll anchoring. That recreates the original defect
documented in `.tasks/06tx4-squished` and is not viable.

## Test Strategy

### Pure geometry

- Retain 1x proportional, 1x floor, exact overflow-budget, inverse mapping,
  clamping, fractional correction, and invalid-input coverage.
- Replace the uniform-scaling test with allocation-at-zoom tests.
- Prove a clip can stay at 16px across lower zoom levels.
- Prove a clip whose natural zoomed share exceeds 16px receives that natural
  width rather than `16px * zoom`; `[300_000, 9_700_000]` at 200px and 4x gives
  a direct `[24, 776]` regression case.
- Prove a formerly floored clip crosses the threshold continuously and that
  all segment widths still sum exactly to `contentWidthPx`.
- Retain the exact total-width expectations at 1x, 2x, and 32x.
- Round-trip times through a zoomed reallocated layout, including the boundary
  of a clip that has just become natural.

### Component and ruler

- Update short-clip width, playhead, tick, and scroll expectations to the new
  piecewise positions.
- Retain visible-playhead and viewport-center anchoring coverage; add or revise
  a multi-clip case so it proves time-aware anchoring under nonuniform changes.
- Keep ruler interval, formatting, visible-range, and synchronization coverage.
- Assert ruler ticks and the playhead still share the same boundary after a
  clip leaves the 16px floor.

### Browser

- Keep the real near-start split at 16px under low zoom and verify scrubbing
  still agrees with the displayed clip.
- Replace the 2x and 32x hard-coded multiplied-minimum expectations with values
  derived from the zoomed proportional budget and 16px floor.
- Add or adjust a zoom level where the clip's natural width is above 16px, and
  prove it is not `16px * zoom`.
- Retain total content-width, ruler synchronization, high-zoom tick alignment,
  resize, and scrolled-scrub assertions.

The 1x editor appearance is unchanged, so the existing screenshot baselines
should remain valid unless browser verification exposes an unrelated visual
difference. Verification after implementation should run `pnpm test`,
`pnpm build`, `pnpm test:e2e`, and `git diff --check`.

## Compatibility and Migration

There is no persisted-data, media-domain, native-command, or export migration.
Zoom remains view-only integer state from 1x through 32x. The toolbar controls,
new-media reset behavior, viewport measurement, and scroll ownership remain
unchanged.

At 1x, every layout is identical to the current implementation because the
same allocator receives the same base budget. Only zoomed layouts containing a
clip that was floor-constrained at 1x change. Ordinary layouts where every 1x
clip is already proportional also remain uniform under zoom, since reallocating
a feasible all-natural layout produces the same scaled proportions.

The behavioral change is therefore limited to the intended case: zoomed
timelines with at least one short clip. Clip boundaries, playhead positions,
ruler ticks, scrubbing, and scroll anchors move together through the shared
layout, so there is no compatibility split among interaction paths.

## Design Decisions

### Decisions made

#### Apply the 16px floor after determining the zoomed budget

Rationale: 16px is the interaction minimum, while zoom should let a clip return
to its natural duration-proportional share as soon as that share exceeds 16px.

Implementation consequence: call the existing floor-constrained allocator
with `contentWidthPx`; do not multiply already-allocated segment widths.

#### Preserve the existing total-content-width formula

Rationale: the reported defect concerns inflated segment minimums, and the
preceding zoom task explicitly established
`zoom * max(16px * clipCount, viewportWidthPx)` as the scroll budget.

Implementation consequence: keep `baseContentWidthPx`, `contentWidthPx`, zoom
bounds, and overflow semantics unchanged while changing only segment
allocation within that budget.

#### Keep one piecewise layout authoritative

Rationale: a fixed minimum makes pixel/time scale local to each segment until
all clips are natural. Rendering and every interaction must agree on those
boundaries.

Implementation consequence: retain `outputTimeToPixel` and
`pixelToOutputTime` for clips, playhead, ruler ticks, scrubbing, and zoom
anchoring; do not add CSS-only or globally linear geometry.

#### Retain time-aware zoom anchoring

Rationale: segment widths will no longer change uniformly, but the existing
anchor logic already maps the visible playhead or viewport-center time through
the old and new layouts.

Implementation consequence: update numeric expectations in tests without
replacing the current anchoring algorithm.

#### Limit implementation scope to frontend geometry and its regressions

Rationale: zoom does not alter clip data, edited output duration, preview
playback, history, persistence, or export.

Implementation consequence: update the geometry helper and affected unit,
component, ruler, and browser assertions; do not change domain or native code.
