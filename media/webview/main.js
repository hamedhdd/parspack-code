/* global acquireVsCodeApi */
(function () {
  'use strict';

  const vscode = typeof acquireVsCodeApi === 'function'
    ? acquireVsCodeApi()
    : { postMessage: function () {}, getState: function () { return null; }, setState: function () {} };

  const ICONS = {
    chat: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    history: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>',
    settings: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    plus: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    refresh: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    send: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg>',
    stop: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    code: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/></svg>',
    file: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
    diff: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v14"/><path d="M5 10h14"/><path d="M5 21h14"/></svg>',
    trash: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
    alert: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>',
    download: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
    terminal: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m4 17 6-6-6-6"/><path d="M12 19h8"/></svg>',
  };

  const state = {
    tab: 'chat',
    settings: {
      baseUrl: 'https://ai.parspack.com/v1',
      anthropicBaseUrl: 'https://ai.parspack.com/anthropic',
      protocol: 'openai',
      model: 'deepseek/deepseek-v4-flash',
      temperature: 0.2,
      maxTokens: 4096,
      systemPrompt: '',
      inlineCompletionsEnabled: false,
      shellApprovalMode: 'ask',
      shellTimeoutMs: 30000,
      shellMaxRounds: 10,
    },
    keySource: 'none',
    models: [{ id: 'deepseek/deepseek-v4-flash' }],
    conversation: { id: '', title: 'New chat', messages: [] },
    history: [],
    attachments: [],
    draft: '',
    busy: false,
    usage: { requestCount: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    notice: null,
    connectionResult: null,
    testingConnection: false,
  };

  let noticeTimer = null;
  let codeRegistry = new Map();

  function escapeHtml(raw) {
    return String(raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderInlineMarkdown(escapedLine) {
    let out = escapedLine;
    // Inline code first (content already HTML-escaped)
    out = out.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
    // Bold (no italic emphasis per design spec)
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return out;
  }

  function renderMarkdown(rawText, msgId) {
    const scope = msgId || 'default';
    let localIdx = 0;
    const text = String(rawText || '').replace(/\r\n/g, '\n');
    const segments = text.split(/(```[\w.+-]*\n[\s\S]*?(?:```|$))/g);
    const htmlParts = [];

    for (const seg of segments) {
      if (seg.startsWith('```')) {
        const firstNewline = seg.indexOf('\n');
        const lang = firstNewline >= 0 ? seg.slice(3, firstNewline).trim() || 'text' : 'text';
        let code = firstNewline >= 0 ? seg.slice(firstNewline + 1) : seg.slice(3);
        if (code.endsWith('```')) {
          code = code.slice(0, -3);
        }
        code = code.replace(/\n$/, '');
        const key = scope + ':' + localIdx++;
        codeRegistry.set(key, code);

        htmlParts.push(
          '<div class="code-block">' +
            '<div class="code-header">' +
              '<span class="code-lang">' + escapeHtml(lang) + '</span>' +
              '<div class="code-actions">' +
                '<button class="code-btn" type="button" data-copy-key="' + escapeHtml(key) + '">Copy</button>' +
                '<button class="code-btn" type="button" data-insert-key="' + escapeHtml(key) + '">Apply</button>' +
              '</div>' +
            '</div>' +
            '<pre class="code-pre"><code>' + escapeHtml(code) + '</code></pre>' +
          '</div>'
        );
        continue;
      }

      const lines = seg.split('\n');
      let inUl = false;
      let inOl = false;

      const closeLists = function () {
        if (inUl) { htmlParts.push('</ul>'); inUl = false; }
        if (inOl) { htmlParts.push('</ol>'); inOl = false; }
      };

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
          closeLists();
          continue;
        }
        const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
        if (hMatch) {
          closeLists();
          const level = hMatch[1].length;
          htmlParts.push('<h' + level + '>' + renderInlineMarkdown(escapeHtml(hMatch[2])) + '</h' + level + '>');
          continue;
        }
        const ulMatch = trimmed.match(/^[-*]\s+(.*)$/);
        if (ulMatch) {
          if (inOl) { htmlParts.push('</ol>'); inOl = false; }
          if (!inUl) { htmlParts.push('<ul>'); inUl = true; }
          htmlParts.push('<li>' + renderInlineMarkdown(escapeHtml(ulMatch[1])) + '</li>');
          continue;
        }
        const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
        if (olMatch) {
          if (inUl) { htmlParts.push('</ul>'); inUl = false; }
          if (!inOl) { htmlParts.push('<ol>'); inOl = true; }
          htmlParts.push('<li>' + renderInlineMarkdown(escapeHtml(olMatch[1])) + '</li>');
          continue;
        }
        closeLists();
        htmlParts.push('<p>' + renderInlineMarkdown(escapeHtml(line)) + '</p>');
      }
      closeLists();
    }

    return htmlParts.join('');
  }

  function showNotice(level, text) {
    state.notice = { level: level, text: text };
    render();
    if (noticeTimer) {
      clearTimeout(noticeTimer);
    }
    noticeTimer = setTimeout(function () {
      state.notice = null;
      render();
    }, 4000);
  }

  function formatTime(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function renderTopBar() {
    const dotClass =
      state.keySource === 'secretStorage'
        ? 'status-dot connected'
        : state.keySource === 'env'
        ? 'status-dot env'
        : 'status-dot';
    const dotTitle =
      state.keySource === 'secretStorage'
        ? 'API key stored in SecretStorage'
        : state.keySource === 'env'
        ? 'Using environment API key'
        : 'No API key configured';

    return (
      '<header class="topbar">' +
        '<div class="brand-group">' +
          '<span class="' + dotClass + '" title="' + escapeHtml(dotTitle) + '"></span>' +
          '<span class="brand-title">ParsPack Code</span>' +
        '</div>' +
        '<div class="topbar-actions">' +
          '<button class="icon-btn" type="button" data-action="newChat" title="New chat" aria-label="New chat">' + ICONS.plus + '</button>' +
          '<button class="icon-btn" type="button" data-action="refreshModels" title="Refresh models" aria-label="Refresh models">' + ICONS.refresh + '</button>' +
          '<button class="icon-btn" type="button" data-action="exportChat" title="Export chat to Markdown" aria-label="Export chat">' + ICONS.download + '</button>' +
        '</div>' +
      '</header>' +
      '<nav class="tab-strip" role="tablist" aria-label="ParsPack Code views">' +
        '<button class="tab-btn ' + (state.tab === 'chat' ? 'active' : '') + '" role="tab" aria-selected="' + (state.tab === 'chat') + '" type="button" data-tab="chat">' + ICONS.chat + '<span>Chat</span></button>' +
        '<button class="tab-btn ' + (state.tab === 'history' ? 'active' : '') + '" role="tab" aria-selected="' + (state.tab === 'history') + '" type="button" data-tab="history">' + ICONS.history + '<span>History</span></button>' +
        '<button class="tab-btn ' + (state.tab === 'settings' ? 'active' : '') + '" role="tab" aria-selected="' + (state.tab === 'settings') + '" type="button" data-tab="settings">' + ICONS.settings + '<span>Settings</span></button>' +
      '</nav>'
    );
  }

  function renderNotice() {
    if (!state.notice) return '';
    return (
      '<div class="notice-bar ' + escapeHtml(state.notice.level) + '" role="status">' +
        '<span>' + escapeHtml(state.notice.text) + '</span>' +
        '<button class="attachment-remove" type="button" data-action="dismissNotice" aria-label="Dismiss">&times;</button>' +
      '</div>'
    );
  }

  function renderShellRun(run) {
    let badgeText = run.status;
    if (run.status === 'pending') badgeText = 'Approval required';
    else if (run.status === 'running') badgeText = 'Running...';
    else if (run.status === 'denied') badgeText = 'Denied';
    else if (run.timedOut) badgeText = 'Timed out';
    else if (run.exitCode !== undefined && run.exitCode !== null) {
      badgeText = 'Exit ' + run.exitCode + (typeof run.durationMs === 'number' ? ' · ' + run.durationMs + ' ms' : '');
    }

    const actionsHtml = run.status === 'pending'
      ? '<div class="shell-actions">' +
          '<button class="btn btn-primary" type="button" data-shell-approve="' + escapeHtml(run.id) + '">Approve</button>' +
          '<button class="btn btn-danger" type="button" data-shell-deny="' + escapeHtml(run.id) + '">Deny</button>' +
        '</div>'
      : '';

    const stdoutHtml = run.stdout && run.stdout.trim()
      ? '<pre class="shell-output">' + escapeHtml(run.stdout.trim()) + '</pre>'
      : '';
    const stderrHtml = run.stderr && run.stderr.trim()
      ? '<pre class="shell-output stderr">' + escapeHtml(run.stderr.trim()) + '</pre>'
      : '';

    const shellCopyKey = 'shell:' + (run.id || Math.random());
    const copyParts = ['$ ' + (run.command || '')];
    if (run.stdout && run.stdout.trim()) copyParts.push(run.stdout.trim());
    if (run.stderr && run.stderr.trim()) copyParts.push(run.stderr.trim());
    codeRegistry.set(shellCopyKey, copyParts.join('\n'));

    return (
      '<div class="shell-card">' +
        '<div class="shell-header">' +
          '<span class="shell-header-left">' + ICONS.terminal + '<span>Shell</span></span>' +
          '<div class="code-actions">' +
            '<span class="shell-badge ' + escapeHtml(run.status) + '">' + escapeHtml(badgeText) + '</span>' +
            '<button class="code-btn" type="button" data-copy-key="' + escapeHtml(shellCopyKey) + '">Copy</button>' +
          '</div>' +
        '</div>' +
        '<pre class="shell-cmd">$ ' + escapeHtml(run.command || '') + '</pre>' +
        (run.cwd ? '<div class="shell-cwd">' + escapeHtml(run.cwd) + '</div>' : '') +
        actionsHtml +
        stdoutHtml +
        stderrHtml +
      '</div>'
    );
  }

  function renderChatView() {
    codeRegistry = new Map();
    const messages = (state.conversation.messages || []).filter(function (m) {
      return m.role !== 'tool';
    });
    const needsKey = state.keySource === 'none';

    const keyBanner = needsKey
      ? '<div class="key-banner">' +
          '<div class="key-banner-text"><strong>API key required.</strong> Connect ParsPack AI Studio to start coding chat.</div>' +
          '<button class="btn btn-primary" type="button" data-tab="settings">Configure</button>' +
        '</div>'
      : '';

    let messagesHtml = '';
    if (messages.length === 0) {
      messagesHtml =
        '<div class="empty-state">' +
          '<h2 class="empty-title">ParsPack AI Studio</h2>' +
          '<p class="empty-desc">Ask questions about the current file, attach a selection or Git diff, and apply generated code directly into your editor.</p>' +
          '<div class="quick-list">' +
            '<button class="quick-row" type="button" data-quick="explain">' +
              '<span class="quick-row-left">' + ICONS.code + '<span>Explain active selection</span></span>' +
              '<span class="keycap">Sel</span>' +
            '</button>' +
            '<button class="quick-row" type="button" data-quick="file">' +
              '<span class="quick-row-left">' + ICONS.file + '<span>Review active file for bugs</span></span>' +
              '<span class="keycap">File</span>' +
            '</button>' +
            '<button class="quick-row" type="button" data-quick="diff">' +
              '<span class="quick-row-left">' + ICONS.diff + '<span>Summarize and review Git diff</span></span>' +
              '<span class="keycap">Diff</span>' +
            '</button>' +
          '</div>' +
        '</div>';
    } else {
      messagesHtml = messages
        .map(function (msg) {
          const roleLabel = msg.role === 'user' ? 'You' : (msg.model || state.settings.model);
          const metaParts = [];
          if (msg.usage && msg.usage.totalTokens) {
            metaParts.push(msg.usage.totalTokens.toLocaleString() + ' tok');
          }
          if (typeof msg.latencyMs === 'number') {
            metaParts.push(msg.latencyMs.toLocaleString() + ' ms');
          }
          if (msg.createdAt && metaParts.length === 0) {
            metaParts.push(formatTime(msg.createdAt));
          }

          const attachHtml = (msg.attachments && msg.attachments.length > 0)
            ? '<div class="msg-attachments">' +
                msg.attachments.map(function (a) {
                  return '<span class="attachment-tag">' + escapeHtml(a.label) + '</span>';
                }).join('') +
              '</div>'
            : '';

          let bodyHtml = '';
          if (msg.role === 'user') {
            bodyHtml = '<div class="msg-user-body">' + escapeHtml(msg.content) + '</div>';
          } else {
            const hasShell = Array.isArray(msg.shellRuns) && msg.shellRuns.length > 0;
            const shellHtml = hasShell
              ? msg.shellRuns.map(renderShellRun).join('')
              : '';

            const contentHtml = msg.content
              ? '<div class="msg-assistant-body" data-msg-id="' + escapeHtml(msg.id) + '">' + renderMarkdown(msg.content, msg.id) + '</div>'
              : (state.busy && !hasShell ? '<div class="streaming-note" data-msg-id="' + escapeHtml(msg.id) + '">Generating response...</div>' : '');

            const errHtml = msg.error
              ? '<div class="error-card">' +
                  '<div class="error-title">' + ICONS.alert + '<span>' + escapeHtml((msg.error.httpStatus ? 'HTTP ' + msg.error.httpStatus + ' · ' : '') + (msg.error.code || 'error')) + '</span></div>' +
                  '<div class="error-msg">' + escapeHtml(msg.error.message) + '</div>' +
                  (msg.error.recovery ? '<div class="error-recovery">' + escapeHtml(msg.error.recovery) + '</div>' : '') +
                  '<div class="btn-row" style="margin-top:4px"><button class="btn btn-secondary" type="button" data-action="retryLast">Retry</button></div>' +
                '</div>'
              : '';

            bodyHtml = contentHtml + shellHtml + errHtml;
          }

          return (
            '<article class="msg msg-' + escapeHtml(msg.role) + '">' +
              '<div class="msg-meta-row">' +
                '<span class="msg-role">' + escapeHtml(roleLabel) + '</span>' +
                '<span>' + escapeHtml(metaParts.join(' · ')) + '</span>' +
              '</div>' +
              attachHtml +
              bodyHtml +
            '</article>'
          );
        })
        .join('');
    }

    const pendingChips = state.attachments.length > 0
      ? '<div class="msg-attachments">' +
          state.attachments.map(function (a, i) {
            return (
              '<span class="attachment-tag">' +
                escapeHtml(a.label) +
                '<button class="attachment-remove" type="button" data-remove-attach="' + i + '" aria-label="Remove attachment">&times;</button>' +
              '</span>'
            );
          }).join('') +
        '</div>'
      : '';

    const modelOptions = state.models
      .map(function (m) {
        const selected = m.id === state.settings.model ? ' selected' : '';
        return '<option value="' + escapeHtml(m.id) + '"' + selected + '>' + escapeHtml(m.id) + '</option>';
      })
      .join('');
    const hasCurrentModel = state.models.some(function (m) { return m.id === state.settings.model; });
    const extraOption = hasCurrentModel
      ? ''
      : '<option value="' + escapeHtml(state.settings.model) + '" selected>' + escapeHtml(state.settings.model) + '</option>';

    const actionBtn = state.busy
      ? '<button class="btn btn-danger" type="button" data-action="stop">' + ICONS.stop + '<span>Stop</span></button>'
      : '<button class="btn btn-primary" type="button" data-action="send">' + ICONS.send + '<span>Send</span></button>';

    const usageText = state.usage.totalTokens > 0
      ? state.usage.requestCount + ' req · ' + state.usage.totalTokens.toLocaleString() + ' tok'
      : 'Ready';

    return (
      keyBanner +
      '<div class="view-body" id="chat-scroll">' +
        '<div class="messages">' + messagesHtml + '</div>' +
      '</div>' +
      '<footer class="composer-wrap">' +
        '<div class="composer-card">' +
          '<div class="composer-tools">' +
            '<button class="chip-action" type="button" data-action="attachSelection">' + ICONS.code + '<span>Selection</span></button>' +
            '<button class="chip-action" type="button" data-action="attachActiveFile">' + ICONS.file + '<span>Active file</span></button>' +
            '<button class="chip-action" type="button" data-action="attachWorkspaceFile">' + ICONS.plus + '<span>File</span></button>' +
            '<button class="chip-action" type="button" data-action="attachGitDiff">' + ICONS.diff + '<span>Git diff</span></button>' +
          '</div>' +
          pendingChips +
          '<textarea id="prompt-input" class="composer-input" placeholder="Ask ParsPack Code or run /sh <command>..." aria-label="Prompt input">' + escapeHtml(state.draft) + '</textarea>' +
          '<div class="composer-footer">' +
            '<select id="model-picker" class="model-select" aria-label="Select model">' + extraOption + modelOptions + '</select>' +
            '<div class="composer-send-group">' +
              '<span class="keycap" title="Ctrl+Shift+Enter for new line">' + (state.busy ? 'Esc' : 'Enter') + '</span>' +
              actionBtn +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="status-strip">' +
          '<span>' + escapeHtml((state.settings.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI') + ' · Shell: ' + (state.settings.shellApprovalMode || 'ask')) + '</span>' +
          '<span>' + escapeHtml(usageText) + '</span>' +
        '</div>' +
      '</footer>'
    );
  }

  function renderHistoryView() {
    const items = state.history || [];
    const listHtml = items.length === 0
      ? '<div class="empty-state"><h2 class="empty-title">No saved conversations</h2><p class="empty-desc">Start a chat and conversations will be stored locally in VS Code.</p></div>'
      : '<div class="history-list">' +
          items.map(function (item) {
            const isActive = item.id === state.conversation.id;
            return (
              '<div class="history-row ' + (isActive ? 'active' : '') + '" data-load-chat="' + escapeHtml(item.id) + '">' +
                '<div class="history-info">' +
                  '<div class="history-title">' + escapeHtml(item.title || 'Untitled chat') + '</div>' +
                  '<div class="history-meta">' + escapeHtml(item.messageCount + ' messages · ' + new Date(item.updatedAt).toLocaleDateString()) + '</div>' +
                '</div>' +
                '<button class="icon-btn" type="button" data-delete-chat="' + escapeHtml(item.id) + '" title="Delete conversation" aria-label="Delete conversation">' + ICONS.trash + '</button>' +
              '</div>'
            );
          }).join('') +
        '</div>';

    return (
      '<div class="view-body">' +
        '<section class="panel-section">' +
          '<div class="panel-header">' +
            '<h2 class="panel-title">History</h2>' +
            (items.length > 0 ? '<button class="btn btn-secondary" type="button" data-action="clearHistory">Clear all</button>' : '') +
          '</div>' +
          listHtml +
        '</section>' +
      '</div>'
    );
  }

  function renderSettingsView() {
    const s = state.settings;
    const keyStatus =
      state.keySource === 'secretStorage'
        ? 'Stored securely in VS Code SecretStorage'
        : state.keySource === 'env'
        ? 'Loaded from environment variable'
        : 'Not configured';

    const conn = state.connectionResult
      ? (state.connectionResult.ok
          ? '<div class="conn-card ok">Connected · ' + escapeHtml(String(state.connectionResult.modelCount ?? 0)) + ' models · ' + escapeHtml(String(state.connectionResult.latencyMs)) + ' ms</div>'
          : '<div class="conn-card fail">' +
              '<strong>' + escapeHtml(state.connectionResult.error?.code || 'connection_failed') + '</strong>' +
              '<span>' + escapeHtml(state.connectionResult.error?.message || 'Unable to connect.') + '</span>' +
              '<span>' + escapeHtml(state.connectionResult.error?.recovery || '') + '</span>' +
            '</div>')
      : '';

    return (
      '<div class="view-body">' +
        '<section class="panel-section">' +
          '<h2 class="panel-title">Connection and settings</h2>' +

          '<div class="metric-grid">' +
            '<div class="metric-box"><div class="metric-label">Requests</div><div class="metric-value">' + escapeHtml(String(state.usage.requestCount)) + '</div></div>' +
            '<div class="metric-box"><div class="metric-label">Tokens</div><div class="metric-value">' + escapeHtml(state.usage.totalTokens.toLocaleString()) + '</div></div>' +
            '<div class="metric-box"><div class="metric-label">Models</div><div class="metric-value">' + escapeHtml(String(state.models.length)) + '</div></div>' +
          '</div>' +

          '<div class="settings-group">' +
            '<h3 class="group-title">API key</h3>' +
            '<div class="field-hint">' + escapeHtml(keyStatus) + ' · <button class="link-btn" type="button" data-action="openApiKeysDocs">Get key</button></div>' +
            '<div class="field">' +
              '<label class="field-label" for="api-key-input">ParsPack AI Studio key</label>' +
              '<input id="api-key-input" class="field-input" type="password" placeholder="Paste key to store in SecretStorage" autocomplete="off" />' +
            '</div>' +
            '<div class="btn-row">' +
              '<button class="btn btn-primary" type="button" data-action="saveApiKey">Save key</button>' +
              '<button class="btn btn-secondary" type="button" data-action="testConnection"' + (state.testingConnection ? ' disabled' : '') + '>' + (state.testingConnection ? 'Testing...' : 'Test connection') + '</button>' +
              (state.keySource === 'secretStorage' ? '<button class="btn btn-danger" type="button" data-action="clearApiKey">Remove</button>' : '') +
            '</div>' +
            conn +
          '</div>' +

          '<div class="settings-group">' +
            '<h3 class="group-title">Endpoint and model</h3>' +
            '<div class="field">' +
              '<label class="field-label" for="cfg-protocol">API protocol</label>' +
              '<select id="cfg-protocol" class="field-select">' +
                '<option value="openai"' + (s.protocol === 'openai' ? ' selected' : '') + '>OpenAI Chat Completions (/v1)</option>' +
                '<option value="anthropic"' + (s.protocol === 'anthropic' ? ' selected' : '') + '>Anthropic Messages (/anthropic)</option>' +
              '</select>' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="cfg-base-url">OpenAI Base URL</label>' +
              '<input id="cfg-base-url" class="field-input" type="url" value="' + escapeHtml(s.baseUrl) + '" />' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="cfg-anthropic-url">Anthropic Base URL</label>' +
              '<input id="cfg-anthropic-url" class="field-input" type="url" value="' + escapeHtml(s.anthropicBaseUrl) + '" />' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="cfg-model">Model ID</label>' +
              '<input id="cfg-model" class="field-input" type="text" value="' + escapeHtml(s.model) + '" />' +
            '</div>' +
            '<div class="field-row">' +
              '<div class="field">' +
                '<label class="field-label" for="cfg-temp">Temperature</label>' +
                '<input id="cfg-temp" class="field-input" type="number" step="0.1" min="0" max="2" value="' + escapeHtml(String(s.temperature)) + '" />' +
              '</div>' +
              '<div class="field">' +
                '<label class="field-label" for="cfg-max-tokens">Max tokens</label>' +
                '<input id="cfg-max-tokens" class="field-input" type="number" step="64" min="64" max="65536" value="' + escapeHtml(String(s.maxTokens)) + '" />' +
              '</div>' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="cfg-system">System prompt</label>' +
              '<textarea id="cfg-system" class="field-textarea">' + escapeHtml(s.systemPrompt || '') + '</textarea>' +
            '</div>' +
            '<div class="field-row">' +
              '<div class="field">' +
                '<label class="field-label" for="cfg-shell-mode">Shell access</label>' +
                '<select id="cfg-shell-mode" class="field-select">' +
                  '<option value="ask"' + ((s.shellApprovalMode || 'ask') === 'ask' ? ' selected' : '') + '>Ask before run</option>' +
                  '<option value="auto"' + (s.shellApprovalMode === 'auto' ? ' selected' : '') + '>Auto-approve</option>' +
                  '<option value="disabled"' + (s.shellApprovalMode === 'disabled' ? ' selected' : '') + '>Disabled</option>' +
                '</select>' +
              '</div>' +
              '<div class="field">' +
                '<label class="field-label" for="cfg-shell-timeout">Shell timeout (ms)</label>' +
                '<input id="cfg-shell-timeout" class="field-input" type="number" step="1000" min="1000" max="300000" value="' + escapeHtml(String(s.shellTimeoutMs || 30000)) + '" />' +
              '</div>' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="cfg-shell-rounds">Max shell rounds per turn</label>' +
              '<input id="cfg-shell-rounds" class="field-input" type="number" step="1" min="1" max="20" value="' + escapeHtml(String(s.shellMaxRounds || 10)) + '" />' +
              '<div class="field-hint">Auto-approve runs commands without asking, including commands prompted by untrusted text inside attached files or command output.</div>' +
            '</div>' +
            '<label class="field-check">' +
              '<input id="cfg-inline" type="checkbox"' + (s.inlineCompletionsEnabled ? ' checked' : '') + ' />' +
              '<span>Enable opt-in inline ghost-text completions</span>' +
            '</label>' +
            '<div class="btn-row">' +
              '<button class="btn btn-primary" type="button" data-action="saveSettings">Save settings</button>' +
              '<button class="btn btn-secondary" type="button" data-action="openDocs">AI Studio docs</button>' +
            '</div>' +
          '</div>' +
        '</section>' +
      '</div>'
    );
  }

  function render(syncDraftFromDom) {
    const root = document.getElementById('app');
    if (!root) return;

    const shouldSync = syncDraftFromDom !== false;
    const prevInput = document.getElementById('prompt-input');
    const keepFocus = prevInput && document.activeElement === prevInput;
    if (shouldSync && prevInput) {
      state.draft = prevInput.value;
    }

    let body = '';
    if (state.tab === 'chat') {
      body = renderChatView();
    } else if (state.tab === 'history') {
      body = renderHistoryView();
    } else {
      body = renderSettingsView();
    }

    root.innerHTML = renderTopBar() + renderNotice() + body;

    if (state.tab === 'chat') {
      const scroller = document.getElementById('chat-scroll');
      if (scroller) {
        scroller.scrollTop = scroller.scrollHeight;
      }
      const nextInput = document.getElementById('prompt-input');
      if (nextInput && keepFocus) {
        nextInput.focus();
      }
    }
  }

  function submitChat() {
    const input = document.getElementById('prompt-input');
    const text = (input ? input.value : state.draft).trim();
    if (!text || state.busy) return;
    state.draft = '';
    if (input) {
      input.value = '';
    }
    const attachments = state.attachments.slice();
    state.attachments = [];
    vscode.postMessage({ type: 'send', prompt: text, attachments: attachments });
    render(false);
    const nextInput = document.getElementById('prompt-input');
    if (nextInput) {
      nextInput.value = '';
      nextInput.focus();
    }
  }

  // Delegated click & input handlers
  document.addEventListener('click', function (ev) {
    const target = ev.target;
    if (!(target instanceof Element)) return;

    const tabBtn = target.closest('[data-tab]');
    if (tabBtn) {
      state.tab = tabBtn.getAttribute('data-tab') || 'chat';
      render();
      return;
    }

    const copyBtn = target.closest('[data-copy-key]');
    if (copyBtn) {
      const key = copyBtn.getAttribute('data-copy-key');
      if (key && codeRegistry.has(key)) {
        vscode.postMessage({ type: 'copyCode', code: codeRegistry.get(key) });
      }
      return;
    }

    const insertBtn = target.closest('[data-insert-key]');
    if (insertBtn) {
      const key = insertBtn.getAttribute('data-insert-key');
      if (key && codeRegistry.has(key)) {
        vscode.postMessage({ type: 'insertCode', code: codeRegistry.get(key) });
      }
      return;
    }

    const removeAttach = target.closest('[data-remove-attach]');
    if (removeAttach) {
      const idx = Number(removeAttach.getAttribute('data-remove-attach'));
      state.attachments.splice(idx, 1);
      render();
      return;
    }

    const delChat = target.closest('[data-delete-chat]');
    if (delChat) {
      ev.stopPropagation();
      vscode.postMessage({ type: 'deleteChat', conversationId: delChat.getAttribute('data-delete-chat') });
      return;
    }

    const loadChat = target.closest('[data-load-chat]');
    if (loadChat) {
      state.tab = 'chat';
      vscode.postMessage({ type: 'loadChat', conversationId: loadChat.getAttribute('data-load-chat') });
      return;
    }

    const quick = target.closest('[data-quick]');
    if (quick) {
      const kind = quick.getAttribute('data-quick');
      if (kind === 'explain') {
        state.draft = 'Explain this code step by step and point out any edge cases.';
        vscode.postMessage({ type: 'attachSelection' });
      } else if (kind === 'file') {
        state.draft = 'Review this file for bugs, security risks, and maintainability issues.';
        vscode.postMessage({ type: 'attachActiveFile' });
      } else if (kind === 'diff') {
        state.draft = 'Review this Git diff for correctness, edge cases, and unnecessary changes.';
        vscode.postMessage({ type: 'attachGitDiff' });
      }
      render();
      return;
    }

    const approveBtn = target.closest('[data-shell-approve]');
    if (approveBtn) {
      vscode.postMessage({ type: 'shellApprove', shellRunId: approveBtn.getAttribute('data-shell-approve') });
      return;
    }

    const denyBtn = target.closest('[data-shell-deny]');
    if (denyBtn) {
      vscode.postMessage({ type: 'shellDeny', shellRunId: denyBtn.getAttribute('data-shell-deny') });
      return;
    }

    const actionEl = target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');

    switch (action) {
      case 'send':
        submitChat();
        break;
      case 'stop':
        vscode.postMessage({ type: 'stop' });
        break;
      case 'retryLast':
        vscode.postMessage({ type: 'retryLast' });
        break;
      case 'newChat':
        state.tab = 'chat';
        state.attachments = [];
        state.draft = '';
        vscode.postMessage({ type: 'newChat' });
        break;
      case 'refreshModels':
        vscode.postMessage({ type: 'refreshModels' });
        break;
      case 'exportChat':
        vscode.postMessage({ type: 'exportChat' });
        break;
      case 'clearHistory':
        vscode.postMessage({ type: 'clearHistory' });
        break;
      case 'attachSelection':
        vscode.postMessage({ type: 'attachSelection' });
        break;
      case 'attachActiveFile':
        vscode.postMessage({ type: 'attachActiveFile' });
        break;
      case 'attachWorkspaceFile':
        vscode.postMessage({ type: 'attachWorkspaceFile' });
        break;
      case 'attachGitDiff':
        vscode.postMessage({ type: 'attachGitDiff' });
        break;
      case 'dismissNotice':
        state.notice = null;
        render();
        break;
      case 'saveApiKey': {
        const input = document.getElementById('api-key-input');
        vscode.postMessage({ type: 'setApiKey', apiKey: input ? input.value : '' });
        if (input) input.value = '';
        break;
      }
      case 'clearApiKey':
        vscode.postMessage({ type: 'clearApiKey' });
        break;
      case 'testConnection':
        state.testingConnection = true;
        render();
        vscode.postMessage({ type: 'testConnection' });
        break;
      case 'saveSettings': {
        const proto = document.getElementById('cfg-protocol');
        const base = document.getElementById('cfg-base-url');
        const anthropic = document.getElementById('cfg-anthropic-url');
        const model = document.getElementById('cfg-model');
        const temp = document.getElementById('cfg-temp');
        const maxTok = document.getElementById('cfg-max-tokens');
        const sys = document.getElementById('cfg-system');
        const shellMode = document.getElementById('cfg-shell-mode');
        const shellTimeout = document.getElementById('cfg-shell-timeout');
        const shellRounds = document.getElementById('cfg-shell-rounds');
        const inline = document.getElementById('cfg-inline');
        vscode.postMessage({
          type: 'saveSettings',
          protocol: proto ? proto.value : 'openai',
          baseUrl: base ? base.value : '',
          anthropicBaseUrl: anthropic ? anthropic.value : '',
          model: model ? model.value : '',
          temperature: temp ? Number(temp.value) : 0.2,
          maxTokens: maxTok ? Number(maxTok.value) : 4096,
          systemPrompt: sys ? sys.value : '',
          shellApprovalMode: shellMode ? shellMode.value : 'ask',
          shellTimeoutMs: shellTimeout ? Number(shellTimeout.value) : 30000,
          shellMaxRounds: shellRounds ? Number(shellRounds.value) : 10,
          inlineCompletionsEnabled: inline ? Boolean(inline.checked) : false,
        });
        break;
      }
      case 'openDocs':
        vscode.postMessage({ type: 'openDocs' });
        break;
      case 'openApiKeysDocs':
        vscode.postMessage({ type: 'openApiKeysDocs' });
        break;
    }
  });

  document.addEventListener('change', function (ev) {
    const target = ev.target;
    if (target instanceof HTMLSelectElement && target.id === 'model-picker') {
      vscode.postMessage({ type: 'selectModel', model: target.value });
    }
  });

  document.addEventListener('input', function (ev) {
    const target = ev.target;
    if (target instanceof HTMLTextAreaElement && target.id === 'prompt-input') {
      state.draft = target.value;
    }
  });

  document.addEventListener('keydown', function (ev) {
    const target = ev.target;
    if (ev.key === 'Escape' && state.busy) {
      ev.preventDefault();
      vscode.postMessage({ type: 'stop' });
      return;
    }

    if (
      state.tab === 'chat' &&
      target instanceof HTMLTextAreaElement &&
      target.id === 'prompt-input' &&
      ev.key === 'Enter' &&
      !ev.isComposing
    ) {
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey) {
        // Explicit Ctrl+Shift+Enter inserts a newline at the cursor position.
        ev.preventDefault();
        const start = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? target.value.length;
        target.value = target.value.slice(0, start) + '\n' + target.value.slice(end);
        target.selectionStart = target.selectionEnd = start + 1;
        state.draft = target.value;
        return;
      }
      if (ev.shiftKey) {
        // Allow Shift+Enter newline too.
        return;
      }
      ev.preventDefault();
      submitChat();
    }
  });

  window.addEventListener('message', function (ev) {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'state':
        if (msg.settings) state.settings = msg.settings;
        if (msg.keySource) state.keySource = msg.keySource;
        if (Array.isArray(msg.models)) state.models = msg.models;
        if (msg.conversation) state.conversation = msg.conversation;
        if (Array.isArray(msg.history)) state.history = msg.history;
        if (typeof msg.busy === 'boolean') state.busy = msg.busy;
        if (msg.usage) state.usage = msg.usage;
        render();
        break;

      case 'conversation':
        if (msg.conversation) {
          state.conversation = msg.conversation;
          render();
        }
        break;

      case 'streamDelta': {
        if (state.conversation.id !== msg.conversationId) break;
        const target = (state.conversation.messages || []).find(function (m) { return m.id === msg.messageId; });
        if (target) {
          target.content += msg.delta || '';
          const el = document.querySelector('[data-msg-id="' + CSS.escape(msg.messageId) + '"]');
          if (el) {
            el.className = 'msg-assistant-body';
            el.innerHTML = renderMarkdown(target.content, msg.messageId);
            const scroller = document.getElementById('chat-scroll');
            if (scroller) scroller.scrollTop = scroller.scrollHeight;
          } else {
            render();
          }
        }
        break;
      }

      case 'streamEnd':
        if (msg.conversation) state.conversation = msg.conversation;
        state.busy = Boolean(msg.streaming);
        render();
        break;

      case 'busy':
        state.busy = Boolean(msg.busy);
        render();
        break;

      case 'attachmentAdded':
        if (msg.attachment) {
          state.attachments.push(msg.attachment);
          state.tab = 'chat';
          render();
        }
        break;

      case 'prefillPrompt':
        state.tab = 'chat';
        state.draft = msg.prompt || '';
        state.attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
        render();
        break;

      case 'notice':
        showNotice(msg.level || 'info', msg.text || '');
        break;

      case 'settingsSaved': {
        state.tab = 'chat';
        render(false);
        const focusEl = document.getElementById('prompt-input');
        if (focusEl) focusEl.focus();
        break;
      }

      case 'connectionResult':
        state.testingConnection = false;
        state.connectionResult = msg.result || null;
        render();
        break;
    }
  });

  // Expose tiny preview hook for local automated screenshot verification (no-op in VS Code unless called).
  window.__parspackPreview = function (payload) {
    if (payload.theme) {
      document.documentElement.setAttribute('data-theme', payload.theme);
      if (payload.theme === 'light') {
        document.body.classList.add('vscode-light');
      } else {
        document.body.classList.remove('vscode-light');
      }
    }
    if (payload.tab) state.tab = payload.tab;
    if (payload.settings) state.settings = Object.assign({}, state.settings, payload.settings);
    if (payload.keySource) state.keySource = payload.keySource;
    if (payload.models) state.models = payload.models;
    if (payload.conversation) state.conversation = payload.conversation;
    if (payload.history) state.history = payload.history;
    if (payload.usage) state.usage = payload.usage;
    if (payload.connectionResult !== undefined) state.connectionResult = payload.connectionResult;
    render();
  };

  render();
  vscode.postMessage({ type: 'ready' });
})();
