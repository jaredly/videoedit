# Research: Minimum-Width Timeline Playhead

## Summary

The defect is confined to frontend timeline geometry. Edited output time is
correct, but the rendered clips and the playhead use different coordinate
systems once a clip becomes narrower than its horizontal padding.

`TimelineClip` asks CSS for a duration-proportional percentage width, while the
button has `8px` of padding on each side. Because a border-box cannot have a
negative content width, Chromium renders such a clip at least `16px` wide even
though `.timeline-clip` declares `min-width: 0`. The playhead and scrub handler
do not know about that floor: both still map the whole output duration linearly
across the track width.

The recommended fix is to make the effective `16px` clip minimum explicit and
introduce one pure, piecewise timeline-layout model. That model should provide
the widths and cumulative offsets used to render clips, map output time to the
playhead's pixel position, and invert a pointer position back to output time.
It should keep the content fitted to the visible track while the minimum is
feasible and preserve the minimum with horizontal overflow when there are too
many clips to fit. Playback, source/output time mapping, and export logic should
not change.

## Current Behavior

### Output time is already authoritative and correct

- `src/domain/time.ts:10-16` computes each clip's edited output duration as its
  retained source duration divided by speed, rounded to integer microseconds,
  and sums those durations for the complete edited sequence.
- `src/domain/time.ts:18-54` maps between output time and source time by walking
  the ordered clips. Exact non-final boundaries belong to the following clip.
- `src/hooks/useEditedPlayback.ts` owns an output-time playhead and uses those
  mappings to seek the source video, change playback rate, and cross clip
  boundaries. `App.tsx:28-33` also uses the mapped output playhead to decide
  whether a selected clip can be split.

These time-domain functions agree with preview and export semantics. Pixel
layout is a presentation concern and should not be added to `domain/time.ts` or
allowed to alter edited duration.

### Clip rendering has an implicit minimum

- `src/components/Timeline.tsx:45-55` gives each clip
  `clipOutputDurationUs(clip) / total * 100` percent of the track.
- `src/components/TimelineClip.tsx:17-20` renders a non-growing, non-shrinking
  flex item with that percentage as its CSS width.
- `src/styles.css:15` applies `box-sizing: border-box` globally, while
  `src/styles.css:72` applies `8px` padding to both horizontal sides of every
  clip. The resulting effective outer-width floor is `16px`; it is not a named
  product constant and is not shared with timeline calculations.
- Because `flex: 0 0 auto` disables shrinking, increasing a short clip to the
  padding floor does not reduce another clip. The row becomes wider than the
  track. `src/styles.css:71` then hides the excess with `overflow: hidden`.

A headless Chromium reproduction at the minimum `900px` app width measured an
`862px` track content box. A near-start split had a natural width of about
`3px`, but Chromium rendered the first clip at `16px`; the second clip retained
its approximately `859px` natural width, producing an `875px` scroll width.
The playhead remained about `3px` from the start instead of aligning with the
first clip's `16px` boundary. This is the behavior described by the task.

### Playhead and scrubbing remain globally linear

- `src/components/Timeline.tsx:56` positions the playhead at
  `playheadUs / total * 100%`. It aligns with a clip boundary only while every
  clip retains its natural percentage width.
- `src/components/Timeline.tsx:19-27` performs the inverse operation for
  scrubbing using the pointer's ratio across `getBoundingClientRect().width`.
  It also ignores rendered clip floors.

Correcting only the displayed playhead would leave direct manipulation
inconsistent: clicking at the visible end of a minimum-width clip would seek to
a different time and make the corrected playhead jump away from the pointer.
Both directions therefore need to consume the same segment layout.

### Existing coverage misses minimum-width clips

- `src/domain/clips.test.ts:68-109` covers output/source time mapping and exact
  clip boundaries, but correctly has no pixel-layout responsibility.
- `src/App.test.tsx:34-118` exercises timeline seeking, splitting, and context
  editing with an `800px` mocked rectangle. Its splits are near the middle, so
  no clip reaches the render floor.
- `tests/e2e/editor.spec.ts:22-55` already asserts that a playhead at a normal
  split aligns with the first clip's right edge. This is the right regression
  assertion, but the current half-track split is much wider than `16px`.
- The existing normal geometry test and screenshot baselines should remain
  stable for layouts where no minimum is active.

The current baseline is clean: `pnpm test` passes 6 files and 20 tests, and
`pnpm build` succeeds.

## Required Geometry

For ordered clip output durations `d[i]`, total output duration `T`, usable
track width `W`, and minimum render width `M`, the layout should produce ordered
segments with a pixel `start`, pixel `width`, and output-time `start`/`duration`.

When `clipCount * M <= W`, use a floor-constrained proportional allocation:

1. Begin with the full width and all clips unresolved.
2. Calculate each unresolved clip's proportional share of the remaining width
   from its share of the remaining duration.
3. Freeze shares below `M` at `M`, subtract their width and duration, and repeat.
4. Distribute the final remaining width proportionally among the unresolved
   clips.

This is a small water-filling calculation. It keeps every clip interactive,
keeps segment widths summing to exactly `W`, and lets longer clips absorb the
space added to short clips. In the task's example, a naturally `2px` first clip
becomes `20px`, the following clip uses the remaining visible width, and the
end of the edited sequence still maps to the end of the track.

When `clipCount * M > W`, fitting and preserving the interaction minimum are
mathematically incompatible. The interaction requirement should win: retain at
least `M` per clip, make the timeline content wider than its viewport, and
allow horizontal scrolling. Pointer conversion must include `scrollLeft`, and
playback should keep the active playhead visible when it leaves the viewport.
This case can be implemented through the same segment model rather than with a
separate linear fallback.

For a playhead time `t` inside segment `k`, the position is piecewise linear:

```text
x(t) = segment[k].startPx
     + segment[k].widthPx
       * (t - segment[k].startUs) / segment[k].durationUs
```

Pointer seeking uses the exact inverse within the segment containing `x`:

```text
t(x) = segment[k].startUs
     + segment[k].durationUs
       * (x - segment[k].startPx) / segment[k].widthPx
```

Clamp both mappings to timeline bounds. Round pointer-derived output time once
to integer microseconds before calling `onSeek`. At a shared pixel boundary,
return the cumulative output boundary; the existing `outputToSource` rule will
then select the following clip consistently. Pixel positions may remain
fractional so browser layout is not needlessly quantized.

## Recommended Implementation Shape

### Pure layout helper near the timeline UI

Add a small presentation-level module beside `Timeline`, rather than coupling
pixel values to the media domain. It should export the named minimum, construct
segments from clip output durations and available width, map output time to
pixels, and map pixels back to output time. Keeping allocation and both
directions pure makes the nonlinear cases directly unit-testable.

The helper should defensively handle an empty clip list, zero or non-finite
available width, clamped times/positions, exact boundaries, and floating-point
remainders. Assign any final subpixel allocation remainder to the last
unresolved segment so the final boundary is stable.

### Measure the actual containing width

`Timeline` needs the track's usable content width before it can build a pixel
layout. Follow the existing responsive measurement pattern in
`src/components/VideoPreview.tsx:45-59`: measure in a layout effect and subscribe
with `ResizeObserver`, avoiding redundant state updates. Use `clientWidth` so
the geometry excludes the track's borders and matches the clips' percentage
containing block; `getBoundingClientRect().width` currently includes both
borders.

During the initial unmeasured render, clips can retain their current percentage
fallback and the playhead can remain hidden or linear until the layout effect
runs before paint. The measured layout should then supply explicit widths or
equivalent flex inputs to `TimelineClip`; the playhead must use the same segment
offsets. Make the minimum explicit in rendered style or a shared CSS custom
property so a later padding change cannot silently recreate this mismatch.

### Keep seeking and selection coherent

Convert pointer client coordinates to timeline-content coordinates using the
track's left border, content origin, and horizontal scroll offset. Feed that
pixel position through the inverse helper, then retain the existing sequence:
seek to output time and use `outputToSource` to select the clip at that time.

Pointer capture, primary-button filtering, context-menu behavior, output-time
selection semantics, and split behavior should otherwise remain unchanged.
This work does not require changes to `App`, playback scheduling, editor
history, Rust commands, or AVFoundation export.

## Alternatives Considered

### Position the playhead from measured clip DOM rectangles

`Timeline` could locate the active clip and add its actual `offsetLeft` to a
within-clip ratio. This can align the line without reproducing CSS sizing rules,
but it requires retaining/measuring every clip element after layout and still
needs an inverse implementation for scrubbing. It is also vulnerable to
render-measure-state loops and makes pure boundary testing harder. A single
explicit layout model is more deterministic.

### Render the playhead inside the active clip

Nesting the playhead under the current clip would make its local percentage
automatically follow that clip's computed width. It does not solve pointer-to-
time conversion, accumulated offsets, clipped overflow, resize behavior, or
keeping the final boundary visible. It also couples a track-level overlay to an
interactive button and its `overflow: hidden` styling.

### Add the minimum offset only for preceding short clips

A narrow patch could add `M - naturalWidth` for every short clip before the
playhead. That reproduces the current overflowing flex row but leaves the final
playhead outside the hidden track, leaves long clips unadjusted, and leaves
scrubbing linear. It treats one symptom while preserving contradictory layout
systems.

### Remove clip padding or the minimum

Allowing true subpixel clip widths would restore a globally linear timeline,
but it would make short clips difficult or impossible to select and conflicts
with the task's explicit approval of a minimum interactive width.

## Test Strategy

### Pure geometry tests

- A single clip and ordinary multi-clip layouts remain proportional and fill
  the track exactly.
- A short first, middle, and last clip receives `M`; the remaining space is
  redistributed and every cumulative boundary matches the rendered segment.
- Output-to-pixel mapping places the exact end of a minimum-width first clip at
  `M`, and maps positions within it proportionally across those pixels.
- Pixel-to-output mapping is the inverse within each segment, including exact
  shared boundaries, start/end clamping, and integer-microsecond rounding.
- Resizing to narrower and wider tracks recalculates both segment widths and
  playhead positions without changing output time.
- An empty timeline, invalid width, and `clipCount * M > W` overflow layout are
  deterministic and do not divide by zero.

### Component and browser tests

- Add a focused `Timeline` or helper test using a mocked content width to prove
  that rendering and scrubbing consume the same layout.
- Extend the real-browser workflow with a split close enough to the start that
  its natural width is below `16px`. Assert the first clip renders at the
  minimum and its right edge is within the existing subpixel tolerance of the
  playhead at that clip's end.
- Click or drag within that minimum-width clip and assert the seeked time and
  playhead remain under the pointer instead of jumping according to the old
  global ratio.
- Preserve the existing midpoint split assertion to guard the normal linear
  case. Exercise the minimum-size viewport and one resize so the observer path
  is covered.

Frontend verification should run `pnpm test`, `pnpm build`, and
`pnpm test:e2e`. Native Rust tests are not required unless implementation
unexpectedly changes time-domain or export code.

## Compatibility and Migration

There is no persisted-data or native-command migration. Clip state, source and
output microseconds, speeds, history, playback behavior, and export payloads
remain unchanged. The only compatibility concern is browser layout measurement;
the app already uses `ResizeObserver` with a feature check for video preview
sizing, so the timeline can follow the same supported-webview pattern.

Normal timelines without a floored clip should retain their present geometry.
Timelines containing short clips will deliberately become piecewise rather than
globally linear, matching the user's requirement. Making overflow explicit for
an infeasible number of minimum-width clips also prevents the current silent
clipping of later clip content.

## Design Decisions

### Decisions made

#### Keep edited time independent from timeline pixels

Rationale: the existing integer-microsecond mappings drive preview, splitting,
and export correctly; only their visualization is wrong.

Implementation consequence: add presentation-level timeline geometry and do
not change `domain/time.ts`, playback, edit state, or native export contracts.

#### Make the current 16px effective minimum explicit

Rationale: the present minimum comes from two `8px` padding edges and is already
observable behavior. Naming it removes hidden coupling; the task's `20px` is an
illustrative example rather than a requested replacement value.

Implementation consequence: use one named value for allocation and rendered
clip sizing, and ensure CSS cannot impose a different implicit floor.

#### Use one piecewise layout for rendering, playhead placement, and scrubbing

Rationale: independent forward and inverse calculations would continue to make
the playhead jump away from pointer input or drift from clip boundaries.

Implementation consequence: a pure helper returns segment widths/offsets and
both conversion directions; `Timeline` and `TimelineClip` consume that result.

#### Redistribute width while the minimum fits

Rationale: simply adding width to short clips overflows and clips the end of the
timeline. A floor-constrained proportional allocation preserves the minimum,
the full visible timeline, and exact start/end positions.

Implementation consequence: freeze undersized clips at the minimum and divide
the remaining width by remaining output durations before positioning clips and
the playhead.

#### Preserve interaction width through overflow when fitting is impossible

Rationale: when `clipCount * minimum > trackWidth`, no allocation can both fit
and retain the approved interaction floor. Quietly shrinking below the minimum
would reintroduce the usability problem it exists to solve.

Implementation consequence: use explicit horizontally scrollable content for
that edge case, include scroll offset in scrubbing, and keep the active playhead
visible during playback.

#### Verify both the nonlinear and ordinary paths in a real browser

Rationale: the defect depends on actual CSS border-box and flex layout, which
JSDOM does not implement faithfully, while existing tests cover only clips
above the floor.

Implementation consequence: add pure unit coverage for the math and a
Playwright near-edge split assertion for rendered clip/playhead alignment.
