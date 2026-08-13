# Implementation Log

## Completed

- Added a closed native export settings model and a catalog of five
  AVFoundation codec/container profiles with H.264/MOV plus `max-60` as the
  recommendation.
- Added profile-specific H.264, HEVC, and ProRes 422 export sessions for MP4
  and MOV, conditional 60 fps composition timing, and UInt8 full-frame-rate
  playback intent on MOV outputs.
- Preserved the private H.264/MP4 preview path while applying its internal
  60 fps ceiling, and made export temporary files and cleanup extension-aware.
- Added profile-aware save filters, suggested names, destination validation,
  and one-shot authorization bound to media, normalized path, and exact
  settings.
- Reworked the frontend export controller and dialog around loading,
  configuration, destination selection, export, and terminal phases. Added
  retained settings, stable edit snapshots, stale-event protection, capability
  retry, editor locking, and `Export another`.
- Raised the app and Rust deployment floor to macOS 15 and updated the README.

## Verification

- `pnpm test`: 79 passed.
- `pnpm build`: passed.
- `pnpm test:e2e`: 6 passed; configuration, progress, and completion snapshots
  reviewed at 1180x760 and 900x620.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`: passed.
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`:
  passed.
- `cargo test --manifest-path src-tauri/Cargo.toml`: 23 passed after all native
  AVFoundation/CoreText tests were placed under the existing native-test mutex.
- Native table tests exported all five profiles in both cadence modes from the
  4x fixture: preserve remained above 100 fps, `max-60` remained at or below
  60 fps, MOV intent read back as `1`, and MP4 had no intent. Capped annotation
  exports were also exercised for H.264, HEVC, and ProRes 422.
- `pnpm tauri build`: app and DMG built. The app plist and Mach-O load command
  both report a 15.0 minimum deployment target.
- User verification on 2026-08-12: ran the app, completed an export, and
  confirmed the result worked correctly.

## Issues And Workarounds

- Two stale baseline assertions were corrected: 10,000 microseconds at 128x
  rounds to 78 microseconds, and the four-byte decoded pixel helper uses a
  32-bit pixel format.
- AVFoundation exports can return transient encoder errors (`-12122`/`-12903`)
  when native tests overlap. Extending the repository's native-test mutex to
  the remaining CoreText test made the ordinary full suite pass.

## Remaining Work

- None.
