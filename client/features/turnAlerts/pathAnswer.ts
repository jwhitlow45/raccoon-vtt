/**
 * Every page's answer to the worker's question of which path its window
 * shows (public/sw.js pathOf, LP65-CLICK-1). The worker's own record of a
 * window keeps the URL the page loaded at, while the app moves between
 * Home and rooms with history.pushState, so without the answer a tap
 * would miss a room page reached from Home and open a second one.
 */

/** The worker's question, which carries the port to answer on. */
export function isPathQuestion(data: unknown): boolean {
  return typeof data === "object" && data !== null && (data as { t?: unknown }).t === "whichPath";
}

type Workers = Pick<ServiceWorkerContainer, "addEventListener" | "startMessages">;

function pageWorkers(): Workers | null {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
}

/** Answers on each question's port with the path this window shows now. Both are passed in by the unit test. */
export function answerWorkerPaths(workers: Workers | null = pageWorkers(), path: () => string = () => location.pathname): void {
  if (!workers) return;
  workers.addEventListener("message", (event) => {
    const port = event.ports[0];
    if (isPathQuestion(event.data) && port) port.postMessage({ path: path() });
  });
  // A page the worker does not control hears its posts only once its queue starts.
  workers.startMessages();
}
