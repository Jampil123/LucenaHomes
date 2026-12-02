// Express-compatible Router + req/res for the generated route files, so their handlers run on Hono unchanged.
// It only covers what services/api/src actually uses: router.get/post/put/patch/delete, req.params/query/body/
// headers/method, res.status/json/send/set — anything else throws loudly instead of misbehaving.

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

export function Router() {
  const routes = [];
  const router = { routes };
  for (const m of METHODS) {
    router[m] = (path, ...handlers) => {
      routes.push({ method: m.toUpperCase(), path, handlers: handlers.flat() });
      return router;
    };
  }
  router.use = () => { throw new Error('express-shim: router.use() is not supported — mount middleware per route'); };
  return router;
}

export default { Router };

// Express 5 + express.json(): a JSON body becomes an object ({} when empty); any other request has no body.
async function readBody(c) {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return undefined;
  if (!(c.req.header('content-type') ?? '').includes('application/json')) return undefined;
  const text = await c.req.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (e) {
    throw Object.assign(new Error(e.message), { status: 400 }); // same message express.json() gives
  }
}

function makeReq(c, body) {
  const url = new URL(c.req.url);
  const query = {};
  for (const [k, v] of url.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
  const headers = {};
  c.req.raw.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  return {
    method: c.req.method,
    params: c.req.param(),
    query,
    body,
    headers,
    path: url.pathname,
    originalUrl: url.pathname + url.search,
    get: (name) => headers[name.toLowerCase()],
    header: (name) => headers[name.toLowerCase()],
  };
}

function makeRes(onSend) {
  const headers = new Headers();
  const res = {
    statusCode: 200,
    headersSent: false,
    status(code) { res.statusCode = code; return res; },
    set(name, value) { headers.set(name, value); return res; },
    setHeader(name, value) { headers.set(name, value); return res; },
    json(obj) {
      headers.set('content-type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify(obj));
    },
    send(body) {
      if (body !== null && typeof body === 'object') return res.json(body);
      if (!headers.has('content-type')) headers.set('content-type', 'text/html; charset=utf-8');
      return res.end(body == null ? '' : String(body));
    },
    sendStatus(code) { res.statusCode = code; return res.send(String(code)); },
    end(body = null) {
      if (res.headersSent) return res;
      res.headersSent = true;
      onSend(new Response(res.statusCode === 204 ? null : body, { status: res.statusCode, headers }));
      return res;
    },
  };
  return res;
}

// Runs one route's middleware chain like Express does: next() moves on, next(err) or a thrown/rejected
// handler goes to the error handler.
function runChain(c, handlers, errorHandler) {
  return new Promise((resolve) => {
    const res = makeRes(resolve);
    let req;
    let i = 0;
    const fail = (err) => {
      if (res.headersSent) { console.error('[api] error after response:', err?.message); return; }
      try { errorHandler(err, req ?? {}, res, () => {}); } catch (e) { res.status(500).json({ error: e.message }); }
    };
    const next = (err) => {
      if (err) return fail(err);
      const handler = handlers[i++];
      if (!handler) return res.status(404).json({ error: `Cannot ${c.req.method} ${new URL(c.req.url).pathname}` });
      try {
        const out = handler(req, res, next);
        if (out && typeof out.then === 'function') out.catch(fail);
      } catch (e) {
        fail(e);
      }
    };
    readBody(c).then((body) => { req = makeReq(c, body); next(); }, fail);
  });
}

// Registers every route of a generated router on the Hono app, except those listed in `skip` ("METHOD /path").
export function mountRouter(app, router, errorHandler, skip = []) {
  for (const r of router.routes) {
    if (skip.includes(`${r.method} ${r.path}`)) continue;
    app.on(r.method, r.path, (c) => runChain(c, r.handlers, errorHandler));
  }
}
