# mergeIntervals() mishandles touching and contained intervals

`mergeIntervals(intervals)` takes an array of `[start, end]` number pairs with `start <= end`. It returns the intervals sorted by start, with every overlapping or touching pair merged into one interval. Input order does not matter. Contained intervals keep the larger end. Empty input returns `[]`.

Today `mergeIntervals([[1, 4], [4, 5]])` returns `[[1, 4], [4, 5]]` instead of `[[1, 5]]`, because touching intervals do not merge. `mergeIntervals([[1, 10], [2, 3]])` returns `[[1, 3]]` instead of `[[1, 10]]`, because a contained interval replaces the end.

Intervals that do not touch, such as `[[1, 2], [3, 4]]`, must stay separate. Single intervals must return unchanged.
