# Project Map — ParsPack Code

Living architectural index for the **ParsPack Code** VS Code extension.

## 1. Directory Tree & Component Index

```text
parspack-code/
├── package.json                        # Extension manifest, commands, menus, keybindings, settings schema
├── tsconfig.json                       # Strict TypeScript compiler configuration
├── esbuild.config.mjs                  # Bundles extension host (dist/extension.js) + test ESM modules (out-test/)
├── LICENSE                             # MIT License
├── README.md                           # Living project documentation and quick start
├── CHANGELOG.md                        # Keep a Changelog history
├── PROJECT_MAP.md                      # This file
├── media/
│   ├── icon.svg                        # Monochrome activity bar icon
│   ├── icon.png                        # 128x128 marketplace/extensions icon
│   └── webview/
│       ├── main.css                    # Operate-mode, VS Code theme-aware stylesheet
│       └── main.js                     # Webview UI state, safe Markdown renderer, message bridge
├── src/
│   ├── extension.ts                    # Composition root wiring services, providers, and commands
│   ├── core/
│   │   ├── constants.ts                # Default URLs, model ID, storage keys, docs links
│   │   ├── interfaces.ts               # ISP contracts (ILLMProvider, IProviderFactory, ISecretKeyStore, ISettingsService, IHistoryStore)
│   │   └── types.ts                    # Domain models (ChatMessage, Conversation, ModelInfo, ParsPackApiError, UsageSnapshot)
│   ├── config/
│   │   └── settingsService.ts          # Reads/writes VS Code configuration with clamping and Base URL validation
│   ├── security/
│   │   └── secretKeyStore.ts           # SecretStorage wrapper + PARSPACK_API_KEY / ABRHA_API_KEY env fallback
│   ├── api/
│   │   ├── urlUtils.ts                 # HTTPS/loopback URL validation and safe path joining
│   │   ├── sseParser.ts                # Incremental WHATWG SSE parser + ReadableStream consumer
│   │   ├── errorCatalog.ts             # ParsPack AI Studio HTTP/code error catalog + recovery hints
│   │   ├── openAIProvider.ts           # OpenAI-compatible adapter (/v1/models, /v1/chat/completions)
│   │   ├── anthropicProvider.ts        # Anthropic-compatible adapter (/anthropic/v1/messages)
│   │   └── providerFactory.ts          # OCP registry factory resolving ILLMProvider by protocol
│   ├── services/
│   │   ├── modelService.ts             # Dynamic model discovery, globalState caching, connection test, quick pick
│   │   ├── historyService.ts           # Conversation persistence in globalState + Markdown export
│   │   ├── contextService.ts           # Selection, file, diagnostics, workspace file picker, safe git diff capture
│   │   ├── shellExecutor.ts            # Secret-sanitized workspace shell command runner + run_shell_command tool definition
│   │   ├── usageTracker.ts             # Session token/request aggregator with change event
│   │   ├── codeApplyService.ts         # Cursor insert/replace + native VS Code diff preview provider
│   │   ├── agentConfigService.ts       # Generates Claude Code and Codex configuration snippets
│   │   └── chatController.ts           # Streaming turn orchestration, tool-calling approval loop, /sh shortcut
│   ├── providers/
│   │   ├── chatViewProvider.ts         # WebviewViewProvider with strict nonce CSP and typed message routing
│   │   ├── codeActionProvider.ts       # Lightbulb quick-fix provider for warnings and errors
│   │   ├── inlineCompletionProvider.ts # Opt-in debounced ghost-text completion provider
│   │   └── statusBarController.ts      # Status bar item for active model, busy spinner, token count
│   └── commands/
│       └── registerCommands.ts         # Registers all 19 parspackCode.* commands
├── test/
│   └── run-tests.mjs                   # Node built-in test runner with mock OpenAI/Anthropic SSE server
├── scripts/
│   └── capture_screenshots.py          # Playwright script generating docs/screenshots/*.png
└── docs/
    └── screenshots/
        ├── chat-dark.png
        ├── chat-light.png
        └── settings-view.png
```

## 2. Data & Streaming Flow

```text
User Input (Webview composer / Editor command / CodeAction)
  -> ChatViewProvider.handleMessage() / registerCommands()
  -> ContextService captures selection, active file, diagnostics, or git diff
  -> ChatController builds ChatMessage[] with attached context blocks
  -> SecretKeyStore retrieves API key (SecretStorage -> env fallback)
  -> SettingsService supplies validated Base URL + model + generation params
  -> ProviderFactory.create(protocol) -> OpenAICompatibleProvider | AnthropicCompatibleProvider
  -> fetch() SSE stream -> SseParser -> StreamChunk deltas
  -> ChatViewProvider posts { type: 'streamDelta' } to Webview -> safe Markdown render
  -> On completion: UsageTracker.record() -> StatusBarController.render() + HistoryService.saveConversation()
  -> On error: errorCatalog.parseParsPackErrorResponse() -> inline recovery card
```

## 3. External API Catalog (ParsPack AI Studio)

| Method | Endpoint | Adapter | Auth Header | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `https://ai.parspack.com/v1/models` | `OpenAICompatibleProvider` | `Authorization: Bearer <key>` | Dynamic model list & connection test |
| `POST` | `https://ai.parspack.com/v1/chat/completions` | `OpenAICompatibleProvider` | `Authorization: Bearer <key>` | Streaming/non-streaming chat & inline completions |
| `POST` | `https://ai.parspack.com/anthropic/v1/messages` | `AnthropicCompatibleProvider` | `x-api-key` + `Authorization: Bearer` | Anthropic Messages streaming/non-streaming chat |

## 4. Persistence Schema (VS Code Storage)

| Store | Key | Contents |
| --- | --- | --- |
| `SecretStorage` | `parspackCode.apiKey` | Encrypted user API key |
| `globalState` | `parspackCode.conversations.v1` | `Conversation[]` capped by `maxHistoryConversations` |
| `globalState` | `parspackCode.modelsCache.v1` | `{ updatedAt, baseUrl, models: ModelInfo[] }` |
| `WorkspaceConfiguration` | `parspackCode.*` | Protocol, URLs, model, temperature, maxTokens, systemPrompt, timeout, inline settings |
| Virtual Document URI | `parspack-code-diff:/proposed-<uuid>.<ext>` | Proposed diff preview content (deleted after review) |

## 5. Frontend / Webview View Layout

| Surface | Selector / ID | Responsibility |
| --- | --- | --- |
| Root shell | `#app.app-shell` | Full-viewport flex container adapting to VS Code light/dark theme |
| Top bar | `.topbar`, `.status-dot` | Live key-status dot, brand title, New chat / Refresh / Export icon actions |
| Tab strip | `.tab-strip`, `[data-tab="chat\|history\|settings"]` | View switcher |
| Chat view | `#chat-scroll`, `.messages`, `[data-msg-id]`, `.shell-card` | Streaming messages, inline shell Approve/Deny cards, safe code blocks, structured error cards |
| Composer | `.composer-card`, `#prompt-input`, `#model-picker` | Context attachment chips, `Enter` send / `Ctrl+Shift+Enter` newline, `/sh` shortcut, live model selector, Send/Stop (`Esc`) |
| History view | `.history-list`, `[data-load-chat]`, `[data-delete-chat]` | Saved conversation list with restore, delete, and clear all |
| Settings view | `#api-key-input`, `#cfg-protocol`, `#cfg-base-url`, `#cfg-anthropic-url`, `#cfg-model`, `#cfg-temp`, `#cfg-max-tokens`, `#cfg-system`, `#cfg-shell-mode`, `#cfg-shell-timeout`, `#cfg-inline` | SecretStorage key management, connection test card, shell access controls, auto-returns to Chat after save |
