FROM alpine:3.24
WORKDIR /context
COPY . .
# CI creates fake private markers; none may reach even an intermediate layer.
RUN test -z "$(find . -name 'PRIVATE_CONTEXT_CANARY')" && \
    test -f apps/api/src/server.ts && \
    test -f apps/web/public/media/logo.png && \
    test -f packages/db/migrations/0132_site_and_enquiries.sql
