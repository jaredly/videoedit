# Plan: Minimum-Width Timeline Geometry

## Objective

Make timeline clips, the playhead, and pointer scrubbing share one responsive,
piecewise pixel layout. A clip whose duration-proportional width is below the
existing `16px` interaction floor must still render at `16px`, and the playhead
at that clip's output-time boundary must align with its rendered edge. Ordinary
clips remain duration-proportional, the full timeline remains visible when the
minimums fit, and timelines with too many clips to fit remain usable through
horizontal overflow.

This is a frontend presentation change. Edited output time, source/output
mapping, preview playback, edit history, export payloads, and native media logic
remain unchanged.

## Planning Inputs

- The task approves a minimum interactive slice width and explicitly requires
  nonlinear playhead positioning when that minimum changes rendered geometry.
- Research measured the current effective floor at `16px`, produced by the
  clip button's two `8px` padding edges. The task's `20px` value is illustrative,
  so implementation retains and names the current `16px` behavior.
- The current mismatch is bidirectional: playhead placement and pointer
  scrubbing are both globally linear while clip rendering is not. Both must use
  the same layout to prevent seek-time jumps.
- Width allocation should fit the viewport by redistributing space from longer
  clips whenever `clipCount * 16px <= trackWidth`.
- When all minimums cannot fit, interaction width takes precedence over fitting;
  timeline content may overflow horizontally, pointer mapping includes the
  scroll offset, and playhead movement keeps its current position visible.
- Browser dimensions must come from the track content box and update through
  the same layout-effect/`ResizeObserver` pattern already used by
  `VideoPreview`.
- Research contains no unanswered `Needs input` items.
- The researched baseline passes `pnpm test` (6 files, 20 tests), `pnpm build`,
  and `pnpm test:e2e` (2 tests).

## Phase 1: Define and Test Piecewise Timeline Geometry

### Files and modules

- Add `src/components/timelineGeometry.ts`.
- Add `src/components/timelineGeometry.test.ts`.
- Read clip output durations through the existing helpers in
  `src/domain/time.ts`; do not modify the domain time module.

### Work

1. Define a named `MIN_TIMELINE_CLIP_WIDTH_PX` constant with the current value
   `16` and a segment/layout type containing, at minimum, clip index,
   `startUs`, `durationUs`, `startPx`, and `widthPx`. The layout should also
   expose total output duration, content width, and whether it overflows its
   viewport when those values simplify integration.
2. Add a pure layout builder that accepts ordered positive output durations and
   a usable viewport width. Keep all media time in integer microseconds while
   allowing fractional CSS pixel positions and widths.
3. For a feasible fixed-width layout (`clipCount * minimum <= viewportWidth`),
   implement floor-constrained proportional allocation:
   - calculate duration-proportional shares from the remaining width and
     duration;
   - freeze every share below `16px` at the minimum;
   - subtract frozen width and duration and repeat until no unresolved share is
     below the floor;
   - distribute the final remaining width proportionally, assigning any
     subpixel remainder to the last unresolved segment so the last boundary is
     exactly the viewport width.
4. When the minimums cannot fit, preserve the current duration-proportional
   baseline for long clips and floor short clips with
   `max(16, viewportWidth * clipDuration / totalDuration)`. Sum those widths to
   produce an explicit scrollable content width instead of silently clipping
   later segments.
5. Add a forward converter from output microseconds to a content-space pixel
   position. Clamp finite input to the timeline bounds, walk cumulative segment
   times, and interpolate within the owning segment. Ensure output time zero is
   pixel zero and the final output time is the final content boundary.
6. Add the inverse converter from a content-space pixel position to output
   microseconds. Clamp to the content bounds, interpolate within the containing
   segment, and round once to an integer before returning. At an exact shared
   boundary, return the cumulative output-time boundary so the existing
   `outputToSource` rule continues to select the following clip.
7. Return a clear empty/null result for unusable inputs rather than permitting
   division by zero or `NaN` styles. Treat empty duration arrays, non-positive or
   non-finite viewport widths, non-positive or non-finite durations, and a
   non-positive total as invalid geometry.

### Error cases

- Empty timelines and a zero-width initial measurement.
- `NaN`, infinity, negative widths, and malformed duration inputs.
- A short clip in the first, middle, or final position.
- Several short clips requiring multiple floor-allocation passes.
- All clips at the minimum, and `clipCount * minimum` exactly equal to or
  greater than the viewport width.
- Negative/beyond-end/non-finite playhead times and pointer positions.
- Exact segment boundaries, the final boundary, fractional CSS pixels, and
  integer-microsecond rounding near a boundary.

### Tests and validation

- Prove a single clip and ordinary multi-clip layouts fill the viewport and
  retain duration proportions when no floor is active.
- Prove a naturally sub-minimum first clip renders at exactly `16px`, its output
  end maps to pixel `16`, and later clips consume the remaining width.
- Repeat floor cases for middle/final clips and multiple simultaneous minimums;
  assert cumulative positions and exact total width.
- Round-trip representative times and pixels through the forward and inverse
  converters, including exact shared boundaries and clamps.
- Cover the infeasible-fit branch and assert every clip remains at least `16px`
  and content width exceeds the viewport deterministically.
- Run `pnpm test -- src/components/timelineGeometry.test.ts` and `pnpm build`.

### Exit gate

The pure layout has one authoritative minimum, produces stable segment
boundaries for both fixed and overflowing timelines, and maps time to pixels and
pixels to time as tested inverses without modifying media-domain code.

## Phase 2: Integrate Responsive Layout, Rendering, and Scrubbing

### Files and modules

- Update `src/components/Timeline.tsx`.
- Update `src/components/TimelineClip.tsx`.
- Update `src/styles.css`.
- Add `src/components/Timeline.test.tsx` if component-level coverage is clearer
  than extending `src/App.test.tsx`; otherwise extend `src/App.test.tsx` with a
  focused geometry interaction.

### Work

1. Measure the `.timeline-track` content width from `clientWidth` in a layout
   effect, update it through a feature-checked `ResizeObserver`, and avoid state
   updates when the measured width has not changed. Disconnect the observer on
   cleanup.
2. Memoize the piecewise layout from the current ordered clip output durations
   and measured width. Recompute after split/delete/speed edits and track
   resizes, but do not add layout state to editor history or media state.
3. Separate the bordered track viewport from a positioned flex content strip.
   Give the inner strip the layout's explicit content width, render the playhead
   relative to that strip, and allow horizontal scrolling only when the layout
   is wider than the viewport. Preserve the current empty-track state and the
   timeline's stable height.
4. Change `TimelineClip` from a percentage-width contract to the segment's
   explicit pixel width. Retain `flex: 0 0 auto`, selection, context-menu,
   labels, titles, colors, and focus behavior.
5. Apply the named `16px` floor explicitly to the rendered clip. Restructure
   horizontal padding into clipped inner label content, or use an equivalent
   style that guarantees padding/intrinsic content cannot enlarge the outer
   button beyond the width produced by the geometry helper. The DOM's actual
   clip edge must equal the helper's cumulative boundary.
6. Replace the percentage playhead style with the forward helper's pixel
   position. Keep the line decorative and full-height, and preserve the current
   visual marker and pointer pass-through behavior.
7. Replace global-ratio scrubbing with the inverse helper. Convert a pointer's
   client coordinate into content space by subtracting the track rectangle's
   left edge and left border, then adding `scrollLeft`; clamp through the helper
   before calling `onSeek`.
8. Preserve the existing seek-then-select sequence: after deriving output time,
   call `onSeek`, pass that same time through `outputToSource`, and select its
   owning clip. Keep primary-button filtering, pointer capture, drag scrubbing,
   pointer cancellation, and right-click behavior unchanged.
9. When the current playhead moves outside an overflowing viewport, adjust
   `scrollLeft` by only the amount needed to reveal it. Do not recenter or move
   the viewport while the playhead remains visible, and avoid a scroll/render
   feedback loop.
10. Provide a deterministic initial state when width is not yet measurable.
    Retain the current percentage rendering as a temporary fallback or withhold
    the geometry-dependent overlay until the layout effect supplies a positive
    width; never emit `NaNpx` or make an empty timeline interactive.

### Error cases

- First render before measurement and environments without `ResizeObserver`.
- Resize while the playhead is inside a minimum-width clip or at a boundary.
- Split, delete, speed edit, undo, or redo changing which clips are floored.
- Empty timeline and deletion of the final clip.
- Pointer positions on either border, outside the track, during capture, and in
  a horizontally scrolled viewport.
- Exact final-time rendering without placing the one-pixel playhead outside the
  visible content boundary.
- Context-click on a clip must still select/open editing without seeking.
- Overflow scrolling must not change output time, clip selection, or history.

### Tests and validation

- Render a timeline with a mocked positive `clientWidth` and a sub-minimum first
  clip; assert clip widths and playhead `left` use the same segment boundary.
- Pointer-scrub within that short clip and assert `onSeek` receives the
  corresponding within-clip output time rather than a global track ratio.
- Assert a pointer on its right edge returns the exact cumulative boundary and
  selects the following clip through the existing boundary rule.
- Trigger the observer with a new width and assert clip geometry and playhead
  update while the `playheadUs` prop remains unchanged.
- Cover overflow content coordinates with a nonzero `scrollLeft` and verify the
  active playhead is revealed without continuous scroll changes.
- Preserve or adapt the existing `App` assertions for midpoint seeking,
  splitting, context-click without playhead movement, speed editing, and empty
  state behavior.
- Run `pnpm test` and `pnpm build`.

### Exit gate

Rendered clip edges, playhead pixels, and scrubbed output time all come from one
layout at initial size and after resize. Ordinary timelines fit exactly;
infeasible minimums are scrollable and remain interactive.

## Phase 3: Add Real-Browser Regression Coverage and Verify

### Files and modules

- Update `tests/e2e/editor.spec.ts`.
- Update Playwright screenshot baselines only if an intentional, reviewed
  layout difference affects an existing screenshot.
- Record completed commands and any environment limitations later in
  `implementation-log.md` during the implementation stage; do not change README
  product documentation for this internal geometry correction.

### Work

1. Add a dedicated short-clip browser scenario or an isolated setup before the
   existing edited workflow. Open the checked-in demo fixture at the `900x620`
   minimum viewport and seek close enough to the start that the first split is
   valid under `MIN_CLIP_DURATION_US` but its natural timeline width is below
   `16px`.
2. Split at that output time and measure real DOM rectangles. Assert the first
   clip is approximately `16px` wide and its right edge aligns with the
   playhead at the first clip's exact output end within the existing `<2px`
   browser tolerance.
3. Click and drag at representative positions inside the minimum-width clip.
   Assert the playhead stays under the pointer and the preview seeks within the
   first clip, proving the browser uses the inverse piecewise mapping rather
   than the former global ratio.
4. Resize the viewport and reassert the short boundary alignment. Also seek in
   a normal-width segment so the test proves responsive redistribution without
   changing the edited output time.
5. Keep the existing midpoint split/playhead assertion. It protects the normal
   proportional path and should continue passing without screenshot churn.
6. Inspect the minimum-size and normal-size screenshots for a stable timeline
   height, visible marker, clipped label content, and absence of unintended
   scrollbars when the minimums fit. Update a baseline only for a deliberate
   visual change caused by the new inner strip.

### Error cases

- Browser subpixel rounding at clip and track borders.
- Media seeking latency for times close to zero; geometry assertions should not
  depend solely on exact decoder frame timing.
- ResizeObserver delivery timing and stale pre-resize element rectangles.
- A native/overlay scrollbar changing available height in an overflowing test.

### Tests and validation

Run the complete frontend gate:

```sh
pnpm test
pnpm build
pnpm test:e2e
```

Review `git diff --check`, inspect the focused code diff, and confirm that no
Rust, persisted state, media command, or generated build artifact entered the
change set. Native `cargo` verification is unnecessary unless implementation
crosses the frontend-only boundary defined by this plan.

### Exit gate

The real browser reproducer passes with a `16px` first clip and an aligned
playhead, scrubbing remains under the pointer, normal timeline geometry remains
stable, and the full frontend verification gate is green.

## Out of Scope

- Changing the `16px` interaction minimum or adding a user setting for it.
- Timeline zoom, zoom controls, general pan/navigation redesign, or a time-scale
  ruler redesign.
- Dragging, trimming, reordering, snapping, transitions, or multiple tracks.
- Changing `clipOutputDurationUs`, `outputToSource`, `sourceToOutput`, edited
  playback scheduling, split invariants, or speed semantics.
- Persisted project/schema changes, undo/redo behavior changes, export payload
  changes, Rust commands, AVFoundation composition/export, and native packaging.
- Unrelated visual restyling or regenerating screenshots that do not change.
- Creating a commit; that belongs to the later task-commit stage.

## Completion Criteria

1. `16px` is an explicit, shared timeline interaction floor rather than an
   accidental consequence of button padding.
2. Any exact output-time clip boundary aligns with the corresponding rendered
   clip edge, including when one or more clips use the minimum width.
3. Pointer scrubbing is the inverse of playhead placement and does not jump away
   from the pointer inside a minimum-width clip.
4. Normal clips remain duration-proportional, the timeline starts at pixel zero
   and ends at its final content boundary, and resize recomputes geometry without
   changing output time.
5. Timelines whose minimum widths cannot fit use explicit horizontal overflow;
   clips remain interactive and playhead/pointer coordinates honor scrolling.
6. Selection, context-click, split/delete/speed edits, undo/redo, preview, and
   export behavior remain unchanged.
7. Focused unit/component coverage and the real-browser short-clip regression
   pass, along with `pnpm test`, `pnpm build`, `pnpm test:e2e`, and
   `git diff --check`.
