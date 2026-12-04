import { defineHandler, HTTPError } from "nitro";
import { withServerTiming } from "nitro/h3";

import { AlgoliaRateLimitError, resolveAlgoliaUserActivity } from "~/src/lib/algolia";
import { resolveUser } from "~/src/lib/resolvers";

export default defineHandler(async event => {
	const { id, activity } = event.context.params ?? {};
	const page = Number(event.url.searchParams.get("page") ?? 1);

	if (activity !== "submissions" && activity !== "comments") {
		throw new HTTPError({ status: 404, message: "Unknown user activity" });
	}
	if (!id || !/^[a-z0-9_-]+$/i.test(id)) {
		throw new HTTPError({ status: 400, message: "Invalid user id param" });
	}
	if (!Number.isSafeInteger(page) || page < 1) {
		throw new HTTPError({ status: 400, message: "Page must be a positive integer" });
	}

	const user = await withServerTiming(event, "user", () => resolveUser(event, id));
	if (!user?.id) {
		throw new HTTPError({ status: 404, message: "User not found" });
	}

	try {
		return await withServerTiming(event, "fetch", () =>
			resolveAlgoliaUserActivity(event, user.id, activity, page),
		);
	} catch (error) {
		if (error instanceof AlgoliaRateLimitError) {
			throw new HTTPError({
				status: 503,
				message: "User activity is temporarily unavailable",
				headers: { "retry-after": String(error.retryAfter), "cache-control": "no-store" },
			});
		}

		throw new HTTPError({ status: 502, message: "Unable to load user activity", cause: error });
	}
});
