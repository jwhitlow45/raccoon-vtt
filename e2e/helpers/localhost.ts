import dns from "node:dns";

/** The one address a test server listens on, local mode on the network apart. */
export const LOOPBACK = "127.0.0.1";

/**
 * Test pages open at `localhost`, the only origin local mode gives the
 * computer it runs on. That name stands for ::1 as well, where a program
 * that took the port later would answer in the test server's place. So it
 * has one address here: in the Chrome that harness.ts launches, through
 * this flag, and in this process, whose own requests and Playwright's look
 * the name up through `dns`.
 */
export const LOCALHOST_IN_CHROME = `--host-resolver-rules=MAP localhost ${LOOPBACK}`;

const oneAddress = (host: string): string => (host === "localhost" ? LOOPBACK : host);

type Rest<F> = F extends (host: string, ...rest: infer R) => unknown ? R : never;
const { lookup } = dns;
const { lookup: lookupLater } = dns.promises;
dns.lookup = ((host: string, ...rest: Rest<typeof lookup>) => lookup(oneAddress(host), ...rest)) as typeof lookup;
dns.promises.lookup = ((host: string, ...rest: Rest<typeof lookupLater>) => lookupLater(oneAddress(host), ...rest)) as typeof lookupLater;

// Vite, which some files start, listens on the first address of `localhost`, and on macOS that is ::1.
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --dns-result-order=ipv4first`.trim();
