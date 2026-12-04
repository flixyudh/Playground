#!/usr/bin/env node
// FLOTA demo seed — drives the public HTTP API only (no DB access, no deps).
// Creates a demo user, org, app, channel, and one published release, so a
// fresh stack has something to look at. Idempotent: a second run detects the
// existing demo org and reports "already seeded" without duplicating.
//
// Usage: node scripts/seed.mjs [--server http://localhost:8080]
// Env:   FLOTA_SEED_SERVER (same as --server), FLOTA_SEED_EMAIL / FLOTA_SEED_PASSWORD.

const SERVER = (process.argv.includes('--server')
  ? process.argv[process.argv.indexOf('--server') + 1]
  : process.env.FLOTA_SEED_SERVER) || 'http://localhost:8080';

const EMAIL = process.env.FLOTA_SEED_EMAIL || 'demo@flota.local';
const PASSWORD = process.env.FLOTA_SEED_PASSWORD || 'flota-demo-2026';
const ORG_SLUG = 'demo-org';
const APP_SLUG = 'demo-app';

const API = `${SERVER}/api/v1`;

function fail(msg) {
  console.error(`seed: ${msg}`);
  process.exit(1);
}

async function api(method, path, { body, headers = {}, cookie } = {}) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    fail(`cannot reach ${SERVER} — is the stack up? (${err.message})`);
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') };
}

// Session cookies arrive as one Set-Cookie header pair (access + refresh);
// forward them verbatim on the next request.
function cookiePair(setCookie) {
  return (setCookie || '')
    .split(/,(?=[^;]+?=)/)
    .map((c) => c.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

async function main() {
  console.log(`seed: targeting ${SERVER}`);

  // 1. Register (or reuse) the demo user. Registration is self-service and
  //    email verification is not a login gate locally.
  const reg = await api('POST', '/auth/register', { body: { email: EMAIL, password: PASSWORD, name: 'Demo User' } });
  if (reg.status === 201) {
    console.log('seed: registered demo user');
  } else if (reg.status === 409 || /already/i.test(reg.text)) {
    console.log('seed: demo user already exists');
  } else {
    fail(`register failed (${reg.status}): ${reg.text}`);
  }

  // 2. Log in — the session cookie authorizes everything below.
  const login = await api('POST', '/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  if (login.status !== 200) {
    fail(
      `login failed (${login.status}): ${login.text}` +
        `\n  The demo credentials (${EMAIL} / ${PASSWORD}) appear to be in use with a different password.` +
        `\n  The stack runs the log mailer — no SMTP provider — so a password-reset link lands in the` +
        `\n  server's stdout (docker compose logs flota), not in any inbox.`,
    );
  }
  const cookie = cookiePair(login.setCookie);
  if (!cookie) fail('login returned no session cookie');
  console.log('seed: logged in');

  // 3. Idempotency gate: if the demo org exists for this user, we are done.
  const orgs = await api('GET', '/orgs', { cookie });
  if (orgs.status !== 200) fail(`list orgs failed (${orgs.status}): ${orgs.text}`);
  const existing = (orgs.json || []).find((o) => o.slug === ORG_SLUG);
  if (existing) {
    console.log('seed: already seeded (demo org exists) — nothing to do');
    return;
  }

  // 4. Org (creator becomes owner), app, and an extra release channel.
  const org = await api('POST', '/orgs', { cookie, body: { name: 'Demo Org', slug: ORG_SLUG } });
  if (org.status !== 201) fail(`create org failed (${org.status}): ${org.text}`);
  console.log(`seed: created org ${ORG_SLUG}`);

  const app = await api('POST', `/orgs/${ORG_SLUG}/apps`, {
    cookie,
    body: { name: 'Demo App', slug: APP_SLUG, kind: 'host', bundle_id: 'com.flota.demo' },
  });
  if (app.status !== 201) fail(`create app failed (${app.status}): ${app.text}`);
  console.log(`seed: created app ${APP_SLUG} (staging/beta/production channels created automatically)`);

  const channel = await api('POST', `/orgs/${ORG_SLUG}/apps/${APP_SLUG}/channels`, {
    cookie,
    body: { name: 'canary' },
  });
  if (channel.status !== 201) fail(`create channel failed (${channel.status}): ${channel.text}`);
  console.log('seed: created channel canary');

  // 5. Release draft → PUT the bundle bytes to the presigned URL →
  //    complete-upload → publish. This exercises the real upload path.
  const manifest = JSON.stringify({
    name: 'demo-app',
    version: '1.0.0',
    remotes: { DemoMini: 'https://example.com/demo-mini.container.bundle' },
  });
  const release = await api('POST', `/orgs/${ORG_SLUG}/apps/${APP_SLUG}/releases`, {
    cookie,
    body: {
      version: '1.0.0',
      platform: 'ios',
      runtime: 'jsc',
      channel: 'staging',
      artifacts: [
        { filename: 'mf-manifest.json', kind: 'manifest', content_type: 'application/json', sha256: await sha256(manifest), size_bytes: manifest.length },
        { filename: 'demo.container.bundle', kind: 'container', content_type: 'application/octet-stream', sha256: await sha256(manifest), size_bytes: manifest.length },
      ],
    },
  });
  if (release.status !== 201) fail(`create release failed (${release.status}): ${release.text}`);

  for (const art of release.json.artifacts) {
    // Presigned PUTs are minted with application/octet-stream; the content
    // type must match the signature exactly.
    const put = await fetch(art.upload_url, {
      method: 'PUT',
      body: manifest,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    if (put.status !== 200) fail(`artifact upload failed (${put.status}) for ${art.s3_key}`);
  }
  console.log('seed: uploaded release artifacts to storage');

  const complete = await api('POST', `/releases/${release.json.id}/complete-upload`, { cookie });
  if (complete.status !== 200) fail(`complete-upload failed (${complete.status}): ${complete.text}`);

  const publish = await api('POST', `/releases/${release.json.id}/publish`, { cookie });
  if (publish.status !== 200) fail(`publish failed (${publish.status}): ${publish.text}`);
  console.log('seed: published demo release 1.0.0 to staging');

  console.log(`\nDone. Open ${SERVER} and log in with ${EMAIL} / ${PASSWORD}`);
}

// Web Crypto is global in Node >= 18; no dependency needed.
async function sha256(data) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

main().catch((err) => fail(err.stack || String(err)));
