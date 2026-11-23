# Project Understanding — StudentConnect

**Status:** CONFIGURED (Project Understanding stage complete; awaiting Foundation Setup approval).

## Product
- **Name:** StudentConnect
- **What it does:** Multi-tenant SaaS ERP platform designed for coaching institutes, junior colleges, and educational institutions (initially Maharashtra, India, scaling nationwide). It centralizes institute operations: student admissions, fees, attendance, examinations, academic performance, staff management, and communication across four interconnected applications (CRM, Student Portal, Website Engine, and Centralized Backend API).
- **Primary users:**
  - Institute Administrators / Owners / Management
  - Receptionists, Staff, Teachers, and Employees
  - Students
  - Public visitors (browsing institute-branded websites)
  - Platform Super Administrators (managing institute onboarding & tenant lifecycles)
- **Outcomes / success criteria:**
  - Absolute, verifiably enforced tenant isolation: institutes cannot access or view another institute's data under any condition.
  - Reliable day-to-day operations: admissions, fee structures & collections, QR-based attendance tracking, and exam evaluations.
  - Unified modular backend API serving CRM, Student Portal, and Website Engine.
  - Multi-branch support per institute with branch-level filtering and access boundaries.

## Scope
- **Initial features (Milestone 1 — Foundation):**
  - Backend architecture alignment & repository setup
  - Database connectivity & migration pipeline (Supabase PostgreSQL)
  - Multi-tenant data model & strict Supabase RLS policies
  - Authentication & Supabase Auth integration (JWT verification, claims/memberships)
  - User and role management (RBAC: Institute Admin, Staff, Teacher, Student)
  - Institute onboarding & tenant initialization workflow
- **Subsequent business modules:**
  - **Institute Management:** Institute profiles, settings, branch management, academic year configuration.
  - **User & Access Management:** Staff directory, employee profiles, granular permissions.
  - **Student Management:** Student registration/admissions, profiles, classes, batches, student records, ID card generation.
  - **Fees Management:** Fee structures, installment plans, fee collections, pending fees, payment histories, reminders, receipts, reports.
  - **Attendance Management:** Dynamic QR code generation, QR-based student check-in, attendance logs, absence alerts, reports.
  - **Academic Management:** Question bank, online exam creation, exam scheduling, scoring, results, monthly progress reports.
  - **Student Portal API:** Student authentication, student dashboard, attendance logs, fee balances & payments, exam schedules, results.
  - **Website Engine API:** Dynamic institute website data, customizable branding, public pages, SEO metadata, subdomain resolution, custom domain mappings.
- **Explicit non-goals (Milestone 1):**
  - Frontend development (Next.js CRM / Student Portal / Website Engine) is deferred until backend contracts, schemas, and endpoints are verified.
  - External messaging queues (Redis/BullMQ) deferred until asynchronous background processing (e.g. bulk notifications or large batch report exports) is required.
  - Live payment gateway integrations (Razorpay/Cashfree) deferred until fee structures and transaction schemas are stabilized.
- **Integrations:**
  - **Database & Auth:** Supabase (PostgreSQL, Supabase Auth).
  - **Object Storage:** Cloudflare R2 (for student photos, institute logos, documents, ID cards).
  - **Hosting/Infra:** Railway (Backend API runtime), Cloudflare (DNS, CDN, custom domain routing).
  - **Communication (Future):** SMS / WhatsApp / Email gateway for fee reminders and announcements.
  - **Payment Gateway (Future):** Indian payment gateways (e.g. Razorpay, Cashfree).

## Data and trust model
- **User authentication:** Supabase Auth with JWT bearer tokens.
- **Tenant model:** Multi-tenant shared database with row-level security (RLS) scoped by `institute_id`. Every tenant-owned table must include `institute_id` with foreign key referencing `institutes` and non-bypassable RLS policies.
- **Branch hierarchy:** Multiple branches belong to an `institute_id`. Branch-scoped resources carry both `institute_id` and optional `branch_id`.
- **Roles / permissions:** Role-based access control (RBAC). Roles include Platform Super Admin, Institute Admin, Branch Admin, Teacher, Receptionist/Staff, and Student.
- **Sensitive data and retention:** Student personal identifiable information (PII), parent contact details, financial/fee transaction records, academic performance, staff salary/contact info. All tenant tables require strict RLS and parameterized queries.

## Delivery constraints
- **Hosting & Environments:** Node.js backend hosted on Railway.
- **Infrastructure:** Cloudflare for edge routing, CDN, subdomains/custom domain resolution, and Cloudflare R2 storage.
- **Geographic / Compliance:** Initial target Maharashtra, India. INR currency formatting, Indian academic year cycles, IST timezone handling, and Indian mobile number formats.
- **Traffic / Latency:** Fast response times for batch QR attendance check-ins during morning peak hours.

## Framework & Architecture Reconciliation
- **Existing codebase:** Express 5 + TypeScript modular monolith (`agentic-express-supabase-starter`) with Zod schemas, Pino logging, and Supabase client integration.
- **Project overview note:** Mentions "NestJS". Reconciling whether to build as an Express 5 modular monolith following the starter's contracts or migrate to NestJS is flagged for explicit user confirmation in `DECISIONS.md`.
