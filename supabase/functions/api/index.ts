// The KapitPondo API as one Edge Function: the Express routers from services/api (generated into ./app by
// `npm run build:edge --workspace=api`), served by Hono under /api with the same paths and responses.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { mountRouter } from './express-shim.js';
import errorHandler from './app/middleware/errorHandler.js';
import contributionsRoutes from './app/modules/contributions/contributions.routes.js';
import groupsRoutes from './app/modules/groups/groups.routes.js';
import cyclesRoutes from './app/modules/cycles/cycles.routes.js';
import lendingRoutes from './app/modules/lending/lending.routes.js';
import identityRoutes from './app/modules/identity/identity.routes.js';
import addressRoutes from './app/modules/address/address.routes.js';
import notificationsRoutes from './app/modules/notifications/notifications.routes.js';
import notificationPreferencesRoutes from './app/modules/notificationPreferences/notificationPreferences.routes.js';
import loginActivityRoutes from './app/modules/loginActivity/loginActivity.routes.js';
import feedbackRoutes from './app/modules/feedback/feedback.routes.js';
import profileUpdateRequestsRoutes from './app/modules/profileUpdateRequests/profileUpdateRequests.routes.js';
import distributionsRoutes from './app/modules/distribution/distributions.routes.js';
import monitoringRoutes from './app/modules/monitoring/monitoring.routes.js';
import reportsRoutes from './app/modules/reporting/reporting.routes.js';
import ledgerRoutes from './app/modules/ledger/ledger.routes.js';
import penaltiesRoutes from './app/modules/penalties/penalties.routes.js';
import chatRoutes from './app/modules/chat/chat.routes.js';
import announcementsRoutes from './app/modules/announcements/announcements.routes.js';
import directMessagesRoutes from './app/modules/directMessages/directMessages.routes.js';
import chatReadsRoutes from './app/modules/chatReads/chatReads.routes.js';
import ocrRoutes from './app/modules/ocr/ocr.routes.js';
import adminSecurityRoutes from './app/modules/adminSecurity/adminSecurity.routes.js';
import recoveryRoutes from './app/modules/adminSecurity/recovery.routes.js';
import adminAccountRoutes from './app/modules/adminAccount/adminAccount.routes.js';
import auditLogRoutes from './app/modules/auditlog/auditlog.routes.js';
import adminReportsRoutes from './app/modules/adminReports/adminReports.routes.js';
import problemReportsRoutes from './app/modules/problemReports/problemReports.routes.js';
import systemConfigRoutes from './app/modules/systemConfig/systemConfig.routes.js';
import findingsRoutes from './app/modules/findings/findings.routes.js';
import flagsRoutes from './app/modules/flags/flags.routes.js';
import loanAuditsRoutes from './app/modules/loanAudits/loanAudits.routes.js';

// Express treats "/x" and "/x/" as the same route; so does this.
const app = new Hono({ strict: false }).basePath('/api');

// Same as Express's cors(): any origin, the request's own headers allowed, preflight answered.
app.use('*', cors());

// Routes marked D (unused) in docs/phase2-migration-map.md. Whole unused routers — ai.routes (structure-proof),
// membership/memberships.routes (duplicates of the group member routes) and records.routes — aren't imported.
const SKIP = [
  'GET /admin/security-questions',
  'GET /groups/:groupId',
  'GET /admin/monitoring/overview',
  'GET /admin/monitoring/groups',
  'GET /admin/monitoring/fund-group-stats',
  'GET /admin/monitoring/activity',
  'POST /groups/:groupId/penalties/check',
];

// Same order as services/api/src/app.js: when a parameter route in one router could also match a fixed path in
// another, the earlier router wins — exactly as in Express.
const routers = [
  contributionsRoutes, groupsRoutes, cyclesRoutes, lendingRoutes, identityRoutes, addressRoutes,
  notificationsRoutes, notificationPreferencesRoutes, loginActivityRoutes, feedbackRoutes,
  profileUpdateRequestsRoutes, distributionsRoutes, monitoringRoutes, reportsRoutes, ledgerRoutes,
  penaltiesRoutes, chatRoutes, announcementsRoutes, directMessagesRoutes, chatReadsRoutes, ocrRoutes,
  adminSecurityRoutes, recoveryRoutes, adminAccountRoutes, auditLogRoutes, adminReportsRoutes,
  problemReportsRoutes, systemConfigRoutes,
  // Written for the audit screens but never mounted in Express (the app got 404s) — mounted here.
  findingsRoutes, flagsRoutes, loanAuditsRoutes,
];
const allRoutes = new Set(routers.flatMap((r) => r.routes.map((x: { method: string; path: string }) => `${x.method} ${x.path}`)));
const unknownSkips = SKIP.filter((s) => !allRoutes.has(s));
if (unknownSkips.length) throw new Error(`SKIP lists routes that don't exist: ${unknownSkips.join(', ')}`);

for (const router of routers) mountRouter(app, router, errorHandler, SKIP);

app.notFound((c) => c.json({ error: `Cannot ${c.req.method} ${new URL(c.req.url).pathname}` }, 404));

Deno.serve(app.fetch);
