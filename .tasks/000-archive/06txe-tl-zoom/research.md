# Research: Timeline Zoom and Time Ruler

## Summary

This task is a frontend-only extension of the minimum-width timeline work in
`.tasks/06tx4-squished`. The in-progress timeline already has the important
foundation: one piecewise layout supplies clip widths, playhead positions,
pointer-to-time conversion, horizontal scroll offsets, and playhead reveal.
Zoom should extend that model rather than introduce a second CSS-only scale.

For zoom `z`, clip count `n`, minimum clip width `M = 16px`, and the measured
track viewport width `V = track.clientWidth`, the content width should be:

```text
baseWidthPx = max(M * n, V)
contentWidthPx = z * baseWidthPx
```

The recommended geometry is to calculate the existing floor-constrained clip
allocation once across `baseWidthPx`, then multiply every segment width and
offset by `z`. This gives an exact `z * max(16 * n, track.clientWidth)` budget,
keeps the 1x minimum, and makes zoom semantically uniform: a 16px slice at 1x
becomes 32px at 2x. Re-running the minimum allocation against the enlarged
budget would not do that; very short clips could remain 16px at every zoom.

The fixed three-label ruler should become a horizontally synchronized time
ruler. Choose among 0.1 second, 1 second, 1 minute, and 1 hour major intervals
according to the least-dense segment's rendered pixel spacing, then place each
tick with the same `outputTimeToPixel` function as the playhead. That last point
is required:
minimum-width clips make the timeline piecewise rather than globally linear,
so `time / total * contentWidth` can visibly drift from clip boundaries.

Zoom is view state, not edit state. A compact 1x-32x range with zoom-out and
zoom-in icon buttons fits at the right side of the existing edit toolbar. It
should reset to 1x for newly opened media, should not enter undo/redo history,
and should not change preview, split, export, or persisted clip data.

## Repository State and Dependency

The worktree contains the completed but uncommitted implementation for
`.tasks/06tx4-squished`, including changes to `Timeline.tsx`,
`TimelineClip.tsx`, `styles.css`, and browser tests, plus new geometry and
component test files. Its implementation log records a complete frontend gate.
The present task must retain and build on those files; implementing zoom from
`HEAD` would discard the shared geometry this task needs.

The currently checked-out worktree also passes `pnpm test` (8 files, 30 tests)
and `pnpm build`. These commands were rerun during this research. The previous
task's log records that its three Playwright workflows passed after the
minimum-width changes; Playwright was not rerun during this research because
no product code changed.

## Current Behavior

### Layout and minimum widths are centralized

- `src/components/timelineGeometry.ts:1-17` defines the explicit 16px minimum
  and a layout made of time/pixel segments.
- `src/components/timelineGeometry.ts:19-49` has the floor-constrained
  allocation needed for the 1x base layout. It freezes short clips at 16px and
  redistributes the remaining width by edited output duration.
- `src/components/timelineGeometry.ts:51-90` currently accepts only a viewport
  width. When all minimums fit, content fills that width. When they do not, the
  overflow branch independently applies `max(16px, proportional viewport
  share)` to each clip.
- `src/components/timelineGeometry.ts:93-113` provides inverse piecewise
  output-time/pixel conversions. These functions already handle clip
  boundaries, clamping, and integer-microsecond seeks.

The current overflow branch does not implement the new exact budget. For
durations `[1, 1, 8]` and a 40px viewport, the existing test at
`src/components/timelineGeometry.test.ts:49-57` expects widths `[16, 16, 32]`
and a 64px total. The requested 1x total would instead be
`max(3 * 16, 40) = 48px`. The base allocator can already produce a valid
`[16, 16, 16]` allocation for that budget; the special overflow allocation is
no longer needed once base width is explicitly guaranteed to be at least
`16 * clipCount`.

### Rendering, seeking, and scrolling already share geometry

- `src/components/Timeline.tsx:19-25` measures the track and builds one memoized
  layout from clip output durations.
- `src/components/Timeline.tsx:27-39` follows the repository's existing
  `ResizeObserver` pattern and measures `clientWidth`, excluding track borders.
- `src/components/Timeline.tsx:41-53` resets irrelevant scroll and reveals a
  playhead that leaves an overflowing viewport.
- `src/components/Timeline.tsx:55-66` adds `scrollLeft` before applying
  `pixelToOutputTime`, so scrubbing already addresses content coordinates.
- `src/components/Timeline.tsx:84-109` uses the layout for the inner strip,
  every clip, and the playhead.
- `src/styles.css:71-72` already makes the track a horizontal scroll viewport
  and the inner content a fixed-width flex row.

These paths should remain authoritative under zoom. In particular, neither CSS
`transform: scaleX(...)` nor a second global pixels-per-second calculation
should bypass the geometry helper.

### There is no zoom state or real time ruler

`src/components/Timeline.tsx:68-70` renders only `0:00`, the text `EDITED
TIMELINE`, and a rounded duration. The row neither uses layout positions nor
tracks horizontal scrolling. `src/styles.css:68-70` styles it as a fixed
space-between row.

`src/components/EditToolbar.tsx:14-26` contains edit and speed controls but has
unused horizontal space at normal and minimum app widths. The project already
depends on `lucide-react`, so familiar `ZoomOut` and `ZoomIn` icons can follow
the established icon-button conventions without adding a dependency.

## Recommended Geometry

### Separate viewport width, base width, and zoom

The helper currently treats its sole width as both allocation budget and
visible viewport. Zoom requires these to be distinct:

- `viewportWidthPx`: the measured `timeline-track.clientWidth`; used for the 1x
  width basis, visibility, maximum `scrollLeft`, and overflow status.
- `baseContentWidthPx`: `max(16 * clipCount, viewportWidthPx)`; used for the 1x
  floor-constrained allocation.
- `zoom`: a finite scalar from 1 through 32.

A clear helper API would accept those values as a named options object rather
than adding ambiguous positional numbers. It should reject empty/invalid
geometry as it does today and return:

```text
baseWidths = fittedWidths(durationsUs, totalDurationUs, baseContentWidthPx)
segment.widthPx = baseWidths[index] * zoom
segment.startPx = cumulative scaled widths
contentWidthPx = baseContentWidthPx * zoom
overflowing = contentWidthPx > viewportWidthPx
```

Any floating correction should still land on the final base segment before
scaling so the final boundary is exactly `baseContentWidthPx * zoom`.
`outputTimeToPixel` and `pixelToOutputTime` need no new formulas because they
already consume segment widths and offsets.

Use the track's measured content width rather than the full window width. The
track is narrower than the window because `.timeline-panel` has 18px side
padding and the track has borders (`src/styles.css:59,71`). Using
`track.clientWidth` makes a normal 1x timeline fill its actual visible viewport
without creating a small, unhelpful overflow caused only by surrounding UI.

Track-width state must update on resize. The existing `ResizeObserver` path is
the primary mechanism; add a window resize listener as a fallback when
`ResizeObserver` is unavailable.

### Scale the 1x layout uniformly

Uniformly scaling the completed 1x segment layout is preferable to allocating
again at each zoom:

- Every visible feature and clip boundary moves by the same ratio.
- A slice at the 16px 1x floor becomes 32px at 2x and 512px at 32x.
- The exact requested total budget is retained at every level.
- Changing zoom does not change the relative pixel share assigned to a short
  clip versus its neighbors.
- Scroll anchoring can use the old/new zoom ratio without DOM measurement.

Reallocation at the enlarged width also satisfies the total-width formula, but
it is not uniform zoom. For example, a `[1%, 99%]` duration split in a 100px
base receives `[16px, 84px]`; uniform 2x produces `[32px, 168px]`, whereas
reallocation at 200px produces `[16px, 184px]` and leaves the short clip
visually unzoomed.

### Keep the viewing context stable

Changing zoom while leaving `scrollLeft` unchanged shifts the visible time
toward the beginning. The recommended behavior is:

1. If the playhead is visible before the change, keep it at the same viewport
   coordinate after scaling.
2. If the playhead is offscreen, preserve the output time at the viewport
   center.
3. Clamp the calculated `scrollLeft` to the new scroll range.

Because all segment coordinates scale uniformly, the visible-playhead case is
`newScrollLeft = oldPlayheadPx * newZoom / oldZoom - oldPlayheadClientOffset`.
The existing playhead-reveal effect remains useful for playback and edits.
Zoom anchoring should be handled in the same layout-effect area so competing
effects do not overwrite one another.

## Zoom Controls

Store zoom in `App` as view-only state and pass it to both `EditToolbar` and
`Timeline`. This avoids putting UI controls in the narrow ruler, keeps the
control beside other timeline tools, and does not couple zoom to `EditState` or
history snapshots.

Use a compact native range with `min=1`, `max=32`, and integer `step=1`, flanked
by icon-only zoom-out and zoom-in buttons. Show the current numeric value such
as `2x`, provide an accessible `Timeline zoom` label, add titles/tooltips to the
icon buttons, and disable them at their bounds. The range supplies pointer and
keyboard access; the buttons provide precise single-step changes. No new wheel
gesture or keyboard shortcut is required by this task.

The zoom state should initialize to 1 and reset to 1 when a different media
item becomes active. Zooming must not create an editor history entry, mark the
media as edited, change export eligibility, or affect the selected clip.

At the minimum supported 760px app width, the existing edit/speed group and a
compact zoom control can share the 46px toolbar row. The zoom group should use
`margin-left: auto`, fixed-size icon buttons, a constrained range width, and a
stable-width numeric output so values through `32x` do not shift the toolbar.

## Time Ruler

### Choose a readable interval

Use these fixed major intervals, in ascending order:

```text
100_000us       0.1 second
1_000_000us     1 second
60_000_000us    1 minute
3_600_000_000us 1 hour
```

Calculate each segment's local scale as `segment.widthPx / segment.durationUs`
and use the smallest local scale for density selection. Choose the smallest
candidate whose separation at that least-dense scale is at least about 60px;
if none reaches the threshold, use 1 hour. A 60px target is enough for the
existing 9px ruler typography and common `MM:SS`/`H:MM:SS` labels without
making the row sparse. Recompute when duration, clip layout, track width, or
zoom changes.

Using the least-dense segment prevents labels from colliding in a long clip
whose pixel share was compressed to make room for minimum-width clips. Tick
positions must be generated at exact output times (`0`, `interval`,
`2 * interval`, ...) and converted individually with
`outputTimeToPixel(layout, tickTimeUs)`. That keeps ticks, playhead, clip
boundaries, and scrubbing coherent inside a minimum-width clip. Do not use
`tickTimeUs / totalDurationUs * contentWidthPx`.

For 0.1-second ticks, labels need tenths; `src/domain/time.ts:56-63` deliberately
formats only whole seconds, so a small timeline-specific formatter should add
one decimal at that interval. Whole-second, minute, and hour ticks can use the
existing `MM:SS`/`H:MM:SS` convention. The zero label should be start-aligned,
interior labels centered, and a terminal label should be rendered only when it
does not collide with the preceding regular tick.

The fixed `EDITED TIMELINE` label should be removed to leave the row for real
scale information. The surrounding `section` already supplies the accessible
name `Editor timeline` in `App.tsx`, so this text is not needed for semantics.

### Synchronize one ruler with one scroller

Keep the track as the only user-controlled horizontal scroller. Render an
overflow-hidden ruler viewport above it with an absolutely positioned inner
strip whose width equals `layout.contentWidthPx`. On every track scroll, assign
the track's `scrollLeft` to the ruler viewport's `scrollLeft`; this avoids a
second scrollbar and avoids React state updates merely to translate the ruler.
The ruler's left/right inset should match the track's 1px borders so tick zero
and the clip content origin share a page coordinate.

Normal interval selection bounds the number of ticks roughly by content width
divided by the target spacing. Because there is no repository-level maximum
media duration and 1 hour is the largest allowed scale, add a defensive tick
count guard. For an extreme duration where the 1-hour candidate would still
produce thousands of nodes, render only the visible tick range plus a small
buffer, using `pixelToOutputTime` at the visible ruler bounds.

## Alternatives Considered

### Reallocate minimum widths at every zoom level

This produces the requested total width, but minimum-bound clips can stay 16px
while longer clips absorb all added budget. The viewport gets wider without
uniformly magnifying every timeline feature. Scaling the valid 1x layout better
matches explicit zoom behavior.

### Apply a CSS transform to the current content

`scaleX` would multiply the strip visually, but it would also distort clip
text, outlines, and the 1px playhead. Layout/scroll width would need a separate
untransformed wrapper, and pointer coordinates would need manual transform
inversion. Producing scaled segment geometry keeps text and controls at normal
size and lets native scrolling use the real content width.

### Base 1x on `window.innerWidth`

This follows the original brief literally, but the track is narrower than the
window because of panel padding and borders. It therefore creates horizontal
overflow at 1x even when all clips fit comfortably. Basing 1x on
`track.clientWidth` gives the timeline the intended visible budget and keeps
the geometry component-local.

### Render globally linear ruler ticks

This is simpler and would look correct when no clip uses the 16px floor. It
would disagree with the playhead and visible boundaries as soon as base
allocation redistributes width. Reusing the piecewise conversion is necessary.

### Give the ruler its own scroll control

Two scrollbars can become desynchronized and spend scarce vertical space. A
single track scrollbar with an imperatively synchronized ruler is simpler and
matches the existing interaction model.

## Test Strategy

### Pure geometry and ruler tests

- Assert 1x, 2x, and 32x content widths equal
  `zoom * max(16 * clipCount, trackWidth)` exactly.
- Assert every 2x segment width and boundary is exactly twice its 1x value,
  including a segment that used the 16px base floor.
- Replace the old overflow expectation `[16, 16, 32]`/64px with the explicit
  48px base budget, then verify 2x produces 96px.
- Keep output-time/pixel round trips, exact boundaries, clamps, invalid inputs,
  and fractional correction coverage under scaled layouts.
- Cover interval selection at all four thresholds and both sides of each
  threshold.
- Cover tenths and whole-time label formatting, final partial intervals, and
  the extreme-duration tick guard.
- Prove ruler ticks use `outputTimeToPixel` by checking a tick inside or at the
  boundary of a minimum-width segment.

### Component tests

- Mock `track.clientWidth`; verify it supplies the 1x content budget and the
  visible viewport, with minimum widths taking precedence when they cannot fit.
- Verify default 1x, slider/button bounds, an exact 2x content width, and reset
  behavior for new media.
- Verify zooming doubles minimum-width clip, playhead, and tick coordinates
  without changing output time or selection.
- Set a nonzero `scrollLeft`, fire `scroll`, and assert the ruler viewport is
  synchronized and pointer scrubbing still includes the scroll offset.
- Verify zoom anchoring for a visible playhead and an offscreen playhead.
- Keep resize coverage for the track viewport and derived base width.

### Browser coverage

Extend the existing near-start split workflow in
`tests/e2e/editor.spec.ts:3-58`: at 1x assert the 16px slice and exact base
budget; select 2x and assert the slice, playhead boundary, and content width all
double. Horizontally scroll, scrub at a known visible position, and verify the
playhead remains under the pointer.

For the short demo media, assert the 1x ruler selects readable whole-second
ticks and a sufficiently high zoom selects 0.1-second ticks. Check tick and
playhead alignment after scrolling, not only tick text presence.

The zoom control and real ruler deliberately change the editor background in
all current Playwright screenshots, including speed and export dialogs. Review
and regenerate those baselines rather than treating the changes as incidental.
The implementation gate should remain `pnpm test`, `pnpm build`,
`pnpm test:e2e`, and `git diff --check`; native Rust tests are unnecessary
unless implementation crosses the frontend-only boundary.

## Compatibility and Scope

No clip schema, persisted project state, source/output time semantics, preview
scheduling, native command, or export contract changes. Existing media edit
history remains concerned only with clips. The task should not add trimming,
reordering, snapping, multiple tracks, timeline drag-panning, wheel-zoom
gestures, or new global keyboard shortcuts.

Horizontal scrolling continues to use the native overflow viewport. Mouse or
trackpad horizontal scrolling and the platform scrollbar are sufficient for
this scope; click/drag on clip content remains scrubbing, so adding drag-panning
would require a separate interaction design. The current playhead auto-reveal
behavior should remain active during playback.

The main migration concern is source order: the uncommitted
`.tasks/06tx4-squished` implementation is a prerequisite and must not be
reverted. Existing tests that describe the former overflow allocation will
need deliberate updates because the task replaces it with an exact base
budget. Screenshot changes are also expected because the toolbar and ruler are
user-visible.

## Design Decisions

### Decisions made

#### Treat clips as the task's timeline slots

Rationale: the UI and geometry model have one ordered segment per edited clip;
there is no other slot abstraction in the repository.

Implementation consequence: `#slots` in the budget formula is
`state.clips.length`.

#### Use the measured track-width budget

Rationale: the track is the actual visible timeline viewport. Using the full
window width would create padding-sized overflow at 1x without exposing more
timeline information.

Implementation consequence: derive the 1x base from
`max(16 * clipCount, track.clientWidth)` and use that same measured track width
to determine visible overflow.

#### Build a minimum-constrained 1x layout, then scale it uniformly

Rationale: this satisfies the exact total-width formula and makes every slice,
boundary, playhead position, and ruler position genuinely double at 2x.

Implementation consequence: remove the current special overflow-width branch,
allocate across `max(16 * clipCount, track.clientWidth)`, and multiply all base
segment widths/offsets by the selected zoom.

#### Support integer zoom levels from 1x through 32x

Rationale: 1x and 2x are explicit requirements, 32x is the requested practical
maximum, and integer steps provide predictable range and button behavior.

Implementation consequence: add a 1-32 native range plus bounded icon buttons,
default to 1x, and keep zoom outside edit history.

#### Preserve viewing context across zoom changes

Rationale: changing only content width makes a scrolled timeline jump toward
time zero and makes explicit zoom frustrating to use.

Implementation consequence: keep a visible playhead at its viewport coordinate
or preserve the viewport-center time when the playhead is offscreen, then clamp
scroll and retain playback auto-reveal.

#### Position ticks through the existing piecewise geometry

Rationale: minimum-width allocation breaks global linear pixel/time spacing;
only the shared conversion stays aligned with clips, seeking, and playhead.

Implementation consequence: select a global interval from the least-dense
segment's local scale and map every exact tick time with `outputTimeToPixel`.

#### Use 60px as the target major-tick spacing

Rationale: it accommodates the existing compact ruler typography and common
time labels while producing useful density at each zoom, including in the
locally compressed segments created by minimum-width allocation.

Implementation consequence: choose the first of 0.1s, 1s, 1m, and 1h whose
pixel interval in the least-dense segment is at least 60px, falling back to 1h.

#### Keep one horizontal scroller and synchronize the ruler

Rationale: a second scrollbar wastes height and can drift from the clip track.

Implementation consequence: the track remains the scroll owner; its scroll
handler mirrors `scrollLeft` to an overflow-hidden ruler viewport of the same
content width.

#### Keep the change in frontend view state

Rationale: zoom and ruler density do not alter edited media or exported output.

Implementation consequence: reset zoom for new media, but do not persist it,
include it in undo/redo, or change domain/native APIs.
