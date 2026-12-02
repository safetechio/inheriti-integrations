FROM node:22-bookworm-slim
ARG INHERITI_CLI_PACKAGE
RUN test -n "$INHERITI_CLI_PACKAGE" && npm install --engine-strict --global "$INHERITI_CLI_PACKAGE"
WORKDIR /app
COPY run.sh notifier.mjs ./
USER node
ENTRYPOINT ["/bin/sh", "/app/run.sh"]
