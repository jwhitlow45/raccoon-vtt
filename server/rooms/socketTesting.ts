/**
 * A socket as the server sees an open one, for the tests that hand a room a
 * connection with no network under it. `send` gets each text the server
 * writes, and `close` runs when the server shuts the socket.
 */
export function fakeSocket(send: (text: string) => void = () => {}, close: (code: number, reason?: string) => void = () => {}) {
  return { readyState: 1, OPEN: 1, CONNECTING: 0, send, close, terminate: () => {} };
}
