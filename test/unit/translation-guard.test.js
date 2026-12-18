import { describe, it, expect, beforeEach } from "vitest";
import { guardDOMMutations } from "@/options/translation-guard";

	// the tests run without a DOM, so this is just enough of a Node for the
	// guard: a parent, a list of children, and the two calls React makes.
	// like the real ones, the unpatched calls throw when the node isn't a child.
class FakeNode {
	constructor(name) {
		this.name = name;
		this.parentNode = null;
		this.childNodes = [];
	}

	appendChild(node) {
		return this.insertBefore(node, null);
	}

	insertBefore(node, referenceNode) {
		if (referenceNode && referenceNode.parentNode !== this) {
			throw new Error("Failed to execute 'insertBefore' on 'Node'");
		}

		node.parentNode?.removeChild(node);
		const index = referenceNode
			? this.childNodes.indexOf(referenceNode)
			: this.childNodes.length;
		this.childNodes.splice(index, 0, node);
		node.parentNode = this;

		return node;
	}

	removeChild(node) {
		if (node.parentNode !== this) {
			throw new Error("Failed to execute 'removeChild' on 'Node'");
		}

		this.childNodes.splice(this.childNodes.indexOf(node), 1);
		node.parentNode = null;

		return node;
	}
}

class GuardedNode extends FakeNode {}

guardDOMMutations(GuardedNode.prototype);


const names = (parent) => parent.childNodes.map(({ name }) => name);


	// do what a page translator does to a text node: put <font><font> in its
	// place, with the original text node inside
function translate(textNode)
{
	const parent = textNode.parentNode;
	const outer = new GuardedNode("font");
	const inner = new GuardedNode("inner-font");

	parent.insertBefore(outer, textNode);
	outer.appendChild(inner);
	inner.appendChild(textNode);

	return outer;
}


let parent;
let before;
let text;
let after;


beforeEach(() => {
	parent = new GuardedNode("div");
	before = parent.appendChild(new GuardedNode("before"));
	text = parent.appendChild(new GuardedNode("text"));
	after = parent.appendChild(new GuardedNode("after"));
});


describe("translation guard", () => {
	it("leaves normal removes and inserts alone", () => {
		parent.removeChild(text);
		parent.insertBefore(new GuardedNode("new"), after);

		expect(names(parent)).toEqual(["before", "new", "after"]);
	});

	it("removes the translator's wrapper when React removes a translated text node", () => {
		translate(text);

		expect(parent.removeChild(text)).toBe(text);
		expect(names(parent)).toEqual(["before", "after"]);
	});

	it("inserts before the wrapper when the reference node was translated", () => {
		translate(text);
		parent.insertBefore(new GuardedNode("new"), text);

		expect(names(parent)).toEqual(["before", "new", "font", "after"]);
	});

	it("appends when the reference node has left the parent entirely", () => {
		const elsewhere = new GuardedNode("elsewhere");

		elsewhere.appendChild(text);
		parent.insertBefore(new GuardedNode("new"), text);

		expect(names(parent)).toEqual(["before", "after", "new"]);
	});

	it("removes a node that moved elsewhere from its new parent", () => {
		const elsewhere = new GuardedNode("elsewhere");

		elsewhere.appendChild(text);
		parent.removeChild(text);

		expect(elsewhere.childNodes).toEqual([]);
		expect(names(parent)).toEqual(["before", "after"]);
	});

	it("still throws for unguarded nodes", () => {
		const plain = new FakeNode("div");

		expect(() => plain.removeChild(new FakeNode("stray")))
			.toThrow("removeChild");
	});
});
