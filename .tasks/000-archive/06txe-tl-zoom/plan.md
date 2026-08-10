# Plan: Timeline Zoom, Horizontal Scroll, and Time Ruler

## Objective

Add explicit 1x-32x timeline zoom while preserving the existing 16px minimum
slice width and the shared piecewise geometry used by clips, the playhead, and
pointer scrubbing. At zoom `z`, the inner strip must have the exact width:

```text
z * max(16px * clipCount, timelineTrack.clientWidth)
```

The 1x minimum-constrained layout must scale uniformly so every clip and
boundary doubles at 2x. The bordered track remains the single horizontal
scroll viewport, zooming preserves the user's viewing context, and the ruler
above it displays synchronized 0.1-second, 1-second, 1-minute, or 1-hour ticks
at a readable density.

This is frontend view behavior. Clip data, edited output time, preview
playback, history, export payloads, native commands, and persisted state remain
unchanged.

## Planning Inputs

- The completed but uncommitted `.tasks/06tx4-squished` implementation is the
  required base. Retain its `Timeline`, `TimelineClip`, CSS, geometry, and test
  changes rather than rebuilding from `HEAD` or reverting them.
- The user's inline research revision overrides the brief's literal
  `window.innerWidth`: use measured `.timeline-track.clientWidth` as the 1x
  viewport budget.
- `#slots` means `state.clips.length`; the repository has no separate timeline
  slot abstraction.
- Build a valid 1x layout over
  `max(16px * clipCount, track.clientWidth)`, then multiply its widths and
  offsets by zoom. Do not reallocate minimums at each zoom and do not use a CSS
  scale transform.
- Zoom levels are integer values from 1 through 32, default to 1 for newly
  opened media, and remain outside `EditState` and undo/redo history.
- A visible playhead should retain its viewport coordinate across zoom; when
  it is offscreen, preserve the time at the viewport center instead.
- Tick interval selection uses the least-dense segment's local pixel/time
  scale and a 60px target. This is the operative choice from the detailed
  ruler research and the dedicated 60px design decision.
- Tick positions must use `outputTimeToPixel`; the layout is piecewise when
  minimum-width clips redistribute the 1x budget.
- Keep one user-controlled horizontal scroller and mirror its `scrollLeft` to
  a non-interactive ruler viewport.
- Research contains no `Needs input` section or unanswered decisions.
- The researched worktree baseline passes `pnpm test` (8 files, 30 tests) and
  `pnpm build`; the prerequisite task's implementation log records a passing
  Playwright suite.

## Phase 1: Extend Pure Zoom Geometry and Ruler Calculations

### Files and modules

- Update `src/components/timelineGeometry.ts`.
- Update `src/components/timelineGeometry.test.ts`.
- Add `src/components/timelineRuler.ts`.
- Add `src/components/timelineRuler.test.ts`.
- Continue using `clipOutputDurationUs` and `formatTime` from
  `src/domain/time.ts` without changing media-domain semantics.

### Work

1. Define shared `MIN_TIMELINE_ZOOM = 1` and `MAX_TIMELINE_ZOOM = 32`
   constants near the presentation geometry so layout validation and toolbar
   bounds cannot drift. Keep `MIN_TIMELINE_CLIP_WIDTH_PX = 16` authoritative.
2. Replace `createTimelineLayout(durationsUs, viewportWidthPx)` with a named
   options contract containing `viewportWidthPx` and `zoom`. Validate the
   viewport, positive safe-integer durations and total, and integer zoom range;
   return `null` for unusable geometry as today.
3. Calculate the 1x base width as
   `max(MIN_TIMELINE_CLIP_WIDTH_PX * durationsUs.length, viewportWidthPx)`.
   Always run the existing iterative floor-constrained allocation over that
   feasible base width. Remove the special branch that separately floors
   duration-proportional viewport shares and can exceed the requested budget.
4. Apply floating-point correction to the final base segment so base widths
   sum exactly to the base width. Multiply every base width and cumulative
   start by zoom, and guarantee `contentWidthPx === baseWidthPx * zoom` at the
   final boundary.
5. Define `overflowing` from actual content versus viewport width. At 1x it is
   false when all 16px floors fit and true when `16px * clipCount` exceeds the
   track; every zoom above 1x is scrollable for a positive viewport.
6. Keep `outputTimeToPixel` and `pixelToOutputTime` as the only forward/inverse
   conversions. Confirm they continue to clamp finite inputs, preserve exact
   shared boundaries, round pointer-derived time once, and operate on scaled
   segments without a second zoom factor.
7. In `timelineRuler.ts`, define the ordered tick intervals
   `100_000`, `1_000_000`, `60_000_000`, and `3_600_000_000` microseconds plus
   `MIN_TIMELINE_TICK_SPACING_PX = 60`.
8. Select the first interval whose separation is at least 60px at the layout's
   smallest `segment.widthPx / segment.durationUs`; fall back to 1 hour if even
   that scale is denser. Return a safe empty result for a missing/invalid
   layout rather than dividing by zero.
9. Add pure tick generation that starts at an exact interval multiple,
   positions every time with `outputTimeToPixel`, and can restrict generation
   to a supplied visible content range plus one-tick buffer. Include zero when
   visible and include the exact final time only when it is a regular interval
   or has enough pixel clearance from the preceding label.
10. Add timeline-specific label formatting. Use one decimal for 0.1-second
    ticks and the existing `MM:SS`/`H:MM:SS` convention for whole-second,
    minute, and hour ticks. Keep labels deterministic at hour/minute rollovers.

### Error cases

- Empty duration arrays and the initial zero-width measurement.
- Non-finite or non-positive viewport widths.
- Zoom below 1, above 32, non-integer, `NaN`, or infinity.
- Invalid clip durations, total-duration overflow, and fractional CSS pixels.
- `16px * clipCount` below, equal to, and above viewport width.
- One or several base-floor clips, including an all-minimum layout.
- Exact segment and timeline boundaries at 1x, 2x, and 32x.
- Tick thresholds immediately below and at 60px for all four intervals.
- A long compressed segment whose local scale is below the layout average.
- A final partial interval, an interval exactly at the end, and an extreme
  duration whose complete tick set would be too large to render.

### Tests and validation

- Update ordinary and minimum-width geometry tests to use the options API and
  prove 1x behavior remains unchanged when all floors fit.
- Change the existing 40px/[1,1,8] overflow expectation from 64px to the exact
  48px base with three 16px clips; prove 2x produces three 32px clips and a
  96px total.
- Assert 2x and 32x widths, offsets, playhead positions, and final boundaries
  are exact multiples of the same 1x layout.
- Retain round-trip, clamp, invalid-input, and integer-microsecond tests for the
  scaled layout.
- Unit-test every ruler threshold, least-dense-segment selection, time label,
  piecewise tick position, final-label collision rule, and visible-range guard.
- Run focused tests for both pure modules and `pnpm build` before integration.

### Exit gate

One pure layout returns the exact track-based zoom budget, uniformly scales all
piecewise geometry, and supplies tested ruler intervals/ticks without changing
domain time functions.

## Phase 2: Add View State, Zoom Controls, and Scroll Anchoring

### Files and modules

- Update `src/App.tsx`.
- Update `src/App.test.tsx`.
- Update `src/components/EditToolbar.tsx`.
- Update `src/components/Timeline.tsx`.
- Update `src/components/Timeline.test.tsx`.
- Update the toolbar/zoom rules in `src/styles.css`.

### Work

1. Add `timelineZoom` state to `App`, initialized to
   `MIN_TIMELINE_ZOOM`. Reset it to 1 when `session.media?.mediaId` changes so
   opening another video gets the documented default. Do not put it in
   `useEditorState`, history, dirty-edit checks, or export inputs.
2. Pass the current zoom and a bounded change callback to `EditToolbar` and the
   zoom value to `Timeline`. Clamp and normalize requested values at the view
   state boundary even though the UI emits integers.
3. Extend `EditToolbar` with a right-aligned `Timeline zoom` control: a native
   1-32 integer range, stable-width numeric output (`1x` through `32x`), and
   `ZoomOut`/`ZoomIn` icon-only buttons from `lucide-react`. Give the range an
   accessible label/value text, title the buttons, and disable buttons at the
   lower/upper bounds.
4. Keep the control operable while no clip is selected; zoom is a timeline
   view setting, unlike speed. Ensure the new visible `2x` output does not make
   speed preset button queries ambiguous by retaining distinct roles and
   accessible names.
5. Update `Timeline` to pass `{ viewportWidthPx: trackWidthPx, zoom }` into the
   new layout API. Continue measuring `clientWidth` in a layout effect and
   avoid redundant state changes. Retain `ResizeObserver`; when it is absent,
   install and clean up a window `resize` listener that remeasures the track.
6. Track the previous layout and zoom in refs so the layout effect can
   distinguish a zoom change from playback, clip edits, or resize. Before
   replacing the scroll position, map the prior visible context:
   - if the old playhead pixel lies within the old visible range, keep its
     viewport offset under the new layout;
   - otherwise convert the old viewport center through `pixelToOutputTime` and
     place that time at the new viewport center with `outputTimeToPixel`;
   - clamp to `[0, contentWidthPx - clientWidth]`.
7. Centralize programmatic scroll assignment so zoom anchoring, non-overflow
   reset, and playback playhead reveal all update the same track position and
   can notify the ruler integration in Phase 3. Preserve the existing behavior
   that reveals an offscreen playhead without seeking or changing selection.
8. Keep pointer scrubbing in content coordinates
   (`clientX - bounds.left - clientLeft + scrollLeft`) and feed it directly to
   `pixelToOutputTime`; do not divide coordinates by zoom separately.
9. Style the zoom group within the existing 46px toolbar row. Use
   `margin-left: auto`, stable icon/range/output dimensions, existing colors
   and border radii, and a range width that fits alongside edit/speed controls
   at the 760px app minimum without overlap or text clipping.

### Error cases

- Opening the first video, reopening the same media ID, and opening a different
  media ID after zooming.
- Range values delivered as strings, out-of-range values, and repeated bound
  button clicks.
- Zoom change before the track has a nonzero measurement or before layout is
  available.
- Visible playhead at the left/right viewport edge, offscreen playhead, and
  playhead at output start/end.
- Zooming in and out with nonzero scroll, including clamping near content end.
- Layout changes caused by split/delete/speed edits during a non-1x view.
- `ResizeObserver` unavailable and listener cleanup on unmount.
- Minimum-width overflow at 1x and ordinary zoom overflow above 1x.

### Tests and validation

- Extend `App.test.tsx` to prove zoom starts at 1, toolbar range/buttons update
  view state, edit history controls remain independent, and a different media
  item resets zoom to 1.
- Add focused toolbar assertions for accessible names, numeric output, button
  disabled states, range keyboard/change behavior, and selection-independent
  availability.
- Extend `Timeline.test.tsx` with a `zoom` prop and assert exact 1x/2x clip,
  content, and playhead widths from a mocked `clientWidth`.
- Test visible-playhead and offscreen-center anchoring in both zoom directions,
  including clamped start/end positions.
- Retain and adapt resize, scrolled scrubbing, exact following-clip selection,
  and playhead reveal coverage under the new exact overflow allocation.
- Exercise the no-`ResizeObserver` fallback without leaking a resize listener.
- Run the complete Vitest suite and `pnpm build` after this phase.

### Exit gate

The accessible toolbar controls drive bounded view-only zoom, every rendered
timeline coordinate uses the scaled layout, and zoom changes preserve useful
context without breaking scrolling, scrubbing, selection, or playback reveal.

## Phase 3: Render and Synchronize the Piecewise Time Ruler

### Files and modules

- Update `src/components/Timeline.tsx`.
- Update `src/components/Timeline.test.tsx`.
- Use the new `src/components/timelineRuler.ts` helpers and tests from Phase 1.
- Update ruler/track rules in `src/styles.css`.

### Work

1. Replace the fixed `0:00 / EDITED TIMELINE / duration` row with a
   non-interactive `.timeline-ruler` viewport and positioned
   `.timeline-ruler-content` strip whose explicit width equals
   `layout.contentWidthPx`.
2. Add a ruler ref. On every track scroll, mirror `track.scrollLeft` to the
   ruler viewport immediately so ticks and clips remain aligned without a
   second user-controlled scrollbar or a render-dependent CSS transform.
3. Reuse the centralized programmatic-scroll path from Phase 2 so playhead
   reveal and zoom anchoring also synchronize the ruler, including in JSDOM
   where assigning `scrollLeft` may not emit a browser scroll event.
4. Memoize the chosen interval from the current layout. Render tick elements at
   the absolute pixel positions returned by the pure ruler helper; do not use
   equal-width flex children or a global `time / total` percentage.
5. Keep a lightweight visible-scroll offset for tick generation. Normally the
   60px density bounds DOM count; when the 1-hour fallback would exceed a
   defensive maximum, generate only ticks intersecting the visible content
   range plus one interval on each side. Throttle scroll-driven React updates
   with `requestAnimationFrame` if continuous native scrolling causes more
   than one update per frame, and cancel pending work on unmount.
6. Render a start-aligned zero label, centered interior labels, and an
   end-aligned terminal label only when the helper reports sufficient
   clearance. Preserve marks even when a terminal text label is omitted for
   collision avoidance.
7. Match the ruler content origin to the track's inner border edge. Keep the
   ruler at its current compact height, use 9px non-scaling text, prevent tick
   labels from intercepting pointer input, and leave room for the native
   horizontal scrollbar without changing the timeline panel's stable height.
8. Preserve the empty-track state: with no layout, render no calculated ticks
   and no invalid width/position styles.

### Error cases

- Initial render before track measurement and an empty clip list.
- Track scroll from user input versus scroll assigned by zoom/playback effects.
- Scroll position at zero, fractional positions, and the maximum scroll edge.
- Tick exactly on a minimum-width clip boundary and ticks inside a floor clip.
- 0.1-second labels across a second/minute boundary and hour-scale labels.
- Ruler label overflow at the first/final tick and narrow viewports.
- Extreme-duration virtualization, rapid scroll events, stale animation frames,
  and layout changes while a scroll update is pending.

### Tests and validation

- Assert the fixed title/duration row is gone and the ruler content width
  matches timeline content at 1x, 2x, and minimum-width overflow.
- Verify expected interval/labels at representative zooms and prove a tick at a
  piecewise clip boundary shares the playhead/clip pixel coordinate.
- Fire user scroll events and programmatic reveal/zoom changes; assert ruler
  and track `scrollLeft` remain equal.
- Verify tick generation updates to the visible range in the guarded extreme
  case and does not leave a scheduled frame after unmount.
- Check that ruler rendering does not change `onSeek`/`onSelect` calls and that
  track pointer capture/scrubbing remain intact.
- Run `pnpm test` and `pnpm build` before browser validation.

### Exit gate

The ruler shows readable, correctly formatted ticks at the current zoom, every
mark shares the piecewise timeline coordinate system, and user/programmatic
horizontal scrolling keeps ruler, clips, and playhead synchronized.

## Phase 4: Browser Workflow, Visual Review, and Full Gate

### Files and modules

- Update `tests/e2e/editor.spec.ts`.
- Review and deliberately update affected files under
  `tests/e2e/editor.spec.ts-snapshots/`.
- Do not change Rust/native files or generated build output.

### Work

1. Extend the existing near-start minimum-width workflow at the 900px viewport.
   Record the actual track `clientWidth`, assert 1x content equals
   `max(16px * clipCount, clientWidth)`, and retain the 16px clip-edge/playhead
   alignment and within-clip scrub assertions.
2. Operate the accessible zoom control at 2x. Assert content width doubles,
   the former 16px slice becomes 32px, its output boundary/playhead doubles in
   content coordinates, and horizontal overflow is present.
3. Set a known nonzero horizontal scroll, scrub at a visible pixel, and assert
   the playhead remains under the pointer and preview time maps through the
   correct clip. Assert the ruler scroll position matches the track.
4. Verify the short demo selects readable whole-second ticks at 1x and switches
   to 0.1-second ticks at a sufficiently high zoom. Assert at least one tick's
   DOM position aligns with the expected playhead or clip boundary rather than
   checking labels alone.
5. Retain the existing viewport-resize regression. Confirm the 1x base
   recomputes from the resized track and non-1x content continues to use the
   exact zoom multiple without changing output time.
6. Review minimum and normal viewports for toolbar fit, non-overlapping labels,
   stable timeline height, usable native scrolling, selected clip outline,
   playhead visibility, and readable ruler ticks.
7. Regenerate the four current screenshot baselines only after inspection. The
   zoom control and ruler intentionally affect `speed-dialog-minimum`,
   `editor-minimum`, `speed-dialog-normal`, and `export-complete` backgrounds.

### Error cases

- Browser subpixel rounding at the content edge and 1px track borders.
- Native/overlay scrollbar height differences and screenshot stability.
- ResizeObserver delivery timing after viewport changes.
- Media seek latency near zero in the minimum-width clip.
- Programmatic playhead reveal moving scroll immediately before an assertion.
- The speed preset `2x` button coexisting with the timeline zoom value/control.

### Tests and validation

Run the full frontend gate:

```sh
pnpm test
pnpm build
pnpm test:e2e
git diff --check
```

Inspect the focused diff and confirm that changes are limited to task
artifacts, frontend timeline/view files, focused tests, and deliberate
Playwright baselines. Do not run native Rust tests unless implementation
unexpectedly crosses the frontend-only boundary.

### Exit gate

Real Chromium demonstrates exact 1x/2x track-based budgets, uniformly scaled
minimum slices, correct scrolled scrubbing, synchronized readable ticks, and a
stable responsive toolbar/timeline; all frontend checks and reviewed snapshots
pass.

## Documentation

No README or user-facing documentation update is required. The behavior is
discoverable through the visible zoom control and time ruler, and there is no
new persisted format, command, installation step, or external API. Record
implementation progress and verification later in the task's
`implementation-log.md` during the implementation stage.

## Out of Scope

- Using `window.innerWidth` as the 1x budget; the user's inline decision selects
  the measured track width.
- Fractional zoom levels, zoom below 1x, zoom above 32x, saved per-project zoom,
  and including zoom in undo/redo.
- Wheel/pinch zoom, keyboard zoom shortcuts, drag-to-pan, inertial custom
  scrolling, or replacing the native horizontal scrollbar.
- Timeline trimming, reordering, snapping, transitions, multiple tracks, or
  clip thumbnail/waveform rendering.
- Changing the 16px minimum, clip duration/speed rules, source/output mapping,
  edited playback scheduling, split/delete semantics, or selection behavior.
- Persisted project/schema changes, dirty-state changes, export payloads, Rust
  commands, AVFoundation behavior, native packaging, or dependency upgrades.
- Unrelated UI restyling or screenshot changes beyond the visible toolbar and
  ruler effects of this task.
- Creating an implementation log, editing product code, or committing during
  this planning stage.

## Completion Criteria

1. Zoom defaults to 1x for each newly opened media item and exposes accessible
   integer controls through 32x without entering editor history.
2. Content width equals
   `zoom * max(16px * clipCount, timelineTrack.clientWidth)` at 1x, 2x, and
   32x, including when minimum slices exceed the viewport.
3. Every segment width/offset, clip boundary, playhead position, and ruler tick
   uniformly scales from the same minimum-constrained 1x layout.
4. Every clip is at least 16px at 1x; a floor-bound clip becomes 32px at 2x and
   retains exact time/pixel inverse mapping.
5. Zooming preserves a visible playhead's viewport coordinate or the offscreen
   viewport-center time, with scroll clamped and playback reveal still active.
6. User and programmatic horizontal scrolling keep ruler, clips, and playhead
   synchronized; pointer scrubbing includes `scrollLeft` and remains under the
   pointer.
7. The ruler chooses 0.1s/1s/1m/1h intervals from the least-dense segment at a
   60px target, formats them correctly, and positions them through
   `outputTimeToPixel` without unbounded DOM growth.
8. The zoom toolbar and ruler fit minimum and normal editor sizes without
   overlap, text clipping, incoherent layout shifts, or lost track height.
9. Existing split/delete/speed, selection/context menu, undo/redo, preview,
   playback, export, and responsive minimum-width workflows remain intact.
10. Focused unit/component/browser coverage passes with reviewed screenshot
    changes, along with `pnpm test`, `pnpm build`, `pnpm test:e2e`, and
    `git diff --check`.
