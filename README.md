# StudentConnect Backend

Multi-tenant SaaS backend for coaching institute management, academic operations, student engagement and institute websites.

## Tech Stack

- Node.js 22+
- TypeScript
- Express
- PostgreSQL (Supabase)
- Zod
- Pino
- Vitest

## Getting Started

```bash
npm install
npm run dev
```

Configure environment variables using the repository's environment example before starting the application.

## Project Structure

```text
src/                  # Backend application
supabase/migrations/  # Database migrations
tests/                # Automated tests
docs/                 # Project documentation
AGENTS.md             # AI agent entry point
```

## Documentation

- [Project Overview](./docs/PROJECT.md)
- [Backend Architecture](./docs/ARCHITECTURE.md)
- [Business Domains](./docs/domains/)
- [Database Architecture](./docs/database/README.md)
- [Architecture Decisions](./docs/DECISIONS.md)
- [Development Workflow](./docs/WORKFLOW.md)
- [Current State](./docs/STATE.md)

AI coding agents must follow [AGENTS.md](./AGENTS.md).

## Project Status

Architecture and database planning completed. Technical foundation implementation pending.

## License

Private and proprietary. All rights reserved.
