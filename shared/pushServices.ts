/**
 * The push services a turn alert may go to (docs/design/design-v1-turn-alerts.md 3,
 * D-261128-227): Chrome's, Firefox's, Safari's and Edge's. A browser's
 * subscription names an endpoint URL, and the server POSTs to it, so an
 * endpoint is untrusted input that would otherwise make the server send a
 * request anywhere. The server checks an endpoint against this list when a
 * device subscribes and again before each send, and squid's strict port
 * holds the same list (docker/squid.conf `push_hosts`).
 *
 * Edge's endpoints use many subdomains of notify.windows.com, so that one
 * entry is a suffix. The rest are exact hosts.
 */
export const PUSH_HOSTS: readonly string[] = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
export const PUSH_HOST_SUFFIXES: readonly string[] = [".notify.windows.com"];

/** The longest endpoint the server stores, before and after normalizing. */
export const MAX_PUSH_ENDPOINT = 1024;

/** Why an endpoint is refused, as the subscribe route answers it. */
export type PushEndpointProblem = "push_endpoint_bad" | "push_service_unknown";

/** Whether a URL's hostname, as `URL` normalizes it, is one of the push services. */
export function isPushHost(hostname: string): boolean {
  return PUSH_HOSTS.includes(hostname) || PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix) && hostname.length > suffix.length);
}

/**
 * Null when the endpoint may be stored and sent to: an `https:` URL on the
 * default port, with no userinfo or fragment, at most MAX_PUSH_ENDPOINT
 * characters as given and as normalized, on a push service's host. An IP
 * literal is never one of those hosts. The server stores and sends the
 * normalized `URL.href`, so the check and the request read the same URL.
 */
export function pushEndpointProblem(endpoint: string): PushEndpointProblem | null {
  if (endpoint.length > MAX_PUSH_ENDPOINT) return "push_endpoint_bad";
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return "push_endpoint_bad";
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "" || url.hash !== "") return "push_endpoint_bad";
  if (url.href.length > MAX_PUSH_ENDPOINT) return "push_endpoint_bad";
  return isPushHost(url.hostname) ? null : "push_service_unknown";
}

/** The normalized endpoint the server stores, or null when pushEndpointProblem refuses it. */
export function normalPushEndpoint(endpoint: string): string | null {
  return pushEndpointProblem(endpoint) === null ? new URL(endpoint).href : null;
}
