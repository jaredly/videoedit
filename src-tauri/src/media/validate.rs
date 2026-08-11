use std::collections::HashSet;

use super::{
    error::MediaError,
    model::{ClipInput, MIN_CLIP_DURATION_US},
};

pub const MIN_SPEED: f64 = 1.0;
pub const MAX_SPEED: f64 = 128.0;
pub const MAX_AUDIO_SPEED: f64 = 8.0;
const SPEED_SCALE: f64 = 100.0;
const SPEED_EPSILON: f64 = 1e-8;

fn is_valid_speed(speed: f64) -> bool {
    speed.is_finite()
        && (MIN_SPEED..=MAX_SPEED).contains(&speed)
        && (speed * SPEED_SCALE - (speed * SPEED_SCALE).round()).abs() < SPEED_EPSILON
}

pub(crate) fn clip_output_duration_us(
    source_duration_us: i64,
    speed: f64,
) -> Result<i64, MediaError> {
    if !is_valid_speed(speed) {
        return Err(MediaError::InvalidInput(
            "clip speed must be from 1 to 128 in increments of 0.01".into(),
        ));
    }
    if source_duration_us <= 0 {
        return Err(MediaError::InvalidInput(
            "clip output duration must be positive".into(),
        ));
    }
    let output_duration_us = (source_duration_us as f64 / speed).round();
    if !output_duration_us.is_finite()
        || output_duration_us < 1.0
        || output_duration_us > i64::MAX as f64
    {
        return Err(MediaError::InvalidInput(
            "clip output duration is invalid".into(),
        ));
    }
    Ok(output_duration_us as i64)
}

fn validate_clips_with_empty_policy(
    clips: &[ClipInput],
    source_duration_us: i64,
    allow_empty: bool,
) -> Result<i64, MediaError> {
    if clips.is_empty() && !allow_empty {
        return Err(MediaError::InvalidInput(
            "at least one clip is required".into(),
        ));
    }
    let mut previous_end = 0;
    let mut output_duration_us = 0_i64;
    let mut ids = HashSet::new();
    for clip in clips {
        if clip.id.is_empty() || !ids.insert(&clip.id) {
            return Err(MediaError::InvalidInput(
                "clip IDs must be unique and non-empty".into(),
            ));
        }
        let clip_duration_us = clip.source_end_us.checked_sub(clip.source_start_us);
        if clip.source_start_us < previous_end
            || clip.source_start_us < 0
            || clip.source_end_us > source_duration_us
            || clip_duration_us.is_none_or(|duration| duration < MIN_CLIP_DURATION_US)
        {
            return Err(MediaError::InvalidInput(
                "clips must be ordered, non-overlapping, and in bounds".into(),
            ));
        }
        let clip_duration_us = clip_duration_us.expect("validated clip duration");
        let clip_output_duration_us = clip_output_duration_us(clip_duration_us, clip.speed)?;
        output_duration_us = output_duration_us
            .checked_add(clip_output_duration_us)
            .ok_or_else(|| MediaError::InvalidInput("output duration overflowed".into()))?;
        previous_end = clip.source_end_us;
    }
    Ok(output_duration_us)
}

pub fn validate_clips(clips: &[ClipInput], source_duration_us: i64) -> Result<i64, MediaError> {
    validate_clips_with_empty_policy(clips, source_duration_us, false)
}

pub fn validate_project_clips(
    clips: &[ClipInput],
    source_duration_us: i64,
) -> Result<i64, MediaError> {
    validate_clips_with_empty_policy(clips, source_duration_us, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(id: &str, start: i64, end: i64, speed: f64) -> ClipInput {
        ClipInput {
            id: id.into(),
            source_start_us: start,
            source_end_us: end,
            speed,
        }
    }

    #[test]
    fn accepts_kept_ranges_and_mixed_speeds() {
        let duration = validate_clips(
            &[
                clip("a", 0, 2_000_000, 1.0),
                clip("b", 4_000_000, 8_000_000, 4.0),
            ],
            10_000_000,
        )
        .unwrap();
        assert_eq!(duration, 3_000_000);

        let fractional = validate_clips(
            &[
                clip("a", 0, 1_000_001, 1.5),
                clip("b", 2_000_000, 3_000_001, 1.25),
            ],
            4_000_000,
        )
        .unwrap();
        assert_eq!(fractional, 1_466_668);
        assert_eq!(validate_project_clips(&[], 4_000_000).unwrap(), 0);
    }

    #[test]
    fn rejects_empty_overlapping_out_of_bounds_short_duplicate_and_invalid_speed() {
        assert!(validate_clips(&[], 1_000_000).is_err());
        assert!(
            validate_clips(
                &[clip("a", 0, 20_000, 1.0), clip("b", 10_000, 30_000, 1.0),],
                1_000_000
            )
            .is_err()
        );
        assert!(validate_clips(&[clip("a", 0, 2_000_000, 1.0)], 1_000_000).is_err());
        assert!(validate_clips(&[clip("a", 0, 1, 1.0)], 1_000_000).is_err());
        assert!(
            validate_clips(
                &[clip("a", 0, 20_000, 1.0), clip("a", 30_000, 50_000, 1.0),],
                1_000_000
            )
            .is_err()
        );
        for speed in [f64::NAN, f64::INFINITY, 0.99, 128.01, 1.234] {
            assert!(validate_clips(&[clip("a", 0, 20_000, speed)], 1_000_000).is_err());
        }
        assert_eq!(clip_output_duration_us(10_000, 128.0).unwrap(), 313);
    }
}
