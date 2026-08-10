Raise the maximum custom clip speed from 15x to 32x. Retain and retime audio
for clips at or below 8x, but make clip ranges above 8x silent in both preview
and exported video. Mixed-speed timelines must preserve audio for eligible
clips and silence only the ranges above the cutoff without shifting later
audio out of sync. Clearly disclose in the clip-speed UI that audio is dropped
above 8x, and keep frontend and native validation consistent with the 1x-32x
range in 0.01 increments. Verify packaged WKWebView playback and AVFoundation
export at 32x, including completion and expected output duration.
