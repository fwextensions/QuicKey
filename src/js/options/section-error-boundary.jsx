import React from "react";
import { OptionsContext } from "./options-provider";
import { Section } from "./sections";

const PathPattern = /chrome-extension:\/\/[^\n]+\//g;


	// without a boundary, an error while rendering a section makes React 19
	// unmount the whole root, leaving the options page blank.  this keeps the
	// section list working and shows a message in place of the section.  app.jsx
	// keys it on the selected section, so picking another one starts over.
export default class SectionErrorBoundary extends React.Component {
	static contextType = OptionsContext;

	state = { error: null };


	static getDerivedStateFromError(
		error)
	{
		return { error };
	}


	componentDidCatch(
		error)
	{
			// React doesn't rethrow an error that a boundary caught, so the
			// window error listener in error-handler.js never sees it.  report
			// it here the same way, as fatal with the original error, but with
			// a prefix that shows the boundary caught it.
		const stack = (error?.stack || String(error)).replace(PathPattern, "");

		this.context.tracker.exception(`Caught by error boundary:\n${stack}`, true, error);
	}


	handleReloadClick = (
		event) =>
	{
		event.preventDefault();
		location.reload();
	};


	render()
	{
		if (!this.state.error) {
			return this.props.children;
		}

		return (
			<Section>
				<h2>Something went wrong</h2>
				<p>This section couldn't be shown.
					Try <a href="#" onClick={this.handleReloadClick}>reloading the page</a>,
					or pick another section.
				</p>
			</Section>
		);
	}
}
