# Changelog

All notable changes to **ParsPack Code** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.2] - 2026-12-21

### Fixed
- **Preserved aborted conversations on chat switch (`ChatController`)**: Captured the target `Conversation` reference once at the start of `sendMessage()` and `runDirectShellCommand()` so clicking **New Chat** or loading another conversation mid-stream saves the aborted chat (prompt, partial text, and stop note) instead of overwriting the newly active chat.
- **Eliminated stale idle status race**: `sendMessage()` now awaits `activeTurnPromise` after aborting any prior turn so an older turn's `finally` block can never emit a stale `onStatusChange(false)` or pop the new turn's placeholder.
- **Anthropic protocol compatibility on tool-less follow-up calls**:
  - Added `toolChoice?: 'auto' | 'none'` support to both `OpenAICompatibleProvider` (`tool_choice: 'none'`) and `AnthropicCompatibleProvider` (`tool_choice: { type: 'none' }`).
  - Final wrap-up rounds and empty-response fallbacks now keep `tools` defined with `toolChoice: 'none'` instead of omitting `tools` while `tool_use` / `tool_result` blocks exist in history.
  - When retrying without tools (`toolUnsupported`) or serializing Anthropic messages without `tools`, tool calls and results are flattened into plain text.
- **POSIX process-group cleanup (`ShellExecutor`)**: On macOS/Linux, spawned shell commands now use `detached: true` and terminate the entire process group via `process.kill(-child.pid, 'SIGTERM')` (escalating to `SIGKILL` after 1 s) so child processes like dev servers or hung tests are not left orphaned.

### Added
- Security warning on `parspackCode.shell.mode = "auto"` in both VS Code settings schema and the Settings webview view regarding untrusted text in attached files or command output.
- Comprehensive `ChatController` unit tests in `test/run-tests.mjs` covering mid-stream chat switching, turn overlap synchronization, and Anthropic-safe wrap-up/fallback tool payloads.

## [1.1.1] - 2026-12-21

### Fixed
- **Prevented silent stops after shell errors**:
  - Added a guaranteed final wrap-up model turn (without tools) whenever the tool loop reaches `parspackCode.shell.maxRounds` with pending tool results.
  - Added automatic continuation recovery when a model returns an empty response after a shell failure (falls back to a non-streaming summary turn, or synthesizes a concise exit-code/stderr summary if still empty).
  - Stopped silently dropping unrecognized tool names — unknown tool calls now return a structured `role: 'tool'` error so the model self-corrects and continues.
  - Added strict tool-pair sanitization in `ChatController.buildApiMessages()` so orphaned `toolCalls` or orphaned `tool` results from aborted/failed turns can never poison subsequent API calls.
  - Added `reasoning_content` fallback handling in `OpenAICompatibleProvider` for reasoning models that emit empty `delta.content`, and serialized assistant tool-call content as `""` instead of `null`.
  - Cleaned up trailing empty assistant placeholders on stream completion.

### Improved
- Hardened `ShellExecutor` with `stdio: ['ignore', 'pipe', 'pipe']` (interactive prompts fail fast instead of hanging), `NO_COLOR=1` / `TERM=dumb` (clean output without ANSI noise), and a guaranteed post-kill settlement guard.
- Added configurable `parspackCode.shell.maxRounds` (default `10`, configurable in Settings).
- Added a **Copy** button on inline Shell execution cards and a one-click **Retry** button on API error cards.

## [1.1.0] - 2026-12-21

### Added
- **Shell command tool access** (`src/services/shellExecutor.ts`): Models can request `run_shell_command` tool calls (OpenAI `tools` and Anthropic `tool_use` SSE streaming supported) inside the active workspace directory.
  - Inline **Shell execution cards** in chat showing command, working directory, status badge (`Approval required`, `Running`, `Exit 0`, `Exit N`, `Denied`), duration (`tabular-nums`), and stdout/stderr output.
  - Configurable `parspackCode.shell.mode` (`ask` default with inline Approve/Deny buttons, `auto`, or `disabled`), `parspackCode.shell.timeoutMs`, and `parspackCode.shell.maxOutputBytes`.
  - Direct `/sh <command>` shortcut in the chat composer for running shell commands manually.
  - Automatic graceful fallback if a selected model does not support tool calling (`400`/`422`).
- Added Shell access mode and timeout controls directly inside the **Settings** view.

### Changed
- **Composer keyboard UX**: Pressing `Enter` now sends the message immediately and clears the prompt textarea cleanly; `Ctrl+Shift+Enter` (and `Shift+Enter`) inserts a newline at the cursor.
- **Settings save flow**: Saving settings now automatically returns to the **Chat** view and focuses the prompt input (validation errors stay on Settings with an inline error notice).

### Security
- Stripped `PARSPACK_API_KEY` and `ABRHA_API_KEY` from spawned shell child process environments and enforced timeout/abort process-tree termination.

## [1.0.1] - 2026-12-21

### Added
- Parsed live ParsPack AI Studio pricing metadata (`input_token_price_per_million`, `output_token_price_per_million`) and `long_context_token_limit` from `GET /v1/models` and displayed them in the VS Code model picker.

### Fixed
- Added structural (`apiError`) fallback matching in `formatErrorAsParsPackError()` so ParsPack HTTP errors (such as `404 model_not_found`) are mapped to exact status codes and recovery hints even across separate module bundle boundaries.

### Verified
- Executed live integration tests against `https://ai.parspack.com/v1` (268 models listed, OpenAI streaming/non-streaming chat, `model_not_found` error mapping) and `https://ai.parspack.com/anthropic` (Anthropic Messages streaming chat) without storing any API key on disk.

## [1.0.0] - 2026-12-21

### Added
- Initial production release of **ParsPack Code** for VS Code targeting [ParsPack AI Studio](https://docs.parspack.com/ai-studio/).
- Dual protocol LLM adapters implementing `ILLMProvider`:
  - `OpenAICompatibleProvider` (`https://ai.parspack.com/v1/models`, `/v1/chat/completions` with SSE streaming and usage tracking).
  - `AnthropicCompatibleProvider` (`https://ai.parspack.com/anthropic/v1/messages` with SSE streaming).
- Complete ParsPack AI Studio API error catalog mapping HTTP `400`/`402`/`403`/`404`/`409`/`422`/`424`/`429` error codes to actionable recovery guidance.
- Resilient WHATWG-compliant incremental SSE stream parser handling split chunks, CRLF/LF endings, comments, and multi-line data.
- Secure API key storage via VS Code `SecretStorage` with `PARSPACK_API_KEY` / `ABRHA_API_KEY` environment fallback.
- Sidebar Webview chat panel with light/dark theme adaptation, model switcher, streaming markdown renderer, per-message `Copy`/`Apply` actions keyed safely by message ID, context attachment chips, conversation history, settings panel, connection diagnostics, and live session token telemetry.
- Editor commands and context submenu (`Explain`, `Refactor`, `Fix Bugs / Diagnostics`, `Generate Unit Tests`, `Add Docstrings`, `Ask About Active File`, `Review Git Diff`, `Export Chat to Markdown`).
- `Inline Edit (Diff Preview)` command opening native VS Code diff view before applying changes.
- Diagnostics lightbulb `CodeActionProvider` (`Fix with ParsPack Code`, `Explain diagnostic with ParsPack Code`).
- Opt-in debounced `InlineCompletionItemProvider` (`parspackCode.inlineCompletions.enabled`, disabled by default).
- Status bar item showing active model, streaming status, and session token count.
- Template generators for Claude Code (`~/.claude/settings.json`) and Codex (`~/.codex/config.toml`) matching ParsPack AI Studio docs (placeholders only, zero secrets).
- Automated Node test suite (`test/run-tests.mjs`) covering URL guardrails, SSE framing, error catalog mapping, and live streaming against a mock HTTP server.
- UI preview screenshots under `docs/screenshots/` for dark chat, light chat, and settings/diagnostics views.

### Security
- Enforced strict Webview Content-Security-Policy with per-render cryptographic nonces.
- Escaped all rendered Markdown and code output prior to DOM insertion.
- Enforced HTTPS Base URL validation (loopback HTTP allowed for local tests only) and rejected embedded URL credentials.
- Used `execFile` without shell interpolation for Git diff capture.
- Enforced workspace-folder containment when attaching workspace files as context.
