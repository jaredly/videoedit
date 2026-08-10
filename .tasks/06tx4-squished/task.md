Looks like we've set a 'minimum render width' for a slice, to allow it to still be interacted with, which makes sense. But it means that the playhead gets thrown off in that case. Can you adjust the playhead calculation to that that min-slice-width into account?
Like if the first slice is .1s long, and would normally be rendered as 2px wide or something, and our min render width is 20px, then the playhead should be at .1s at 20px, instead of 1s.
This means that playhead position is no longer strictly linear.
