FROM ai-dev-workflow-base:test
# A volume mounted over this directory starts with its owner: a foreign uid, as after a host uid change.
RUN mkdir -p /workspace/node_modules/pkg && chown -R 12345:12345 /workspace/node_modules
