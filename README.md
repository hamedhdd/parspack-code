# ParsPack Code

VS Code AI coding assistant built for [ParsPack AI Studio](https://docs.parspack.com/ai-studio/). Supports both OpenAI-compatible (`/v1/chat/completions`) and Anthropic-compatible (`/anthropic/v1/messages`) endpoints, live streaming responses, dynamic model discovery, diff-preview inline edits, diagnostics quick-fixes, safe context attachment, and local conversation history.

![ParsPack Code dark chat view](docs/screenshots/chat-dark.png)

> Preview note: Screenshots above show the rendered ParsPack Code webview UI in standalone Chromium at sidebar proportions (`420x760`, 2x DPR) using illustrative sample messages and metrics.

## Features

- **Dual ParsPack AI Studio protocols**
  - OpenAI Chat Completions compatible (`https://ai.parspack.com/v1`)
  - Anthropic Messages compatible (`https://ai.parspack.com/anthropic`)
- **Secure credential storage**: API keys are stored exclusively in VS Code `SecretStorage` (never written to plaintext `settings.json`). Supports optional `PARSPACK_API_KEY` or `ABRHA_API_KEY` environment variable fallback.
- **Dynamic model discovery**: Fetches live models from `GET /v1/models` with local caching, quick-pick model switching from the status bar (including ParsPack per-million-token input/output pricing when returned by the API), and a custom model ID option.
- **ParsPack AI Studio error mapping**: Translates documented HTTP and `code` errors (`insufficient_balance`, `model_not_allowed`, `disallowed_ip`, `provider_context_length_exceeded`, `rate_limit_exceeded`, upstream `424` errors, etc.) into actionable recovery hints.
- **Shell command access (`run_shell_command` & `/sh`)**: Let models run workspace shell commands via native tool calling (OpenAI & Anthropic protocols) with inline Approve/Deny cards (`ask` default, `auto`, or `disabled` in Settings), timeout/abort termination, output truncation, and secret-stripped child environments. Or run commands directly with `/sh <command>`.
- **Streaming coding chat sidebar**:
  - Multi-turn conversation with live SSE streaming and `Stop` (`Esc`) cancellation.
  - Press `Enter` to send (clears prompt immediately) and `Ctrl+Shift+Enter` (or `Shift+Enter`) for a new line.
  - Saving settings automatically returns to the Chat view and focuses the prompt box.
  - Attach editor selection, active file, workspace file picker, or Git diff (`execFile`, no shell injection).
  - Safe Markdown rendering with HTML escaping, code block `Copy` and `Apply` (insert/replace at cursor) actions.
  - Per-response token usage and latency readout (`tabular-nums`).
  - Persistent local conversation history and Markdown export.
- **Editor workflows**:
  - `Explain Selection`, `Refactor Selection`, `Fix Bugs / Diagnostics`, `Generate Unit Tests`, `Add Docstrings / Comments`
  - `Ask About Active File` and `Review Git Diff`
  - `Inline Edit (Diff Preview)` (`Ctrl+Alt+E` / `Cmd+Alt+E`) — opens a native VS Code diff view before applying edits.
  - Lightbulb `CodeAction` quick-fix (`Fix with ParsPack Code`) on warnings and errors.
- **Opt-in inline completions**: Debounced ghost-text completion provider (`parspackCode.inlineCompletions.enabled`, `false` by default to prevent unintended token usage).
- **Agent config helpers**: Generates ready-to-save `~/.claude/settings.json` and `~/.codex/config.toml` templates matching ParsPack AI Studio docs without leaking real secrets.

## Screenshots

| Dark theme (Chat) | Light theme (Chat) | Settings & diagnostics |
| --- | --- | --- |
| ![Dark chat](docs/screenshots/chat-dark.png) | ![Light chat](docs/screenshots/chat-light.png) | ![Settings view](docs/screenshots/settings-view.png) |

## Prerequisites

- VS Code `>= 1.93.0`
- A ParsPack AI Studio API key (see [API Keys docs](https://docs.parspack.com/ai-studio/api-keys/))
- For building from source: Node.js `>= 20` and npm

## Installation

### From Release `.vsix`

1. Download `parspack-code-1.1.2.vsix` from the latest [GitHub Release](https://github.com/hamedhdd/parspack-code/releases/latest).
2. Verify checksum if desired (`parspack-code-1.1.2.vsix.sha256`).
3. Install in VS Code:
   ```bash
   code --install-extension parspack-code-1.1.2.vsix
   ```

### From Source

```bash
npm install
npm run typecheck
npm run test
npm run package
```

## Quick Start

1. Open the **ParsPack Code** icon in the VS Code Activity Bar (or press `Ctrl+Alt+P` / `Cmd+Alt+P`).
2. Run **ParsPack Code: Set API Key** (or paste it in the **Settings** tab).
3. Click **Test connection** to verify latency and fetch available models from `https://ai.parspack.com/v1/models`.
4. Select a model from the composer dropdown or status bar and send a prompt (`Enter` to send, `Ctrl+Shift+Enter` for a new line).

## Commands

| Command | Title | Shortcut |
| --- | --- | --- |
| `parspackCode.openChat` | ParsPack Code: Open Chat | `Ctrl+Alt+P` / `Cmd+Alt+P` |
| `parspackCode.newChat` | ParsPack Code: New Chat | — |
| `parspackCode.setApiKey` | ParsPack Code: Set API Key | — |
| `parspackCode.clearApiKey` | ParsPack Code: Clear API Key | — |
| `parspackCode.testConnection` | ParsPack Code: Test Connection | — |
| `parspackCode.selectModel` | ParsPack Code: Select Model | Click status bar |
| `parspackCode.refreshModels` | ParsPack Code: Refresh Models | — |
| `parspackCode.inlineEdit` | ParsPack Code: Inline Edit (Diff Preview) | `Ctrl+Alt+E` / `Cmd+Alt+E` |
| `parspackCode.explainSelection` | ParsPack Code: Explain Selection | Context menu |
| `parspackCode.refactorSelection` | ParsPack Code: Refactor Selection | Context menu |
| `parspackCode.fixSelection` | ParsPack Code: Fix Bugs / Diagnostics | Context menu / Quick Fix |
| `parspackCode.generateTests` | ParsPack Code: Generate Unit Tests | Context menu |
| `parspackCode.addDocstrings` | ParsPack Code: Add Docstrings / Comments | Context menu |
| `parspackCode.askAboutFile` | ParsPack Code: Ask About Active File | Context menu |
| `parspackCode.reviewGitDiff` | ParsPack Code: Review Git Diff | Context menu |
| `parspackCode.exportChat` | ParsPack Code: Export Chat to Markdown | View title bar |
| `parspackCode.generateClaudeConfig` | ParsPack Code: Generate Claude Code Config | — |
| `parspackCode.generateCodexConfig` | ParsPack Code: Generate Codex Config | — |
| `parspackCode.openDocs` | ParsPack Code: Open ParsPack AI Studio Docs | — |

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `parspackCode.baseUrl` | `https://ai.parspack.com/v1` | OpenAI-compatible Base URL (HTTPS required except `localhost`/`127.0.0.1`). |
| `parspackCode.anthropicBaseUrl` | `https://ai.parspack.com/anthropic` | Anthropic-compatible Base URL when `protocol` is `anthropic`. |
| `parspackCode.protocol` | `openai` | API adapter (`openai` or `anthropic`). |
| `parspackCode.model` | `deepseek/deepseek-v4-flash` | Default model ID from ParsPack AI Studio. |
| `parspackCode.temperature` | `0.2` | Sampling temperature (`0`–`2`). |
| `parspackCode.maxTokens` | `4096` | Maximum output tokens per response (`64`–`65536`). |
| `parspackCode.systemPrompt` | _(concise coding assistant)_ | System instruction included on chat requests. |
| `parspackCode.requestTimeoutMs` | `60000` | HTTP timeout in milliseconds (`5000`–`300000`). |
| `parspackCode.inlineCompletions.enabled` | `false` | Opt-in ghost-text inline completions. |
| `parspackCode.inlineCompletions.debounceMs` | `650` | Inline completion debounce delay (`200`–`3000` ms). |
| `parspackCode.inlineCompletions.maxTokens` | `128` | Inline completion max tokens (`16`–`512`). |
| `parspackCode.maxHistoryConversations` | `30` | Maximum stored conversations in `globalState`. |
| `parspackCode.maxContextFileBytes` | `120000` | Maximum file bytes attached as context. |
| `parspackCode.shell.mode` | `ask` | Shell tool approval mode (`ask`, `auto`, or `disabled`). |
| `parspackCode.shell.timeoutMs` | `30000` | Shell command timeout in milliseconds (`1000`–`300000`). |
| `parspackCode.shell.maxOutputBytes` | `32000` | Maximum stdout/stderr bytes captured per command. |
| `parspackCode.shell.maxRounds` | `10` | Maximum consecutive shell tool rounds per turn before a final summary response. |

## Architecture

ParsPack Code follows SOLID design principles with a strict composition root (`src/extension.ts`):

- **SRP**: Distinct modules for settings, secret storage, SSE parsing, error catalog, provider adapters, context capture, history storage, usage tracking, code diff preview, and webview bridge.
- **OCP & LSP**: `ProviderFactory` maps `ApiProtocol` to substitutable `ILLMProvider` adapters (`OpenAICompatibleProvider`, `AnthropicCompatibleProvider`).
- **ISP & DIP**: Services depend on minimal interfaces (`ILLMProvider`, `ISecretKeyStore`, `ISettingsService`, `IHistoryStore`, `IProviderFactory`).

See [PROJECT_MAP.md](PROJECT_MAP.md) for the complete directory index, data flow, and webview layout.

## Security Notes

- API keys are never written to settings files or logged to the output channel.
- Base URLs enforce HTTPS (loopback HTTP allowed only for local testing) and reject embedded credentials.
- Webview enforces a strict Content-Security-Policy with cryptographic per-render nonces.
- All Markdown and model output rendered in the webview is HTML-escaped.
- Git diff reads execute `git` via `execFile` with fixed arguments (no shell interpolation).
- Workspace file context attachment enforces workspace-folder containment.

## License

MIT
