import { ResultsListRowHeight } from "@/background/constants";


	// on a fractional scale factor, Chrome rounds scrollTop to a whole device
	// pixel, so a row scrolled to an edge of the list can land a device pixel
	// short of it or past it.  that's under 1 CSS px at any scale factor >= 1.
const Slack = 1;


	// whether the row is entirely inside the list's viewport, allowing for the
	// rounding above, so that selecting it doesn't need to scroll the list
export default function isRowVisible(
	index,
	{ scrollTop, clientHeight },
	rowHeight = ResultsListRowHeight)
{
	const top = index * rowHeight;
	const bottom = top + rowHeight;

	return top >= scrollTop - Slack
		&& bottom <= scrollTop + clientHeight + Slack;
}
