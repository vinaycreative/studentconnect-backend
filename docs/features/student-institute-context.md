# Student Institute Membership & Context

## Endpoints

All endpoints require a student bearer token issued by SP-BE-01. Student tokens use the student issuer and are rejected by institute/platform middleware.

### `GET /v1/student/institutes`

Returns memberships derived from `students.auth_id = student_auth.id`, one row per institute-specific student profile. Multiple course enrollments do not add membership rows.

```json
{
  "data": {
    "institutes": [
      {
        "institute_id": "uuid",
        "institute_name": "Example Institute",
        "logo_url": "https://cdn.example/logo.png",
        "student_id": "uuid",
        "student_code": "STU-001",
        "membership_status": "active",
        "portal_access_eligible": true
      }
    ]
  }
}
```

`portal_access_eligible` is true only for an active student profile, active institute, effective subscription, and enabled `student_portal.enabled` entitlement. Restricted and archived profiles remain listed with eligibility false so the portal can explain and switch away from unavailable memberships.

### `GET /v1/student/institutes/:instituteId/context`

Returns the selected institute context only when the authenticated global identity has an active profile there and the institute is active, subscribed, and entitled to Student Portal access. The server resolves the profile ID from the token identity and institute ID; it does not accept client-provided student or branch IDs.

```json
{
  "data": {
    "institute": {
      "id": "uuid",
      "name": "Example Institute",
      "timezone": "Asia/Kolkata",
      "branding": {
        "logo_url": "https://cdn.example/logo.png",
        "primary_color": "#123456",
        "secondary_color": "#abcdef"
      }
    },
    "student": {
      "id": "uuid",
      "student_code": "STU-001",
      "first_name": "Asha",
      "last_name": null,
      "photo_url": null
    },
    "enrollments": [
      {
        "enrollment_id": "uuid",
        "enrollment_code": "ENR-001",
        "status": "active",
        "course": { "id": "uuid", "code": "PHY", "name": "Physics", "status": "active" },
        "branch": { "id": "uuid", "code": "MAIN", "name": "Main", "status": "active" },
        "batches": [
          { "assignment_id": "uuid", "roll_number": "12", "batch": { "id": "uuid", "code": "P1", "name": "Physics A", "status": "active" } }
        ]
      }
    ],
    "entitlements": [
      { "feature_key": "student_portal.enabled", "is_enabled": true, "limit_value": null, "unlimited": true }
    ]
  }
}
```

Only active and on-hold enrollments are returned. Batch assignments are effective for the institute’s current local date. Branding is allow-listed to logo and brand color fields; private institute settings are excluded. Feature entitlements are allow-listed to Student Portal relevant keys.

## Errors

- `401 UNAUTHENTICATED`: missing, expired, revoked, or non-student token.
- `400 VALIDATION_ERROR`: malformed institute UUID.
- `404 STUDENT_MEMBERSHIP_NOT_FOUND`: no student profile for this identity and institute.
- `403 STUDENT_MEMBERSHIP_RESTRICTED`: profile is inactive or archived.
- `403 INSTITUTE_UNAVAILABLE`: institute is not active.
- `403 SUBSCRIPTION_REQUIRED`: no effective subscription.
- `403 STUDENT_PORTAL_DISABLED`: subscription lacks the Student Portal entitlement.
- `503 ENTITLEMENT_LOOKUP_FAILED`: subscription service cannot be reached.

## Context switching

The portal calls `/v1/student/institutes` after student login, presents eligible memberships, then calls `/v1/student/institutes/:instituteId/context` after selection or switch. Each subsequent student-facing institute API must use the reusable `requireStudentInstituteContext` middleware and resolve the student profile server-side. A profile restriction affects that institute only; another active membership remains usable.
