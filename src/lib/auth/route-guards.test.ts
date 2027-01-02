// ============================================================
// P0-SEC-03 — every route handler must declare who may call it.
//
// This is the test that gives `withRoute` its value. The role helpers
// already existed and already called themselves the single source of
// truth; ten routes simply never called them, and a missing check is
// invisible in review because nothing on the page looks wrong.
//
// So the rule is enforced mechanically: enumerate the route handlers,
// and fail if one makes no role decision at all and is not in the
// allowlist below with a reason. Adding a route without a decision
// about access becomes impossible rather than merely discouraged.
//
// The rule is checked per exported verb, not per file: a `DELETE` with
// no guard next to a guarded `GET` fails. Each verb's handler (and the
// helpers in the same file it calls) is read with the TypeScript AST,
// so a mention in a comment or a string does not count.
//
// These forms count as a decision, because the invariant is "someone
// chose who may call this", not "a particular helper was used":
//
//   withRoute({ minRole })  — the wrapper, preferred for new routes
//   requireRole(min)        — the direct call, used by most existing
//                             routes that were already correct
//   requirePermission(...)  — permission-based check
//   requireApiKey(...)      — public API, authenticated by key
//   withCron(name)          — scheduled job, authenticated by the shared secret
//
// Migrating those 43 would be churn with no security gain and real
// regression risk. `getCurrentAccount()` on its own does NOT count: it
// authenticates and resolves the account but decides nothing about
// role, which is exactly the ambiguous middle this test exists to
// eliminate.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const API_ROOT = join(process.cwd(), 'src', 'app', 'api');

/**
 * Routes that legitimately run without a signed-in caller, each with
 * the mechanism that authenticates them instead.
 *
 * Adding an entry here is a deliberate act, and the reason is part of
 * the entry: a bare list of paths would rot into "these were failing
 * when someone added the test".
 */
const UNAUTHENTICATED_BY_DESIGN: Record<string, string> = {
  // Meta calls these; authenticated by webhook signature, not session.
  'whatsapp/webhook/route.ts':
    'Meta webhook — verified by app-secret signature',
  'whatsapp/webhook/[token]/route.ts':
    'Per-account Meta webhook — verified by signature + path token',

  // Invitation acceptance happens before the invitee has an account.
  'invitations/[token]/peek/route.ts':
    'Pre-session: reads an invitation by token',
  'invitations/[token]/redeem/route.ts':
    'Pre-session: redeems an invitation by token',
  'invitations/[token]/claim/route.ts':
    'Pre-session: creates the invited user; authenticated by the invitation token itself (P0-SEC-08)',

  // Scheduled work, authenticated by a shared secret header.
  'automations/cron/route.ts': 'Cron — x-cron-secret header',
  'flows/cron/route.ts': 'Cron — x-cron-secret header',
  'ads/sync/route.ts': 'Cron — x-cron-secret header',
  'ai/summary/cron/route.ts': 'AI summary cron — x-cron-secret header',
  'calls/cron/route.ts': 'Call job cron — x-cron-secret header',

  // Health: a status and nothing else without the cron secret.
  'health/route.ts':
    'Health check — only a status without the x-cron-secret header',
  'health/live/route.ts': 'Health check — says that the process answers',
  'mobile/compat/route.ts':
    'La app pregunta la versión mínima antes de iniciar sesión: una constante, sin datos',
  'health/operations/route.ts':
    'Health check — only a status without the x-cron-secret header',
  'health/client-error/route.ts':
    'Browser error report — rate limited, only written to the log',
  'pwa/icon/[size]/route.tsx':
    'Install image — public branding with a default for anonymous clients',
  'pwa/manifest/route.ts':
    'Install metadata — generic fallback if no account session is available',
};

/**
 * Session reads that decide nothing about role on purpose: any member of
 * the company may read them and RLS scopes the rows (`ai/config` also
 * trims fields by role). Keyed by `path#VERB`. A new verb never belongs
 * here by default: it needs its own guard or its own entry with a reason.
 */
const MEMBER_READS_BY_DESIGN: Record<string, string> = {
  'account/route.ts#GET':
    'Any member reads their own company; RLS scopes the row',
  'account/api-keys/route.ts#GET':
    'Any member lists key metadata of their company; secrets are never returned',
  'ads/accounts/route.ts#GET':
    "Any member lists the company's ad accounts; RLS scopes the rows",
  'ai/config/route.ts#GET':
    'Any member reads the AI configuration; fields are trimmed by role in the handler',
  'ai/knowledge/route.ts#GET':
    "Any member lists the company's knowledge base; RLS scopes the rows",
  'ai/knowledge/[id]/route.ts#GET':
    'Any member reads one knowledge entry; RLS scopes the row',
  'automations/route.ts#GET':
    "Any member lists the company's automations; RLS scopes the rows",
  'automations/[id]/route.ts#GET':
    'Any member reads one automation; RLS scopes the row',
  'flows/route.ts#GET':
    "Any member lists the company's flows; RLS scopes the rows",
  'flows/[id]/route.ts#GET': 'Any member reads one flow; RLS scopes the row',
  'tracked-links/route.ts#GET':
    "Any member lists the company's tracked links; RLS scopes the rows",
};

const DECISION_CALLS = new Set([
  'withRoute',
  'withCron',
  'requireRole',
  'requirePermission',
  'requireApiKey',
]);
const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

/** Verbs a route file exports, and which of them make no access decision. */
export function analyzeVerbs(
  file: string,
  source: string
): { verbs: string[]; undecided: string[] } {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const bodies = new Map<string, ts.Node>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) bodies.set(st.name.text, st);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (d.initializer && ts.isIdentifier(d.name))
          bodies.set(d.name.text, d.initializer);
      }
    }
  }

  const decides = (name: string, seen = new Set<string>()): boolean => {
    const node = bodies.get(name);
    if (!node || seen.has(name)) return false;
    seen.add(name);
    let found = false;
    const visit = (n: ts.Node) => {
      if (found) return;
      if (
        ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        DECISION_CALLS.has(n.expression.text)
      ) {
        found = true;
        return;
      }
      if (
        ts.isIdentifier(n) &&
        n.text !== name &&
        bodies.has(n.text) &&
        decides(n.text, seen)
      ) {
        found = true;
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return found;
  };

  const verbs = VERBS.filter((v) => bodies.has(v));
  return { verbs, undecided: verbs.filter((v) => !decides(v)) };
}

/** Verbos que aceptan sesión móvil; `?` es una declaración que no usa ninguno. */
export function mobileVerbs(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const bodies = new Map<string, ts.Node>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) bodies.set(st.name.text, st);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (d.initializer && ts.isIdentifier(d.name))
          bodies.set(d.name.text, d.initializer);
      }
    }
  }

  const declares = (node: ts.Node) =>
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'withRoute' &&
    !!node.arguments[0] &&
    ts.isObjectLiteralExpression(node.arguments[0]) &&
    node.arguments[0].properties.some(
      (option) =>
        option.name?.getText(sf).replace(/['"]/g, '') === 'mobile' &&
        !(
          ts.isPropertyAssignment(option) &&
          option.initializer.kind === ts.SyntaxKind.FalseKeyword
        )
    );

  // Las declaraciones a las que llega un nodo, siguiendo los del archivo.
  const reached = (node: ts.Node, seen = new Set<ts.Node>()): ts.Node[] => {
    if (seen.has(node)) return [];
    seen.add(node);
    const found: ts.Node[] = declares(node) ? [node] : [];
    const body = ts.isIdentifier(node) ? bodies.get(node.text) : undefined;
    if (body) found.push(...reached(body, seen));
    ts.forEachChild(node, (child) => {
      found.push(...reached(child, seen));
    });
    return found;
  };

  const used = new Set<ts.Node>();
  const verbs = VERBS.filter((verb) => {
    const body = bodies.get(verb);
    const found = body ? reached(body) : [];
    found.forEach((call) => used.add(call));
    return found.length > 0;
  });
  const orphan = reached(sf).some((call) => !used.has(call));
  return orphan ? [...verbs, '?'] : verbs;
}

function listRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listRouteFiles(full));
    else if (entry === 'route.ts' || entry === 'route.tsx') out.push(full);
  }
  return out;
}

/** Path relative to src/app/api, with POSIX separators. */
function apiPath(file: string): string {
  return relative(API_ROOT, file).split(sep).join('/');
}

function allowlistReason(path: string): string | undefined {
  if (UNAUTHENTICATED_BY_DESIGN[path]) return UNAUTHENTICATED_BY_DESIGN[path];
  // Prefix entries cover a whole subtree (the public API).
  for (const [key, reason] of Object.entries(UNAUTHENTICATED_BY_DESIGN)) {
    if (path === key || path.startsWith(`${key}/`)) return reason;
  }
  return undefined;
}

describe('cada route handler declara quién puede llamarlo', () => {
  const routes = listRouteFiles(API_ROOT).map((file) => ({
    file,
    path: apiPath(file),
    source: readFileSync(file, 'utf8'),
  }));

  it('encuentra rutas que auditar', () => {
    // Guards the guard: a broken glob would make every assertion below
    // pass vacuously.
    expect(routes.length).toBeGreaterThan(50);
  });

  it('solo los verbos acordados aceptan sesión móvil', () => {
    const mobile = routes.flatMap((r) =>
      mobileVerbs(r.file, r.source).map((verb) => `${r.path}#${verb}`)
    );
    expect(mobile.sort()).toEqual([
      'account/permissions/route.ts#GET',
      'ai/autoreply/[conversationId]/route.ts#POST',
      'ai/draft/route.ts#POST',
      'ai/status/route.ts#GET',
      'contacts/[id]/notes/route.ts#POST',
      'contacts/[id]/tags/route.ts#DELETE',
      'contacts/[id]/tags/route.ts#POST',
      'conversations/[id]/assignment/route.ts#PATCH',
      'inbox/search/route.ts#POST',
      'media/[bucket]/[...path]/route.ts#GET',
      'media/[bucket]/[...path]/route.ts#HEAD',
      'mentions/members/route.ts#GET',
      'quick-replies/[id]/route.ts#DELETE',
      'quick-replies/[id]/route.ts#PATCH',
      'quick-replies/route.ts#GET',
      'quick-replies/route.ts#POST',
      'scheduled-messages/[id]/route.ts#DELETE',
      'scheduled-messages/[id]/route.ts#PATCH',
      'scheduled-messages/[id]/send-now/route.ts#POST',
      'scheduled-messages/route.ts#POST',
      'whatsapp/media/[mediaId]/route.ts#GET',
      'whatsapp/media/[mediaId]/route.ts#HEAD',
      'whatsapp/react/route.ts#POST',
      'whatsapp/send/route.ts#POST',
    ]);
  });

  it('ve la sesión móvil a través de un ayudante, un alias y una declaración suelta', () => {
    const source = `
      const serve = (answer) => wrap(withRoute({ minRole: "viewer", mobile: true }, answer));
      export const GET = serve(one);
      export const HEAD = GET;
      export const POST = withRoute({ minRole: "agent", mobile: false }, handler);
    `;
    expect(mobileVerbs('route.ts', source)).toEqual(['GET', 'HEAD']);
    expect(
      mobileVerbs(
        'route.ts',
        `const extra = withRoute({ minRole: "viewer", mobile }, handler);
         export default extra;`
      )
    ).toEqual(['?']);
  });

  it('cada verbo con sesión declara una decisión de rol', () => {
    const offenders = routes
      .filter((r) => !allowlistReason(r.path))
      .flatMap((r) =>
        analyzeVerbs(r.file, r.source)
          .undecided.filter(
            (verb) => !MEMBER_READS_BY_DESIGN[`${r.path}#${verb}`]
          )
          .map((verb) => `${verb} ${r.path}`)
      );

    expect(
      offenders,
      `Estos verbos no declaran rol.\n\n` +
        `Envuélvelos con withRoute({ minRole: … }) de @/lib/auth/guard, llama a\n` +
        `requireRole()/requirePermission(), o —si de verdad deben funcionar sin\n` +
        `sesión— añade la ruta a UNAUTHENTICATED_BY_DESIGN en este archivo, con el\n` +
        `mecanismo que la autentica en su lugar. Una lectura abierta a todo miembro\n` +
        `va en MEMBER_READS_BY_DESIGN, con su razón.\n\n` +
        `Ojo: getCurrentAccount() NO basta. Autentica y acota por cuenta, pero\n` +
        `no decide quién puede llamar.\n\n` +
        offenders.map((p) => `  - ${p}`).join('\n') +
        '\n'
    ).toEqual([]);
  });

  it('detecta un verbo sin guardia aunque otro verbo del archivo la tenga', () => {
    const source = `
      import { requireRole } from "@/lib/auth/roles";
      export async function GET() { await requireRole("viewer"); return Response.json({}); }
      export async function DELETE() { return Response.json({}); }
    `;
    expect(analyzeVerbs('route.ts', source)).toEqual({
      verbs: ['GET', 'DELETE'],
      undecided: ['DELETE'],
    });
  });

  it('no cuenta una guardia que solo aparece en un comentario o en un texto', () => {
    const source = `
      // requireRole("admin") se llama en otro sitio
      export async function POST() { const note = "withRoute("; return Response.json({ note }); }
    `;
    expect(analyzeVerbs('route.ts', source).undecided).toEqual(['POST']);
  });

  it('sigue una guardia hecha en un ayudante del mismo archivo y en withRoute', () => {
    const source = `
      async function authorize() { await requirePermission("x"); }
      export async function PUT() { await authorize(); return Response.json({}); }
      export const PATCH = withRoute({ minRole: "admin" }, async () => Response.json({}));
    `;
    expect(analyzeVerbs('route.ts', source).undecided).toEqual([]);
  });

  it('las lecturas abiertas a todo miembro siguen existiendo', () => {
    const known = new Set(
      routes.flatMap((r) =>
        analyzeVerbs(r.file, r.source).verbs.map((v) => `${r.path}#${v}`)
      )
    );
    const gone = Object.keys(MEMBER_READS_BY_DESIGN).filter(
      (key) => !known.has(key)
    );
    expect(
      gone,
      'Entradas de MEMBER_READS_BY_DESIGN sin verbo:\n' + gone.join('\n')
    ).toEqual([]);
    for (const [key, reason] of Object.entries(MEMBER_READS_BY_DESIGN)) {
      expect(
        reason.length,
        `La excepción "${key}" necesita una razón`
      ).toBeGreaterThan(15);
    }
  });

  it('la allowlist no acumula entradas muertas', () => {
    const paths = new Set(routes.map((r) => r.path));
    const stale = Object.keys(UNAUTHENTICATED_BY_DESIGN).filter(
      (key) =>
        !paths.has(key) && ![...paths].some((p) => p.startsWith(`${key}/`))
    );

    expect(
      stale,
      'Entradas de la allowlist que ya no corresponden a ninguna ruta:\n' +
        stale.map((p) => `  - ${p}`).join('\n')
    ).toEqual([]);
  });

  it('toda excepción lleva escrito por qué', () => {
    for (const [path, reason] of Object.entries(UNAUTHENTICATED_BY_DESIGN)) {
      expect(
        reason.length,
        `La excepción "${path}" necesita una razón`
      ).toBeGreaterThan(15);
    }
  });
});
