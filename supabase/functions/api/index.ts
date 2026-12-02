// The KapitPondo API as one Edge Function: the Express routers from services/api (generated into ./app by
// `npm run build:edge --workspace=api`), served by Hono under /api with the same paths and responses.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { mountRouter } from './express-shim.js';
import errorHandler from './app/middleware/errorHandler.js';
import contributionsRoutes from './app/modules/contributions/contributions.routes.js';

// Express treats "/x" and "/x/" as the same route; so does this.
const app = new Hono({ strict: false }).basePath('/api');

// Same as Express's cors(): any origin, the request's own headers allowed, preflight answered.
app.use('*', cors());

// Routes marked D in docs/phase2-migration-map.md are listed here as "METHOD /path" and never mounted.
const SKIP: string[] = [];

mountRouter(app, contributionsRoutes, errorHandler, SKIP);

app.notFound((c) => c.json({ error: `Cannot ${c.req.method} ${new URL(c.req.url).pathname}` }, 404));

Deno.serve(app.fetch);
