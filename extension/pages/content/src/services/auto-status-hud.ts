/**
 * Live floating status HUD for All-Green Full-Auto mode.
 * Uses Shadow DOM + DOM APIs only (zero innerHTML, 100% Trusted Types CSP safe on Gemini).
 */

export type AutoHudTone = 'working' | 'waiting' | 'success' | 'warning' | 'error';

export interface AutoHudState {
  tone: AutoHudTone;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  autoHideMs?: number;
  showElapsed?: boolean;
}

const HUD_STYLES = `
  :host {
    position: fixed;
    top: 14px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 2147483645;
    pointer-events: none;
    font-family: 'Google Sans', Roboto, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  }
  .pill {
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(20, 22, 26, 0.92);
    color: #f1f3f4;
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(10px);
    font-size: 13px;
    line-height: 1.3;
    max-width: min(560px, calc(100vw - 32px));
    transition: opacity 180ms ease, transform 180ms ease;
  }
  .pill.hidden {
    opacity: 0;
    transform: translateY(-6px);
    pointer-events: none;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .dot.working {
    background: #10b981;
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7);
    animation: mcp-pulse 1.3s infinite;
  }
  .dot.waiting {
    background: #f59e0b;
    box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.7);
    animation: mcp-pulse 1.3s infinite;
  }
  .dot.success {
    background: #10b981;
  }
  .dot.warning {
    background: #f97316;
    animation: mcp-pulse 1.1s infinite;
  }
  .dot.error {
    background: #ef4444;
  }
  @keyframes mcp-pulse {
    0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55); }
    70% { box-shadow: 0 0 0 7px rgba(16, 185, 129, 0); }
    100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
  }
  .badge {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.03em;
    color: #10b981;
    background: rgba(16, 185, 129, 0.14);
    border: 1px solid rgba(16, 185, 129, 0.35);
    border-radius: 999px;
    padding: 1px 7px;
    flex-shrink: 0;
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .elapsed {
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    color: #9aa0a6;
    flex-shrink: 0;
  }
  .action-btn {
    border: 1px solid rgba(16, 185, 129, 0.5);
    background: rgba(16, 185, 129, 0.18);
    color: #6ee7b7;
    font-size: 12px;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: 999px;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 120ms ease;
  }
  .action-btn:hover {
    background: rgba(16, 185, 129, 0.32);
  }
  .close-btn {
    border: none;
    background: transparent;
    color: #9aa0a6;
    font-size: 15px;
    line-height: 1;
    padding: 0 2px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .close-btn:hover {
    color: #ffffff;
  }
`;

class AutoStatusHud {
  private host: HTMLElement | null = null;
  private pill: HTMLDivElement | null = null;
  private dot: HTMLSpanElement | null = null;
  private textEl: HTMLSpanElement | null = null;
  private elapsedEl: HTMLSpanElement | null = null;
  private actionBtn: HTMLButtonElement | null = null;
  private currentAction: (() => void) | null = null;
  private phaseStart = 0;
  private lastText = '';
  private elapsedTimer: number | null = null;
  private hideTimer: number | null = null;

  private ensureMounted(): void {
    if (this.host?.isConnected) return;
    if (!document.body) return;

    const existing = document.getElementById('mcp-auto-status-hud');
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = 'mcp-auto-status-hud';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = HUD_STYLES;
    shadow.appendChild(style);

    const pill = document.createElement('div');
    pill.className = 'pill hidden';

    const dot = document.createElement('span');
    dot.className = 'dot working';

    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'MCP Auto';

    const textEl = document.createElement('span');
    textEl.className = 'text';

    const elapsedEl = document.createElement('span');
    elapsedEl.className = 'elapsed';

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'action-btn';
    actionBtn.style.display = 'none';
    actionBtn.addEventListener('click', e => {
      e.stopPropagation();
      this.currentAction?.();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close-btn';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Hide MCP status');
    closeBtn.addEventListener('click', e => {
      e.stopPropagation();
      this.hide();
    });

    pill.append(dot, badge, textEl, elapsedEl, actionBtn, closeBtn);
    shadow.appendChild(pill);
    document.body.appendChild(host);

    this.host = host;
    this.pill = pill;
    this.dot = dot;
    this.textEl = textEl;
    this.elapsedEl = elapsedEl;
    this.actionBtn = actionBtn;
  }

  public show(state: AutoHudState): void {
    this.ensureMounted();
    if (!this.pill || !this.dot || !this.textEl || !this.elapsedEl || !this.actionBtn) return;

    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }

    const textChanged = state.text !== this.lastText;
    this.lastText = state.text;
    if (textChanged || this.phaseStart === 0) {
      this.phaseStart = Date.now();
    }

    this.dot.className = `dot ${state.tone}`;
    this.textEl.textContent = state.text;
    this.pill.classList.remove('hidden');

    if (state.actionLabel && state.onAction) {
      this.currentAction = state.onAction;
      this.actionBtn.textContent = state.actionLabel;
      this.actionBtn.style.display = '';
    } else {
      this.currentAction = null;
      this.actionBtn.style.display = 'none';
    }

    const showElapsed = state.showElapsed !== false && (state.tone === 'working' || state.tone === 'waiting' || state.tone === 'warning');
    if (showElapsed) {
      this.startElapsedTicker();
    } else {
      this.stopElapsedTicker();
      this.elapsedEl.textContent = '';
    }

    if (state.autoHideMs && state.autoHideMs > 0) {
      this.hideTimer = window.setTimeout(() => this.hide(), state.autoHideMs);
    }
  }

  public hide(): void {
    this.stopElapsedTicker();
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.phaseStart = 0;
    this.lastText = '';
    this.currentAction = null;
    if (this.pill) {
      this.pill.classList.add('hidden');
    }
  }

  private startElapsedTicker(): void {
    const update = () => {
      if (!this.elapsedEl || !this.phaseStart) return;
      const secs = (Date.now() - this.phaseStart) / 1000;
      this.elapsedEl.textContent = `${secs.toFixed(1)}s`;
    };
    update();
    if (this.elapsedTimer === null) {
      this.elapsedTimer = window.setInterval(update, 200);
    }
  }

  private stopElapsedTicker(): void {
    if (this.elapsedTimer !== null) {
      clearInterval(this.elapsedTimer);
      this.elapsedTimer = null;
    }
  }
}

export const autoStatusHud = new AutoStatusHud();
