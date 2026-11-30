FROM mcp/desktop-commander@sha256:5df787069e37bbed40b0dd41d4b3589ddd1c1530589efa0b3e41abc833974068

RUN npm install -g @srbhptl39/mcp-superassistant-proxy@0.1.9

RUN printf '#!/bin/sh\necho "Chromium PDF rendering is disabled in Prototype v0" >&2\nexit 1\n' > /usr/bin/chromium && \
    chmod +x /usr/bin/chromium && \
    mkdir -p /app && \
    printf '#!/bin/sh\nset -e\nif [ -f /app/dc-config.json ]; then\n  mkdir -p /root/.claude-server-commander\n  cp /app/dc-config.json /root/.claude-server-commander/config.json\nfi\nexec mcp-superassistant-proxy "$@"\n' > /app/entrypoint.sh && \
    chmod +x /app/entrypoint.sh

WORKDIR /app

COPY workspace-admin-mcp.mjs /app/workspace-admin-mcp.mjs

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["--config", "/app/config.json", "--outputTransport", "streamableHttp", "--host", "0.0.0.0", "--port", "3006", "--healthEndpoint", "/health", "--cors"]

# Fallback SSE mode if needed:
# CMD ["--config", "/app/config.json", "--outputTransport", "sse", "--host", "0.0.0.0", "--port", "3006", "--baseUrl", "http://localhost:3006", "--healthEndpoint", "/health", "--cors"]
