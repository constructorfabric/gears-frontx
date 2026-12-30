// The page's monotonic clock as milliseconds since the epoch, rounded to a whole millisecond. The
// reporter stamps an entry's production time with it, and the consent gate keeps the denied-end time
// and its pauses with it, so the receiver compares readings of one clock that a change of the system
// clock does not move. Imports nothing, so the reporter bundles only this line.
export const pageTime = (): number => Math.round(performance.timeOrigin + performance.now());
