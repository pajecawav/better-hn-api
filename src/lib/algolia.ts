import type { H3Event } from "nitro";
import { defineCachedFunction } from "nitro/cache";

import { transformItemToStory } from "./transformers";
import type { HackerNewsItem, HackerNewsItemTree } from "./types";

// https://hn.algolia.com/api/v1/items/:id returns the whole comment tree in
// one request — orders of magnitude fewer round trips than walking the
// Firebase database per node. Trade-offs: dead/deleted comments are omitted,
// fresh items are indexed with a small delay, and the API is rate limited.

const ALGOLIA_API_URL = "https://hn.algolia.com/api/v1";
const REQUEST_TIMEOUT_MS = 15_000;
const USER_AGENT = "better-hn-api (+https://bhn-api.pajecawav.dev)";

// Circuit breaker: after a 429 we stop calling the API entirely for a
// cooldown window. Repeated rate limits escalate the window up to a cap;
// the Retry-After header wins when it asks for longer.
const COOLDOWN_BASE_MS = 60_000;
const COOLDOWN_MAX_MS = 5 * 60_000;
let cooldownUntil = 0;
let cooldownEscalation = 1;

export const algoliaRateLimited = (): boolean => Date.now() < cooldownUntil;

const enterCooldown = (retryAfterHeader: string | null) => {
	const seconds = Number(retryAfterHeader);
	const fromHeader = Number.isFinite(seconds)
		? seconds * 1000
		: Date.parse(retryAfterHeader ?? "") - Date.now();

	const escalated = Math.min(COOLDOWN_BASE_MS * cooldownEscalation, COOLDOWN_MAX_MS);
	const cooldownMs = Math.max(escalated, fromHeader || 0);

	cooldownEscalation = Math.min(
		cooldownEscalation * 2,
		Math.ceil(COOLDOWN_MAX_MS / COOLDOWN_BASE_MS),
	);
	cooldownUntil = Math.max(cooldownUntil, Date.now() + cooldownMs);

	console.warn(`[algolia] rate limited, backing off for ${Math.round(cooldownMs / 1000)}s`);
};

const leaveCooldown = () => {
	cooldownUntil = 0;
	cooldownEscalation = 1;
};

// Test hook: bun test files share module state, so tests need a way to
// start from a clean breaker.
export const resetAlgoliaRateLimit = leaveCooldown;

export class AlgoliaRateLimitError extends Error {
	readonly retryAfter = Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1000));

	constructor() {
		super("algolia: rate limited, cooldown active");
		this.name = "AlgoliaRateLimitError";
	}
}

const fetchAlgolia = async (path: string): Promise<Response> => {
	if (algoliaRateLimited()) {
		throw new AlgoliaRateLimitError();
	}

	const response = await fetch(`${ALGOLIA_API_URL}${path}`, {
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		headers: { accept: "application/json", "user-agent": USER_AGENT },
	});

	if (response.status === 429) {
		enterCooldown(response.headers.get("retry-after"));
		throw new AlgoliaRateLimitError();
	}

	// A request already in flight when another gets a 429 must not clear its cooldown.
	if (response.ok && !algoliaRateLimited()) {
		leaveCooldown();
	}

	return response;
};

interface AlgoliaNode {
	id: number;
	type: string;
	author: string | null;
	created_at_i: number;
	title: string | null;
	text: string | null;
	url: string | null;
	points: number | null;
	parent_id: number | null;
	story_id?: number | null;
	children?: AlgoliaNode[];
}

const mapNode = (node: AlgoliaNode): HackerNewsItemTree => ({
	// Conditional spreads keep optional fields absent (like Firebase data)
	// instead of materialising title: "" / points: 0 / parent: 0 noise.
	item: {
		id: node.id,
		type: node.type as HackerNewsItemTree["item"]["type"],
		by: node.author ?? "",
		time: node.created_at_i,
		...(node.text !== null ? { text: node.text } : {}),
		...(node.url !== null ? { url: node.url } : {}),
		...(node.title !== null ? { title: node.title } : {}),
		...(node.points !== null ? { score: node.points } : {}),
		...(node.parent_id !== null ? { parent: node.parent_id } : {}),
	} as HackerNewsItem,
	comments: (node.children ?? []).map(mapNode),
});

export const resolveAlgoliaItem = defineCachedFunction(
	async (_event: H3Event, id: number): Promise<HackerNewsItemTree | null> => {
		const response = await fetchAlgolia(`/items/${id}`);

		if (response.status === 404) {
			// Not indexed (yet) — the caller falls back to Firebase.
			return null;
		}

		if (!response.ok) {
			throw new Error(`algolia: unexpected status ${response.status}`);
		}

		const node = (await response.json()) as AlgoliaNode;
		const tree = mapNode(node);
		if (node.type === "comment" && node.story_id) {
			tree.storyId = node.story_id;
		}
		return tree;
	},
	{
		base: "hn",
		name: "algolia-item",
		swr: true,
		maxAge: 60,
		staleMaxAge: 300,
		getKey: (_, id) => `algolia-item/${id}`,
	},
);

export type UserActivity = "submissions" | "comments";
export const USER_ACTIVITY_PAGE_SIZE = 30;

interface AlgoliaActivityHit {
	objectID: string;
	created_at_i: number;
	author: string;
	title?: string;
	url?: string;
	points?: number;
	num_comments?: number;
	comment_text?: string;
	story_id?: number;
	story_title?: string;
	_tags: string[];
}

const toSubmission = (hit: AlgoliaActivityHit) =>
	transformItemToStory({
		id: Number(hit.objectID),
		type: hit._tags.includes("job") ? "job" : "story",
		by: hit.author,
		time: hit.created_at_i,
		title: hit.title || "Untitled",
		url: hit.url && /^https?:\/\//i.test(hit.url) ? hit.url : undefined,
		score: hit.points ?? 0,
		descendants: hit.num_comments,
	});

const toComment = (hit: AlgoliaActivityHit) => ({
	id: Number(hit.objectID),
	time: hit.created_at_i,
	content: hit.comment_text ?? "",
	story_id: hit.story_id,
	story_title: hit.story_title,
});

export const resolveAlgoliaUserActivity = defineCachedFunction(
	async (_event: H3Event, user: string, kind: UserActivity, page: number) => {
		const tag = kind === "comments" ? "comment" : "(story,job)";
		const params = new URLSearchParams({
			tags: `${tag},author_${user}`,
			page: String(page - 1),
			hitsPerPage: String(USER_ACTIVITY_PAGE_SIZE),
		});
		const response = await fetchAlgolia(`/search_by_date?${params}`);

		if (!response.ok) {
			throw new Error(`algolia: unexpected status ${response.status}`);
		}

		const { hits, nbPages } = (await response.json()) as {
			hits: AlgoliaActivityHit[];
			nbPages: number;
		};
		const pagination = { page, pageSize: USER_ACTIVITY_PAGE_SIZE, hasMore: page < nbPages };

		return kind === "comments"
			? { kind, items: hits.map(toComment), ...pagination }
			: { kind, items: hits.map(toSubmission), ...pagination };
	},
	{
		base: "hn",
		name: "algolia-user-activity",
		swr: true,
		maxAge: 60,
		staleMaxAge: 15 * 60,
		getKey: (_, user, kind, page) => `${user}/${kind}/${page}`,
		onError: error => {
			if (!(error instanceof AlgoliaRateLimitError)) {
				console.error("[user activity] cache:", error);
			}
		},
	},
);
