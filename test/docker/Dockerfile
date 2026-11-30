# Test image for one entry of the test matrix (see test/matrix.json and test/docker/run-matrix.ts).
#
# BASE_IMAGE is the runtime under test (node:NN, oven/bun:X.Y, denoland/deno:X.Y.Z, or the Playwright image).
# Every image also gets the latest Bun at /opt/bun-latest/bun: the test runner, the mock server and dependency
# installs use Bun, and older Bun versions can't read the current bun.lock format.

ARG BASE_IMAGE=node:24-bookworm
ARG NODE_IMAGE=node:24-bookworm

FROM oven/bun:latest AS bun-latest
FROM ${NODE_IMAGE} AS node-source

FROM ${BASE_IMAGE}

# Set to "1" to replace the base image's Node.js with the one from NODE_IMAGE (Angular jobs on the Playwright image).
ARG REPLACE_NODE=""
# Branded browser channels to install (e.g. "chrome msedge"); needs the Playwright image.
ARG BROWSER_CHANNELS=""
ARG PLAYWRIGHT_VERSION=""

COPY --from=bun-latest /usr/local/bin/bun /opt/bun-latest/bun
COPY --from=node-source /usr/local/bin/node /opt/node/bin/node

RUN set -eu; \
    if [ ! -x /usr/local/bin/bun ]; then ln -s /opt/bun-latest/bun /usr/local/bin/bun; fi; \
    if [ ! -e /usr/local/bin/bunx ]; then ln -s /usr/local/bin/bun /usr/local/bin/bunx; fi; \
    if [ -n "$REPLACE_NODE" ]; then ln -sf /opt/node/bin/node /usr/local/bin/node; fi; \
    if [ -n "$BROWSER_CHANNELS" ]; then \
      /opt/bun-latest/bun x "playwright@${PLAYWRIGHT_VERSION}" install --with-deps $BROWSER_CHANNELS; \
    fi; \
    command -v tar >/dev/null

WORKDIR /work
