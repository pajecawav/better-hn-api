import { defineHandler, HTTPError } from "nitro";
import { withServerTiming } from "nitro/h3";

import { resolveUser } from "~/src/lib/resolvers";
import { transformUser } from "~/src/lib/transformers";

export default defineHandler(async event => {
	const id = event.context.params?.id;

	if (!id) {
		throw new HTTPError({ status: 400, message: "Missing user id param" });
	}

	const user = await withServerTiming(event, "fetch", () => resolveUser(event, id));

	if (!user?.id) {
		throw new HTTPError({ status: 404, message: "User not found" });
	}

	return withServerTiming(event, "transform", () => transformUser(user));
});
