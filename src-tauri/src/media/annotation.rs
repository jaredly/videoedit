use super::{
    error::MediaError,
    model::{AnnotationFontOption, AnnotationInput, ClipInput},
    validate::clip_output_duration_us,
};

#[cfg(target_os = "macos")]
use objc2_core_foundation::CFRetained;
#[cfg(target_os = "macos")]
use objc2_core_text::CTFont;

pub const MIN_FONT_SIZE_PX: i64 = 8;
pub const MAX_FONT_SIZE_PX: i64 = 512;
const MAX_FONT_FAMILY_LENGTH: usize = 160;
#[cfg(target_os = "macos")]
const MAX_CUES_PER_ANIMATION: usize = 16;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AnnotationCue {
    pub output_time_us: i64,
    pub label: String,
}

#[cfg(target_os = "macos")]
pub struct AnnotationVideoComposition {
    pub video_composition: objc2::rc::Retained<objc2_av_foundation::AVMutableVideoComposition>,
    _font: objc2_core_foundation::CFRetained<objc2_core_text::CTFont>,
    _parent_layer: objc2::rc::Retained<objc2_quartz_core::CALayer>,
    _video_layer: objc2::rc::Retained<objc2_quartz_core::CALayer>,
    _text_layers: Vec<objc2::rc::Retained<objc2_quartz_core::CATextLayer>>,
    _string_animations: Vec<objc2::rc::Retained<objc2_quartz_core::CAKeyframeAnimation>>,
    _visibility_animations: Vec<objc2::rc::Retained<objc2_quartz_core::CABasicAnimation>>,
    _tool: objc2::rc::Retained<objc2_av_foundation::AVVideoCompositionCoreAnimationTool>,
    _color: objc2_core_foundation::CFRetained<objc2_core_graphics::CGColor>,
    _shadow: objc2_core_foundation::CFRetained<objc2_core_graphics::CGColor>,
    _visible_value: objc2::rc::Retained<objc2::runtime::AnyObject>,
    _values: Vec<objc2::rc::Retained<objc2_foundation::NSArray>>,
    _key_times: Vec<objc2::rc::Retained<objc2_foundation::NSArray<objc2_foundation::NSNumber>>>,
}

#[cfg(target_os = "macos")]
pub fn resolve_font(settings: &AnnotationInput) -> Result<CFRetained<CTFont>, MediaError> {
    use std::ptr;

    use objc2_core_foundation::CFString;
    use objc2_core_text::CTFontSymbolicTraits;

    let requested = settings.font_family.trim();
    let name = CFString::from_str(requested);
    let regular = unsafe { CTFont::with_name(&name, settings.font_size_px as f64, ptr::null()) };
    if unsafe { regular.family_name() }.to_string() != requested {
        return Err(MediaError::InvalidInput(format!(
            "annotation font family '{requested}' is not installed"
        )));
    }
    if !settings.bold {
        return Ok(regular);
    }
    unsafe {
        regular.copy_with_symbolic_traits(
            settings.font_size_px as f64,
            ptr::null(),
            CTFontSymbolicTraits::TraitBold,
            CTFontSymbolicTraits::TraitBold,
        )
    }
    .ok_or_else(|| {
        MediaError::InvalidInput(format!(
            "annotation font family '{requested}' does not provide a bold face"
        ))
    })
}

#[cfg(target_os = "macos")]
pub fn list_fonts() -> Result<Vec<AnnotationFontOption>, MediaError> {
    use std::{collections::HashSet, ptr};

    use objc2_core_foundation::{CFArray, CFString};
    use objc2_core_text::{CTFontManagerCopyAvailableFontFamilyNames, CTFontSymbolicTraits};

    let untyped = unsafe { CTFontManagerCopyAvailableFontFamilyNames() };
    let names = unsafe { CFRetained::cast_unchecked::<CFArray<CFString>>(untyped) };
    let mut seen = HashSet::new();
    let mut fonts = Vec::with_capacity(names.len());
    for name in names.iter() {
        let family = name.to_string();
        if family.trim().is_empty() || !seen.insert(family.clone()) {
            continue;
        }
        let regular = unsafe { CTFont::with_name(&name, 12.0, ptr::null()) };
        if unsafe { regular.family_name() }.to_string() != family {
            continue;
        }
        let supports_bold = unsafe {
            regular.copy_with_symbolic_traits(
                12.0,
                ptr::null(),
                CTFontSymbolicTraits::TraitBold,
                CTFontSymbolicTraits::TraitBold,
            )
        }
        .is_some();
        fonts.push(AnnotationFontOption {
            family,
            supports_bold,
        });
    }
    if fonts.is_empty() {
        return Err(MediaError::Native(
            "Core Text did not return any visible font families".into(),
        ));
    }
    Ok(fonts)
}

#[cfg(not(target_os = "macos"))]
pub fn list_fonts() -> Result<Vec<AnnotationFontOption>, MediaError> {
    Err(MediaError::UnsupportedPlatform)
}

pub fn validate_annotation_fields(settings: &AnnotationInput) -> Result<(), MediaError> {
    let family = settings.font_family.trim();
    if family.is_empty() || family.chars().count() > MAX_FONT_FAMILY_LENGTH {
        return Err(MediaError::InvalidInput(
            "choose a valid annotation font family".into(),
        ));
    }
    if !(MIN_FONT_SIZE_PX..=MAX_FONT_SIZE_PX).contains(&settings.font_size_px) {
        return Err(MediaError::InvalidInput(format!(
            "annotation font size must be from {MIN_FONT_SIZE_PX} to {MAX_FONT_SIZE_PX} pixels"
        )));
    }
    if settings.color.len() != 7
        || !settings.color.starts_with('#')
        || !settings.color[1..]
            .bytes()
            .all(|value| value.is_ascii_digit() || (b'a'..=b'f').contains(&value))
    {
        return Err(MediaError::InvalidInput(
            "annotation color must be a lowercase six-digit RGB value".into(),
        ));
    }
    if settings.margin_px < 0 {
        return Err(MediaError::InvalidInput(
            "annotation margin must be a nonnegative integer".into(),
        ));
    }
    Ok(())
}

pub fn validate_annotation(
    settings: &AnnotationInput,
    width: u32,
    height: u32,
) -> Result<(), MediaError> {
    validate_annotation_fields(settings)?;
    if width == 0 || height == 0 {
        return Err(MediaError::InvalidInput(
            "annotation render dimensions are invalid".into(),
        ));
    }
    if settings.margin_px > i64::from(width.min(height) / 2) {
        return Err(MediaError::InvalidInput(
            "annotation margin is too large for this video".into(),
        ));
    }
    Ok(())
}

fn format_speed(speed: f64) -> String {
    let formatted = format!("{speed:.2}");
    formatted
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_owned()
}

fn format_retained_time(time_us: i64) -> String {
    let total_seconds = time_us.max(0) / 1_000_000;
    let hours = total_seconds / 3600;
    let minutes = total_seconds % 3600 / 60;
    let seconds = total_seconds % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

fn append_cue(cues: &mut Vec<AnnotationCue>, cue: AnnotationCue) {
    if cues
        .last()
        .is_some_and(|previous| previous.output_time_us == cue.output_time_us)
    {
        let last = cues.len() - 1;
        cues[last] = cue;
    } else {
        cues.push(cue);
    }
}

pub fn build_annotation_cues(clips: &[ClipInput]) -> Result<Vec<AnnotationCue>, MediaError> {
    let mut cues = Vec::new();
    let mut output_cursor = 0_i64;
    let mut retained_cursor = 0_i64;
    for clip in clips {
        append_cue(
            &mut cues,
            AnnotationCue {
                output_time_us: output_cursor,
                label: format!(
                    "{}x | {}",
                    format_speed(clip.speed),
                    format_retained_time(retained_cursor)
                ),
            },
        );
        let source_duration = clip
            .source_end_us
            .checked_sub(clip.source_start_us)
            .ok_or_else(|| MediaError::InvalidInput("annotation cue time overflowed".into()))?;
        let retained_end = retained_cursor
            .checked_add(source_duration)
            .ok_or_else(|| MediaError::InvalidInput("annotation cue time overflowed".into()))?;
        let next_second = retained_cursor
            .checked_div(1_000_000)
            .and_then(|seconds| seconds.checked_add(1))
            .and_then(|seconds| seconds.checked_mul(1_000_000))
            .ok_or_else(|| MediaError::InvalidInput("annotation cue time overflowed".into()))?;
        let mut boundary = next_second;
        while boundary < retained_end {
            let offset = ((boundary - retained_cursor) as f64 / clip.speed).round();
            if !offset.is_finite() || offset < 0.0 || offset > i64::MAX as f64 {
                return Err(MediaError::InvalidInput(
                    "annotation cue time overflowed".into(),
                ));
            }
            append_cue(
                &mut cues,
                AnnotationCue {
                    output_time_us: output_cursor.checked_add(offset as i64).ok_or_else(|| {
                        MediaError::InvalidInput("annotation cue time overflowed".into())
                    })?,
                    label: format!(
                        "{}x | {}",
                        format_speed(clip.speed),
                        format_retained_time(boundary)
                    ),
                },
            );
            boundary = boundary
                .checked_add(1_000_000)
                .ok_or_else(|| MediaError::InvalidInput("annotation cue time overflowed".into()))?;
        }
        output_cursor = output_cursor
            .checked_add(clip_output_duration_us(source_duration, clip.speed)?)
            .ok_or_else(|| MediaError::InvalidInput("annotation cue time overflowed".into()))?;
        retained_cursor = retained_end;
    }
    if cues
        .windows(2)
        .any(|pair| pair[0].output_time_us >= pair[1].output_time_us)
    {
        return Err(MediaError::InvalidInput(
            "annotation cue times are not strictly increasing".into(),
        ));
    }
    Ok(cues)
}

#[cfg(target_os = "macos")]
#[allow(deprecated)]
pub fn build_video_composition(
    composition: &objc2_av_foundation::AVMutableComposition,
    settings: &AnnotationInput,
    clips: &[ClipInput],
    duration_us: i64,
) -> Result<AnnotationVideoComposition, MediaError> {
    use objc2::{rc::Retained, runtime::AnyObject};
    use objc2_av_foundation::{
        AVCoreAnimationBeginTimeAtZero, AVMutableVideoComposition,
        AVVideoCompositionCoreAnimationTool,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_core_graphics::CGColor;
    use objc2_foundation::{NSArray, NSNumber, NSString};
    use objc2_quartz_core::{
        CABasicAnimation, CAKeyframeAnimation, CALayer, CAMediaTiming, CATextLayer, CATransaction,
        kCAAlignmentCenter, kCAAlignmentLeft, kCAAlignmentRight, kCAAnimationDiscrete,
        kCAFillModeRemoved, kCATruncationEnd,
    };

    if duration_us <= 0 {
        return Err(MediaError::InvalidInput(
            "annotation export duration must be positive".into(),
        ));
    }
    let cues = build_annotation_cues(clips)?;
    if cues.is_empty() {
        return Err(MediaError::InvalidInput(
            "annotation export requires at least one clip".into(),
        ));
    }
    let font = resolve_font(settings)?;
    let video_composition =
        unsafe { AVMutableVideoComposition::videoCompositionWithPropertiesOfAsset(composition) };
    let render_size = unsafe { video_composition.renderSize() };
    let frame_duration = unsafe { video_composition.frameDuration() };
    if !render_size.width.is_finite()
        || !render_size.height.is_finite()
        || render_size.width <= 0.0
        || render_size.height <= 0.0
    {
        return Err(MediaError::Native(
            "AVFoundation returned invalid annotation render dimensions".into(),
        ));
    }
    if !frame_duration
        .flags
        .contains(objc2_core_media::CMTimeFlags::Valid)
        || frame_duration
            .flags
            .intersects(objc2_core_media::CMTimeFlags::ImpliedValueFlagsMask)
        || frame_duration.value <= 0
        || frame_duration.timescale <= 0
    {
        return Err(MediaError::Native(
            "AVFoundation returned an invalid annotation frame duration".into(),
        ));
    }
    let color = parse_color(&settings.color)?;
    let shadow = CGColor::new_generic_rgb(0.0, 0.0, 0.0, 1.0);
    CATransaction::begin();
    CATransaction::setDisableActions(true);

    let bounds = CGRect::new(CGPoint::ZERO, render_size);
    let parent_layer = CALayer::layer();
    parent_layer.setFrame(bounds);
    parent_layer.setGeometryFlipped(true);
    parent_layer.setMasksToBounds(true);
    let video_layer = CALayer::layer();
    video_layer.setFrame(bounds);
    parent_layer.addSublayer(&video_layer);

    let margin = settings.margin_px as f64;
    let font_size = settings.font_size_px as f64;
    let text_height = (font_size * 1.4).min(render_size.height);
    let (horizontal, text_x, text_width) = match settings.position {
        super::model::AnnotationPosition::TopLeft
        | super::model::AnnotationPosition::LeftCenter
        | super::model::AnnotationPosition::BottomLeft => (
            unsafe { kCAAlignmentLeft },
            margin,
            render_size.width - margin,
        ),
        super::model::AnnotationPosition::TopRight
        | super::model::AnnotationPosition::RightCenter
        | super::model::AnnotationPosition::BottomRight => (
            unsafe { kCAAlignmentRight },
            0.0,
            render_size.width - margin,
        ),
        _ => (unsafe { kCAAlignmentCenter }, 0.0, render_size.width),
    };
    let text_y = match settings.position {
        super::model::AnnotationPosition::TopLeft
        | super::model::AnnotationPosition::TopCenter
        | super::model::AnnotationPosition::TopRight => margin,
        super::model::AnnotationPosition::BottomLeft
        | super::model::AnnotationPosition::BottomCenter
        | super::model::AnnotationPosition::BottomRight => {
            render_size.height - margin - text_height
        }
        _ => (render_size.height - text_height) / 2.0,
    };
    let chunk_count = cues.len().div_ceil(MAX_CUES_PER_ANIMATION);
    let mut text_layers = Vec::with_capacity(chunk_count);
    let mut string_animations = Vec::with_capacity(chunk_count);
    let mut visibility_animations = Vec::with_capacity(chunk_count);
    let mut value_arrays = Vec::with_capacity(chunk_count);
    let mut key_time_arrays = Vec::with_capacity(chunk_count);
    let visible_value: Retained<AnyObject> = NSNumber::new_f32(1.0).into();
    for (chunk_index, chunk) in cues.chunks(MAX_CUES_PER_ANIMATION).enumerate() {
        let start_us = chunk[0].output_time_us;
        let next_index = (chunk_index + 1) * MAX_CUES_PER_ANIMATION;
        let end_us = cues
            .get(next_index)
            .map_or(duration_us, |cue| cue.output_time_us);
        let chunk_duration_us = end_us - start_us;
        let text_layer = CATextLayer::layer();
        text_layer.setFrame(CGRect::new(
            CGPoint::new(text_x.max(0.0), text_y.max(0.0)),
            CGSize::new(text_width.max(1.0), text_height.max(1.0)),
        ));
        text_layer.setContentsScale(1.0);
        text_layer.setWrapped(false);
        text_layer.setTruncationMode(unsafe { kCATruncationEnd });
        text_layer.setAlignmentMode(horizontal);
        text_layer.setFontSize(font_size);
        unsafe { text_layer.setFont(Some((*font).as_ref())) };
        text_layer.setForegroundColor(Some(&color));
        text_layer.setShadowColor(Some(&shadow));
        text_layer.setShadowOpacity(0.85);
        text_layer.setShadowOffset(CGSize::ZERO);
        text_layer.setShadowRadius((font_size * 0.09).max(1.0));
        text_layer.setOpacity(0.0);
        let initial_string = NSString::from_str(&chunk[0].label);
        unsafe { text_layer.setString(Some(&initial_string)) };
        text_layer.setNeedsDisplay();
        text_layer.displayIfNeeded();
        parent_layer.addSublayer(&text_layer);

        let mut values: Vec<Retained<AnyObject>> = chunk
            .iter()
            .map(|cue| NSString::from_str(&cue.label).into())
            .collect();
        let mut key_times: Vec<Retained<NSNumber>> = chunk
            .iter()
            .map(|cue| {
                NSNumber::new_f64((cue.output_time_us - start_us) as f64 / chunk_duration_us as f64)
            })
            .collect();
        values.push(NSString::from_str(&chunk.last().unwrap().label).into());
        key_times.push(NSNumber::new_f64(1.0));
        let values = NSArray::<AnyObject>::from_retained_slice(&values);
        let key_times = NSArray::<NSNumber>::from_retained_slice(&key_times);
        let animation =
            CAKeyframeAnimation::animationWithKeyPath(Some(&NSString::from_str("string")));
        unsafe { animation.setValues(Some(&values)) };
        animation.setKeyTimes(Some(&key_times));
        animation.setCalculationMode(unsafe { kCAAnimationDiscrete });
        animation.setBeginTime(
            unsafe { AVCoreAnimationBeginTimeAtZero } + start_us as f64 / 1_000_000.0,
        );
        animation.setDuration(chunk_duration_us as f64 / 1_000_000.0);
        animation.setFillMode(unsafe { kCAFillModeRemoved });
        animation.setRemovedOnCompletion(false);
        text_layer.addAnimation_forKey(
            &animation,
            Some(&NSString::from_str("videoedit-annotation-string")),
        );
        let visibility =
            CABasicAnimation::animationWithKeyPath(Some(&NSString::from_str("opacity")));
        unsafe {
            visibility.setFromValue(Some(&*visible_value));
            visibility.setToValue(Some(&*visible_value));
        }
        visibility.setBeginTime(
            unsafe { AVCoreAnimationBeginTimeAtZero } + start_us as f64 / 1_000_000.0,
        );
        visibility.setDuration(chunk_duration_us as f64 / 1_000_000.0);
        visibility.setFillMode(unsafe { kCAFillModeRemoved });
        visibility.setRemovedOnCompletion(false);
        text_layer.addAnimation_forKey(
            &visibility,
            Some(&NSString::from_str("videoedit-annotation-visibility")),
        );
        text_layers.push(text_layer);
        string_animations.push(animation);
        visibility_animations.push(visibility);
        value_arrays.push(values);
        key_time_arrays.push(key_times);
    }
    CATransaction::commit();

    let tool = unsafe {
        AVVideoCompositionCoreAnimationTool::videoCompositionCoreAnimationToolWithPostProcessingAsVideoLayer_inLayer(
            &video_layer,
            &parent_layer,
        )
    };
    unsafe { video_composition.setAnimationTool(Some(&tool)) };
    Ok(AnnotationVideoComposition {
        video_composition,
        _font: font,
        _parent_layer: parent_layer,
        _video_layer: video_layer,
        _text_layers: text_layers,
        _string_animations: string_animations,
        _visibility_animations: visibility_animations,
        _tool: tool,
        _color: color,
        _shadow: shadow,
        _visible_value: visible_value,
        _values: value_arrays,
        _key_times: key_time_arrays,
    })
}

#[cfg(target_os = "macos")]
fn parse_color(
    value: &str,
) -> Result<objc2_core_foundation::CFRetained<objc2_core_graphics::CGColor>, MediaError> {
    let component = |start| {
        u8::from_str_radix(&value[start..start + 2], 16)
            .map(|component| component as f64 / 255.0)
            .map_err(|_| MediaError::InvalidInput("annotation color is invalid".into()))
    };
    Ok(objc2_core_graphics::CGColor::new_generic_rgb(
        component(1)?,
        component(3)?,
        component(5)?,
        1.0,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::model::AnnotationPosition;

    fn clip(id: &str, start: i64, end: i64, speed: f64) -> ClipInput {
        ClipInput {
            id: id.into(),
            source_start_us: start,
            source_end_us: end,
            speed,
        }
    }

    fn settings() -> AnnotationInput {
        AnnotationInput {
            font_family: "Helvetica".into(),
            font_size_px: 48,
            color: "#ffffff".into(),
            bold: true,
            position: AnnotationPosition::BottomRight,
            margin_px: 32,
        }
    }

    #[test]
    fn validates_settings_and_dimensions() {
        assert!(validate_annotation(&settings(), 1920, 1080).is_ok());
        assert!(
            validate_annotation(
                &AnnotationInput {
                    margin_px: 541,
                    ..settings()
                },
                1920,
                1080
            )
            .is_err()
        );
        assert!(
            validate_annotation_fields(&AnnotationInput {
                color: "#FFFFFF".into(),
                ..settings()
            })
            .is_err()
        );
        assert!(
            validate_annotation_fields(&AnnotationInput {
                font_size_px: 7,
                ..settings()
            })
            .is_err()
        );
    }

    #[test]
    fn builds_golden_cues_across_deleted_ranges_and_fractional_speed() {
        let cues = build_annotation_cues(&[
            clip("first", 0, 2_500_000, 1.0),
            clip("last", 10_000_000, 13_000_000, 2.0),
        ])
        .unwrap();
        assert_eq!(
            cues,
            vec![
                AnnotationCue {
                    output_time_us: 0,
                    label: "1x | 00:00".into()
                },
                AnnotationCue {
                    output_time_us: 1_000_000,
                    label: "1x | 00:01".into()
                },
                AnnotationCue {
                    output_time_us: 2_000_000,
                    label: "1x | 00:02".into()
                },
                AnnotationCue {
                    output_time_us: 2_500_000,
                    label: "2x | 00:02".into()
                },
                AnnotationCue {
                    output_time_us: 2_750_000,
                    label: "2x | 00:03".into()
                },
                AnnotationCue {
                    output_time_us: 3_250_000,
                    label: "2x | 00:04".into()
                },
                AnnotationCue {
                    output_time_us: 3_750_000,
                    label: "2x | 00:05".into()
                },
            ]
        );
        assert!(build_annotation_cues(&[]).unwrap().is_empty());
    }

    #[test]
    fn constructs_multi_hour_cues_without_lowering_precision() {
        let cues =
            build_annotation_cues(&[clip("long", 0, 12 * 60 * 60 * 1_000_000 + 500_000, 15.0)])
                .unwrap();
        assert_eq!(cues.len(), 12 * 60 * 60 + 1);
        assert_eq!(cues.last().unwrap().label, "15x | 12:00:00");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn enumerated_fonts_resolve_with_their_reported_traits() {
        let fonts = list_fonts().unwrap();
        assert!(!fonts.is_empty());
        let regular = &fonts[0];
        assert!(
            resolve_font(&AnnotationInput {
                font_family: regular.family.clone(),
                bold: false,
                ..settings()
            })
            .is_ok()
        );
        let bold = fonts
            .iter()
            .find(|font| font.supports_bold)
            .expect("macOS should expose at least one visible font family with a bold face");
        assert!(
            resolve_font(&AnnotationInput {
                font_family: bold.family.clone(),
                bold: true,
                ..settings()
            })
            .is_ok()
        );
        assert!(
            resolve_font(&AnnotationInput {
                font_family: "VideoEdit Missing Font Family".into(),
                bold: false,
                ..settings()
            })
            .is_err()
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[allow(deprecated)]
    fn attaches_a_twelve_hour_cue_set_within_five_seconds() {
        use std::{
            path::Path,
            time::{Duration, Instant},
        };

        use objc2::rc::autoreleasepool;
        use objc2_av_foundation::{AVMediaTypeVideo, AVMutableComposition, AVURLAsset};
        use objc2_core_media::{CMTime, CMTimeRange};
        use objc2_foundation::{NSString, NSURL};

        let _native_test = crate::media::NATIVE_TEST_MUTEX
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        autoreleasepool(|_| {
            let fixture =
                Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/color-bars.mp4");
            let url = NSURL::fileURLWithPath(&NSString::from_str(fixture.to_str().unwrap()));
            let asset = unsafe { AVURLAsset::URLAssetWithURL_options(&url, None) };
            let media_type = unsafe { AVMediaTypeVideo }.unwrap();
            let source = unsafe { asset.tracksWithMediaType(media_type) }
                .firstObject()
                .unwrap();
            let composition = unsafe { AVMutableComposition::composition() };
            let target =
                unsafe { composition.addMutableTrackWithMediaType_preferredTrackID(media_type, 0) }
                    .unwrap();
            unsafe {
                target
                    .insertTimeRange_ofTrack_atTime_error(
                        CMTimeRange::new(
                            CMTime::new(0, 1_000_000),
                            CMTime::new(4_000_000, 1_000_000),
                        ),
                        &source,
                        CMTime::new(0, 1_000_000),
                    )
                    .unwrap();
                target.setPreferredTransform(source.preferredTransform());
                composition.setNaturalSize(source.naturalSize());
            }

            let source_duration_us = 12 * 60 * 60 * 1_000_000 + 500_000;
            let clips = [clip("stress", 0, source_duration_us, 15.0)];
            let output_duration_us =
                clip_output_duration_us(source_duration_us, clips[0].speed).unwrap();
            let started = Instant::now();
            let adapter =
                build_video_composition(&composition, &settings(), &clips, output_duration_us)
                    .unwrap();
            assert_eq!(
                adapter
                    ._values
                    .iter()
                    .map(|values| values.len() - 1)
                    .sum::<usize>(),
                12 * 60 * 60 + 1
            );
            assert!(
                started.elapsed() < Duration::from_secs(5),
                "12-hour annotation layer setup exceeded the five-second practical limit"
            );
        });
    }
}
