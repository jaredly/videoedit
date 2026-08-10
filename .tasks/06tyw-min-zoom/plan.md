# Plan: Keep Timeline Slice Minimum Fixed Under Zoom

## Objective

Change timeline zoom so 16px remains the per-clip minimum at every zoom level.
Determine the existing total zoomed content budget first, then allocate clip
widths within that budget using the 16px floor. Clips whose natural
duration-proportional share exceeds 16px at the selected zoom must render at
that natural share instead of at `16px * zoom`.

Preserve the established total-width contract:

```text
baseContentWidthPx = max(16px * clipCount, timelineTrack.clientWidth)
contentWidthPx = baseContentWidthPx * zoom
```

The shared piecewise layout must remain authoritative for rendered clips,
playhead placement, ruler ticks, scrubbing, and scroll anchoring. The task is
complete when fixed-minimum behavior is covered at pure, component, ruler, and
real-browser levels and all frontend gates pass.

## Planning Inputs

- Build on the uncommitted `.tasks/06tx4-squished` and
  `.tasks/06txe-tl-zoom` implementations currently in the worktree. Do not
  revert or reconstruct their timeline geometry, zoom controls, ruler, or
  tests from `HEAD`.
- `research.md` has no `Needs input` section or unanswered decisions.
- Keep `MIN_TIMELINE_CLIP_WIDTH_PX = 16`, integer zoom bounds 1x through 32x,
  measured track-width input, `baseContentWidthPx`, `contentWidthPx`, and
  `overflowing` semantics unchanged.
- Apply the 16px floor after calculating `contentWidthPx`: run the existing
  iterative allocator over the final zoomed budget and remove uniform scaling
  of an already-constrained 1x allocation.
- Continue to use `outputTimeToPixel` and `pixelToOutputTime` for all
  time/pixel conversions. Some clips can remain floored while others become
  natural, so zoomed geometry is still piecewise.
- Retain the time-aware zoom anchor in `Timeline`: it already maps a visible
  playhead offset or viewport-center time through the old and new layouts and
  does not require uniform segment scaling.
- The research baseline passes `pnpm test` (9 files, 44 tests), `pnpm build`,
  and `git diff --check`.

## Phase 1: Allocate Segments Against the Zoomed Budget

### Files and modules

- Update `src/components/timelineGeometry.ts`.
- Update `src/components/timelineGeometry.test.ts`.

### Work

1. Replace the existing uniform-scaling regression test with fixed-minimum
   zoom cases before changing the helper. Include a direct case such as output
   durations `[300_000, 9_700_000]`, a 200px viewport, and 4x zoom, where the
   expected allocation is `[24, 776]` rather than `[64, 736]`.
2. Cover both sides of the floor threshold:
   - a sufficiently short clip remains exactly 16px across lower zoom levels;
   - once its natural share reaches or exceeds 16px, it receives the natural
     proportional width;
   - the transition at exactly 16px is continuous and does not redistribute
     extra pixels unnecessarily.
3. Retain assertions that `contentWidthPx` is exactly
   `zoom * max(16px * clipCount, viewportWidthPx)` at 1x, 2x, 4x, and 32x,
   including the case where `16px * clipCount` exceeds the viewport.
4. Rename the private `fittedWidths` width parameter from
   `viewportWidthPx` to `allocationWidthPx` or `contentWidthPx` so its role is
   clear. Update its remaining-width and floating-correction calculations to
   use the renamed allocation budget without changing the water-filling
   algorithm.
5. In `createTimelineLayout`, continue calculating `minimumContentWidthPx`,
   `baseContentWidthPx`, and `contentWidthPx` as today. Pass
   `contentWidthPx` directly to `fittedWidths` instead of allocating at
   `baseContentWidthPx` and multiplying each result by zoom.
6. Remove the now-redundant per-segment `.map(width * zoom)` and the second
   post-scaling remainder correction. Keep cumulative starts, returned layout
   metadata, overflow detection, and zoom/input validation unchanged.
7. Retain and extend output-time/pixel round-trip coverage for a zoomed layout
   containing both floored and natural segments. Assert exact shared
   boundaries, start/end clamps, invalid values, safe-integer duration checks,
   and a final boundary equal to `contentWidthPx`.

### Error cases and constraints

- Empty timelines, non-positive or non-finite viewports, invalid durations,
  unsafe total duration, and zoom outside the integer 1-32 range must continue
  returning `null`.
- Every valid allocation budget remains at least `16px * clipCount`, so the
  allocator must never produce a segment below 16px or a negative remaining
  width.
- Preserve fractional pixel widths and apply the floating-point correction
  once so cumulative segment widths end exactly at `contentWidthPx`.

### Phase validation

- Run `pnpm exec vitest run src/components/timelineGeometry.test.ts`.
- Confirm the new regression fails under the old uniform-scaling behavior and
  passes after the geometry change.
- Run `git diff --check` on the in-progress change.

## Phase 2: Align Component and Ruler Coverage With Fixed Minimums

### Files and modules

- Update `src/components/Timeline.test.tsx`.
- Update `src/components/timelineRuler.test.ts`.
- Review `src/components/Timeline.tsx`, `src/components/TimelineClip.tsx`, and
  `src/components/timelineRuler.ts`; change them only if focused tests expose a
  real integration defect.

### Work

1. Replace the component test that describes uniform minimum-width zoom with
   expectations from the reallocated geometry. For `[100_000, 9_900_000]` in
   a 200px viewport at 2x, assert `[16, 384]`, a 400px content strip, and the
   clip-boundary playhead at 16px.
2. Verify visible-playhead anchoring when a segment remains floored. Because
   the boundary remains at 16px from 1x to 2x, the playhead should retain its
   viewport coordinate without the old 16px scroll shift, and the ruler must
   mirror the resulting track scroll.
3. Add or revise a component case that crosses the minimum threshold under
   nonuniform growth. Using `[300_000, 9_700_000]`, 200px, and 1x to 4x gives a
   boundary move from 16px to 24px; assert the anchor preserves the previous
   client offset by scrolling 8px rather than assuming a fourfold coordinate.
4. Retain the single-clip offscreen-playhead and zoom-out tests. Their layouts
   are fully proportional and should continue proving viewport-center
   preservation and use of the stored pre-clamp scroll position.
5. Update the high-zoom component expectation for
   `[100_000, 9_900_000]`, a 600px viewport, and 32x zoom: the first clip,
   playhead, and 0.1-second tick boundary should all be 192px, while the ruler
   content remains 19,200px.
6. Update the ruler's focused piecewise-position test at 200px and 2x so the
   0.1-second boundary is 16px and the terminal boundary remains 400px.
7. Retain ruler interval selection, least-dense-segment behavior, formatting,
   partial-end collision handling, visible-range buffering, tick caps, and
   invalid-request coverage. Adjust interval expectations only if the new
   segment scale legitimately changes them.
8. Confirm existing component tests still cover scroll-aware scrubbing,
   playhead reveal, ruler synchronization, resize recalculation, and the
   `ResizeObserver` fallback. Do not weaken these interaction contracts while
   updating numeric positions.

### Error cases and constraints

- Tests must compare all related consumers to the same new boundary: rendered
  clip edge, playhead, ruler tick, pointer inverse, and scroll anchor.
- Do not replace piecewise expectations with globally proportional shortcuts;
  the 16px floor can remain active at any zoom.
- Keep `TimelineClip`'s explicit 16px CSS `minWidth` as a defensive constraint;
  geometry should supply a matching width so CSS does not alter the row.

### Phase validation

- Run `pnpm exec vitest run src/components/timelineGeometry.test.ts src/components/timelineRuler.test.ts src/components/Timeline.test.tsx`.
- Run the complete unit/component suite with `pnpm test`.
- Run `pnpm build` to verify the TypeScript and production bundle contracts.

## Phase 3: Revise the Real-Browser Zoom Regression and Verify

### Files and modules

- Update `tests/e2e/editor.spec.ts`.
- Keep existing files under `tests/e2e/editor.spec.ts-snapshots/` unless an
  intentional 1x visual difference is found and reviewed.
- Do not change application CSS or controls for this geometry-only task unless
  browser verification identifies a concrete mismatch not covered by the pure
  layout.

### Work

1. Preserve the current near-start split workflow and its 1x proof that the
   first clip renders at 16px, its boundary aligns with the playhead, and
   scrubbing within it maps back to the pointer.
2. At 2x, replace the expected 32px first clip and 16px anchor scroll with the
   fixed-floor results: the very short clip should remain 16px, the content
   width should remain exactly twice the measured 1x base, and the playhead and
   clip edge should still align.
3. Capture enough browser data to calculate the high-zoom natural share from
   the actual split time, total edited duration, and rendered content budget.
   At a zoom where that share exceeds 16px, assert the clip receives the
   natural width within subpixel tolerance and is not forced to
   `16px * zoom`. Avoid replacing the old 512px assertion with another fixture-
   specific magic number.
4. Keep the high-zoom 0.1-second tick test, but derive its expected position
   from the rendered piecewise boundary. Continue proving that clicking the
   ruler-aligned track position places the playhead at the same pixel.
5. Retain the exact content-width, scroll/ruler synchronization, scrolled
   scrubbing, zoom restore, and viewport-resize assertions.
6. Run all Playwright workflows. Review screenshot failures visually before
   changing any baseline. Since 1x geometry is unchanged and screenshots are
   not captured during zoom, baseline regeneration is not expected.
7. Finish with the complete frontend gates and whitespace checks. Record
   implementation details, focused red/green evidence, and final verification
   in the task's implementation log during the later implementation stage.

### Error cases and constraints

- Browser assertions must tolerate normal subpixel layout variation while
  still detecting the previous multiplied-minimum behavior.
- The e2e test must prove both states: a clip remains 16px while its natural
  share is below the floor, then becomes natural above the floor.
- Preserve the platform scrollbar and single ruler/track scroll owner; no new
  zoom gesture or interaction mode belongs in this task.

### Phase validation

- Run `pnpm test:e2e` and confirm all three Chromium workflows and screenshot
  comparisons pass.
- Run `pnpm test` and `pnpm build` once more after browser-test changes.
- Run `git diff --check` and a trailing-whitespace scan over changed text files.
- Review the final diff to confirm it contains only the geometry behavior,
  affected tests, and implementation log expected for this task.

## Documentation

No README, user guide, persisted format, or API documentation change is
required. The behavior is an internal correction to timeline layout semantics.
The task artifacts (`task.md`, `research.md`, `plan.md`, and the later
`implementation-log.md`) provide the implementation rationale and verification
record.

## Out of Scope

- Changing the total timeline formula to
  `max(16px * clipCount, zoom * viewportWidthPx)`.
- Changing the 16px minimum, 1x-32x bounds, slider/buttons, new-media zoom
  reset, or toolbar layout.
- Replacing piecewise geometry with CSS-only minimums, CSS transforms, or a
  global pixels-per-second calculation.
- Changing clip data, edit history, selection semantics, playback, splitting,
  export, persistence, source/output time mappings, Rust commands, or native
  media code.
- New wheel zoom, pinch zoom, keyboard shortcuts, drag-panning, snapping,
  clip reordering, multiple tracks, or ruler interval choices.
- Unrelated worktree changes, including concurrent task artifacts and native
  project/persistence changes.

## Completion Criteria

- `createTimelineLayout` allocates segment widths against the final zoomed
  budget and never multiplies an already-floored 1x segment.
- Every rendered clip remains at least 16px at every valid zoom.
- A clip whose natural zoomed share exceeds 16px receives that share rather
  than `16px * zoom`.
- Content width remains exactly
  `zoom * max(16px * clipCount, viewportWidthPx)`, with exact cumulative final
  boundaries and unchanged validation/overflow metadata.
- Clips, playhead, ruler ticks, scrubbing, and zoom anchoring agree on the new
  piecewise geometry in unit, component, and browser coverage.
- Existing zoom controls, ruler behavior, scrolling, resize handling, 1x
  appearance, edit behavior, playback, and export workflows remain intact.
- `pnpm test`, `pnpm build`, `pnpm test:e2e`, `git diff --check`, and the
  trailing-whitespace scan all pass.
- No implementation files are changed during this planning stage and no commit
  is created.
