	// page translators, like the one built into Edge and Chrome, replace each
	// text node with <font> elements holding the translation.  React still holds
	// the original text nodes, so the next time it removes one, or inserts
	// before one, the DOM call throws because the node isn't a child of the
	// parent React expects.  React 19 then unmounts the whole root, leaving the
	// options page blank.  so patch those two calls to work with the direct
	// child that now holds the node, usually the translator's <font>.  this
	// follows the workaround in https://github.com/facebook/react/issues/11538,
	// but inserts and removes the wrapper instead of skipping the call, so a
	// newly rendered section isn't silently dropped.

	// return the child of parent that contains node, or null
function findChildContaining(
	parent,
	node)
{
	while (node && node.parentNode !== parent) {
		node = node.parentNode;
	}

	return node;
}


export function guardDOMMutations(
	proto)
{
	const { removeChild, insertBefore } = proto;

	proto.removeChild = function(child)
	{
		if (child && child.parentNode !== this) {
			const wrapper = findChildContaining(this, child);

			if (wrapper) {
					// the wrapper only holds the text React meant to remove
				removeChild.call(this, wrapper);
			} else if (child.parentNode) {
				child.parentNode.removeChild(child);
			}

			return child;
		}

		return removeChild.call(this, child);
	};

	proto.insertBefore = function(node, referenceNode)
	{
		if (referenceNode && referenceNode.parentNode !== this) {
				// if the reference node is no longer under this parent at all,
				// this is null and the node is appended
			referenceNode = findChildContaining(this, referenceNode);
		}

		return insertBefore.call(this, node, referenceNode);
	};
}


if (typeof Node === "function") {
	guardDOMMutations(Node.prototype);
}
