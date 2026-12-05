import { defineConfig } from "nitro";

// Keep the downstream window short: the origin itself can already serve stale
// data. Cloudflare treats s-maxage as proxy-revalidate, which disables edge SWR.
const publicHeaders = { "cache-control": "public, max-age=30, stale-while-revalidate=60" };

const publicResponse = {
	headers: publicHeaders,
	cache: { swr: true, maxAge: 60, staleMaxAge: 120 },
};

const feedResponse = {
	...publicResponse,
	cache: { ...publicResponse.cache, allowQuery: ["offset", "limit"] },
};

// Activity already caches the page in resolveAlgoliaUserActivity, keyed by
// the parsed page number. Only set the downstream policy here.
const activityResponse = { headers: publicHeaders, cache: false } as const;

export default defineConfig({
	serverDir: "./src",
	preset: "bun",
	builder: "bun",
	// FIXME: workaround for nitro — implicit resolution of `~/...` is broken;
	// remove once upstream fixes it
	alias: {
		"~": import.meta.dirname,
	},
	cache: {
		defaults: { sendCacheControl: false },
	},
	routeRules: {
		"/": publicResponse,
		"/news": feedResponse,
		"/newest": feedResponse,
		"/ask": feedResponse,
		"/show": feedResponse,
		"/jobs": feedResponse,
		"/item/:id": {
			...publicResponse,
			// Algolia and Firebase can return different comment trees.
			cache: { ...publicResponse.cache, staleMaxAge: 300, allowQuery: ["source"] },
		},
		"/user/:id": publicResponse,
		"/user/:id/comments": activityResponse,
		"/user/:id/submissions": activityResponse,
	},
});
