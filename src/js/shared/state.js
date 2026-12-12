	// the controller's state that more than one of its modules reads or sets.
	// each context that can take control has its own copy, since each has its
	// own module graph.  it's exported as a single object whose properties are
	// read and set by the consumers, since ESM doesn't allow imported bindings
	// to be assigned directly.  startController() returns it as controller.state.
export default {
		// set while Chrome is restoring a session, so its tab churn isn't
		// recorded as the user's activity
	startingUp: false,
		// the tab that was active when the popup was opened
	activeTab: null,
	navigatingRecents: false,
		// copies of the settings that commands depend on
	navigateRecentsWithPopup: false,
	currentWindowLimitRecents: false,
};
