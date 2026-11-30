# Historical MongoDB backend

This application is retained for separate maintenance of the old installation.
The production platform runs `apps/api`, `apps/web` and `apps/worker`; see the
root README and ADR-020. Its database, authentication and upload boundaries are
different. Do not deploy this backend as part of the current platform or assume
it inherits the current permission, session or private-file guarantees.

Run `pnpm dev:legacy` deliberately from the repository root only when maintaining
the old installation. Its environment and security must be reviewed separately.
