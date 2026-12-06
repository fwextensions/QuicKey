	// stands in for the stdout-mcp package under test.  the chrome fake has a
	// runtime.id, so the real stdout() would wrap the console and try to send
	// every log line to the stdout-mcp extension.
export default function stdout() {}
