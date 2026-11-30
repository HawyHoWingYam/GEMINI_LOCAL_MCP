import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { mcpClient } from '../core/mcp-client';
import { createLogger } from '@extension/shared/lib/logger';

const logger = createLogger('useWorkspaceStore');

export const LOCKED_SENTINEL_DIR = '/workspace/.locked';
export const DEFAULT_ALLOWED_FOLDERS = ['/workspace/docs'];

export interface WorkspaceFolderEntry {
  name: string;
  path: string;
  hasSubfolders: boolean;
  fileCount: number;
}

export interface WorkspaceState {
  allowedFolders: string[];
  focusFolder: string | null;
  focusContextText: string;
  includeFocusContext: boolean;
  lockConfigToolFromAI: boolean;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;

  // Actions
  setAllowedFolders: (folders: string[]) => Promise<boolean>;
  toggleFolderAccess: (folderPath: string) => Promise<boolean>;
  setFocusFolder: (folderPath: string | null) => Promise<void>;
  setIncludeFocusContext: (enabled: boolean) => void;
  setLockConfigToolFromAI: (enabled: boolean) => void;
  listSubfolders: (parentPath?: string) => Promise<WorkspaceFolderEntry[]>;
  refreshFocusContext: (targetPath?: string | null) => Promise<string>;
  syncWithServer: () => Promise<void>;
  revokeAllFolders: () => Promise<boolean>;
  getPromptContextBlock: () => string;
}

export function isInternalAdminTool(toolName: string): boolean {
  return toolName.startsWith('workspace-admin.');
}

export function isToolHiddenFromAI(toolName: string, lockConfigToolFromAI: boolean): boolean {
  if (isInternalAdminTool(toolName)) return true;
  if (lockConfigToolFromAI && (toolName === 'desktop-commander.set_config_value' || toolName === 'set_config_value')) {
    return true;
  }
  return false;
}

function normalizeFolderPath(p: string): string {
  const cleaned = p.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return cleaned || '/workspace';
}

function dedupeFolders(folders: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of folders) {
    if (!raw || raw === LOCKED_SENTINEL_DIR) continue;
    const norm = normalizeFolderPath(raw);
    if (!norm.startsWith('/workspace')) continue;
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function extractToolResultText(res: any): string {
  if (!res) return '';
  if (typeof res === 'string') return res;
  if (Array.isArray(res.content)) {
    return res.content
      .filter((item: any) => item?.type === 'text' && typeof item.text === 'string')
      .map((item: any) => item.text)
      .join('\n');
  }
  if (typeof res.text === 'string') return res.text;
  try {
    return JSON.stringify(res);
  } catch {
    return String(res);
  }
}

function notifyWorkspaceChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent('mcp:workspace-folders-changed'));
  } catch {
    // Ignore outside browser context
  }
}

export function buildWorkspacePromptBlock(state: {
  allowedFolders: string[];
  focusFolder: string | null;
  focusContextText: string;
  includeFocusContext: boolean;
}): string {
  if (!state.includeFocusContext) return '';

  const allowed = dedupeFolders(state.allowedFolders);
  if (allowed.length === 0) {
    return [
      '<workspace_context>',
      'LOCAL WORKSPACE ACCESS STATUS: Currently LOCKED (0 folders authorized).',
      'Inform the user to check at least one folder in the MCP SuperAssistant "Folders" sidebar tab before accessing local files.',
      '</workspace_context>',
    ].join('\n');
  }

  const focus = state.focusFolder && allowed.some(a => state.focusFolder === a || state.focusFolder!.startsWith(`${a}/`))
    ? state.focusFolder
    : allowed[0];

  const folderLines = allowed.map(f =>
    f === focus ? `- ${f}  [ACTIVE FOCUS FOLDER — primary basis for this conversation]` : `- ${f}`,
  );

  const lines = [
    '<workspace_context>',
    'AUTHORIZED LOCAL WORKSPACE FOLDERS (recursive read/write access to ALL nested subdirectories and deepest files):',
    ...folderLines,
    '',
    'WORKSPACE GROUNDING RULES:',
    `- Base this conversation on the ACTIVE FOCUS FOLDER: ${focus}`,
    '- When the user refers to "this project", "this folder", "the codebase", or local files without giving an absolute path, default to the ACTIVE FOCUS FOLDER.',
    '- The directory overview below is only a top-level map for fast orientation; it does NOT restrict depth. Use desktop-commander.list_directory, desktop-commander.start_search, desktop-commander.read_file, desktop-commander.write_file, and desktop-commander.edit_block to inspect and read/write files at ANY depth (including the deepest nested files) as needed.',
    '- Never attempt to read or modify paths outside the authorized folders listed above.',
  ];

  if (state.focusContextText && state.focusContextText.trim()) {
    lines.push('', state.focusContextText.trim());
  }

  lines.push('</workspace_context>');
  return lines.join('\n');
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      allowedFolders: [...DEFAULT_ALLOWED_FOLDERS],
      focusFolder: DEFAULT_ALLOWED_FOLDERS[0],
      focusContextText: '',
      includeFocusContext: true,
      lockConfigToolFromAI: true,
      isSyncing: false,
      lastSyncedAt: null,
      syncError: null,

      listSubfolders: async (parentPath = '/workspace'): Promise<WorkspaceFolderEntry[]> => {
        if (!mcpClient.isReady()) return [];
        try {
          const res = await mcpClient.callTool('workspace-admin.list_folders', { path: parentPath });
          const text = extractToolResultText(res);
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed?.folders)) {
            return parsed.folders as WorkspaceFolderEntry[];
          }
          return [];
        } catch (error) {
          logger.warn(`[WorkspaceStore] listSubfolders(${parentPath}) failed:`, error);
          throw error;
        }
      },

      refreshFocusContext: async (targetPath?: string | null): Promise<string> => {
        const state = get();
        const target = targetPath !== undefined ? targetPath : state.focusFolder;
        if (!target || !mcpClient.isReady()) {
          set({ focusContextText: '' });
          notifyWorkspaceChanged();
          return '';
        }

        try {
          const res = await mcpClient.callTool('workspace-admin.get_folder_context', {
            paths: [target],
            maxDepth: 3,
            maxEntries: 140,
            includeReadme: true,
          });
          const text = extractToolResultText(res);
          const parsed = JSON.parse(text);
          const summaryText = typeof parsed?.summaryText === 'string' ? parsed.summaryText : '';
          set({ focusContextText: summaryText });
          notifyWorkspaceChanged();
          return summaryText;
        } catch (error) {
          logger.warn(`[WorkspaceStore] refreshFocusContext(${target}) failed:`, error);
          return get().focusContextText;
        }
      },

      setAllowedFolders: async (folders: string[]): Promise<boolean> => {
        const cleaned = dedupeFolders(folders);
        const serverValue = cleaned.length > 0 ? cleaned : [LOCKED_SENTINEL_DIR];

        set({ isSyncing: true, syncError: null });
        try {
          await mcpClient.callTool('desktop-commander.set_config_value', {
            key: 'allowedDirectories',
            value: serverValue,
          });

          const prevFocus = get().focusFolder;
          const focusStillAllowed =
            !!prevFocus && cleaned.some(dir => prevFocus === dir || prevFocus.startsWith(`${dir}/`));
          const nextFocus = focusStillAllowed ? prevFocus : (cleaned[0] ?? null);

          set({
            allowedFolders: cleaned,
            focusFolder: nextFocus,
            isSyncing: false,
            lastSyncedAt: Date.now(),
            syncError: null,
          });

          if (nextFocus !== prevFocus || !get().focusContextText) {
            await get().refreshFocusContext(nextFocus);
          } else {
            notifyWorkspaceChanged();
          }

          return true;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          logger.error('[WorkspaceStore] Failed to update allowedDirectories:', error);
          set({ isSyncing: false, syncError: msg });
          return false;
        }
      },

      toggleFolderAccess: async (folderPath: string): Promise<boolean> => {
        const norm = normalizeFolderPath(folderPath);
        const current = get().allowedFolders;
        const exists = current.includes(norm);
        const next = exists ? current.filter(p => p !== norm) : [...current, norm];
        return await get().setAllowedFolders(next);
      },

      setFocusFolder: async (folderPath: string | null): Promise<void> => {
        if (!folderPath) {
          set({ focusFolder: null, focusContextText: '' });
          notifyWorkspaceChanged();
          return;
        }

        const norm = normalizeFolderPath(folderPath);
        const current = get().allowedFolders;
        const alreadyCovered = current.some(dir => norm === dir || norm.startsWith(`${dir}/`));

        // Automatically authorize the folder if not already covered by an allowed path
        if (!alreadyCovered) {
          const ok = await get().setAllowedFolders([...current, norm]);
          if (!ok) return;
        }

        set({ focusFolder: norm });
        await get().refreshFocusContext(norm);
      },

      setIncludeFocusContext: (enabled: boolean) => {
        set({ includeFocusContext: enabled });
        notifyWorkspaceChanged();
      },

      setLockConfigToolFromAI: (enabled: boolean) => {
        set({ lockConfigToolFromAI: enabled });
        notifyWorkspaceChanged();
      },

      revokeAllFolders: async (): Promise<boolean> => {
        return await get().setAllowedFolders([]);
      },

      syncWithServer: async (): Promise<void> => {
        if (!mcpClient.isReady()) return;
        set({ isSyncing: true, syncError: null });
        try {
          const saved = dedupeFolders(get().allowedFolders);
          if (saved.length > 0) {
            // Re-apply user's persisted folder selection to the container after restarts
            await mcpClient.callTool('desktop-commander.set_config_value', {
              key: 'allowedDirectories',
              value: saved,
            });
            const focus = get().focusFolder && saved.some(d => get().focusFolder === d || get().focusFolder!.startsWith(`${d}/`))
              ? get().focusFolder
              : saved[0];
            set({ allowedFolders: saved, focusFolder: focus, isSyncing: false, lastSyncedAt: Date.now() });
            await get().refreshFocusContext(focus);
            return;
          }

          // Fallback: adopt server's current allowedDirectories if user has none saved
          const cfgRes = await mcpClient.callTool('desktop-commander.get_config', {});
          const cfgText = extractToolResultText(cfgRes);
          const match = cfgText.match(/\{[\s\S]*\}/);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (Array.isArray(parsed?.allowedDirectories)) {
              const serverDirs = dedupeFolders(parsed.allowedDirectories);
              const focus = serverDirs[0] ?? null;
              set({ allowedFolders: serverDirs, focusFolder: focus, isSyncing: false, lastSyncedAt: Date.now() });
              await get().refreshFocusContext(focus);
              return;
            }
          }
          set({ isSyncing: false, lastSyncedAt: Date.now() });
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          logger.warn('[WorkspaceStore] syncWithServer failed:', error);
          set({ isSyncing: false, syncError: msg });
        }
      },

      getPromptContextBlock: (): string => {
        const s = get();
        return buildWorkspacePromptBlock(s);
      },
    }),
    {
      name: 'mcp-local-workspace-folders',
      storage: createJSONStorage(() => localStorage),
      partialize: state => ({
        allowedFolders: state.allowedFolders,
        focusFolder: state.focusFolder,
        includeFocusContext: state.includeFocusContext,
        lockConfigToolFromAI: state.lockConfigToolFromAI,
      }),
    },
  ),
);
