import { definePlugin } from "nitro";

export default definePlugin(nitroApp => {
	nitroApp.hooks.hook("response", (response, event) => {
		const method = event.req.method;
		const status = response.status;

		// Nitro's route-rule headers also apply to errors. Only public reads
		// and their conditional responses should retain the cacheable policy.
		if ((method !== "GET" && method !== "HEAD") || (status !== 200 && status !== 304)) {
			response.headers.set("cache-control", "no-store");
		}
	});
});
