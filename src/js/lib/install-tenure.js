	// both of these use UTC, so a user's install date and cohort don't depend
	// on which time zone they're in when an event is sent.


	// the install day as YYYY-MM-DD.  the tenure at the time of an event is
	// dateDiff('day', toDate(properties.install_date), timestamp) in HogQL.
export function getInstallDate(
	installTime)
{
	return new Date(installTime).toISOString().slice(0, 10);
}


	// the Monday of the install week as YYYY-MM-DD, as a cohort key that can
	// be picked as a breakdown in any PostHog insight
export function getInstallWeek(
	installTime)
{
	const date = new Date(installTime);
		// getUTCDay() is 0 for Sunday, so shift it to make Monday 0
	const daysSinceMonday = (date.getUTCDay() + 6) % 7;

	date.setUTCDate(date.getUTCDate() - daysSinceMonday);

	return date.toISOString().slice(0, 10);
}
