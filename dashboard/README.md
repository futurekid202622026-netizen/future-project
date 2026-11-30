# Historical staff dashboard

This Vite dashboard belongs to the separate historical MongoDB installation.
Current staff use `apps/web` at `/app`; current parents use `/portal`. ADR-020
starts the new platform fresh and does not migrate or read the old database.
`pnpm dev`, `pnpm build` and Docker deployment target the current platform.
Run `pnpm dev:legacy` deliberately only for separate old-system maintenance.
