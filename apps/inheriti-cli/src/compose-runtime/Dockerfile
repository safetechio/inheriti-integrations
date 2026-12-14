ARG BASE_IMAGE
FROM ${BASE_IMAGE}
COPY package.json /opt/inheriti/package.json
COPY runner.js /opt/inheriti/dist/runner.js
COPY ssdp-v2.node-worker.js /opt/inheriti/dist/workers/ssdp-v2.node-worker.js
RUN node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' && node /opt/inheriti/dist/runner.js --version
