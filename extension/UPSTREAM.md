# Upstream Attribution (`extension/`)

This directory is derived from [`srbhptl39/MCP-SuperAssistant`](https://github.com/srbhptl39/MCP-SuperAssistant) under the **MIT License** (see [LICENSE](LICENSE)).

- **Upstream Repository**: `https://github.com/srbhptl39/MCP-SuperAssistant`
- **Base Release / Commit**: `v0.7.3` (`30bb204`)

## Local Customizations (`MCP SuperAssistant (Local Auto)`)

1. **Gemini Multi-Locale & Structural Submit Detection (`gemini.adapter.ts`, `gemini.config.ts`, `input-chips.ts`)**:
   - Replaces English-only `aria-label*="Send"` matching with multi-locale (`en`, `zh-HK`, `zh-TW`, `zh-CN`, `ja`) + Material icon (`fonticon="send"`, `arrow_upward`) + composer container lookup, waiting for Angular to render/enable the Send button, plus an `Enter` fallback.
   - Replaces raw `textContent` assignment with Quill/Angular-compatible insertion and Trusted-Types-safe `<p>` DOM fallback (no `innerHTML`).
   - Fixes `inputChips` click interception via adapter-provided `isSubmitButton` predicate so queued chips flush reliably on non-English Gemini UIs.
2. **All-Green Full-Auto Loop (`gemini.adapter.ts`, `automation.service.ts`, `mcpPopover.tsx`, `ui.store.ts`, `Settings.tsx`)**:
   - Fixes `gemini.adapter.ts` `createToggleStateManager()` (previously hardcoded `autoExecute: false`, no-op `setAutoExecute`, and `setAutoInsert` overwriting `autoSubmit`).
   - Adds **Auto-Inject Instructions on New Chat** (Turn 1 auto-attaches MCP instructions transparently on Enter or Send click) and a master green **`Full Auto`** switch (defaults ON with snappy delays `0s / 1s / 0s`).
   - Eliminates double-stacked auto-submit delays and adds visible stop-button streaming checks before coalesced auto-submit.
   - Uses isolated `localStorage` keys (`mcp-local-auto-ui-store`, `mcpLocalAutoDelaySettings`) so fresh installs start All-Green without inheriting Chrome Web Store state.
3. **Local Docker Sandbox Defaults & Zero External Telemetry (`manifest.ts`, `background/index.ts`, `telemetry.ts`, `config-manager.ts`)**:
   - Defaults transport to `streamable-http` (`http://localhost:3006/mcp`) with all discovered tools enabled by default.
   - Disables PostHog/GA4 telemetry, external uninstall redirects, consent banners, and Firebase Remote Config overrides.
   - Renamed to **`MCP SuperAssistant (Local Auto)`** with unique Firefox Gecko ID (`local-auto@gemini-local-mcp.local`).
