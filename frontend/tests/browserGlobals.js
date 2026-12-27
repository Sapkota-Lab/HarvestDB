// The API client reads the page origin and the stored session token.
globalThis.window ??= Object.assign(new EventTarget(), { location: { origin: "http://localhost:5173" } });
globalThis.sessionStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
