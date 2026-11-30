# Project Understanding — StudentConnect

**Status:** FOUNDATION RESET — Clean Backend Foundation Established (Previous business requirements, data models, and feature roadmap marked as superseded / pending reconciliation; updated approved specifications will be provided separately).

## Product
- **Name:** StudentConnect
- **What it does:** Multi-tenant SaaS ERP platform designed for coaching institutes, junior colleges, and educational institutions (initially Maharashtra, India, scaling nationwide). It centralizes institute operations across interconnected applications (CRM, Student Portal, Website Engine, and Centralized Backend API).
- **Primary users:**
  - Institute Administrators / Owners / Management
  - Receptionists, Staff, Teachers, and Employees
  - Students
  - Public visitors (browsing institute-branded websites)
  - Platform Super Administrators (managing institute onboarding & tenant lifecycles)
- **Outcomes / success criteria:**
  - Absolute, verifiably enforced tenant isolation.
  - Reliable day-to-day operations.
  - Unified modular backend API.
  - Multi-branch support per institute.

## Scope & Status Notice
> [!NOTE]
> The previous business implementation and initial feature roadmap below were developed prior to the completion of separate, comprehensive product and logical database architecture planning. They are retained here as historical context but are **superseded / pending reconciliation** with updated approved specifications. Do not resume this feature roadmap until the new specifications are provided.

### Previous Initial Scope (Superseded / Pending Reconciliation)
- **Initial features (Milestone 1 — Foundation):**
  - Backend architecture alignment & repository setup (Preserved clean Express 5 foundation)
  - Multi-tenant data model & strict Supabase RLS policies (Pending reconciliation)
  - Authentication & identity integration (Pending reconciliation)
  - User and role management (Pending reconciliation)
  - Institute onboarding & tenant initialization workflow (Pending reconciliation)
- **Subsequent business modules (Pending updated specifications):**
  - Institute Management
  - User & Access Management
  - Student Management
  - Fees Management
  - Attendance Management
  - Academic Management
  - Student Portal API
  - Website Engine API

## Framework & Architecture Reconciliation
- **Existing codebase:** Express 5 + TypeScript modular monolith (`agentic-express-supabase-starter`) with Zod schemas, Pino logging, and Supabase client integration.
- **Approved Decision (D-001):** Express 5 modular monolith conforming to `AGENTS.md` and `docs/ARCHITECTURE.md`.
