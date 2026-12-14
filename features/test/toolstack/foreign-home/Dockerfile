FROM ai-dev-workflow-base:test
# A foreign base: a private home, a private ~/.config, and harness and CLI config shipped in the image.
RUN chmod 0700 /home/dev \
    && mkdir -p /home/dev/.config/gh /home/dev/.claude \
    && chmod 0700 /home/dev/.config \
    && echo '{"fromImage":true}' > /home/dev/.claude/settings.json \
    && echo '{"fromImage":true}' > /home/dev/.claude.json \
    && echo 'github.com: {}' > /home/dev/.config/gh/hosts.yml \
    && chown -R dev:dev /home/dev
