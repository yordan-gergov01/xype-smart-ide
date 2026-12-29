# The closed box in which the factory runs this project's commands (ADR-0058). Built from
# this text alone: no file of the project is there, so nothing can be copied from it.
FROM node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f
# The server's Python, with its own `python` command.
COPY --from=python:3.12-bookworm@sha256:1881c05f01b230414fa4b1fc23f0ac4890a34d1ebdfddbf8e06324dc0bf02ff3 /usr/local/ /usr/local/
RUN ldconfig \
  && apt-get update \
  && apt-get install -y --no-install-recommends chromium \
  && rm -rf /var/lib/apt/lists/*
