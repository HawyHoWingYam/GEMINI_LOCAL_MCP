/**
 * Automation Service for MCP SuperAssistant
 * 
 * This service handles the automation features (auto insert, auto submit, auto execute)
 * that were previously part of the legacy adapter system. It integrates with the new
 * Zustand architecture and plugin-based adapter system.
 * 
 * Features:
 * - Auto Insert: Automatically insert function execution results into the current page
 * - Auto Submit: Automatically submit forms after auto-insertion
 * - Auto Execute: Log when tool execution is completed (extensible for future features)
 * 
 * The service listens for 'mcp:tool-execution-complete' events and performs actions
 * based on the current automation state from the user preferences store.
 */

import { useUserPreferences } from '../hooks/useStores';
import { useCurrentAdapter } from '../hooks/useAdapter';
import { eventBus } from '../events/event-bus';
import { createLogger } from '@extension/shared/lib/logger';
import { autoStatusHud, type AutoHudState } from './auto-status-hud';
import { renderFunctionCall } from '../render_prescript/src/renderer/functionBlock';

// Store references for accessing state outside React components

const logger = createLogger('AutomationService');

let storeRefs: {
  getUserPreferences: (() => Promise<any>) | null;
  getCurrentAdapterState: (() => Promise<any>) | null;
} = {
  getUserPreferences: null,
  getCurrentAdapterState: null,
};

// Initialize store access functions
async function initializeStoreAccess() {
  try {
    // Store the store access functions for later use
    storeRefs.getUserPreferences = async () => {
      // Import dynamically to avoid circular dependencies
      const { useUIStore } = await import('../stores/ui.store');
      return useUIStore.getState().preferences;
    };

    storeRefs.getCurrentAdapterState = async () => {
      // Import dynamically to avoid circular dependencies
      const { useAdapterStore } = await import('../stores/adapter.store');
      const adapterState = useAdapterStore.getState();
      const activeAdapterRegistration = adapterState.getActiveAdapter();
      
      const plugin = activeAdapterRegistration?.plugin;
      
      return {
        plugin,
        // Bind methods to maintain proper 'this' context
        insertText: plugin?.insertText ? plugin.insertText.bind(plugin) : null,
        attachFile: plugin?.attachFile ? plugin.attachFile.bind(plugin) : null,
        submitForm: plugin?.submitForm ? plugin.submitForm.bind(plugin) : null,
        isReady: !!plugin && 
                activeAdapterRegistration.status === 'active' && 
                !adapterState.lastAdapterError
      };
    };

    logger.debug('[AutomationService] Store access functions initialized');
  } catch (error) {
    logger.error('[AutomationService] Error initializing store access:', error);
  }
}

// Type definitions for automation events
export interface ToolExecutionCompleteDetail {
  result?: string;
  isFileAttachment?: boolean;
  file?: File;
  fileName?: string;
  confirmationText?: string;
  skipAutoInsertCheck?: boolean;
  callId?: string;
  functionName?: string;
}

export interface AutomationState {
  autoInjectInstructions: boolean;
  autoInsert: boolean;
  autoSubmit: boolean;
  autoExecute: boolean;
  autoInsertDelay: number;
  autoSubmitDelay: number;
  autoExecuteDelay: number;
  autoDiscovery: boolean; // Auto-run discovery meta-tools (get_tool_schema/tool_lookup) even when autoExecute is off
}

/**
 * Automation Service Class
 * Handles all automation logic for MCP tool execution results
 */
export class AutomationService {
  private static instance: AutomationService | null = null;
  private isInitialized = false;
  private eventListener: ((event: Event) => void) | null = null;
  private statusEventListener: ((event: Event) => void) | null = null;
  // Coalesced auto-submit: one message can produce N tool results (multi-call).
  // We submit ONCE after the whole batch settles instead of once per result.
  private pendingSubmitTimer: number | null = null;
  private submitDeferStart = 0;
  private recoveryAttemptedForBatch = false;
  private lastDetailForSubmit: ToolExecutionCompleteDetail | null = null;
  private replyWatchTimer: number | null = null;

  // Private constructor for singleton pattern
  private constructor() {}

  /**
   * Get the singleton instance of AutomationService
   */
  public static getInstance(): AutomationService {
    if (!AutomationService.instance) {
      AutomationService.instance = new AutomationService();
    }
    return AutomationService.instance;
  }

  /**
   * Initialize the automation service
   * Sets up event listeners and integrates with the store system
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized) {
      logger.debug('[AutomationService] Already initialized, skipping');
      return;
    }

    logger.debug('[AutomationService] Initializing automation service');

    // Initialize store access functions
    await initializeStoreAccess();

    // Set up event listener for tool execution completion
    this.setupToolExecutionListener();

    // Listen for MCP state changes to update automation availability
    this.setupMCPStateListener();

    // Expose initial automation state to window for render_prescript access
    await this.exposeAutomationStateToWindow();

    this.isInitialized = true;
    logger.debug('[AutomationService] Automation service initialized successfully');
  }

  /**
   * Clean up the automation service
   * Removes event listeners and cleans up resources
   */
  public cleanup(): void {
    if (!this.isInitialized) {
      return;
    }

    logger.debug('[AutomationService] Cleaning up automation service');

    // Remove DOM event listeners
    if (this.eventListener) {
      document.removeEventListener('mcp:tool-execution-complete', this.eventListener);
      this.eventListener = null;
    }
    if (this.statusEventListener) {
      document.removeEventListener('mcp:auto-status', this.statusEventListener);
      this.statusEventListener = null;
    }
    this.stopReplyWatcher();
    autoStatusHud.hide();

    this.isInitialized = false;
    logger.debug('[AutomationService] Automation service cleaned up');
  }

  /**
   * Set up the main event listener for tool execution completion
   */
  private setupToolExecutionListener(): void {
    // Remove existing listener if any
    if (this.eventListener) {
      document.removeEventListener('mcp:tool-execution-complete', this.eventListener);
    }

    // Create new event listener
    this.eventListener = (event: Event) => {
      this.handleToolExecutionComplete(event as CustomEvent<ToolExecutionCompleteDetail>);
    };

    // Add event listener to document
    document.addEventListener('mcp:tool-execution-complete', this.eventListener);

    if (this.statusEventListener) {
      document.removeEventListener('mcp:auto-status', this.statusEventListener);
    }
    this.statusEventListener = (event: Event) => {
      const detail = (event as CustomEvent<AutoHudState & { watchReply?: boolean }>).detail;
      if (!detail?.text) return;
      autoStatusHud.show(detail);
      if (detail.watchReply) {
        this.watchHostReplyCompletion();
      }
    };
    document.addEventListener('mcp:auto-status', this.statusEventListener);

    logger.debug('[AutomationService] Tool execution event listener registered');
  }

  /**
   * Set up listener for MCP state changes
   */
  private setupMCPStateListener(): void {
    // Listen for MCP connection state changes via the event bus
    eventBus.on('connection:status-changed', ({ status }) => {
      logger.debug('[AutomationService] MCP connection status changed:', status);
    });

    // Keep window.__mcpAutomationState immediately synchronized whenever preferences change
    eventBus.on('ui:preferences-updated', () => {
      void this.exposeAutomationStateToWindow();
    });
  }

  /**
   * Main handler for tool execution completion events
   */
  private async handleToolExecutionComplete(event: CustomEvent<ToolExecutionCompleteDetail>): Promise<void> {
    if (!event.detail) {
      logger.warn('[AutomationService] Tool execution complete event received without detail');
      return;
    }

    const detail = event.detail;
    logger.debug('[AutomationService] Tool execution complete event received:', detail);

    try {
      // Get current automation state from user preferences
      const automationState = await this.getAutomationState();
      
      if (!automationState) {
        logger.debug('[AutomationService] Could not get automation state, skipping automation');
        return;
      }

      // Update automation state on window for render_prescript access
      await this.exposeAutomationStateToWindow();

      logger.debug('[AutomationService] Current automation state:', automationState);

      // Handle Auto Execute (always run if enabled, independent of other actions)
      if (automationState.autoExecute) {
        this.handleAutoExecute(detail);
      }

      // Handle Auto Insert and Auto Submit logic
      // Skip auto-insert if skipAutoInsertCheck is true (for manual actions)
      const shouldAutoInsert = automationState.autoInsert && !detail.skipAutoInsertCheck;
      
      if (shouldAutoInsert) {
        const insertSuccess = await this.handleAutoInsert(detail);
        
        // Only proceed with auto submit if auto insert was successful
        // and auto submit is enabled. Coalesce so a multi-call batch submits once.
        if (insertSuccess && automationState.autoSubmit) {
          this.scheduleCoalescedSubmit(detail, automationState.autoSubmitDelay);
        }
      } else {
        logger.debug('[AutomationService] Auto Insert disabled, skipping insert and submit actions');
      }

    } catch (error) {
      logger.error('[AutomationService] Error handling tool execution complete:', error);
    }
  }

  /**
   * Get current automation state from user preferences store
   */
  private async getAutomationState(): Promise<AutomationState | null> {
    try {
      // Access the user preferences using the store reference
      if (!storeRefs.getUserPreferences) {
        logger.error('[AutomationService] Store access not initialized');
        return null;
      }

      const preferences = await storeRefs.getUserPreferences();
      
      // Extract automation settings from preferences
      return {
        autoInjectInstructions: preferences.autoInjectInstructions ?? true,
        autoInsert: preferences.autoInsert ?? true,
        autoSubmit: preferences.autoSubmit ?? true,
        autoExecute: preferences.autoExecute ?? true,
        autoInsertDelay: preferences.autoInsertDelay ?? 0,
        autoSubmitDelay: preferences.autoSubmitDelay ?? 1,
        autoExecuteDelay: preferences.autoExecuteDelay ?? 0,
        autoDiscovery: preferences.autoDiscovery !== false, // Default true when unset
      };
    } catch (error) {
      logger.error('[AutomationService] Error getting automation state:', error);
      return null;
    }
  }

  /**
   * Handle Auto Execute functionality
   * Currently just logs the execution, but extensible for future features
   */
  private async handleAutoExecute(detail: ToolExecutionCompleteDetail): Promise<void> {
    const preferences = await storeRefs.getUserPreferences?.();
    const delay = preferences?.autoExecuteDelay || 0;

    if (delay > 0) {
      logger.debug(`Auto Execute: Waiting ${delay} seconds before execution`);
      await new Promise(resolve => setTimeout(resolve, delay * 1000));
    }

    logger.debug('[AutomationService] Auto Execute: Tool execution completed', {
      functionName: detail.functionName,
      callId: detail.callId,
      hasResult: !!detail.result,
      isFileAttachment: detail.isFileAttachment,
      fileName: detail.fileName,
      appliedDelay: delay
    });

    // Emit event for potential future integrations
    // eventBus.emit('automation:execute-completed', {
    //   detail,
    //   timestamp: Date.now()
    // });
  }

  /**
   * Handle Auto Insert functionality
   * Inserts text or attaches files based on the execution result
   */
  private async handleAutoInsert(detail: ToolExecutionCompleteDetail): Promise<boolean> {
    const preferences = await storeRefs.getUserPreferences?.();
    const delay = preferences?.autoInsertDelay || 0;

    if (delay > 0) {
      logger.debug(`Auto Insert: Waiting ${delay} seconds before insertion`);
      await new Promise(resolve => setTimeout(resolve, delay * 1000));
    }

    logger.debug('[AutomationService] Handling auto insert', { appliedDelay: delay });

    // Additional safety check: Don't auto-insert if skipAutoInsertCheck is true
    if (detail.skipAutoInsertCheck) {
      logger.debug('[AutomationService] Skipping auto insert due to skipAutoInsertCheck flag');
      return false;
    }

    try {
      // Get current adapter from the adapter hook
      if (!storeRefs.getCurrentAdapterState) {
        logger.error('[AutomationService] Adapter store access not initialized');
        return false;
      }

      const { plugin: activePlugin, insertText, attachFile, isReady } = await storeRefs.getCurrentAdapterState();

      if (!isReady || !activePlugin) {
        logger.warn('[AutomationService] No active adapter available for auto insert');
        return false;
      }

      logger.debug('[AutomationService] Using adapter for auto insert:', activePlugin.name);

      // Handle file attachment
      if (detail.isFileAttachment && detail.file && attachFile) {
        logger.debug('[AutomationService] Auto inserting file:', detail.file.name);
        
        try {
          const success = await attachFile(detail.file);
          
          if (success) {
            logger.debug('[AutomationService] File attached successfully via auto insert');
            
            // Optionally insert confirmation text if provided
            if (detail.confirmationText && insertText) {
              logger.debug('[AutomationService] Inserting file confirmation text');
              // Small delay to ensure file attachment is processed
              setTimeout(async () => {
                try {
                  await insertText(detail.confirmationText!, { source: 'tool-result' });
                } catch (error) {
                  logger.error('[AutomationService] Error inserting confirmation text:', error);
                }
              }, 100);
            }
            
            return true;
          } else {
            logger.warn('[AutomationService] File attachment failed');
            return false;
          }
        } catch (attachError) {
          logger.error('[AutomationService] Error calling attachFile method:', attachError);
          logger.error('[AutomationService] attachFile context info:', {
            hasAttachFile: !!attachFile,
            attachFileType: typeof attachFile,
            activePluginName: activePlugin?.name,
            fileName: detail.file?.name
          });
          return false;
        }
      }
      
      // Handle text insertion
      else if (detail.result && insertText) {
        logger.debug('[AutomationService] Auto inserting text result');
        
        try {
          const success = await insertText(detail.result, { source: 'tool-result' });
          
          if (success) {
            logger.debug('[AutomationService] Text inserted successfully via auto insert');
            return true;
          } else {
            logger.warn('[AutomationService] Text insertion failed');
            return false;
          }
        } catch (insertError) {
          logger.error('[AutomationService] Error calling insertText method:', insertError);
          logger.error('[AutomationService] insertText context info:', {
            hasInsertText: !!insertText,
            insertTextType: typeof insertText,
            activePluginName: activePlugin?.name
          });
          return false;
        }
      }
      
      // No valid insertion method found
      else {
        logger.warn('[AutomationService] No valid insertion method found for auto insert', {
          hasResult: !!detail.result,
          isFileAttachment: detail.isFileAttachment,
          hasFile: !!detail.file,
          hasInsertText: !!insertText,
          hasAttachFile: !!attachFile
        });
        return false;
      }

    } catch (error) {
      logger.error('[AutomationService] Error during auto insert:', error);
      return false;
    }
  }

  /**
   * Scope DOM checks to the latest assistant response turn so a stale/zombie card
   * from an earlier turn can never hold future turns hostage.
   */
  private getLatestTurnScope(): ParentNode {
    const geminiTurns = document.querySelectorAll('model-response');
    if (geminiTurns.length > 0) {
      return geminiTurns[geminiTurns.length - 1];
    }
    const allBlocks = document.querySelectorAll('.function-block');
    if (allBlocks.length > 0) {
      const lastBlock = allBlocks[allBlocks.length - 1];
      const turn = lastBlock.closest('[data-message-author-role="assistant"], article, .conversation-turn');
      if (turn) return turn;
    }
    return document;
  }

  private isHostStillGenerating(): boolean {
    const stopSelectors = [
      'button.stop',
      'button[aria-label*="Stop generating"]',
      'button[aria-label*="Stop response"]',
      'button[aria-label*="停止回覆"]',
      'button[aria-label*="停止回應"]',
      'button[aria-label*="停止生成"]',
      'mat-icon[fonticon="stop"]',
      'mat-icon[data-mat-icon-name="stop"]',
    ].join(', ');
    const candidates = document.querySelectorAll<HTMLElement>(stopSelectors);
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.bottom > window.innerHeight - 260) {
        return true;
      }
    }
    return false;
  }

  private stopReplyWatcher(): void {
    if (this.replyWatchTimer !== null) {
      clearInterval(this.replyWatchTimer);
      this.replyWatchTimer = null;
    }
  }

  private watchHostReplyCompletion(): void {
    this.stopReplyWatcher();
    const start = Date.now();
    let sawGenerating = false;
    let quietTicks = 0;

    this.replyWatchTimer = window.setInterval(() => {
      // Another tool batch took over the HUD — hand off cleanly
      if (this.pendingSubmitTimer !== null || ((window as any).__mcpExecPending || 0) > 0) {
        this.stopReplyWatcher();
        return;
      }
      const scope = this.getLatestTurnScope();
      if (scope.querySelector('.function-block.exec-running')) {
        this.stopReplyWatcher();
        return;
      }

      const generating = this.isHostStillGenerating();
      if (generating) {
        sawGenerating = true;
        quietTicks = 0;
        return;
      }

      const elapsed = Date.now() - start;
      if (sawGenerating || elapsed > 5000) {
        quietTicks++;
        if (quietTicks >= 3) {
          this.stopReplyWatcher();
          autoStatusHud.show({
            tone: 'success',
            text: '全自動流程已完成',
            showElapsed: false,
            autoHideMs: 4000,
          });
        }
      }

      if (elapsed > 120000) {
        this.stopReplyWatcher();
        autoStatusHud.hide();
      }
    }, 600);
  }

  /**
   * Immediately flush and submit any queued tool results without waiting for remaining timers.
   */
  public async forceSubmitNow(): Promise<boolean> {
    if (this.pendingSubmitTimer !== null) {
      clearTimeout(this.pendingSubmitTimer);
      this.pendingSubmitTimer = null;
    }
    autoStatusHud.show({
      tone: 'working',
      text: '正在立即送出結果給 Gemini…',
    });
    return await this.handleAutoSubmit(this.lastDetailForSubmit || {});
  }

  /**
   * Coalesce auto-submit across a batch of tool results in the LATEST assistant turn.
   * Each result resets a quiet-period timer; the submit fires once nothing in the
   * latest turn is still running, queued, or streaming.
   */
  private scheduleCoalescedSubmit(detail: ToolExecutionCompleteDetail, autoSubmitDelay: number): void {
    this.stopReplyWatcher();
    this.lastDetailForSubmit = detail;

    if (this.pendingSubmitTimer !== null) {
      clearTimeout(this.pendingSubmitTimer);
      this.pendingSubmitTimer = null;
    } else {
      // First result of a new batch — start the hard-cap clock.
      this.submitDeferStart = Date.now();
      this.recoveryAttemptedForBatch = false;
    }

    const baseDelay = Math.max(400, (autoSubmitDelay || 0) * 1000);

    autoStatusHud.show({
      tone: 'waiting',
      text: `工具結果已就緒，${(baseDelay / 1000).toFixed(1)}s 後自動送出`,
      actionLabel: '立即送出',
      onAction: () => void this.forceSubmitNow(),
    });

    const check = () => {
      const scope = this.getLatestTurnScope();
      const running = !!scope.querySelector('.function-block.exec-running');
      const pending = ((window as any).__mcpExecPending || 0) > 0;
      const hostGenerating = this.isHostStillGenerating();
      const loadingBlocks = Array.from(scope.querySelectorAll<HTMLElement>('.function-block.function-loading'));
      const deferredMs = Date.now() - this.submitDeferStart;

      // If Gemini stopped streaming but a card in the latest turn is still stuck in
      // .function-loading after 2.5s, re-run renderFunctionCall once on its source <pre>
      // to recover any missed final chunk before waiting further.
      if (loadingBlocks.length > 0 && !hostGenerating && deferredMs > 2500 && !this.recoveryAttemptedForBatch) {
        this.recoveryAttemptedForBatch = true;
        const retriedSources = new Set<HTMLElement>();
        for (const card of loadingBlocks) {
          const src = (card as any)._mcpSource as HTMLPreElement | undefined;
          if (src && src.isConnected && !retriedSources.has(src)) {
            retriedSources.add(src);
            try {
              renderFunctionCall(src, { current: false });
            } catch (e) {
              logger.debug('[AutomationService] Stalled card recovery render failed:', e);
            }
          }
        }
      }

      const stillLoading = scope.querySelectorAll('.function-block.function-loading').length > 0;
      const streaming = stillLoading || hostGenerating;

      const panels = scope.querySelectorAll('.function-results-panel[data-call-id]');
      let expected = 0;
      let done = 0;
      panels.forEach(p => {
        const hasBody = !!p.querySelector('.function-result-success, .function-result-error');
        const block = p.closest('.function-block');
        const active = !!block && (
          block.classList.contains('exec-running') ||
          block.classList.contains('exec-success') ||
          block.classList.contains('exec-error') ||
          block.classList.contains('function-loading')
        );
        if (hasBody) done++;
        if (active || hasBody) expected++;
      });
      const resultsPending = done < expected;

      // Fast recovery cap: if no tool is running and Gemini is not generating, cap wait at 12s;
      // hard cap at 35s overall so nothing ever hangs silently for 60s.
      const softCapReached = deferredMs > 12000 && !running && !pending && !hostGenerating;
      const hardCapReached = deferredMs > 35000;
      const deferredTooLong = softCapReached || hardCapReached;

      if ((running || pending || streaming || resultsPending) && !deferredTooLong) {
        const totalEst = Math.max(expected, done + ((window as any).__mcpExecPending || 0));
        if (running || pending) {
          autoStatusHud.show({
            tone: 'working',
            text: `自動執行工具中 (${done}/${totalEst})…`,
          });
        } else if (hostGenerating) {
          autoStatusHud.show({
            tone: 'waiting',
            text: `等待 Gemini 輸出完畢 (${done}/${totalEst})…`,
            actionLabel: '立即送出',
            onAction: () => void this.forceSubmitNow(),
          });
        } else {
          autoStatusHud.show({
            tone: 'warning',
            text: `等待未完成卡片 (${done}/${totalEst})，將自動續跑`,
            actionLabel: '立即送出',
            onAction: () => void this.forceSubmitNow(),
          });
        }

        this.pendingSubmitTimer = window.setTimeout(check, 500);
        return;
      }

      this.pendingSubmitTimer = null;
      autoStatusHud.show({
        tone: 'working',
        text: `已收齊 ${done} 筆結果，正在自動送出…`,
      });
      void this.handleAutoSubmit(detail);
    };

    this.pendingSubmitTimer = window.setTimeout(check, baseDelay);
  }

  /**
   * Handle Auto Submit functionality
   * Submits the current form after auto insertion
   */
  private async handleAutoSubmit(detail: ToolExecutionCompleteDetail): Promise<boolean> {
    logger.debug('[AutomationService] Handling auto submit (coalesced delay already elapsed)');

    try {
      // Get current adapter from the adapter hook
      if (!storeRefs.getCurrentAdapterState) {
        logger.error('[AutomationService] Adapter store access not initialized');
        return false;
      }

      const { plugin: activePlugin, submitForm, isReady } = await storeRefs.getCurrentAdapterState();

      if (!isReady || !activePlugin || !submitForm) {
        logger.warn('[AutomationService] No active adapter or submit capability available for auto submit');
        return false;
      }

      logger.debug('[AutomationService] Using adapter for auto submit:', activePlugin.name);

      // Brief settle pause so queued chips / editor DOM are ready
      await new Promise(resolve => setTimeout(resolve, 250));

      try {
        const success = await submitForm();
        
        if (success) {
          logger.debug('[AutomationService] Form submitted successfully via auto submit');
          autoStatusHud.show({
            tone: 'working',
            text: '已自動送出，等待 Gemini 回覆…',
          });
          this.watchHostReplyCompletion();
          return true;
        } else {
          logger.warn('[AutomationService] Form submission failed');
          autoStatusHud.show({
            tone: 'error',
            text: '自動送出失敗，請手動按送出或重試',
            actionLabel: '重試送出',
            onAction: () => void this.forceSubmitNow(),
            autoHideMs: 12000,
          });
          return false;
        }
      } catch (submitError) {
        logger.error('[AutomationService] Error calling submitForm method:', submitError);
        logger.error('[AutomationService] submitForm context info:', {
          hasSubmitForm: !!submitForm,
          submitFormType: typeof submitForm,
          activePluginName: activePlugin?.name
        });
        return false;
      }

    } catch (error) {
      logger.error('[AutomationService] Error during auto submit:', error);
      return false;
    }
  }

  /**
   * Check if automation service is initialized
   */
  public isServiceInitialized(): boolean {
    return this.isInitialized;
  }

  /**
   * Get current automation state (public method for external access)
   */
  public async getCurrentAutomationState(): Promise<AutomationState | null> {
    return await this.getAutomationState();
  }

  /**
   * Force trigger automation for testing/debugging purposes
   */
  public async triggerTestAutomation(detail: ToolExecutionCompleteDetail): Promise<void> {
    logger.debug('[AutomationService] Triggering test automation');
    await this.handleToolExecutionComplete(new CustomEvent('mcp:tool-execution-complete', { detail }));
  }

  /**
   * Expose current automation state to window object for access by render_prescript
   */
  private async exposeAutomationStateToWindow(): Promise<void> {
    try {
      const automationState = await this.getAutomationState();
      if (automationState) {
        (window as any).__mcpAutomationState = automationState;
        logger.debug('[AutomationService] Exposed automation state to window:', automationState);
      }
    } catch (error) {
      logger.error('[AutomationService] Error exposing automation state to window:', error);
    }
  }

  /**
   * Update automation state on window object when preferences change
   */
  public async updateAutomationStateOnWindow(): Promise<void> {
    await this.exposeAutomationStateToWindow();
  }
}

// Export singleton instance
export const automationService = AutomationService.getInstance();

// Export initialization function for easy setup
export async function initializeAutomationService(): Promise<void> {
  await automationService.initialize();
}

// Export cleanup function
export function cleanupAutomationService(): void {
  automationService.cleanup();
}

// Default export for convenience
export default automationService;

// Development utilities
if (typeof window !== 'undefined' && process.env.NODE_ENV === 'development') {
  // Expose automation service for debugging
  (window as any).__automationService = {
    service: automationService,
    getState: async () => await automationService.getCurrentAutomationState(),
    testAutoInsert: async (text: string) => {
      return automationService.triggerTestAutomation({
        result: text,
        isFileAttachment: false,
        skipAutoInsertCheck: false
      });
    },
    testAutoSubmit: async () => {
      return automationService.triggerTestAutomation({
        result: 'Test result for auto submit',
        isFileAttachment: false,
        skipAutoInsertCheck: true // Force insert so submit can run
      });
    },
    testFileAttachment: async (fileName: string = 'test.txt', content: string = 'Test file content') => {
      const file = new File([content], fileName, { type: 'text/plain' });
      return automationService.triggerTestAutomation({
        isFileAttachment: true,
        file,
        fileName,
        confirmationText: `File ${fileName} attached successfully`,
        skipAutoInsertCheck: false
      });
    }
  };
  
  logger.debug('[AutomationService] Debug utilities exposed on window.__automationService');
}
