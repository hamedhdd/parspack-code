import { ILLMProvider } from '../core/interfaces.js';
import {
  CompletionRequest,
  CompletionResult,
  ModelInfo,
  StreamChunk,
  TokenUsage,
} from '../core/types.js';
import { ParsPackHttpError, parseParsPackErrorResponse } from './errorCatalog.js';
import { createCombinedSignal, OpenAICompatibleProvider } from './openAIProvider.js';
import { readSseStream } from './sseParser.js';
import { joinApiUrl } from './urlUtils.js';

interface AnthropicStreamEvent {
  type?: string;
  delta?: {
    type?: string;
    text?: string;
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
  content?: Array<{ type?: string; text?: string }>;
  model?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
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

    const messages = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));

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

        if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
          fullContent += parsed.delta.text;
          onChunk({ textDelta: parsed.delta.text });
        }

        if (parsed.type === 'message_delta') {
          if (parsed.usage?.output_tokens !== undefined) {
            completionTokens = parsed.usage.output_tokens;
            hasUsage = true;
          }
          if (parsed.delta?.stop_reason) {
            onChunk({ finishReason: parsed.delta.stop_reason });
          }
        }
      });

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

    const messages = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));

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
      };
    } finally {
      cleanup();
    }
  }
}
