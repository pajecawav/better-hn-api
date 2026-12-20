import { defineHandler } from "nitro";

// Plain-text API reference served at `/` — keep in sync with README.md
const DOCS = `better-hn-api — an alternative Hacker News API.

Base URL: https://bhn-api.pajecawav.dev
Source:   https://github.com/pajecawav/better-hn-api

## Endpoints

### GET /:topic
UI-friendly story feeds.

Topics: news (top stories), newest, ask, show, jobs.

Query params:
- offset — skip the first N items (default: 0)
- limit  — number of items to return (default: 30, max: 200)

Example: curl https://bhn-api.pajecawav.dev/news?limit=10

### GET /item/:id
A single item with its full comment tree.
For comment IDs, parent is the immediate parent. When available, story_id
and story identify the original post and provide its feed metadata.

Query params:
- source — algolia (default) fetches the whole tree in one request
  (faster on big threads, omits dead/deleted comments and their replies,
  falls back to Firebase on rate limits or misses); fb walks Firebase
  node by node and includes dead/deleted comments.

Example: curl https://bhn-api.pajecawav.dev/item/8863

### GET /user/:id
User profile.

Example: curl https://bhn-api.pajecawav.dev/user/jl

### GET /user/:id/submissions and /user/:id/comments
Public activity from the HN search index, newest first.
Use ?page=2 to paginate (default: 1, 30 entries per page).
Returns { kind, page, pageSize, hasMore, items }.
When Algolia is rate limited, uncached pages return 503 with Retry-After.

## Notes
- Responses are cached with stale-while-revalidate.
- Timing info is exposed via the Server-Timing header.
- MIT licensed.
`;

export default defineHandler(() => {
	return new Response(DOCS, {
		headers: { "content-type": "text/plain; charset=utf-8" },
	});
});
