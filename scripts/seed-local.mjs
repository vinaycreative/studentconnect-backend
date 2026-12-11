import { randomBytes, randomInt } from "node:crypto"
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs"
import request from "supertest"
import { localEnv } from "./local-env.mjs"

if (process.env.NODE_ENV === "production") throw new Error("Development seed only")
Object.assign(process.env, localEnv(), { NODE_ENV: "test", LOG_LEVEL: "silent" })
const { createApp } = await import("../src/app.ts")
const { adminDb } = await import("../src/config/db.ts")
const { createAuthService } =
  await import("../src/modules/auth/institute/institute-auth.service.ts")
const { createInstitutesRouter } = await import("../src/modules/institutes/institutes.routes.ts")
const notices = []
const app = createApp({
  institutesRouter: createInstitutesRouter({
    auth: createAuthService({ sendActivation: (notice) => notices.push(notice) }),
  }),
})
const path = ".local/frontend-accounts.json"
const accounts = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).accounts : []
mkdirSync(".local", { recursive: true, mode: 0o700 })
const save = () =>
  writeFileSync(path, JSON.stringify({ api: "http://localhost:4000", accounts }, null, 2), {
    mode: 0o600,
  })
const { createPlatformAuthService } =
  await import("../src/modules/auth/platform/platform-auth.service.ts")
const { computeTotpCode } = await import("../src/utils/totp.ts")
const platformNotices = []
const platform = createPlatformAuthService({ sendOnboarding: (n) => platformNotices.push(n) })
const db = adminDb()
const unwrap = ({ data, error }) => {
  if (error) throw new Error(error.message)
  return data
}
const oldPlatform = accounts.find((a) => a.scenario === "platform-operator")
const existingPlatform =
  oldPlatform &&
  unwrap(await db.from("platform_auth").select("id").eq("id", oldPlatform.ownerId).maybeSingle())
if (!existingPlatform) {
  if (oldPlatform) accounts.splice(accounts.indexOf(oldPlatform), 1)
  const role = unwrap(
    await db
      .from("platform_roles")
      .insert({ name: `Local operator ${randomBytes(5).toString("hex")}`, status: "active" })
      .select("id")
      .single(),
  )
  const permissions = unwrap(await db.from("platform_permissions").select("id"))
  unwrap(
    await db
      .from("platform_role_permissions")
      .insert(permissions.map((p) => ({ role_id: role.id, permission_id: p.id }))),
  )
  const email = `operator.${randomBytes(5).toString("hex")}@local.studentconnect.test`
  const password = `Local-${randomBytes(18).toString("hex")}!9`
  const result = await platform.provisionAccount({
    first_name: "Local",
    last_name: "Operator",
    email,
    phone: null,
    role_ids: [role.id],
  })
  const enrollment = await platform.completeOnboarding({
    token: platformNotices.find((n) => n.authId === result.account.id).token,
    password,
  })
  await platform.confirmMfaEnrollment(
    {
      mfa_enroll_token: enrollment.mfa_enroll_token,
      code: computeTotpCode(enrollment.secret, Math.floor(Date.now() / 30000)),
    },
    { ipAddress: null, userAgent: "local-seed" },
  )
  accounts.push({
    scenario: "platform-operator",
    email,
    password,
    ownerId: result.account.id,
    totpSecret: enrollment.secret,
  })
  save()
}
const operator = accounts.find((a) => a.scenario === "platform-operator")
const challenge = await request(app)
  .post("/v1/auth/platform/login")
  .send({ email: operator.email, password: operator.password })
  .expect(200)
await request(app)
  .post("/v1/auth/platform/mfa/verify")
  .send({
    mfa_token: challenge.body.data.mfa_token,
    code: computeTotpCode(operator.totpSecret, Math.floor(Date.now() / 30000)),
  })
  .expect(200)
for (const scenario of ["setup-pending", "unsubscribed", "active-academic"]) {
  const previous = accounts.find((a) => a.scenario === scenario)
  if (previous) {
    const login = await request(app)
      .post("/v1/auth/institute/login")
      .send({ identifier: previous.email, password: previous.password })
    if (login.status === 200) {
      const institute = unwrap(
        await db.from("institutes").select("status").eq("id", previous.instituteId).single(),
      )
      const expected = scenario === "setup-pending" ? "pending" : "active"
      if (institute.status !== expected)
        throw new Error(`Seed scenario ${scenario} was modified; reset locally to restore it`)
      const snapshot = await request(app)
        .get(`/v1/institutes/${previous.instituteId}/entitlements`)
        .set("Authorization", `Bearer ${login.body.data.access_token}`)
        .expect(200)
      const academic = scenario === "active-academic"
      if (
        snapshot.body.data.business_operations_enabled !== academic ||
        snapshot.body.data.subscription_status !== (academic ? "active" : "unsubscribed") ||
        (academic &&
          !snapshot.body.data.entitlements.some(
            (e) => e.feature_key === "academic.enabled" && e.is_enabled,
          ))
      ) {
        throw new Error(
          `Seed scenario ${scenario} has inconsistent entitlements; reset locally to restore it`,
        )
      }
      continue
    }
    accounts.splice(accounts.indexOf(previous), 1)
  }
  const email = `${scenario}.${randomBytes(5).toString("hex")}@local.studentconnect.test`
  const password = `Local-${randomBytes(18).toString("hex")}!9`
  await request(app)
    .post("/v1/institutes/register")
    .send({
      first_name: "Local",
      last_name: "Owner",
      email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Frontend ${scenario}`,
      city: "Pune",
      state: "Maharashtra",
    })
    .expect(201)
  const owner = unwrap(
    await db.from("institute_auth").select("id").eq("email", email).single(),
  )
  const institute = unwrap(
    await db.from("institutes").select("id").eq("email", email).single(),
  )
  const defaultBranch = unwrap(
    await db
      .from("institute_branches")
      .select("id")
      .eq("institute_id", institute.id)
      .eq("is_default", true)
      .single(),
  )
  const instituteId = institute.id
  const ownerId = owner.id
  const activation = await request(app)
    .post("/v1/institutes/activate")
    .send({ token: notices.find((n) => n.authId === ownerId).token, password })
    .expect(200)
  const token = activation.body.data.access_token
  if (scenario !== "setup-pending")
    await request(app)
      .post(`/v1/institutes/${instituteId}/setup`)
      .set("Authorization", `Bearer ${token}`)
      .send({})
      .expect(200)
  if (scenario === "active-academic") {
    const db = adminDb()
    const unwrap = ({ data, error }) => {
      if (error) throw new Error(error.message)
      return data
    }
    const actor = unwrap(await db.from("platform_auth").select("id").limit(1).single())
    // Activation creates the one-time trial. The paid fixture represents a
    // platform-managed transition and must close that disposable trial before
    // the non-overlapping paid subscription is created.
    const trial = unwrap(
      await db
        .from("platform_subscriptions")
        .select("id")
        .eq("owner_auth_id", ownerId)
        .eq("status", "trial")
        .single(),
    )
    unwrap(
      await db
        .from("platform_subscriptions")
        .update({
          status: "superseded",
          cancellation_reason: "LOCAL_FIXTURE_PAID_TRANSITION",
        })
        .eq("id", trial.id),
    )
    const plan = unwrap(
      await db
        .from("platform_plans")
        .insert({
          code: `local-${randomBytes(6).toString("hex")}`,
          name: "Local Frontend",
          status: "active",
        })
        .select("id")
        .single(),
    )
    const version = unwrap(
      await db
        .from("platform_plan_versions")
        .insert({
          plan_id: plan.id,
          version_number: 1,
          billing_interval: "annual",
          price: 100,
          currency: "INR",
          status: "draft",
          effective_from: new Date().toISOString(),
          created_by: actor.id,
        })
        .select("id")
        .single(),
    )
    const features = unwrap(await db.from("platform_features").select("id, feature_type"))
    unwrap(
      await db.from("platform_plan_entitlements").insert(
        features.map((f) => ({
          plan_version_id: version.id,
          feature_id: f.id,
          is_enabled: true,
          limit_value: f.feature_type === "limit" ? 100 : null,
        })),
      ),
    )
    unwrap(
      await db.from("platform_plan_versions").update({ status: "published" }).eq("id", version.id),
    )
    unwrap(
      await db.rpc("service_activate_owner_subscription", {
        p_owner_auth_id: ownerId,
        p_plan_version_id: version.id,
        p_payment_confirmed: true,
        p_payment_reference: "LOCAL-FIXTURE-ONLY",
      }),
    )
  }
  accounts.push({
    scenario,
    email,
    password,
    instituteId,
    ownerId,
    branchId: defaultBranch.id,
  })
  save()
}
save()
console.log(`Local frontend accounts verified. Credentials: ${path} (private, ignored by Git).`)
