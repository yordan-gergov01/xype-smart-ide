# The edge proxy with the dashboard's build inside (ADR-0034, ADR-0051).
# Build from the repository root:
#   docker build -f deploy/docker/edge/Dockerfile .
#
# Stages:
#   dashboard  builds clients/webview-ui from the locked dependencies; never shipped
#   edge       nginx, non-root, with the built files; compose mounts nginx.conf

# The Node version of .nvmrc.
ARG NODE_IMAGE=node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03

FROM ${NODE_IMAGE} AS dashboard
WORKDIR /repo
# npm checks the lockfile against every workspace, so all their manifests are needed.
COPY package.json package-lock.json tsconfig.base.json ./
COPY clients/webview-ui/package.json ./clients/webview-ui/
COPY clients/xype-ai/package.json ./clients/xype-ai/
COPY clients/xype-home/package.json ./clients/xype-home/
COPY packages/config/package.json ./packages/config/
COPY packages/design-tokens/package.json ./packages/design-tokens/
COPY packages/factory-pack/package.json ./packages/factory-pack/
COPY packages/factory-spine/package.json ./packages/factory-spine/
# No install scripts: the build needs none.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace webview-ui --ignore-scripts --no-audit --no-fund
COPY packages/config ./packages/config
COPY packages/design-tokens ./packages/design-tokens
COPY clients/webview-ui ./clients/webview-ui
RUN npm run build --workspace webview-ui

FROM ${NGINX_IMAGE} AS edge
# Owned by root, so the nginx user cannot change what it serves.
COPY --from=dashboard --chown=0:0 /repo/clients/webview-ui/dist /usr/share/xype/dashboard
USER 101:101
EXPOSE 8443
