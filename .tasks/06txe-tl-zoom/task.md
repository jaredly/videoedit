Let's add explicit timeline zoom & horizontal scroll. Even when zoomed all the way out, we should respect the 16px minimum slice width. Zooming in to 2x should result in the horizontal budget to be `2 * max(16 * #slots, window.innerWidth)`. Default zoom should be `1 * ...`. Max zoom could be `32 * `.

Let's also render tick marks at whatever scale is reasonable (.1s, 1s, 1m, 1h) for the current zoom level.
