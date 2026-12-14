ARG BASE_IMAGE
FROM ${BASE_IMAGE}
COPY package.json /opt/inheriti/package.json
COPY runner.js /opt/inheriti/dist/runner.js
RUN node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' && node /opt/inheriti/dist/runner.js --version
