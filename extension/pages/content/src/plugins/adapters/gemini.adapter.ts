import { BaseAdapterPlugin } from './base.adapter';
import type { AdapterCapability, PluginContext, ChipAnchors } from '../plugin-types';
import { adapterConfigManager, type AdapterConfig } from './defaultConfigs';
import { createLogger } from '@extension/shared/lib/logger';
import { inputChips } from '../../services/input-chips';
import { instructionsState } from '../../components/sidebar/Instructions/InstructionManager';
import { AutomationService } from '../../services/automation.service';
import { useUIStore } from '../../stores/ui.store';

/**
 * Gemini Adapter for Google Gemini (gemini.google.com)
 *
 * This adapter provides specialized functionality for interacting with Google Gemini's
 * chat interface, including text insertion, form submission, and file attachment capabilities.
 *
 * Migrated from the legacy adapter system to the new plugin architecture.
 * Maintains compatibility with existing functionality while integrating with Zustand stores.
 */

const logger = createLogger('GeminiAdapter');

export class GeminiAdapter extends BaseAdapterPlugin {
  readonly name = 'GeminiAdapter';
  readonly version = '2.0.0'; // Incremented for new architecture
  readonly hostnames = ['gemini.google.com'];
  readonly capabilities: AdapterCapability[] = [
    'text-insertion',
    'form-submission',
    'file-attachment',
    'dom-manipulation'
  ];

  // CSS selectors for Gemini's UI elements - loaded from configuration
  private config: AdapterConfig | null = null;

  // Legacy selectors as fallbacks (will be removed once config system is stable)
  private readonly fallbackSelectors = {
    CHAT_INPUT: 'div.ql-editor.textarea.new-input-ui, .ql-editor[contenteditable="true"], rich-textarea .ql-editor, div[contenteditable="true"]',
    SUBMIT_BUTTON: 'button.send-button, button.mat-mdc-icon-button.send-button, button[aria-label*="Send"], button[aria-label*="Submit"], button[aria-label*="傳送"], button[aria-label*="發送"], button[aria-label*="发送"], button[aria-label*="遞交"], button[aria-label*="提交"], button[aria-label*="送信"], button[data-testid="send-button"]',
    FILE_UPLOAD_BUTTON: 'button[aria-label="Add files"], button[aria-label*="attach"]',
    FILE_INPUT: 'input[type="file"]',
    MAIN_PANEL: '.chat-web, .main-content, .conversation-container',
    DROP_ZONE: 'div[xapfileselectordropzone], .text-input-field, .input-area, .ql-editor, .chat-input-container',
    FILE_PREVIEW: '.file-preview, .xap-filed-upload-preview, .attachment-preview',
    BUTTON_INSERTION_CONTAINER: '.leading-actions-wrapper, .input-area .actions, .chat-input-actions',
    FALLBACK_INSERTION: '.input-area, .chat-input-container, .conversation-input'
  };

  // URL patterns for navigation tracking
  private lastUrl: string = '';
  private urlCheckInterval: NodeJS.Timeout | null = null;

  // State management integration
  private mcpPopoverContainer: HTMLElement | null = null;
  private mutationObserver: MutationObserver | null = null;
  private popoverCheckInterval: NodeJS.Timeout | null = null;
  
  // Setup state tracking
  private storeEventListenersSetup: boolean = false;
  private domObserversSetup: boolean = false;
  private uiIntegrationSetup: boolean = false;
  
  // Instance tracking for debugging
  private static instanceCount = 0;
  private instanceId: number;
  
  // Styling state tracking
  private geminiStylesInjected: boolean = false;

  // All-Green auto-inject instructions on Turn 1 of a new Gemini chat
  private autoInjecting: boolean = false;
  private autoInjectListenersSetup: boolean = false;
  private pendingInjectNewChat: boolean = false;
  private injectedConversations: Set<string> = new Set();

  constructor() {
    super();
    GeminiAdapter.instanceCount++;
    this.instanceId = GeminiAdapter.instanceCount;
    logger.debug(`Instance #${this.instanceId} created. Total instances: ${GeminiAdapter.instanceCount}`);
  }

  async initialize(context: PluginContext): Promise<void> {
    // Guard against multiple initialization
    if (this.currentStatus === 'initializing' || this.currentStatus === 'active') {
      this.context?.logger.warn(`Gemini adapter instance #${this.instanceId} already initialized or active, skipping re-initialization`);
      return;
    }

    await super.initialize(context);
    this.context.logger.debug(`Initializing Gemini adapter instance #${this.instanceId}...`);

    // Initialize URL tracking
    this.lastUrl = window.location.href;
    this.setupUrlTracking();

    // Set up event listeners for the new architecture
    this.setupStoreEventListeners();

    // Initialize configuration
    await this.initializeConfig();

    // Listen for remote config updates
    this.setupConfigUpdateListener();
  }

  async activate(): Promise<void> {
    // Guard against multiple activation
    if (this.currentStatus === 'active') {
      this.context?.logger.warn(`Gemini adapter instance #${this.instanceId} already active, skipping re-activation`);
      return;
    }

    await super.activate();
    this.context.logger.debug(`Activating Gemini adapter instance #${this.instanceId}...`);

    // Inject Gemini-specific button styles
    this.injectGeminiButtonStyles();

    // Set up DOM observers and UI integration
    this.setupDOMObservers();
    this.setupUIIntegration();
    this.setupAutoInjectListeners();

    // Emit activation event for store synchronization
    this.context.eventBus.emit('adapter:activated', {
      pluginName: this.name,
      timestamp: Date.now()
    });
  }

  async deactivate(): Promise<void> {
    // Guard against double deactivation
    if (this.currentStatus === 'inactive' || this.currentStatus === 'disabled') {
      this.context?.logger.warn('Gemini adapter already inactive, skipping deactivation');
      return;
    }

    await super.deactivate();
    this.context.logger.debug('Deactivating Gemini adapter...');

    // Clean up UI integration
    this.cleanupAutoInjectListeners();
    this.cleanupUIIntegration();
    this.cleanupDOMObservers();
    inputChips.teardown();

    // Reset setup flags
    this.storeEventListenersSetup = false;
    this.domObserversSetup = false;
    this.uiIntegrationSetup = false;

    // Emit deactivation event
    this.context.eventBus.emit('adapter:deactivated', {
      pluginName: this.name,
      timestamp: Date.now()
    });
  }

  async cleanup(): Promise<void> {
    await super.cleanup();
    this.context.logger.debug('Cleaning up Gemini adapter...');

    // Clear URL tracking interval
    if (this.urlCheckInterval) {
      clearInterval(this.urlCheckInterval);
      this.urlCheckInterval = null;
    }

    // Clear popover check interval
    if (this.popoverCheckInterval) {
      clearInterval(this.popoverCheckInterval);
      this.popoverCheckInterval = null;
    }

    // Final cleanup
    this.cleanupAutoInjectListeners();
    this.cleanupUIIntegration();
    this.cleanupDOMObservers();
    inputChips.teardown();

    // Remove injected Gemini styles
    const styleElement = document.getElementById('mcp-gemini-button-styles');
    if (styleElement) {
      styleElement.remove();
      this.geminiStylesInjected = false;
    }
    
    // Reset all setup flags
    this.storeEventListenersSetup = false;
    this.domObserversSetup = false;
    this.uiIntegrationSetup = false;
    this.geminiStylesInjected = false;
  }

  /**
   * Locate the actual contenteditable root for Gemini's Quill / rich-textarea composer.
   */
  private findChatInputRoot(preferred?: HTMLElement): HTMLElement | null {
    if (preferred) {
      const editableAncestor = preferred.closest?.('[contenteditable="true"]') as HTMLElement | null;
      return editableAncestor ?? preferred;
    }

    const selectors = this.getSelector('chatInput').split(',').map(s => s.trim()).filter(Boolean);
    for (const selector of selectors) {
      const el = document.querySelector(selector) as HTMLElement | null;
      if (el) {
        const editable = (el.closest?.('.ql-editor') as HTMLElement | null)
          ?? (el.closest?.('[contenteditable="true"]') as HTMLElement | null)
          ?? el;
        return editable;
      }
    }

    return (
      (document.querySelector('rich-textarea .ql-editor[contenteditable="true"]') as HTMLElement | null) ??
      (document.querySelector('.ql-editor[contenteditable="true"]') as HTMLElement | null) ??
      (document.querySelector('div[contenteditable="true"][role="textbox"]') as HTMLElement | null) ??
      (document.querySelector('div[contenteditable="true"]') as HTMLElement | null)
    );
  }

  private isVisibleElement(el: Element | null): el is HTMLElement {
    if (!el || !(el instanceof HTMLElement)) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && parseFloat(style.opacity || '1') > 0;
  }

  private isExcludedControlButton(btn: HTMLButtonElement): boolean {
    const cls = (btn.className || '').toLowerCase();
    if (
      cls.includes('mcp-gemini-button') ||
      cls.includes('input-area-switch') ||
      cls.includes('back-to-bottom') ||
      cls.includes('stop')
    ) {
      return true;
    }
    const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
    const excludedTokens = [
      '語音', '聽寫', '语音', '听写', '上載', '上傳', '上传', '設定', '設置', '设置',
      '模式', '停止', '取消', '捲動', '滚动',
      'microphone', 'voice', 'dictat', 'upload', 'add files', 'attach',
      'settings', 'mode', 'stop', 'cancel', 'mcp', 'tools', 'scroll',
    ];
    if (excludedTokens.some(token => aria.includes(token))) {
      return true;
    }
    const iconName = this.getButtonIconName(btn);
    if (['mic', 'mic_none', 'keyboard_voice', 'stop', 'stop_circle', 'add', 'add_circle', 'attach_file', 'tune', 'settings'].includes(iconName)) {
      return true;
    }
    return false;
  }

  private getButtonIconName(btn: HTMLButtonElement): string {
    const matIcon = btn.querySelector('mat-icon');
    if (!matIcon) return '';
    return (
      matIcon.getAttribute('fonticon') ||
      matIcon.getAttribute('data-mat-icon-name') ||
      matIcon.textContent ||
      ''
    )
      .trim()
      .toLowerCase();
  }

  private hasSendIcon(btn: HTMLButtonElement): boolean {
    if (btn.querySelector('.send-button-icon, mat-icon[fonticon="send"], mat-icon[data-mat-icon-name="send"], mat-icon[fonticon="arrow_upward"], mat-icon[data-mat-icon-name="arrow_upward"]')) {
      return true;
    }
    const iconName = this.getButtonIconName(btn);
    return iconName === 'send' || iconName === 'arrow_upward' || iconName === 'north';
  }

  /**
   * Language-agnostic Gemini Send button lookup.
   * Works across en, zh-HK, zh-TW, zh-CN, ja and Material DOM updates.
   */
  private findSubmitButton(requireEnabled = false): HTMLButtonElement | null {
    const selectors = this.getSelector('submitButton').split(',').map(s => s.trim()).filter(Boolean);
    for (const selector of selectors) {
      const candidates = document.querySelectorAll<HTMLButtonElement>(selector);
      for (const btn of candidates) {
        if (!this.isVisibleElement(btn)) continue;
        if (this.isExcludedControlButton(btn)) continue;
        if (requireEnabled && (btn.disabled || btn.getAttribute('aria-disabled') === 'true')) continue;
        return btn;
      }
    }

    // Structural fallback inside composer container (language-independent)
    const inputRoot = this.findChatInputRoot();
    const container =
      inputRoot?.closest('.input-area-container, .input-area, .text-input-field, input-container, form') ??
      document.body;

    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter(btn => {
      if (!this.isVisibleElement(btn)) return false;
      if (this.isExcludedControlButton(btn)) return false;
      const rect = btn.getBoundingClientRect();
      if (container === document.body && rect.bottom < window.innerHeight - 260) return false;
      if (requireEnabled && (btn.disabled || btn.getAttribute('aria-disabled') === 'true')) return false;
      return true;
    });

    // Prefer explicit Material send/arrow_upward icon button
    const iconMatch = buttons.find(btn => this.hasSendIcon(btn));
    if (iconMatch) return iconMatch;

    // Fallback: rightmost non-excluded icon button inside the input container itself
    if (container !== document.body && buttons.length > 0) {
      const sortedByRight = [...buttons].sort(
        (a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right,
      );
      return sortedByRight[0] ?? null;
    }

    return null;
  }

  /**
   * Determine whether a clicked target belongs to Gemini's Send button (language-agnostic).
   */
  public isSubmitButtonElement(target: Element | null): boolean {
    if (!target) return false;
    const btn = target.closest?.('button') as HTMLButtonElement | null;
    if (!btn || this.isExcludedControlButton(btn)) return false;

    const selectors = this.getSelector('submitButton').split(',').map(s => s.trim()).filter(Boolean);
    for (const selector of selectors) {
      try {
        if (btn.matches(selector)) return true;
      } catch {
        // Ignore invalid selector
      }
    }

    if (this.hasSendIcon(btn)) return true;

    const currentSubmit = this.findSubmitButton(false);
    return currentSubmit === btn;
  }

  private async waitForSubmitButton(timeoutMs = 2500): Promise<HTMLButtonElement | null> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const btn = this.findSubmitButton(true);
      if (btn) return btn;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return this.findSubmitButton(false);
  }

  /**
   * Insert text into the Gemini chat input field.
   * Uses Quill/Angular-compatible insertion and Trusted-Types-safe DOM fallback.
   */
  async insertText(text: string, options?: { targetElement?: HTMLElement; source?: 'instructions' | 'tool-result' | 'capture' | 'tab-content' | 'unknown'; label?: string }): Promise<boolean> {
    if (inputChips.tryCapture(this, text, options)) {
      this.emitExecutionCompleted('insertText', { text }, { success: true, method: 'chip-capture' });
      return true;
    }

    this.context.logger.debug(`Attempting to insert text into Gemini chat input: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);

    const targetElement = this.findChatInputRoot(options?.targetElement);

    if (!targetElement) {
      this.context.logger.error('Could not find Gemini chat input element');
      this.emitExecutionFailed('insertText', 'Chat input element not found');
      return false;
    }

    try {
      const originalValue = (targetElement.innerText || targetElement.textContent || '').trim();
      const textToAppend = originalValue ? '\n' + text : text;

      targetElement.focus();

      let insertedViaExecCommand = false;
      try {
        const selection = window.getSelection();
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(targetElement);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        insertedViaExecCommand = document.execCommand('insertText', false, textToAppend);
      } catch {
        insertedViaExecCommand = false;
      }

      const afterExecText = (targetElement.textContent || '').trim();
      const probe = text.trim().slice(0, 32);
      if (!insertedViaExecCommand || (probe && !afterExecText.includes(probe))) {
        // Trusted-Types-safe Quill paragraph DOM fallback (never uses innerHTML)
        const combined = originalValue ? `${originalValue}\n${text}` : text;
        const lines = combined.split('\n');
        const frag = document.createDocumentFragment();
        for (const line of lines) {
          const p = document.createElement('p');
          if (line.length > 0) {
            p.textContent = line;
          } else {
            p.appendChild(document.createElement('br'));
          }
          frag.appendChild(p);
        }
        targetElement.replaceChildren(frag);
        targetElement.classList.remove('ql-blank');
      }

      // Notify Angular / Quill listeners so the Send button renders & enables
      try {
        targetElement.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text.slice(0, 64) }));
      } catch {
        targetElement.dispatchEvent(new Event('input', { bubbles: true }));
      }
      targetElement.dispatchEvent(new Event('change', { bubbles: true }));
      targetElement.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));

      const finalLength = (targetElement.textContent || '').length;
      this.emitExecutionCompleted('insertText', { text }, {
        success: true,
        originalLength: originalValue.length,
        newLength: text.length,
        totalLength: finalLength,
      });

      this.context.logger.debug(`Text inserted successfully. Original: ${originalValue.length}, Added: ${text.length}, Total: ${finalLength}`);
      return true;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.context.logger.error(`Error inserting text into Gemini chat input: ${errorMessage}`);
      this.emitExecutionFailed('insertText', errorMessage);
      return false;
    }
  }

  getChipAnchors(): ChipAnchors | null {
    const input = this.findChatInputRoot();
    if (!input) return null;
    const container = (input.closest('.text-input-field')
      ?? input.closest('.input-area-container')
      ?? input.closest('.input-area')
      ?? input.parentElement) as HTMLElement | null;
    if (!container) return null;
    return {
      input,
      container,
      submitButtonSelector: this.getSelector('submitButton'),
      isSubmitButton: (el: Element | null) => this.isSubmitButtonElement(el),
    };
  }

  /**
   * Submit the current text in the Gemini chat input.
   * Waits for Angular to swap Mic -> Send button across all locales, with Enter fallback.
   */
  async submitForm(options?: { formElement?: HTMLFormElement }): Promise<boolean> {
    await inputChips.flushBeforeSubmit(this);

    this.context.logger.debug('Attempting to submit Gemini chat input');

    let submitButton = await this.waitForSubmitButton(2500);

    // If Send button still didn't render, nudge Quill editor once and re-check
    if (!submitButton || submitButton.disabled) {
      const editor = this.findChatInputRoot();
      if (editor) {
        editor.focus();
        editor.classList.remove('ql-blank');
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        submitButton = await this.waitForSubmitButton(600);
      }
    }

    try {
      if (submitButton && !submitButton.disabled && submitButton.getAttribute('aria-disabled') !== 'true') {
        const rect = submitButton.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          submitButton.click();

          this.emitExecutionCompleted('submitForm', {
            formElement: options?.formElement?.tagName || 'unknown',
          }, {
            success: true,
            method: 'submitButton.click',
            ariaLabel: submitButton.getAttribute('aria-label') || '',
          });

          this.context.logger.debug('Gemini chat input submitted successfully via button click');
          return true;
        }
      }

      // Final fallback: dispatch Enter on the focused composer
      const editor = this.findChatInputRoot();
      if (editor && (editor.textContent || '').trim().length > 0) {
        editor.focus();
        const enterEvent = new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
        });
        editor.dispatchEvent(enterEvent);
        this.emitExecutionCompleted('submitForm', {
          formElement: options?.formElement?.tagName || 'unknown',
        }, {
          success: true,
          method: 'enter-key-fallback',
        });
        this.context.logger.debug('Gemini chat input submitted via Enter fallback');
        return true;
      }

      this.context.logger.error('Could not find enabled Gemini submit button or non-empty editor');
      this.emitExecutionFailed('submitForm', 'Submit button not found or disabled');
      return false;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.context.logger.error(`Error submitting Gemini chat input: ${errorMessage}`);
      this.emitExecutionFailed('submitForm', errorMessage);
      return false;
    }
  }

  /**
   * Attach a file to the Gemini chat input
   * Enhanced with better error handling and integration with new architecture
   */
  async attachFile(file: File, options?: { inputElement?: HTMLInputElement }): Promise<boolean> {
    this.context.logger.debug(`Attempting to attach file: ${file.name} (${file.size} bytes, ${file.type})`);

    try {
      // Validate file before attempting attachment
      if (!file || file.size === 0) {
        this.emitExecutionFailed('attachFile', 'Invalid file: file is empty or null');
        return false;
      }

      // Check if file upload is supported on current page
      if (!this.supportsFileUpload()) {
        this.emitExecutionFailed('attachFile', 'File upload not supported on current page');
        return false;
      }

      // Load drop listener script into page context
      const success = await this.injectFileDropListener();
      if (!success) {
        this.emitExecutionFailed('attachFile', 'Failed to inject file drop listener');
        return false;
      }

      // Read file as DataURL and post primitives to page context
      const dataUrl = await this.readFileAsDataURL(file);

      // Post message to page context for file drop simulation
      window.postMessage(
        {
          type: 'MCP_DROP_FILE',
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
          lastModified: file.lastModified,
          fileData: dataUrl,
        },
        '*'
      );

      // Check for file preview to confirm success
      const previewFound = await this.checkFilePreview();

      if (previewFound) {
        this.emitExecutionCompleted('attachFile', {
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
          inputElement: options?.inputElement?.tagName || 'unknown'
        }, {
          success: true,
          previewFound: true,
          method: 'drag-drop-simulation'
        });
        this.context.logger.debug(`File attached successfully: ${file.name}`);
        return true;
      } else {
        // Still consider it successful even if preview not found (optimistic)
        this.emitExecutionCompleted('attachFile', {
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size
        }, {
          success: true,
          previewFound: false,
          method: 'drag-drop-simulation'
        });
        this.context.logger.debug(`File attachment initiated (preview not confirmed): ${file.name}`);
        return true;
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.context.logger.error(`Error attaching file to Gemini: ${errorMessage}`);
      this.emitExecutionFailed('attachFile', errorMessage);
      return false;
    }
  }

  /**
   * Check if the current page/URL is supported by this adapter
   * Enhanced with better pattern matching and logging
   */
  isSupported(): boolean | Promise<boolean> {
    const currentHost = window.location.hostname;
    const currentUrl = window.location.href;

    this.context.logger.debug(`Checking if Gemini adapter supports: ${currentUrl}`);

    // Check hostname first
    const isGeminiHost = this.hostnames.some(hostname => {
      if (typeof hostname === 'string') {
        return currentHost.includes(hostname);
      }
      // hostname is RegExp if it's not a string
      return (hostname as RegExp).test(currentHost);
    });

    if (!isGeminiHost) {
      this.context.logger.debug(`Host ${currentHost} not supported by Gemini adapter`);
      return false;
    }

    // Check if we're on a supported Gemini page (not just the homepage)
    const supportedPatterns = [
      /^https:\/\/gemini\.google\.com\/u\/\d+\/app\/.*/,  // User-specific app pages
      /^https:\/\/gemini\.google\.com\/.*/,          // General app pages
      /^https:\/\/gemini\.google\.com\/chat\/.*/,         // Chat pages
      /^https:\/\/gemini\.google\.com\/u\/\d+\/chat\/.*/  // User-specific chat pages
    ];

    const isSupported = supportedPatterns.some(pattern => pattern.test(currentUrl));

    if (isSupported) {
      this.context.logger.debug(`Gemini adapter supports current page: ${currentUrl}`);
    } else {
      this.context.logger.debug(`URL pattern not supported: ${currentUrl}`);
    }

    return isSupported;
  }

  /**
   * Check if file upload is supported on the current page
   * Enhanced with multiple selector checking and better detection
   */
  supportsFileUpload(): boolean {
    this.context.logger.debug('Checking file upload support for Gemini');

    // Check for drop zones
    const dropZoneSelectors = this.getSelector('dropZone').split(', ');
    for (const selector of dropZoneSelectors) {
      const dropZone = document.querySelector(selector.trim());
      if (dropZone) {
        this.context.logger.debug(`Found drop zone with selector: ${selector.trim()}`);
        return true;
      }
    }

    // Check for file upload buttons
    const uploadButtonSelectors = this.getSelector('fileUploadButton').split(', ');
    for (const selector of uploadButtonSelectors) {
      const uploadButton = document.querySelector(selector.trim());
      if (uploadButton) {
        this.context.logger.debug(`Found upload button with selector: ${selector.trim()}`);
        return true;
      }
    }

    // Check for file input elements
    const fileInput = document.querySelector(this.getSelector('fileInput'));
    if (fileInput) {
      this.context.logger.debug('Found file input element');
      return true;
    }

    this.context.logger.debug('No file upload support detected');
    return false;
  }

  // Private helper methods

  /**
   * Get Gemini-specific button styles that match the toolbox drawer items
   * Based on the Material Design Components used in Gemini's interface
   */
  private getGeminiButtonStyles(): string {
    return `
      /* Gemini MCP Button Styles - Matching toolbox-drawer-item style */
      .mcp-gemini-button-base {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        position: relative;
        box-sizing: border-box;
        min-width: 40px;
        height: 40px;
        padding: 8px 12px;
        margin: 0 2px;
        border: none;
        border-radius: 20px;
        background: transparent;
        color: #3c4043;
        font-family: 'Google Sans', Roboto, Arial, sans-serif;
        font-size: 14px;
        font-weight: 500;
        line-height: 20px;
        text-decoration: none;
        cursor: pointer;
        transition: all 0.2s cubic-bezier(0.2, 0.0, 0.2, 1);
        overflow: hidden;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
        outline: none;
        /* Match toolbox drawer item appearance */
        letter-spacing: 0.0178571429em;
      }

      /* Hover state - matches Material Design ripple */
      .mcp-gemini-button-base:hover {
        background-color: rgba(60, 64, 67, 0.04);
      }

      /* Active/pressed state */
      .mcp-gemini-button-base:active {
        background-color: rgba(60, 64, 67, 0.08);
        transform: scale(0.98);
      }

      /* Focus state for accessibility */
      .mcp-gemini-button-base:focus-visible {
        outline: 2px solid #1a73e8;
        outline-offset: 2px;
      }

      /* Active toggle state - matches Gemini's toolbox drawer pressed state */
      .mcp-gemini-button-base.mcp-button-active {
        background-color: rgba(138, 180, 248, 0.2);
        color: #1557c0;
      }

      .mcp-gemini-button-base.mcp-button-active:hover {
        background-color: rgba(138, 180, 248, 0.24);
      }

      /* Button content container */
      .mcp-gemini-button-content {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        position: relative;
        z-index: 1;
      }

      /* Text styling to match GDS label */
      .mcp-gemini-button-text {
        font-size: 14px;
        font-weight: 500;
        line-height: 20px;
        letter-spacing: 0.0178571429em;
        white-space: nowrap;
      }

      /* Material ripple effect overlay */
      .mcp-gemini-button-base::before {
        content: '';
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        background: currentColor;
        opacity: 0;
        border-radius: inherit;
        transition: opacity 0.15s cubic-bezier(0.2, 0.0, 0.2, 1);
        pointer-events: none;
      }

      .mcp-gemini-button-base:hover::before {
        opacity: 0.04;
      }

      .mcp-gemini-button-base:active::before {
        opacity: 0.08;
      }

      /* Icon styling matching Google Material Symbols */
      .mcp-gemini-button-base .mcp-button-icon {
        width: 20px;
        height: 20px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 20px;
        line-height: 1;
        font-family: 'Material Symbols Outlined', 'Google Material Icons';
      }

      /* Dark mode support */
      @media (prefers-color-scheme: dark) {
        .mcp-gemini-button-base {
          color: #e8eaed;
        }

        .mcp-gemini-button-base:hover {
          background-color: rgba(232, 234, 237, 0.04);
        }

        .mcp-gemini-button-base:active {
          background-color: rgba(232, 234, 237, 0.08);
        }

        .mcp-gemini-button-base.mcp-button-active {
          background-color: rgba(138, 180, 248, 0.12);
          color: #8ab4f8;
        }

        .mcp-gemini-button-base.mcp-button-active:hover {
          background-color: rgba(138, 180, 248, 0.16);
        }
      }

      /* High contrast mode support */
      @media (prefers-contrast: high) {
        .mcp-gemini-button-base {
          border: 1px solid currentColor;
        }

        .mcp-gemini-button-base:focus-visible {
          outline-width: 3px;
        }
      }

      /* Reduced motion support */
      @media (prefers-reduced-motion: reduce) {
        .mcp-gemini-button-base {
          transition: none;
        }

        .mcp-gemini-button-base:active {
          transform: none;
        }

        .mcp-gemini-button-base::before {
          transition: none;
        }
      }

      /* Integration with Gemini's toolbox drawer layout */
      .leading-actions-wrapper .mcp-gemini-button-base,
      .input-area .mcp-gemini-button-base,
      .chat-input-actions .mcp-gemini-button-base {
        margin: 0 2px;
      }

      /* Ensure proper stacking with Gemini's UI elements */
      .mcp-gemini-button-base {
        position: relative;
        z-index: 1;
      }

      /* Match the exact styling of toolbox drawer items when in sidebar */
      .toolbox-drawer-item-button .mcp-gemini-button-base,
      .mcp-gemini-button-base.toolbox-style {
        width: 100%;
        height: 48px;
        padding: 12px 16px;
        margin: 0;
        border-radius: 0;
        justify-content: flex-start;
        gap: 12px;
        font-size: 14px;
        line-height: 20px;
      }

      .toolbox-drawer-item-button .mcp-gemini-button-base .mcp-button-icon,
      .mcp-gemini-button-base.toolbox-style .mcp-button-icon {
        width: 24px;
        height: 24px;
        font-size: 24px;
        margin-right: 12px;
      }

      .toolbox-drawer-item-button .mcp-gemini-button-base .mcp-gemini-button-text,
      .mcp-gemini-button-base.toolbox-style .mcp-gemini-button-text {
        text-align: left;
        flex: 1;
      }
    `;
  }

  /**
   * Inject Gemini-specific button styles into the page
   */
  private injectGeminiButtonStyles(): void {
    if (this.geminiStylesInjected) {
      this.context.logger.debug('Gemini button styles already injected, skipping');
      return;
    }

    try {
      const styleId = 'mcp-gemini-button-styles';
      const existingStyles = document.getElementById(styleId);
      if (existingStyles) {
        existingStyles.remove();
      }

      const styleElement = document.createElement('style');
      styleElement.id = styleId;
      styleElement.textContent = this.getGeminiButtonStyles();
      document.head.appendChild(styleElement);

      this.geminiStylesInjected = true;
      this.context.logger.debug('Gemini button styles injected successfully');
    } catch (error) {
      this.context.logger.error('Failed to inject Gemini button styles:', error);
    }
  }

  private setupUrlTracking(): void {
    if (!this.urlCheckInterval) {
      this.urlCheckInterval = setInterval(() => {
        const currentUrl = window.location.href;
        if (currentUrl !== this.lastUrl) {
          this.context.logger.debug(`URL changed from ${this.lastUrl} to ${currentUrl}`);

          // Emit page changed event
          if (this.onPageChanged) {
            this.onPageChanged(currentUrl, this.lastUrl);
          }

          this.lastUrl = currentUrl;
        }
      }, 1000); // Check every second
    }
  }

  // New architecture integration methods

  private setupStoreEventListeners(): void {
    if (this.storeEventListenersSetup) {
      this.context.logger.warn(`Store event listeners already set up for instance #${this.instanceId}, skipping`);
      return;
    }

    this.context.logger.debug(`Setting up store event listeners for Gemini adapter instance #${this.instanceId}`);

    // Listen for tool execution events from the store
    this.context.eventBus.on('tool:execution-completed', (data) => {
      this.context.logger.debug('Tool execution completed:', data);
      // Handle auto-actions based on store state
      this.handleToolExecutionCompleted(data);
    });

    // Listen for UI state changes
    this.context.eventBus.on('ui:sidebar-toggle', (data) => {
      this.context.logger.debug('Sidebar toggled:', data);
    });

    this.storeEventListenersSetup = true;
  }

  private setupDOMObservers(): void {
    if (this.domObserversSetup) {
      this.context.logger.warn(`DOM observers already set up for instance #${this.instanceId}, skipping`);
      return;
    }

    this.context.logger.debug(`Setting up DOM observers for Gemini adapter instance #${this.instanceId}`);

    // Set up mutation observer to detect page changes and re-inject UI if needed
    this.mutationObserver = new MutationObserver((mutations) => {
      let shouldReinject = false;

      mutations.forEach((mutation) => {
        if (mutation.type === 'childList') {
          // Check if our MCP popover was removed
          if (!document.getElementById('mcp-popover-container')) {
            shouldReinject = true;
          }
        }
      });

      if (shouldReinject) {
        // Only attempt re-injection if we can find an insertion point
        const insertionPoint = this.findButtonInsertionPoint();
        if (insertionPoint) {
          this.context.logger.debug('MCP popover removed, attempting to re-inject');
          this.setupUIIntegration();
        }
      }
    });

    // Start observing
    this.mutationObserver.observe(document.body, {
      childList: true,
      subtree: true
    });
    
    this.domObserversSetup = true;
  }

  private setupUIIntegration(): void {
    // Allow multiple calls for UI integration (for re-injection after page changes)
    // but log it for debugging
    if (this.uiIntegrationSetup) {
      this.context.logger.debug(`UI integration already set up for instance #${this.instanceId}, re-injecting for page changes`);
    } else {
      this.context.logger.debug(`Setting up UI integration for Gemini adapter instance #${this.instanceId}`);
      this.uiIntegrationSetup = true;
    }

    // Wait for page to be ready, then inject MCP popover
    this.waitForPageReady().then(() => {
      this.injectMCPPopoverWithRetry();
    }).catch((error) => {
      this.context.logger.error('Failed to wait for page ready for MCP popover injection:', error);
      // Don't set up periodic check if we can't find insertion point
      return;
    });

    // Set up periodic check to ensure popover stays injected
    // this.setupPeriodicPopoverCheck();
  }

  private async waitForPageReady(): Promise<void> {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const maxAttempts = 15;
      
      const checkReady = () => {
        attempts++;
        
        // Check if the page has the necessary elements
        const insertionPoint = this.findButtonInsertionPoint();
        if (insertionPoint) {
          this.context.logger.debug(`Page ready for MCP popover injection (attempt ${attempts}/${maxAttempts})`);
          resolve();
        } else if (attempts >= maxAttempts) {
          this.context.logger.warn(`Failed to find button insertion point after ${maxAttempts} attempts, giving up`);
          reject(new Error(`Could not find insertion point after ${maxAttempts} attempts`));
        } else {
          // Retry after a short delay
          this.context.logger.debug(`Button insertion point not found, retrying... (attempt ${attempts}/${maxAttempts})`);
          setTimeout(checkReady, 500);
        }
      };

      // Start checking immediately, but with a small initial delay
      setTimeout(checkReady, 100);
    });
  }

  private injectMCPPopoverWithRetry(maxRetries: number = 5): void {
    const attemptInjection = (attempt: number) => {
      this.context.logger.debug(`Attempting MCP popover injection (attempt ${attempt}/${maxRetries})`);

      // Check if popover already exists
      if (document.getElementById('mcp-popover-container')) {
        this.context.logger.debug('MCP popover already exists');
        return;
      }

      // Find insertion point
      const insertionPoint = this.findButtonInsertionPoint();
      if (insertionPoint) {
        this.injectMCPPopover(insertionPoint);
      } else if (attempt < maxRetries) {
        // Retry after delay
        this.context.logger.debug(`Insertion point not found, retrying in 1 second (attempt ${attempt}/${maxRetries})`);
        setTimeout(() => attemptInjection(attempt + 1), 1000);
      } else {
        this.context.logger.warn('Failed to inject MCP popover after maximum retries');
      }
    };

    attemptInjection(1);
  }

  private setupPeriodicPopoverCheck(): void {
    // Check every 5 seconds if the popover is still there
    if (!this.popoverCheckInterval) {
      this.popoverCheckInterval = setInterval(() => {
        if (!document.getElementById('mcp-popover-container')) {
          // Only attempt re-injection if we can find an insertion point
          const insertionPoint = this.findButtonInsertionPoint();
          if (insertionPoint) {
            this.context.logger.debug('MCP popover missing, attempting to re-inject');
            this.injectMCPPopoverWithRetry(3); // Fewer retries for periodic checks
          }
        }
      }, 5000);
    }
  }

  private cleanupDOMObservers(): void {
    this.context.logger.debug('Cleaning up DOM observers for Gemini adapter');

    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
  }

  private cleanupUIIntegration(): void {
    this.context.logger.debug('Cleaning up UI integration for Gemini adapter');

    // Remove MCP popover if it exists
    const popoverContainer = document.getElementById('mcp-popover-container');
    if (popoverContainer) {
      popoverContainer.remove();
    }

    this.mcpPopoverContainer = null;
  }

  private handleToolExecutionCompleted(data: any): void {
    this.context.logger.debug('Handling tool execution completion in Gemini adapter:', data);

    // Use the base class method to check if we should handle events
    if (!this.shouldHandleEvents()) {
      this.context.logger.debug('Gemini adapter should not handle events, ignoring tool execution event');
      return;
    }

    // Get current UI state from stores to determine auto-actions
    const uiState = this.context.stores.ui;
    if (uiState && data.execution) {
      // Handle auto-insert, auto-submit based on store state
      // This integrates with the new architecture's state management
      this.context.logger.debug('Tool execution handled with new architecture integration');
    }
  }

  private findButtonInsertionPoint(): { container: Element; insertAfter: Element | null } | null {
    this.context.logger.debug('Finding button insertion point for MCP popover');

    // Try primary selector first using getSelector method
    const buttonInsertionSelector = this.getSelector('buttonInsertionContainer');
    const selectors = buttonInsertionSelector.split(', ');
    
    for (const selector of selectors) {
      const wrapper = document.querySelector(selector.trim());
      if (wrapper) {
        this.context.logger.debug(`Found insertion point: ${selector.trim()}`);
        const btns = wrapper.querySelectorAll('button');
        const after = btns.length > 1 ? btns[1] : btns.length > 0 ? btns[0] : null;
        return { container: wrapper, insertAfter: after };
      }
    }

    // Try fallback selectors
    const fallbackSelectors = [
      '.input-area .actions',
      '.chat-input-actions',
      '.conversation-input .actions'
    ];

    for (const selector of fallbackSelectors) {
      const container = document.querySelector(selector);
      if (container) {
        this.context.logger.debug(`Found fallback insertion point: ${selector}`);
        return { container, insertAfter: null };
      }
    }

    this.context.logger.debug('Could not find suitable insertion point for MCP popover');
    return null;
  }

  private injectMCPPopover(insertionPoint: { container: Element; insertAfter: Element | null }): void {
    this.context.logger.debug('Injecting MCP popover into Gemini interface');

    try {
      // Check if popover already exists
      if (document.getElementById('mcp-popover-container')) {
        this.context.logger.debug('MCP popover already exists, skipping injection');
        return;
      }

      // Create container for the popover
      const reactContainer = document.createElement('div');
      reactContainer.id = 'mcp-popover-container';
      reactContainer.style.display = 'inline-block';
      reactContainer.style.margin = '0 4px';

      // Insert at appropriate location
      const { container, insertAfter } = insertionPoint;
      if (insertAfter && insertAfter.parentNode === container) {
        container.insertBefore(reactContainer, insertAfter.nextSibling);
        this.context.logger.debug('Inserted popover container after specified element');
      } else {
        container.appendChild(reactContainer);
        this.context.logger.debug('Appended popover container to container element');
      }

      // Store reference
      this.mcpPopoverContainer = reactContainer;

      // Render the React MCP Popover using the new architecture
      this.renderMCPPopover(reactContainer);

      this.context.logger.debug('MCP popover injected and rendered successfully');
    } catch (error) {
      this.context.logger.error('Failed to inject MCP popover:', error);
    }
  }

  private renderMCPPopover(container: HTMLElement): void {
    this.context.logger.debug('Rendering MCP popover with new architecture integration');

    try {
      // Import React and ReactDOM dynamically to avoid bundling issues
      import('react').then(React => {
        import('react-dom/client').then(ReactDOM => {
          import('../../components/mcpPopover/mcpPopover').then(({ MCPPopover }) => {
            // Create toggle state manager that integrates with new stores
            const toggleStateManager = this.createToggleStateManager();

            // Create adapter button configuration for Gemini styling
            const adapterButtonConfig = {
              className: 'mcp-gemini-button-base',
              contentClassName: 'mcp-gemini-button-content',
              textClassName: 'mcp-gemini-button-text',
              activeClassName: 'mcp-button-active'
            };

            // Create React root and render
            const root = ReactDOM.createRoot(container);
            root.render(
              React.createElement(MCPPopover, {
                toggleStateManager: toggleStateManager,
                adapterButtonConfig: adapterButtonConfig,
                adapterName: this.name
              })
            );

            this.context.logger.debug('MCP popover rendered successfully with new architecture');
          }).catch(error => {
            this.context.logger.error('Failed to import MCPPopover component:', error);
          });
        }).catch(error => {
          this.context.logger.error('Failed to import ReactDOM:', error);
        });
      }).catch(error => {
        this.context.logger.error('Failed to import React:', error);
      });
    } catch (error) {
      this.context.logger.error('Failed to render MCP popover:', error);
    }
  }

  // --- All-Green Auto-Inject MCP Instructions on New Chat ---

  private getConversationKey(): string {
    return window.location.pathname.replace(/\/+$/, '') || '/';
  }

  private isBlankNewChat(): boolean {
    return document.querySelectorAll('user-query, model-response').length === 0;
  }

  private shouldAutoInjectInstructions(): boolean {
    if (this.autoInjecting) return false;
    const uiState = useUIStore.getState();
    if (!uiState.mcpEnabled) return false;
    if (uiState.preferences.autoInjectInstructions === false) return false;

    const instructions = (instructionsState.instructions || '').trim();
    if (!instructions || instructions.startsWith('# No tools available')) return false;

    // Only auto-inject on Turn 1 of a fresh conversation
    if (!this.isBlankNewChat()) return false;

    const key = this.getConversationKey();
    const isSpecificChatUrl = /\/(app|chat)\/[^/]+/.test(key);
    if (isSpecificChatUrl && this.injectedConversations.has(key)) return false;

    if (inputChips.hasSource('instructions')) return false;

    const editor = this.findChatInputRoot();
    const text = (editor?.innerText || editor?.textContent || '').trim();
    if (!text) return false;
    if (text.includes('function_call_start') || text.includes('SuperAssistant tools')) return false;

    return true;
  }

  private async triggerAutoInjectAndSubmit(): Promise<void> {
    if (this.autoInjecting) return;
    const instructions = (instructionsState.instructions || '').trim();
    if (!instructions || instructions.startsWith('# No tools available')) return;

    this.autoInjecting = true;
    try {
      this.pendingInjectNewChat = true;
      const key = this.getConversationKey();
      if (/\/(app|chat)\/[^/]+/.test(key)) {
        this.injectedConversations.add(key);
      }

      document.dispatchEvent(
        new CustomEvent('mcp:auto-status', {
          detail: {
            tone: 'working',
            text: '自動注入 MCP 指令並送出…',
          },
        }),
      );

      inputChips.tryCapture(this, instructions, { source: 'instructions' });
      const submitted = await this.submitForm();
      if (submitted) {
        document.dispatchEvent(
          new CustomEvent('mcp:auto-status', {
            detail: {
              tone: 'working',
              text: '已注入指令送出，等待 Gemini 回覆…',
              watchReply: true,
            },
          }),
        );
      }
    } catch (error) {
      this.context?.logger.error('[GeminiAdapter] Auto-inject instructions failed:', error);
    } finally {
      this.autoInjecting = false;
    }
  }

  private handleAutoInjectKeydown = (e: KeyboardEvent): void => {
    if (!e.isTrusted || e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) {
      return;
    }
    const editor = this.findChatInputRoot();
    const target = e.target as Node | null;
    if (!editor || !target || !editor.contains(target)) return;
    if (!this.shouldAutoInjectInstructions()) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    void this.triggerAutoInjectAndSubmit();
  };

  private handleAutoInjectClick = (e: MouseEvent): void => {
    if (!e.isTrusted) return;
    const target = e.target as Element | null;
    if (!this.isSubmitButtonElement(target)) return;
    if (!this.shouldAutoInjectInstructions()) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    void this.triggerAutoInjectAndSubmit();
  };

  private setupAutoInjectListeners(): void {
    if (this.autoInjectListenersSetup) return;
    document.addEventListener('keydown', this.handleAutoInjectKeydown, true);
    document.addEventListener('click', this.handleAutoInjectClick, true);
    this.autoInjectListenersSetup = true;
    this.context?.logger.debug('[GeminiAdapter] Auto-inject instructions listeners registered');
  }

  private cleanupAutoInjectListeners(): void {
    if (!this.autoInjectListenersSetup) return;
    document.removeEventListener('keydown', this.handleAutoInjectKeydown, true);
    document.removeEventListener('click', this.handleAutoInjectClick, true);
    this.autoInjectListenersSetup = false;
  }

  private createToggleStateManager() {
    const context = this.context;

    // Create the state manager object backed directly by useUIStore
    const stateManager = {
      getState: () => {
        try {
          const uiState = useUIStore.getState();
          const prefs = uiState?.preferences;

          return {
            mcpEnabled: uiState?.mcpEnabled ?? true,
            autoInjectInstructions: prefs?.autoInjectInstructions ?? true,
            autoInsert: prefs?.autoInsert ?? true,
            autoSubmit: prefs?.autoSubmit ?? true,
            autoExecute: prefs?.autoExecute ?? true,
          };
        } catch (error) {
          context.logger.error('Error getting toggle state:', error);
          return {
            mcpEnabled: true,
            autoInjectInstructions: true,
            autoInsert: true,
            autoSubmit: true,
            autoExecute: true,
          };
        }
      },

      setMCPEnabled: (enabled: boolean) => {
        context.logger.debug(`Setting MCP ${enabled ? 'enabled' : 'disabled'} - controlling sidebar visibility via MCP state`);

        try {
          useUIStore.getState().setMCPEnabled(enabled, 'mcp-popover-toggle');

          const sidebarManager = (window as any).activeSidebarManager;
          if (sidebarManager) {
            if (enabled) {
              sidebarManager.show().catch((error: any) => {
                context.logger.error('Error showing sidebar:', error);
              });
            } else {
              sidebarManager.hide().catch((error: any) => {
                context.logger.error('Error hiding sidebar:', error);
              });
            }
          }
        } catch (error) {
          context.logger.error('Error in setMCPEnabled:', error);
        }

        stateManager.updateUI();
      },

      setAutoInsert: (enabled: boolean) => {
        context.logger.debug(`Setting Auto Insert ${enabled ? 'enabled' : 'disabled'}`);
        useUIStore.getState().updatePreferences({ autoInsert: enabled });
        void AutomationService.getInstance().updateAutomationStateOnWindow();
        stateManager.updateUI();
      },

      setAutoSubmit: (enabled: boolean) => {
        context.logger.debug(`Setting Auto Submit ${enabled ? 'enabled' : 'disabled'}`);
        useUIStore.getState().updatePreferences({ autoSubmit: enabled });
        void AutomationService.getInstance().updateAutomationStateOnWindow();
        stateManager.updateUI();
      },

      setAutoExecute: (enabled: boolean) => {
        context.logger.debug(`Setting Auto Execute ${enabled ? 'enabled' : 'disabled'}`);
        useUIStore.getState().updatePreferences({ autoExecute: enabled });
        void AutomationService.getInstance().updateAutomationStateOnWindow();
        stateManager.updateUI();
      },

      updateUI: () => {
        context.logger.debug('Updating MCP popover UI');

        const popoverContainer = document.getElementById('mcp-popover-container');
        if (popoverContainer) {
          const currentState = stateManager.getState();
          const event = new CustomEvent('mcp:update-toggle-state', {
            detail: { toggleState: currentState }
          });
          popoverContainer.dispatchEvent(event);
        }
      }
    };

    return stateManager;
  }

  /**
   * Public method to manually inject MCP popover (for debugging or external calls)
   */
  public injectMCPPopoverManually(): void {
    this.context.logger.debug('Manual MCP popover injection requested');
    this.injectMCPPopoverWithRetry();
  }

  /**
   * Check if MCP popover is currently injected
   */
  public isMCPPopoverInjected(): boolean {
    return !!document.getElementById('mcp-popover-container');
  }

  /**
   * Get selector from configuration with fallback
   */
  private getSelector(selectorName: keyof AdapterConfig['selectors']): string {
    if (this.config?.selectors[selectorName]) {
      return this.config.selectors[selectorName];
    }
    
    // Fallback to legacy selectors
    const fallbackMap: Record<keyof AdapterConfig['selectors'], string> = {
      chatInput: this.fallbackSelectors.CHAT_INPUT,
      submitButton: this.fallbackSelectors.SUBMIT_BUTTON,
      fileUploadButton: this.fallbackSelectors.FILE_UPLOAD_BUTTON,
      fileInput: this.fallbackSelectors.FILE_INPUT,
      mainPanel: this.fallbackSelectors.MAIN_PANEL,
      dropZone: this.fallbackSelectors.DROP_ZONE,
      filePreview: this.fallbackSelectors.FILE_PREVIEW,
      buttonInsertionContainer: this.fallbackSelectors.BUTTON_INSERTION_CONTAINER,
      fallbackInsertion: this.fallbackSelectors.FALLBACK_INSERTION,
      // Optional selectors - return empty string if not in fallback
      newChatButton: '',
      conversationHistory: '',
      conversationItem: '',
      messageContainer: '',
      userMessage: '',
      aiMessage: '',
      loadingIndicator: '',
      typingIndicator: '',
      toolbar: '',
      toolbarActions: '',
      settingsButton: '',
      optionsMenu: '',
      voiceInputButton: '',
      modelSelector: '',
      responseActions: '',
      copyButton: '',
      regenerateButton: '',
      shareButton: '',
      errorMessage: '',
      retryButton: ''
    };
    
    return fallbackMap[selectorName] || '';
  }

  /**
   * Initialize configuration from remote config or defaults
   */
  private async initializeConfig(): Promise<void> {
    try {
      // Initialize the config manager with context
      adapterConfigManager.initialize(this.context);
      
      // Load configuration
      this.config = await adapterConfigManager.getAdapterConfig('gemini');
      this.context?.logger.debug('[GeminiAdapter] Configuration loaded successfully');
    } catch (error) {
      this.context?.logger.warn('[GeminiAdapter] Failed to load configuration, using defaults:', error);
      this.config = null; // Will use fallback selectors
    }
  }

  /**
   * Listen for remote config updates
   */
  private setupConfigUpdateListener(): void {
    // Listen for remote config updates
    this.context?.eventBus.on('remote-config:updated', (data) => {
      if (data.changes.includes('gemini_adapter_config')) {
        this.context?.logger.debug('[GeminiAdapter] Remote config updated, refreshing configuration');
        this.refreshConfig();
      }
    });
  }

  /**
   * Refresh configuration from remote config
   */
  private async refreshConfig(): Promise<void> {
    try {
      // Clear cache for this adapter
      adapterConfigManager.clearCache('gemini');
      
      // Reload configuration
      this.config = await adapterConfigManager.getAdapterConfig('gemini');
      this.context?.logger.debug('[GeminiAdapter] Configuration refreshed successfully');
    } catch (error) {
      this.context?.logger.warn('[GeminiAdapter] Failed to refresh configuration:', error);
    }
  }

  private async injectFileDropListener(): Promise<boolean> {
    try {
      const listenerUrl = this.context.chrome.runtime.getURL('dragDropListener.js');
      const scriptEl = document.createElement('script');
      scriptEl.src = listenerUrl;
      
      await new Promise<void>((resolve, reject) => {
        scriptEl.onload = () => resolve();
        scriptEl.onerror = () => reject(new Error('Failed to load drop listener script'));
        (document.head || document.documentElement).appendChild(scriptEl);
      });
      
      scriptEl.remove();
      return true;
    } catch (error) {
      this.context.logger.error('Failed to inject file drop listener:', error);
      return false;
    }
  }

  private readFileAsDataURL(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  private async checkFilePreview(): Promise<boolean> {
    return new Promise(resolve => {
      setTimeout(() => {
        const filePreview = document.querySelector(this.getSelector('filePreview'));
        if (filePreview) {
          this.context.logger.debug('File preview element found after attachment');
          resolve(true);
        } else {
          this.context.logger.warn('File preview element not found after attachment');
          resolve(false);
        }
      }, 500);
    });
  }

  private emitExecutionCompleted(toolName: string, parameters: any, result: any): void {
    this.context.eventBus.emit('tool:execution-completed', {
      execution: {
        id: this.generateCallId(),
        toolName,
        parameters,
        result,
        timestamp: Date.now(),
        status: 'success'
      }
    });
  }

  private emitExecutionFailed(toolName: string, error: string): void {
    this.context.eventBus.emit('tool:execution-failed', {
      toolName,
      error,
      callId: this.generateCallId()
    });
  }

  private generateCallId(): string {
    return `gemini-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
  }

  /**
   * Check if the sidebar is properly available after navigation
   */
  private checkAndRestoreSidebar(): void {
    this.context.logger.debug('Checking sidebar state after page navigation');

    try {
      // Check if there's an active sidebar manager
      const activeSidebarManager = (window as any).activeSidebarManager;
      
      if (!activeSidebarManager) {
        this.context.logger.warn('No active sidebar manager found after navigation');
        return;
      }

      // Sidebar manager exists, just ensure MCP popover connection is working
      this.ensureMCPPopoverConnection();
      
    } catch (error) {
      this.context.logger.error('Error checking sidebar state after navigation:', error);
    }
  }

  /**
   * Ensure MCP popover is properly connected to the sidebar after navigation
   */
  private ensureMCPPopoverConnection(): void {
    this.context.logger.debug('Ensuring MCP popover connection after navigation');
    
    try {
      // Check if MCP popover is still injected
      if (!this.isMCPPopoverInjected()) {
        this.context.logger.debug('MCP popover missing after navigation, re-injecting');
        this.injectMCPPopoverWithRetry(3);
      } else {
        this.context.logger.debug('MCP popover is still present after navigation');
      }
    } catch (error) {
      this.context.logger.error('Error ensuring MCP popover connection:', error);
    }
  }

  // Event handlers - Enhanced for new architecture integration
  onPageChanged?(url: string, oldUrl?: string): void {
    this.context.logger.debug(`Gemini page changed: from ${oldUrl || 'N/A'} to ${url}`);

    // Update URL tracking
    this.lastUrl = url;

    // Record post-navigation chat URL right after Turn 1 auto-inject
    if (this.pendingInjectNewChat) {
      const key = this.getConversationKey();
      if (/\/(app|chat)\/[^/]+/.test(key)) {
        this.injectedConversations.add(key);
        this.pendingInjectNewChat = false;
      }
    }

    // Re-check support and re-inject UI if needed
    const stillSupported = this.isSupported();
    if (stillSupported) {
      // Re-inject styles after page change
      this.injectGeminiButtonStyles();
      
      // Re-setup UI integration after page change
      setTimeout(() => {
        this.setupUIIntegration();
      }, 1000); // Give page time to load

      // Check if sidebar exists and restore it if needed
      setTimeout(() => {
        this.checkAndRestoreSidebar();
      }, 1500); // Additional delay to ensure page is fully loaded
    } else {
      this.context.logger.warn('Page no longer supported after navigation');
    }

    // Emit page change event to stores
    this.context.eventBus.emit('app:site-changed', {
      site: url,
      hostname: window.location.hostname
    });
  }

  onHostChanged?(newHost: string, oldHost?: string): void {
    this.context.logger.debug(`Gemini host changed: from ${oldHost || 'N/A'} to ${newHost}`);

    // Re-check if the adapter is still supported
    const stillSupported = this.isSupported();
    if (!stillSupported) {
      this.context.logger.warn('Gemini adapter no longer supported on this host/page');
      // Emit deactivation event using available event type
      this.context.eventBus.emit('adapter:deactivated', {
        pluginName: this.name,
        timestamp: Date.now()
      });
    } else {
      // Re-setup for new host
      this.setupUIIntegration();
    }
  }

  onToolDetected?(tools: any[]): void {
    this.context.logger.debug(`Tools detected in Gemini adapter:`, tools);

    // Forward to tool store
    tools.forEach(tool => {
      this.context.stores.tool?.addDetectedTool?.(tool);
    });
  }
}
