# better-hn-api

An alternative Hacker News API with UI-friendly JSON responses. Built with [Nitro](https://v3.nitro.build) and [Bun](https://bun.sh), served straight from HN's public Firebase database.

**Live:** [https://bhn-api.pajecawav.dev](https://bhn-api.pajecawav.dev) — the root path returns the same reference as below in plain text.

## Why

The official [HN API](https://github.com/HackerNews/API) returns raw Firebase items: you get flat `kids` id arrays and have to resolve and shape everything yourself, per request. This service does that work up front and returns ready-to-render data:

- **UI-friendly shapes** — stories, comment trees and users come pre-transformed (HNPWA-style): relative timestamps, extracted domains, computed comment counts, no `kids` arrays to walk.
- **Full comment trees** — `GET /item/:id` resolves the whole tree server-side as nested `comments`.
- **Pagination** — topic feeds accept `offset` and `limit` instead of one big id array.
- **Cached with SWR** — responses and Firebase reads are cached with stale-while-revalidate, so repeat hits don't touch the network.
- **Server-Timing** — every response includes a `Server-Timing` header with `fetch` and `transform` phases.

## API

Base URL: `https://bhn-api.pajecawav.dev`

### `GET /:topic`

Story feeds, mapped from HN's topic lists:

| Topic    | HN list       |
| -------- | ------------- |
| `news`   | `topstories`  |
| `newest` | `newstories`  |
| `ask`    | `askstories`  |
| `show`   | `showstories` |
| `jobs`   | `jobstories`  |

Query params:

| Param    | Default | Notes            |
| -------- | ------- | ---------------- |
| `offset` | `0`     | Must be `>= 0`   |
| `limit`  | `30`    | Must be `1..200` |

```bash
curl "https://bhn-api.pajecawav.dev/news?limit=1"
```

```json
[
	{
		"id": 50499017,
		"title": "Lovable apps expose passport details and more than 200K private messages",
		"points": 185,
		"user": "armcat",
		"time": 1794678190,
		"time_ago": "2 hours ago",
		"comments_count": 47,
		"type": "link",
		"url": "https://www.crissyfield.de/research/lovable-en/",
		"domain": "crissyfield.de"
	}
]
```

### `GET /item/:id`

A single item with its full comment tree resolved server-side as nested `comments`.

When the requested item is a comment (e.g. `/item/9272`), `parent` is its immediate parent (`9224`). The response also includes `story_id` (`8863`) and a `story` summary in the feed format when available. Only the requested comment gets this context. A missing story does not prevent reading the thread.

Query params:

| Param    | Default   | Notes                                                                                                                                                                                                                                                                                                                                                                                               |
| -------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source` | `algolia` | `algolia` fetches the whole tree in a single request from the [Algolia HN Search API](https://hn.algolia.com/api) — much faster on large threads, but omits dead/deleted comments and their replies, lags ~a minute on brand-new items, and falls back to Firebase when rate limited or the item is not indexed. `fb` walks HN's Firebase database node by node and includes dead/deleted comments. |

```bash
curl "https://bhn-api.pajecawav.dev/item/8863"
```

```json
{
	"id": 8863,
	"title": "My YC app: Dropbox - Throw away your USB drive",
	"points": 104,
	"user": "dhouston",
	"time": 1175714200,
	"time_ago": "20 years ago",
	"type": "link",
	"content": "",
	"comments": [
		{
			"id": 9224,
			"level": 0,
			"user": "BrandonM",
			"parent": 8863,
			"type": "comment",
			"content": "<p>I have a few qualms with this app:…",
			"comments": []
		}
	]
}
```

### `GET /user/:id`

User profile.

```bash
curl "https://bhn-api.pajecawav.dev/user/jl"
```

```json
{
	"id": "jl",
	"about": "This is a test",
	"created_time": 1173923446,
	"created": "20 years ago",
	"karma": 4522
}
```

### `GET /user/:id/submissions` and `GET /user/:id/comments`

Public activity, newest first. Use `?page=2` for the next page (default: `1`).
Both return `{ kind, page, pageSize, hasMore, items }` with up to 30 entries.
Submissions use the topic feed shape; comments return `id`, `time`, `content`,
and, when available, `story_id` and `story_title`.

Activity comes from the HN search index, so recent entries can take time to appear.
During Algolia rate limiting, cached pages can still be served; uncached pages
return `503` with `Retry-After`.

## Caching

Successful public reads send `Cache-Control: public, max-age=30, stale-while-revalidate=60`.
Errors send `Cache-Control: no-store`. Nitro also caches on the server and refreshes
stale entries on demand. The activity cache is keyed by user, activity type, and page.

When publishing the API through Cloudflare Tunnel, [add or check the Cache Rule](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/)
for the public API hostname: **Eligible for cache**, **Edge TTL → Use cache-control
header if present, bypass cache if not**, **Browser TTL → Respect origin**, and
leave serving stale while revalidating enabled. Keep the query string in the cache
key so `page`, `offset`, `limit`, and `source` still select different responses.
Verify with repeated GETs: look for `CF-Cache-Status: HIT` and `Age`, and for
`UPDATING` when an expired entry is served during a background refresh.

## Getting started

```bash
bun install
bun run dev
```

## Building

```bash
bun run build
bun run preview
```

## Docker

```bash
docker build -t better-hn-api .
docker run -p 3000:3000 better-hn-api
```

## License

[MIT](LICENSE)
