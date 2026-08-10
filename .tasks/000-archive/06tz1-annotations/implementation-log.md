# Implementation Log: Automatic Speed and Source-Time Annotation

## Status

Completed. The implementation is verified and remains uncommitted for the
separate commit stage.

## Completed

- Re-read the task brief, research, plan, repository state, and applicable skill instructions.
- Added shared annotation settings, retained-source-time mapping, label/cue generation,
  validation, persistent edit signatures, and annotation-aware undo/redo.
- Added strict project v2 read/write support while preserving strict v1 migration to
  `annotation: null`; wired exact save/load/export payloads through React and Tauri.
- Added cached Core Text font discovery and export-time family/bold resolution.
- Added the annotation toolbar control, modal, nine-position source-pixel preview,
  fallback/missing-font states, focus behavior, and dialog exclusivity.
- Added optional Core Animation export rendering with discrete text keyframes,
  oriented composition bounds, retained native objects, audio preservation, and an
  unchanged null path.
- Added a preferred-transform portrait fixture, decoded-frame pixel assertions,
  annotated audio/cancellation/failure cleanup coverage, component tests, browser
  workflows, screenshots, and user documentation.

## Verification

- Baseline before implementation: `pnpm test` (50 passed), `pnpm build`, and
  `cargo test --manifest-path src-tauri/Cargo.toml` (11 passed).
- Current frontend: `pnpm test` (63 passed) and `pnpm build` pass.
- Current browser workflow: isolated Playwright run on port 1422 passes all 5
  tests at 900x620 and 1180x760; new and changed screenshots were inspected.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` and
  `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
  pass.
- `cargo test --manifest-path src-tauri/Cargo.toml` passes all 16 tests,
  including annotated landscape boundary labels, portrait bottom-edge pixels and
  orientation, audio, the unannotated maximum-speed path, failed font setup with
  destination preservation, annotated cancellation cleanup, and a 12-hour cue/
  animation-adapter stress case with 43,202 values in about 0.1 seconds against a
  5-second threshold.
- `pnpm tauri build` passes and produces
  `src-tauri/target/release/bundle/macos/VideoEdit.app` and
  `src-tauri/target/release/bundle/dmg/VideoEdit_0.1.0_aarch64.dmg`.
- The packaged application binary launches and remains running without a startup
  error. `git diff --check` passes.

## Issues and Workarounds

- `CATextLayer` remained blank in offline renders until explicitly invalidated with
  `setNeedsDisplay`/`displayIfNeeded`; decoded-frame comparison now guards this.
- The portrait renderer exposed encoded rather than oriented composition bounds;
  export now derives `AVMutableComposition.naturalSize` from the preferred transform.
- The fixture generator needs macOS media-service access and an isolated Swift module
  cache in this sandbox. Playwright also uses an isolated port because another checkout
  owns 1420.
- The packaged app launch was smoke-tested, but macOS screen capture was unavailable
  in this execution environment. Playwright screenshots provide the completed visual
  layout checks.

## Remaining Work

None for implementation. Do not commit in this stage.
