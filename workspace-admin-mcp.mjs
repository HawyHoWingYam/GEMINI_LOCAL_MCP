#!/usr/bin/env node
/**
 * Lightweight, zero-dependency, read-only MCP stdio server for workspace folder browsing
 * and Focus Folder context overview generation. Strictly confined to /workspace.
 * Hidden from Gemini prompts by the browser extension; intended for sidebar UI admin only.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const WORKSPACE_ROOT = path.resolve('/workspace');
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'dist',
  'build',
  'out',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  '.DS_Store',
]);
const SENSITIVE_NAME_RE =
  /(^\.env(\.|$)|\.pem$|\.key$|\.p12$|\.pfx$|^id_rsa|^id_ed25519|credentials?\.json$|secrets?\.(json|ya?ml|toml|env)$)/i;

function resolveSafeWorkspacePath(inputPath) {
  const raw = typeof inputPath === 'string' && inputPath.trim() ? inputPath.trim() : WORKSPACE_ROOT;
  const normalized = path.posix.normalize(raw.startsWith('/') ? raw : path.posix.join(WORKSPACE_ROOT, raw));
  const resolved = path.resolve(normalized);
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error(`Path outside /workspace is not allowed: ${raw}`);
  }
  if (fs.existsSync(resolved)) {
    const real = fs.realpathSync(resolved);
    const realRoot = fs.existsSync(WORKSPACE_ROOT) ? fs.realpathSync(WORKSPACE_ROOT) : WORKSPACE_ROOT;
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      throw new Error(`Symlink escapes /workspace: ${raw}`);
    }
  }
  return resolved;
}

function listChildFolders(targetPath) {
  const safePath = resolveSafeWorkspacePath(targetPath);
  if (!fs.existsSync(safePath)) {
    return { path: safePath, exists: false, folders: [] };
  }
  const entries = fs.readdirSync(safePath, { withFileTypes: true });
  const folders = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;

    const fullPath = path.posix.join(safePath, entry.name);
    let hasSubfolders = false;
    let fileCount = 0;

    try {
      const subEntries = fs.readdirSync(fullPath, { withFileTypes: true });
      for (const sub of subEntries) {
        if (sub.name.startsWith('.') || IGNORED_DIRS.has(sub.name)) continue;
        if (sub.isDirectory()) {
          hasSubfolders = true;
        } else if (sub.isFile() && !SENSITIVE_NAME_RE.test(sub.name)) {
          fileCount++;
        }
      }
    } catch {
      // Unreadable directory — still list it safely
    }

    folders.push({
      name: entry.name,
      path: fullPath,
      hasSubfolders,
      fileCount,
    });
  }

  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return { path: safePath, exists: true, folders };
}

function buildDirectoryTree(rootPath, maxDepth = 3, maxEntries = 140) {
  const lines = [];
  let count = 0;
  let omitted = 0;

  function walk(dirPath, depth, prefix) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    const filtered = entries
      .filter(e => {
        if (e.isDirectory()) {
          return !e.name.startsWith('.') && !IGNORED_DIRS.has(e.name);
        }
        return !SENSITIVE_NAME_RE.test(e.name) && e.name !== '.DS_Store' && e.name !== 'Thumbs.db';
      })
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });

    for (const entry of filtered) {
      if (count >= maxEntries) {
        omitted++;
        continue;
      }
      count++;
      const suffix = entry.isDirectory() ? '/' : '';
      lines.push(`${prefix}${entry.name}${suffix}`);
      if (entry.isDirectory() && depth < maxDepth) {
        walk(path.posix.join(dirPath, entry.name), depth + 1, `${prefix}  `);
      }
    }
  }

  walk(rootPath, 1, '  ');
  if (omitted > 0) {
    lines.push(`  ... (+${omitted} more entries omitted from overview; use list_directory or start_search to inspect deeper)`);
  }
  return lines.join('\n');
}

function readRootReadmeExcerpt(folderPath, maxChars = 2200) {
  const candidates = ['README.md', 'readme.md', 'README.txt', 'GLOSSARY.md'];
  for (const name of candidates) {
    const filePath = path.posix.join(folderPath, name);
    try {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const raw = fs.readFileSync(filePath, 'utf8').trim();
        if (!raw) continue;
        const truncated = raw.length > maxChars ? `${raw.slice(0, maxChars)}\n... [truncated]` : raw;
        return { fileName: name, excerpt: truncated };
      }
    } catch {
      // Ignore read errors
    }
  }
  return null;
}

function getFolderContext(args = {}) {
  const inputPaths = Array.isArray(args.paths) ? args.paths : [];
  const maxDepth = Math.min(Math.max(Number(args.maxDepth) || 3, 1), 5);
  const maxEntries = Math.min(Math.max(Number(args.maxEntries) || 140, 20), 300);
  const includeReadme = args.includeReadme !== false;

  const validPaths = [];
  const sections = [];

  for (let idx = 0; idx < inputPaths.length; idx++) {
    const safePath = resolveSafeWorkspacePath(inputPaths[idx]);
    if (!fs.existsSync(safePath) || !fs.statSync(safePath).isDirectory()) continue;
    validPaths.push(safePath);

    const tree = buildDirectoryTree(safePath, maxDepth, Math.floor(maxEntries / Math.max(1, inputPaths.length)));
    let block = `### Folder: ${safePath}\nDirectory overview (depth <= ${maxDepth}; you have full recursive read/write access to ALL deeper nested files inside this folder via desktop-commander tools):\n${tree || '  (empty directory)'}`;

    if (includeReadme && idx === 0) {
      const readme = readRootReadmeExcerpt(safePath);
      if (readme) {
        block += `\n\nKey file excerpt (${safePath}/${readme.fileName}):\n${readme.excerpt}`;
      }
    }
    sections.push(block);
  }

  return {
    paths: validPaths,
    summaryText: sections.join('\n\n'),
    generatedAt: new Date().toISOString(),
  };
}

const TOOLS = [
  {
    name: 'list_folders',
    description: 'Internal sidebar admin tool: list immediate subdirectories under /workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path under /workspace (default /workspace)' },
      },
    },
  },
  {
    name: 'get_folder_context',
    description: 'Internal sidebar admin tool: build a secret-filtered overview tree and README excerpt for active focus folders.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Authorized folder paths under /workspace' },
        maxDepth: { type: 'number', description: 'Max tree depth (1-5, default 3)' },
        maxEntries: { type: 'number', description: 'Max entries across overview (default 140)' },
        includeReadme: { type: 'boolean', description: 'Include root README excerpt for primary folder (default true)' },
      },
      required: ['paths'],
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleRequest(req) {
  const { id, method, params } = req;
  if (method === 'notifications/initialized') return;

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'workspace-admin', version: '1.0.0' },
        },
      });
      return;
    }

    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments || {};
      let payload;
      if (name === 'list_folders') {
        payload = listChildFolders(args.path);
      } else if (name === 'get_folder_context') {
        payload = getFolderContext(args);
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
        },
      });
      return;
    }

    if (id !== undefined) {
      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `ERROR: ${err instanceof Error ? err.message : String(err)}` }],
        },
      });
    }
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleRequest(JSON.parse(trimmed));
  } catch (err) {
    process.stderr.write(`[workspace-admin] invalid JSON: ${err}\n`);
  }
});
