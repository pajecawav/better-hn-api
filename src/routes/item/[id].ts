import { defineHandler, type H3Event, HTTPError } from "nitro";
import { withServerTiming } from "nitro/h3";

import { resolveAlgoliaItem } from "~/src/lib/algolia";
import { resolveItem } from "~/src/lib/resolvers";
import { transformItem, transformItemToStory } from "~/src/lib/transformers";
import type { HackerNewsItemTree } from "~/src/lib/types";

export default defineHandler(async event => {
	const id = Number(event.context.params?.id);

	if (!event.context.params?.id) {
		throw new HTTPError({ status: 400, message: "Missing item id param" });
	}

	if (Number.isNaN(id)) {
		throw new HTTPError({ status: 400, message: "Invalid item id param" });
	}

	const item = await withServerTiming(event, "fetch", () =>
		getItem(event, id, parseSource(event)),
	);

	if (!item) {
		throw new HTTPError({ status: 404, message: "Item not found" });
	}

	const result = await withServerTiming(event, "transform", () => transformItem(item));
	if (item.item.type === "comment") {
		const story = await withServerTiming(event, "story", () => getStory(event, item));
		result.story_id = story?.id ?? item.storyId;
		result.story = story;
	}
	return result;
});

// Only enrich the requested comment. Algolia gives us the story directly;
// Firebase only has parent pointers. Never expand the story's children.
const getStory = async (event: H3Event, tree: HackerNewsItemTree) => {
	let id = tree.storyId ?? tree.item.parent;
	let timer: ReturnType<typeof setTimeout>;
	const timeout = new Promise<null>(resolve => {
		timer = setTimeout(() => resolve(null), 1500);
	});
	try {
		for (let depth = 0; id && depth < 16; depth++) {
			const parent = await Promise.race([resolveItem(event, id), timeout]);
			if (!parent) {
				return;
			}
			if (parent.type !== "comment") {
				if (parent.title && !parent.deleted && !parent.dead) {
					return transformItemToStory(parent);
				}
				return;
			}
			id = parent.parent;
		}
	} catch (error) {
		console.error("[item] story lookup:", error);
	} finally {
		clearTimeout(timer!);
	}
	return undefined;
};

// The tree comes from Algolia in one request by default; ?source=fb forces
// the Firebase walk. Any Algolia failure (rate limit, error, not indexed)
// falls back to the walk.
const getItem = async (
	event: H3Event,
	id: number,
	source: "algolia" | "firebase",
): Promise<HackerNewsItemTree | null> => {
	if (source === "algolia") {
		try {
			const tree = await resolveAlgoliaItem(event, id);

			if (tree) {
				return tree;
			}
		} catch (error) {
			console.error("[item] algolia fallback:", error);
		}
	}

	return getItemFromFirebase(event, id);
};

const parseSource = (event: H3Event): "algolia" | "firebase" => {
	return event.url.searchParams.get("source") === "fb" ? "firebase" : "algolia";
};

const getItemFromFirebase = async (
	event: H3Event,
	id: number,
): Promise<HackerNewsItemTree | null> => {
	const raw = await resolveItem(event, id);

	if (!raw) {
		return null;
	}

	// resolveItem caches this object by reference — build the tree node from a
	// copy instead of mutating the cached original (the historical
	// `delete raw.kids` corrupted every later traversal of the same item).
	// kids are expanded into the comments tree below.
	const { kids, ...item } = raw;

	// we do not support polls
	delete item.parts;

	const comments = kids ? await Promise.all(kids.map(id => getItemFromFirebase(event, id))) : [];

	return { item, comments };
};
