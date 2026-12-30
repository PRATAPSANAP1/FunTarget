// Runs on Cloudflare Pages: passes the API and game sockets to the backend. _routes.json keeps it out of the way of the site's own files.
// Set BACKEND_URL and PROXY_SECRET in the Pages project. No secret belongs in this file.
// The browser only ever talks to this one origin, so the SameSite=Strict sign-in cookie works.
const reply = (status, code, message) => Response.json({ error: { code, message } }, { status });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!/^\/(api|socket\.io)\//.test(url.pathname)) return env.ASSETS.fetch(request);
    if (!env.BACKEND_URL || !env.PROXY_SECRET) return reply(503, 'NOT_CONFIGURED', 'The game server is not connected yet.');

    const headers = new Headers(request.headers);
    // Overwrites anything the visitor sent under these names.
    headers.set('X-Proxy-Secret', env.PROXY_SECRET);
    headers.set('X-Client-IP', request.headers.get('CF-Connecting-IP') ?? '');
    try {
      const target = new URL(url.pathname + url.search, env.BACKEND_URL);
      return await fetch(new Request(target, new Request(request, { headers, redirect: 'manual' })));
    } catch {
      return reply(502, 'BACKEND_UNREACHABLE', 'The game server is not responding. Please try again in a minute.');
    }
  },
};
