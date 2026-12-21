import { ILLMProvider } from '../core/interfaces.js';
import {
  ApiMessageParam,
  CompletionRequest,
  CompletionResult,
  ModelInfo,
  StreamChunk,
  TokenUsage,
  ToolCallRequest,
} from '../core/types.js';
import { ParsPackHttpError, parseParsPackErrorResponse } from './errorCatalog.js';
import { createCombinedSignal, OpenAICompatibleProvider } from './openAIProvider.js';
import { readSseStream } from './sseParser.js';
import { joinApiUrl } from './urlUtils.js';

interface AnthropicStreamEvent {
  type?: string;
  index?: number;
  content_block?: {
    type?: string;
    id?: string;
    name?: string;
    input?: Record<string, unknown>;
  };
  delta?: {
    type?: string;
    text?: string;
    partial_json?: string;
    stop_reason?: string;
  };
  message?: {
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
  error?: {
    type?: string;
    message?: string;
  };
}

interface AnthropicResponse {
  content?: Array<{
    type?: string;
    text?: string;
    id?: string;
    name?: string;
    input?: Record<string, unknown>;
  }>;
  model?: string;
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fallback below
  }
  return {};
}

function serializeAnthropicMessages(
  messages: ApiMessageParam[],
  includeToolBlocks: boolean
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const m of messages) {
    if (m.role === 'system') {
      continue;
    }
    if (m.role === 'tool' && m.toolCallId) {
      if (!includeToolBlocks) {
        out.push({
          role: 'user',
          content: `[Tool result for ${m.toolCallId}]:\n${m.content}`,
        });
        continue;
      }
      const block = {
        type: 'tool_result',
        tool_use_id: m.toolCallId,
        content: m.content,
      };
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        (prev.content as Array<Record<string, unknown>>).push(block);
      } else {
        out.push({ role: 'user', content: [block] });
      }
      continue;
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      if (!includeToolBlocks) {
        const callsSummary = m.toolCalls
          .map((tc) => `[Called ${tc.name}(${tc.argumentsJson || '{}'})]`)
          .join('\n');
        const combined = [m.content, callsSummary].filter(Boolean).join('\n');
        out.push({ role: 'assistant', content: combined || '[Tool call]' });
        continue;
      }
      const blocks: Array<Record<string, unknown>> = [];
      if (m.content) {
        blocks.push({ type: 'text', text: m.content });
      }
      for (const tc of m.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: safeParseJsonObject(tc.argumentsJson),
        });
      }
      out.push({ role: 'assistant', content: blocks });
      continue;
    }
    out.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    });
  }
  return out;
}

const ANTHROPIC_VERSION = '2023-06-01';

/**
 * Anthropic Messages API adapter compatible with ParsPack AI Studio's
 * https://ai.parspack.com/anthropic/ endpoint (documented in Claude Code guide).
 */
export class AnthropicCompatibleProvider implements ILLMProvider {
  public readonly protocol = 'anthropic' as const;
  private readonly openAIFallback: OpenAICompatibleProvider;

  constructor(openAIFallback = new OpenAICompatibleProvider()) {
    this.openAIFallback = openAIFallback;
  }

  public async listModels(
    apiKey: string,
    baseUrl: string,
    timeoutMs: number,
    externalSignal?: AbortSignal
  ): Promise<ModelInfo[]> {
    // ParsPack AI Studio exposes dynamic model discovery on /v1/models.
    const derivedOpenAIBase = baseUrl.replace(/\/anthropic\/?$/i, '/v1');
    return this.openAIFallback.listModels(apiKey, derivedOpenAIBase, timeoutMs, externalSignal);
  }

  public async streamChat(
    apiKey: string,
    baseUrl: string,
    request: CompletionRequest,
    timeoutMs: number,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<CompletionResult> {
    const url = joinApiUrl(baseUrl, '/v1/messages');
    const startedAt = Date.now();
    const { signal, cleanup } = createCombinedSignal(timeoutMs, request.signal);

    const hasTools = Boolean(request.tools && request.tools.length > 0);
    const messages = serializeAnthropicMessages(request.messages, hasTools);

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      max_tokens: request.maxTokens,
      temperature: request.temperature,
      stream: true,
    };
    if (request.systemPrompt) {
      body.system = request.systemPrompt;
    }
    if (hasTools && request.tools) {
      body.tools = request.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
      if (request.toolChoice === 'none') {
        body.tool_choice = { type: 'none' };
      } else {
        body.tool_choice = { type: 'auto' };
      }
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          Authorization: `Bearer ${apiKey}`,
          'anthropic-version': ANTHROPIC_VERSION,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!response.ok) {
        const errBody = await response.text();
        throw new ParsPackHttpError(parseParsPackErrorResponse(response.status, errBody));
      }

      let fullContent = '';
      let promptTokens = 0;
      let completionTokens = 0;
      let hasUsage = false;
      let finishReason: string | undefined;
      const toolBlocks = new Map<number, ToolCallRequest>();

      await readSseStream(response, (evt) => {
        let parsed: AnthropicStreamEvent;
        try {
          parsed = JSON.parse(evt.data) as AnthropicStreamEvent;
        } catch {
          return;
        }

        if (parsed.type === 'error' && parsed.error) {
          throw new ParsPackHttpError(
            parseParsPackErrorResponse(400, JSON.stringify({ error: parsed.error }))
          );
        }

        if (parsed.type === 'message_start' && parsed.message?.usage) {
          promptTokens = parsed.message.usage.input_tokens ?? promptTokens;
          hasUsage = true;
        }

        if (
          parsed.type === 'content_block_start' &&
          parsed.content_block?.type === 'tool_use' &&
          parsed.content_block.name
        ) {
          const idx = typeof parsed.index === 'number' ? parsed.index : toolBlocks.size;
          const initialInput =
            parsed.content_block.input && Object.keys(parsed.content_block.input).length > 0
              ? JSON.stringify(parsed.content_block.input)
              : '';
          toolBlocks.set(idx, {
            id: parsed.content_block.id ?? `toolu_${idx}`,
            name: parsed.content_block.name,
            argumentsJson: initialInput,
          });
        }

        if (parsed.type === 'content_block_delta') {
          if (parsed.delta?.text) {
            fullContent += parsed.delta.text;
            onChunk({ textDelta: parsed.delta.text });
          } else if (parsed.delta?.partial_json) {
            const idx = typeof parsed.index === 'number' ? parsed.index : 0;
            const block = toolBlocks.get(idx);
            if (block) {
              block.argumentsJson += parsed.delta.partial_json;
            }
          }
        }

        if (parsed.type === 'message_delta') {
          if (parsed.usage?.output_tokens !== undefined) {
            completionTokens = parsed.usage.output_tokens;
            hasUsage = true;
          }
          if (parsed.delta?.stop_reason) {
            finishReason = parsed.delta.stop_reason;
            onChunk({ finishReason: parsed.delta.stop_reason });
          }
        }
      });

      const toolCalls = Array.from(toolBlocks.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, tc]) => ({
          ...tc,
          argumentsJson: tc.argumentsJson.trim() || '{}',
        }));

      if (toolCalls.length > 0) {
        onChunk({ toolCalls });
      }

      const usage: TokenUsage | undefined = hasUsage
        ? {
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
          }
        : undefined;
      if (usage) {
        onChunk({ usage });
      }

      return {
        content: fullContent,
        model: request.model,
        latencyMs: Date.now() - startedAt,
        usage,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        finishReason,
      };
    } finally {
      cleanup();
    }
  }

  public async complete(
    apiKey: string,
    baseUrl: string,
    request: CompletionRequest,
    timeoutMs: number
  ): Promise<CompletionResult> {
    const url = joinApiUrl(baseUrl, '/v1/messages');
    const startedAt = Date.now();
    const { signal, cleanup } = createCombinedSignal(timeoutMs, request.signal);

    const hasTools = Boolean(request.tools && request.tools.length > 0);
    const messages = serializeAnthropicMessages(request.messages, hasTools);

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      max_tokens: request.maxTokens,
      temperature: request.temperature,
      stream: false,
    };
    if (request.systemPrompt) {
      body.system = request.systemPrompt;
    }
    if (hasTools && request.tools) {
      body.tools = request.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
      if (request.toolChoice === 'none') {
        body.tool_choice = { type: 'none' };
      } else {
        body.tool_choice = { type: 'auto' };
      }
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          Authorization: `Bearer ${apiKey}`,
          'anthropic-version': ANTHROPIC_VERSION,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!response.ok) {
        const errBody = await response.text();
        throw new ParsPackHttpError(parseParsPackErrorResponse(response.status, errBody));
      }

      const payload = (await response.json()) as AnthropicResponse;
      const content = (payload.content ?? [])
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text ?? '')
        .join('');
      const toolCalls: ToolCallRequest[] = (payload.content ?? [])
        .filter((part) => part.type === 'tool_use' && typeof part.name === 'string')
        .map((part, idx) => ({
          id: part.id ?? `toolu_${idx}`,
          name: part.name ?? '',
          argumentsJson: JSON.stringify(part.input ?? {}),
        }));

      const usage: TokenUsage | undefined = payload.usage
        ? {
            promptTokens: payload.usage.input_tokens ?? 0,
            completionTokens: payload.usage.output_tokens ?? 0,
            totalTokens: (payload.usage.input_tokens ?? 0) + (payload.usage.output_tokens ?? 0),
          }
        : undefined;

      return {
        content,
        model: payload.model ?? request.model,
        latencyMs: Date.now() - startedAt,
        usage,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        finishReason: payload.stop_reason,
      };
    } finally {
      cleanup();
    }
  }
}
