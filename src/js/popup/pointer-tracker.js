	// a mousemove event doesn't always mean the mouse moved.  the browser also
	// sends one when what's under a still pointer changes: the list scrolls or
	// re-renders, or the window comes forward under it.  on macOS that last
	// case made navigating recents with the popup get stuck when the pointer
	// sat where the popup opens.  every step brings the tab's window forward
	// and then the popup again, the popup got a mousemove, and the selection
	// jumped back to the row under the pointer.
	//
	// so compare where the pointer is on the screen with where it last was, and
	// only call it a move if that changed.  screen coordinates, not client
	// ones, because the popup window itself moves.
	//
	// the first event after a reset only records the position.  call reset()
	// when the pointer could have moved without us seeing it, like while the
	// popup was hidden, so that showing the popup under the pointer doesn't
	// count as a move either.
const MinDistance = 1;

export default function createPointerTracker()
{
	let last = null;

	return {
		reset()
		{
			last = null;
		},

		hasMoved(
			{ screenX, screenY })
		{
			if (!last) {
				last = { screenX, screenY };

				return false;
			}

				// allow for a pixel of rounding when the window is repositioned
				// on a high-dpi screen.  last is only updated on a real move,
				// so a slow drag still adds up to one.
			const moved = Math.abs(screenX - last.screenX) > MinDistance
				|| Math.abs(screenY - last.screenY) > MinDistance;

			if (moved) {
				last = { screenX, screenY };
			}

			return moved;
		}
	};
}
