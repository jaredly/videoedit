# Implementation Log

## Reproduction

- Inspected the supplied project and its existing failed export. The frame at 0.034 seconds showed the expected `4x | 00:00`; frames from 0.1 seconds through 103 seconds showed the final `32x | 26:36` label.
- Added `avfoundation_export_preserves_large_annotation_cue_sequences`, which exports a deterministic 25-second, 400-cue annotation sequence and compares foreground masks at two intermediate timestamps.
- With one unbounded `CATextLayer.string` animation, the regression failed because both intermediate frames contained the same label mask (`expected intermediate labels to remain distinct in a large cue sequence`).

## Cause

- Export attached every annotation cue to one long `CAKeyframeAnimation` of `CATextLayer.string`.
- AVFoundation's offline Core Animation renderer collapses sufficiently long, dense string animations to their final value after the initial frame. The original two-second integration case did not exercise that behavior.

## Fix

- Partition annotation cues into groups of at most 16.
- Render each group on its own text layer with a bounded discrete string animation and a non-overlapping opacity animation for the group's output interval.
- Retain every layer, animation, value array, and timing array for the export session lifetime.
- Kept the 12-hour construction check and updated it to validate all cue values across the chunked arrays.

## Verification

- Regression before fix: `cargo test media::export::tests::avfoundation_export_preserves_large_annotation_cue_sequences -- --nocapture` failed in 15.13 seconds.
- Regression after fix: the same command passed in 14.95 seconds.
- `cargo fmt -- --check && cargo test`: 18 passed.
- `pnpm test`: 67 passed.
- `pnpm build`: passed.
- `pnpm test:e2e`: 6 passed.
- The 12-hour cue-layer construction test passed in 0.24 seconds, below its five-second limit.

## Issues and Workarounds

- Reading frames from the supplied desktop export required running the temporary AVFoundation inspection script outside the filesystem sandbox. The script was removed after the failure was confirmed.
