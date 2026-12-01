// Test cases for the rules in couples-budget.yml. Not compiled, linted or shipped.
// Run: semgrep --test .semgrep/ (scripts/security-scan.sh uses the pinned image).
// A "ruleid" annotation marks a line the rule must flag, an "ok" annotation one it must not.

/* ---------- cb-raw-sql-unsafe ---------- */

async function rawSql(prisma, x) {
  // ruleid: cb-raw-sql-unsafe
  await prisma.$queryRawUnsafe(`SELECT * FROM "Expense" WHERE id = '${x}'`);
  // ruleid: cb-raw-sql-unsafe
  await prisma.$executeRawUnsafe('DELETE FROM "Expense" WHERE id = ' + x);
  // ruleid: cb-raw-sql-unsafe
  await prisma.$queryRawUnsafe(query);
  // ok: cb-raw-sql-unsafe
  await prisma.$queryRaw`SELECT * FROM "Expense" WHERE id = ${x}`;
  // ok: cb-raw-sql-unsafe
  await prisma.$queryRawUnsafe('SELECT * FROM "Expense" WHERE id = $1', x);
  // ok: cb-raw-sql-unsafe
  await prisma.$executeRawUnsafe(`SET LOCAL app.family_id = $1`, x);
}

/* ---------- cb-open-redirect ---------- */

async function pageWithSearchParams({ searchParams }) {
  // ruleid: cb-open-redirect
  redirect(searchParams.next);
}

async function pageWithAwaitedSearchParams({ searchParams }) {
  const { next } = await searchParams;
  // ruleid: cb-open-redirect
  redirect(next);
}

async function action(formData) {
  // ruleid: cb-open-redirect
  redirect(formData.get("next"));
}

async function actionThroughVariable(form) {
  const target = form.get("next");
  // ruleid: cb-open-redirect
  permanentRedirect(target);
}

function proxy(req) {
  // ruleid: cb-open-redirect
  return NextResponse.redirect(new URL(req.headers.get("x"), req.url));
}

async function signOutAction(form) {
  // ruleid: cb-open-redirect
  await signOut({ redirectTo: form.get("redirectTo") });
}

async function safeAction(formData) {
  // ok: cb-open-redirect
  redirect(safeCallbackUrl(formData.get("next")));
}

async function safePage({ searchParams }) {
  const { next: rawNext } = await searchParams;
  const next = safeCallbackUrl(rawNext);
  // ok: cb-open-redirect
  redirect(next);
}

async function safeHeader(req) {
  // ok: cb-open-redirect
  redirect(returnPathFrom(req.headers.get("x-cb-request-path")) ?? "/dashboard");
}

async function encodedIntoQuery({ searchParams }) {
  const { next } = await searchParams;
  // ok: cb-open-redirect
  redirect(`/unlock?next=${encodeURIComponent(next)}`);
}

function constantRedirect(request) {
  // ok: cb-open-redirect
  return NextResponse.redirect(new URL("/unlock", request.url));
}

/* ---------- cb-log-secret ---------- */

function logging(prfOutput, passphrase, familyKey, token, session, count) {
  // ruleid: cb-log-secret
  console.log(prfOutput);
  // ruleid: cb-log-secret
  console.error(passphrase);
  // ruleid: cb-log-secret
  console.info({ familyKey });
  // ruleid: cb-log-secret
  console.log(token);
  // ruleid: cb-log-secret
  console.warn("session", session.sessionToken);
  // ruleid: cb-log-secret
  console.debug({ secret: session.secret });
  // ruleid: cb-log-secret
  console.log(`token is ${token}`);
  // ruleid: cb-log-secret
  console.log("token " + token);
  // ruleid: cb-log-secret
  console.error(JSON.stringify(session.sessionToken));
  const copied = passphrase;
  // ruleid: cb-log-secret
  console.log("copied", copied);
  // ok: cb-log-secret
  console.log(count);
  // ok: cb-log-secret
  console.log(`count is ${count}`);
  // ok: cb-log-secret
  console.info("Signed in", session.userId);
  // ok: cb-log-secret
  console.debug("token length", token.length, "has passphrase", Boolean(passphrase));
  // ok: cb-log-secret
  console.warn("Passkey wrap could not be opened; asking for the passphrase instead");
}

/* ---------- cb-math-random-server (only under src/server/) ---------- */

function randomId() {
  // ruleid: cb-math-random-server
  return Math.random().toString(36).slice(2);
}

function cryptoId() {
  // ok: cb-math-random-server
  return crypto.randomUUID();
}

/* ---------- cb-float-money (only under src/domain/) ---------- */

function parseAmount(amount, row, x) {
  // ruleid: cb-float-money
  const a = parseFloat(amount);
  // ruleid: cb-float-money
  const b = Number(row.amount);
  // ruleid: cb-float-money
  const c = Number.parseFloat(row.amount);
  // ok: cb-float-money
  const d = Number.isInteger(x);
  // ok: cb-float-money
  const e = Number(a === b) - Number(c !== d);
  return [a, b, c, d, e];
}
