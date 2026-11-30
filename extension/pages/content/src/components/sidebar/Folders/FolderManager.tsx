import type React from 'react';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useWorkspaceStore, type WorkspaceFolderEntry } from '@src/stores/workspace.store';
import { Icon } from '../ui';
import { cn } from '@src/lib/utils';

interface FolderManagerProps {
  adapter: {
    insertTextIntoInput?: (text: string) => Promise<boolean> | boolean;
  };
  isConnected: boolean;
}

interface TreeNodeProps {
  entry: WorkspaceFolderEntry;
  depth: number;
  expandedPaths: Set<string>;
  childrenMap: Record<string, WorkspaceFolderEntry[]>;
  loadingPaths: Set<string>;
  allowedFolders: string[];
  focusFolder: string | null;
  isSyncing: boolean;
  searchTerm: string;
  onToggleExpand: (path: string) => void;
  onToggleCheck: (path: string) => void;
  onSetFocus: (path: string) => void;
}

const isInheritedAllow = (path: string, allowedFolders: string[]): boolean =>
  allowedFolders.some(allowed => allowed !== path && path.startsWith(`${allowed}/`));

const FolderTreeNode: React.FC<TreeNodeProps> = ({
  entry,
  depth,
  expandedPaths,
  childrenMap,
  loadingPaths,
  allowedFolders,
  focusFolder,
  isSyncing,
  searchTerm,
  onToggleExpand,
  onToggleCheck,
  onSetFocus,
}) => {
  const isExpanded = expandedPaths.has(entry.path);
  const isLoading = loadingPaths.has(entry.path);
  const isDirectAllowed = allowedFolders.includes(entry.path);
  const isInherited = isInheritedAllow(entry.path, allowedFolders);
  const isEffectiveAllowed = isDirectAllowed || isInherited;
  const isFocus = focusFolder === entry.path;

  const rawChildren = childrenMap[entry.path] || [];
  const term = searchTerm.trim().toLowerCase();

  // When searching, show node if its name/path matches OR any loaded descendant matches
  const visibleChildren = useMemo(() => {
    if (!term) return rawChildren;
    return rawChildren.filter(
      child =>
        child.name.toLowerCase().includes(term) ||
        child.path.toLowerCase().includes(term) ||
        (childrenMap[child.path] || []).some(gc => gc.name.toLowerCase().includes(term)),
    );
  }, [rawChildren, term, childrenMap]);

  return (
    <div>
      <div
        className={cn(
          'flex items-center gap-1.5 py-1.5 pr-2 rounded-md text-xs transition-colors group',
          isFocus
            ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/70'
            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 border border-transparent',
        )}
        style={{ paddingLeft: `${8 + depth * 14}px` }}>
        {/* Expand chevron */}
        <button
          type="button"
          onClick={() => entry.hasSubfolders && onToggleExpand(entry.path)}
          disabled={!entry.hasSubfolders}
          title={entry.hasSubfolders ? (isExpanded ? '收合子目錄' : '展開子目錄') : '無子目錄'}
          className={cn(
            'w-4 h-4 flex items-center justify-center rounded text-slate-400 flex-shrink-0',
            entry.hasSubfolders
              ? 'hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer'
              : 'opacity-25 cursor-default',
          )}>
          {isLoading ? (
            <span className="w-2.5 h-2.5 rounded-full border-2 border-slate-400 border-t-transparent animate-spin" />
          ) : (
            <Icon
              name="chevron-right"
              size="xs"
              className={cn('transition-transform duration-150', isExpanded ? 'rotate-90' : '')}
            />
          )}
        </button>

        {/* Access checkbox */}
        <input
          type="checkbox"
          checked={isEffectiveAllowed}
          disabled={isSyncing || isInherited}
          title={
            isInherited
              ? '已由上層勾選目錄繼承授權（取消上層勾選即可個別控制）'
              : isDirectAllowed
                ? '取消授權此目錄'
                : '授權 Gemini 存取此目錄（含所有深層子目錄與檔案）'
          }
          onChange={() => onToggleCheck(entry.path)}
          className={cn(
            'h-3.5 w-3.5 rounded flex-shrink-0',
            isInherited ? 'accent-emerald-400 opacity-60 cursor-not-allowed' : 'accent-emerald-600 cursor-pointer',
          )}
        />

        {/* Folder name + count */}
        <button
          type="button"
          onClick={() => entry.hasSubfolders && onToggleExpand(entry.path)}
          className="flex items-center gap-1 min-w-0 flex-1 text-left"
          title={entry.path}>
          <span
            className={cn(
              'truncate font-medium',
              isFocus
                ? 'text-emerald-800 dark:text-emerald-300'
                : isEffectiveAllowed
                  ? 'text-slate-800 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400',
            )}>
            {entry.name}
          </span>
          {entry.fileCount > 0 && (
            <span className="text-[10px] text-slate-400 dark:text-slate-500 flex-shrink-0 tabular-nums">
              ({entry.fileCount})
            </span>
          )}
        </button>

        {/* Pin / Base Focus action */}
        <button
          type="button"
          disabled={isSyncing}
          onClick={e => {
            e.stopPropagation();
            onSetFocus(entry.path);
          }}
          title={isFocus ? '目前對話基準目錄' : '設為對話基準目錄（自動授權並載入專案脈絡）'}
          className={cn(
            'px-1.5 py-0.5 rounded text-[10px] font-medium flex-shrink-0 transition-colors',
            isFocus
              ? 'bg-emerald-600 text-white'
              : 'opacity-70 group-hover:opacity-100 text-slate-500 hover:text-emerald-700 hover:bg-emerald-100 dark:text-slate-400 dark:hover:text-emerald-300 dark:hover:bg-emerald-900/50',
          )}>
          {isFocus ? '基準 ✓' : '設為基準'}
        </button>
      </div>

      {isExpanded && visibleChildren.length > 0 && (
        <div className="space-y-0.5 mt-0.5">
          {visibleChildren.map(child => (
            <FolderTreeNode
              key={child.path}
              entry={child}
              depth={depth + 1}
              expandedPaths={expandedPaths}
              childrenMap={childrenMap}
              loadingPaths={loadingPaths}
              allowedFolders={allowedFolders}
              focusFolder={focusFolder}
              isSyncing={isSyncing}
              searchTerm={searchTerm}
              onToggleExpand={onToggleExpand}
              onToggleCheck={onToggleCheck}
              onSetFocus={onSetFocus}
            />
          ))}
        </div>
      )}
    </div>
  );
};

const FolderManager: React.FC<FolderManagerProps> = ({ adapter, isConnected }) => {
  const {
    allowedFolders,
    focusFolder,
    focusContextText,
    includeFocusContext,
    lockConfigToolFromAI,
    isSyncing,
    syncError,
    listSubfolders,
    toggleFolderAccess,
    setFocusFolder,
    setIncludeFocusContext,
    setLockConfigToolFromAI,
    refreshFocusContext,
    syncWithServer,
    revokeAllFolders,
    getPromptContextBlock,
  } = useWorkspaceStore();

  const [rootFolders, setRootFolders] = useState<WorkspaceFolderEntry[]>([]);
  const [childrenMap, setChildrenMap] = useState<Record<string, WorkspaceFolderEntry[]>>({});
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set(['/workspace/github']));
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState('');
  const [treeError, setTreeError] = useState<string | null>(null);
  const [injectStatus, setInjectStatus] = useState<'idle' | 'done' | 'error'>('idle');
  const [isLoadingTree, setIsLoadingTree] = useState(false);

  const loadFolderChildren = useCallback(
    async (parentPath: string) => {
      setLoadingPaths(prev => new Set(prev).add(parentPath));
      try {
        const list = await listSubfolders(parentPath);
        setChildrenMap(prev => ({ ...prev, [parentPath]: list }));
      } catch (err) {
        setTreeError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingPaths(prev => {
          const next = new Set(prev);
          next.delete(parentPath);
          return next;
        });
      }
    },
    [listSubfolders],
  );

  const refreshTree = useCallback(async () => {
    if (!isConnected) return;
    setIsLoadingTree(true);
    setTreeError(null);
    try {
      const roots = await listSubfolders('/workspace');
      setRootFolders(roots);

      // Auto-expand /workspace/github so repos are immediately visible
      const hasGithub = roots.some(r => r.path === '/workspace/github');
      const toExpand = new Set(expandedPaths);
      if (hasGithub) toExpand.add('/workspace/github');

      const loadPromises = Array.from(toExpand)
        .filter(p => p === '/workspace/github' || roots.some(r => p.startsWith(r.path)))
        .map(p => loadFolderChildren(p));
      await Promise.all(loadPromises);
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingTree(false);
    }
  }, [isConnected, listSubfolders, loadFolderChildren, expandedPaths]);

  // Initial load & server sync when connected
  useEffect(() => {
    if (!isConnected) return;
    void (async () => {
      await syncWithServer();
      await refreshTree();
    })();
  }, [isConnected]);

  const handleToggleExpand = useCallback(
    async (path: string) => {
      const next = new Set(expandedPaths);
      if (next.has(path)) {
        next.delete(path);
        setExpandedPaths(next);
      } else {
        next.add(path);
        setExpandedPaths(next);
        if (!childrenMap[path]) {
          await loadFolderChildren(path);
        }
      }
    },
    [expandedPaths, childrenMap, loadFolderChildren],
  );

  const handleInjectFocusIntoCurrentChat = useCallback(async () => {
    if (!focusFolder) return;
    try {
      await refreshFocusContext(focusFolder);
      const block = getPromptContextBlock();
      if (!block || !adapter.insertTextIntoInput) {
        setInjectStatus('error');
        setTimeout(() => setInjectStatus('idle'), 2000);
        return;
      }
      const message = `請將以下工作區資料夾脈絡作為接下來對話的基準（你對授權目錄下任意深度的檔案皆可讀寫）：\n\n${block}`;
      await adapter.insertTextIntoInput(message);
      setInjectStatus('done');
      setTimeout(() => setInjectStatus('idle'), 2000);
    } catch {
      setInjectStatus('error');
      setTimeout(() => setInjectStatus('idle'), 2000);
    }
  }, [focusFolder, refreshFocusContext, getPromptContextBlock, adapter]);

  const filteredRoots = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return rootFolders;
    return rootFolders.filter(root => {
      if (root.name.toLowerCase().includes(term) || root.path.toLowerCase().includes(term)) return true;
      const children = childrenMap[root.path] || [];
      return children.some(
        c =>
          c.name.toLowerCase().includes(term) ||
          c.path.toLowerCase().includes(term) ||
          (childrenMap[c.path] || []).some(gc => gc.name.toLowerCase().includes(term)),
      );
    });
  }, [rootFolders, childrenMap, searchTerm]);

  const focusShortName = focusFolder ? focusFolder.split('/').filter(Boolean).pop() || focusFolder : null;

  return (
    <div className="space-y-3 pt-1 pb-4">
      {/* Active Focus Folder Card */}
      <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            對話基準目錄 (Focus)
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            已授權 {allowedFolders.length} 個目錄
          </span>
        </div>

        {focusFolder ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0" />
              <span
                className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate"
                title={focusFolder}>
                {focusShortName}
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate" title={focusFolder}>
              {focusFolder}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              新對話第一句將自動帶入此目錄結構，Gemini 可遞迴讀寫最底層所有檔案。
            </p>
            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                disabled={!isConnected || isSyncing}
                onClick={handleInjectFocusIntoCurrentChat}
                className="flex-1 h-7 px-2.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors">
                {injectStatus === 'done'
                  ? '已載入至輸入框 ✓'
                  : injectStatus === 'error'
                    ? '載入失敗'
                    : '載入此目錄到目前對話'}
              </button>
              <button
                type="button"
                disabled={!isConnected || isSyncing}
                onClick={() => void refreshFocusContext(focusFolder)}
                title="重新掃描基準目錄結構與 README"
                className="h-7 px-2 rounded-md text-xs border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 disabled:opacity-50">
                <Icon name="refresh" size="xs" />
              </button>
            </div>
            {focusContextText && (
              <div className="text-[10px] text-emerald-700/80 dark:text-emerald-400/80">
                已就緒：目錄概覽 {focusContextText.length.toLocaleString()} 字元
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            目前未授權任何資料夾（已鎖定）。請於下方勾選資料夾或點「設為基準」。
          </p>
        )}
      </div>

      {/* Error Banner */}
      {(syncError || treeError) && (
        <div className="rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300">
          {syncError || treeError}
        </div>
      )}

      {/* Search + Actions */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="搜尋資料夾名稱..."
              className="w-full h-8 pl-7 pr-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <span className="absolute left-2 top-2 text-slate-400 pointer-events-none">
              <Icon name="search" size="xs" />
            </span>
          </div>
          <button
            type="button"
            disabled={!isConnected || isLoadingTree}
            onClick={() => void refreshTree()}
            title="重新整理資料夾清單"
            className="h-8 px-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50">
            <Icon name="refresh" size="xs" className={isLoadingTree ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            disabled={!isConnected || isSyncing || allowedFolders.length === 0}
            onClick={() => void revokeAllFolders()}
            title="取消全部資料夾授權（鎖定存取）"
            className="h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 disabled:opacity-40">
            全鎖
          </button>
        </div>

        {/* Folder Tree Card */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 max-h-[340px] overflow-y-auto space-y-0.5">
          {!isConnected ? (
            <div className="py-6 text-center text-xs text-slate-400">尚未連線至本機 Docker MCP</div>
          ) : isLoadingTree && rootFolders.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">正在讀取 `/workspace` 資料夾…</div>
          ) : filteredRoots.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">找不到符合的資料夾</div>
          ) : (
            filteredRoots.map(entry => (
              <FolderTreeNode
                key={entry.path}
                entry={entry}
                depth={0}
                expandedPaths={expandedPaths}
                childrenMap={childrenMap}
                loadingPaths={loadingPaths}
                allowedFolders={allowedFolders}
                focusFolder={focusFolder}
                isSyncing={isSyncing}
                searchTerm={searchTerm}
                onToggleExpand={handleToggleExpand}
                onToggleCheck={path => void toggleFolderAccess(path)}
                onSetFocus={path => void setFocusFolder(path)}
              />
            ))
          )}
        </div>
      </div>

      {/* Authorized List Summary */}
      {allowedFolders.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            目前允許路徑（即時同步至容器）
          </div>
          <div className="flex flex-wrap gap-1">
            {allowedFolders.map(folder => (
              <span
                key={folder}
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono border',
                  folder === focusFolder
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300',
                )}>
                <span className="truncate max-w-[210px]" title={folder}>
                  {folder.replace(/^\/workspace\//, '')}
                </span>
                <button
                  type="button"
                  onClick={() => void toggleFolderAccess(folder)}
                  className="text-slate-400 hover:text-rose-500 ml-0.5"
                  title="移除此資料夾權限">
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Behavior Switches */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 space-y-2 text-xs">
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={includeFocusContext}
            onChange={e => setIncludeFocusContext(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 rounded accent-emerald-600"
          />
          <div>
            <div className="font-medium text-slate-700 dark:text-slate-200">自動帶入基準目錄脈絡</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              自動將授權路徑與目錄結構寫入 MCP 指令，發問免手打路徑
            </div>
          </div>
        </label>
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={lockConfigToolFromAI}
            onChange={e => setLockConfigToolFromAI(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 rounded accent-emerald-600"
          />
          <div>
            <div className="font-medium text-slate-700 dark:text-slate-200">鎖定僅由側欄管理權限</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              對 Gemini 隱藏 set_config_value，防止 AI 自行放寬目錄權限
            </div>
          </div>
        </label>
      </div>
    </div>
  );
};

export default FolderManager;
