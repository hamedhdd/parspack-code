import { ILLMProvider } from '../core/interfaces.js';
import {
  CompletionRequest,
  CompletionResult,
  ModelInfo,
  StreamChunk,
  TokenUsage,
} from '../core/types.js';
import { ParsPackHttpError, parseParsPackErrorResponse } from './errorCatalog.js';
import { readSseStream } from './sseParser.js';
import { joinApiUrl } from './urlUtils.js';

interface OpenAIModelsResponse {
  data?: Array<{
    id?: string;
    owned_by?: string;
    context_length?: number;
    long_context_token_limit?: number | null;
    input_token_price_per_million?: number | null;
    output_token_price_per_million?: number | null;
    created?: number;
  }>;
}

interface OpenAIStreamPayload {
  choices?: Array<{
    delta?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { code?: string; message?: string };
}

interface OpenAIChatResponse {
  choices?: Array<{
    message?: { content?: string | null };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  model?: string;
}

export function createCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out.')), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export class OpenAICompatibleProvider implements ILLMProvider {
  public readonly protocol = 'openai' as const;

  public async listModels(
    apiKey: string,
    baseUrl: string,
    timeoutMs: number,
    externalSignal?: AbortSignal
  ): Promise<ModelInfo[]> {
    const url = joinApiUrl(baseUrl, '/models');
    const { signal, cleanup } = createCombinedSignal(timeoutMs, externalSignal);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal,
      });

      if (!response.ok) {
        const body = await response.text();
        throw new ParsPackHttpError(parseParsPackErrorResponse(response.status, body));
      }

      const payload = (await response.json()) as OpenAIModelsResponse;
      const models = (payload.data ?? [])
        .filter((item): item is NonNullable<OpenAIModelsResponse['data']>[number] & { id: string } =>
          typeof item?.id === 'string' && item.id.trim().length > 0
        )
        .map((item) => ({
          id: item.id,
          ownedBy: item.owned_by,
          contextWindow: item.context_length ?? item.long_context_token_limit ?? undefined,
          created: item.created,
          inputPricePerMillion:
            typeof item.input_token_price_per_million === 'number'
              ? item.input_token_price_per_million
              : undefined,
          outputPricePerMillion:
            typeof item.output_token_price_per_million === 'number'
              ? item.output_token_price_per_million
              : undefined,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));

      return models;
    } finally {
      cleanup();
    }
  }

  public async streamChat(
    apiKey: string,
    baseUrl: string,
    request: CompletionRequest,
    timeoutMs: number,
    onChunk: (chunk: StreamChunk) => void
  ): Promise<CompletionResult> {
    const url = joinApiUrl(baseUrl, '/chat/completions');
    const startedAt = Date.now();
    const { signal, cleanup } = createCombinedSignal(timeoutMs, request.signal);

    const messages = request.systemPrompt
      ? [{ role: 'system' as const, content: request.systemPrompt }, ...request.messages]
      : request.messages;

    const body = {
      model: request.model,
      messages,
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      stream: true,
      stream_options: { include_usage: true },
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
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
      let usage: TokenUsage | undefined;

      await readSseStream(response, (evt) => {
        if (evt.data === '[DONE]') {
          return;
        }
        let parsed: OpenAIStreamPayload;
        try {
          parsed = JSON.parse(evt.data) as OpenAIStreamPayload;
        } catch {
          return;
        }

        if (parsed.error) {
          throw new ParsPackHttpError(
            parseParsPackErrorResponse(400, JSON.stringify({ error: parsed.error }))
          );
        }

        const choice = parsed.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          fullContent += delta;
          onChunk({ textDelta: delta });
        }

        if (parsed.usage) {
          usage = {
            promptTokens: parsed.usage.prompt_tokens ?? 0,
            completionTokens: parsed.usage.completion_tokens ?? 0,
            totalTokens: parsed.usage.total_tokens ?? 0,
          };
          onChunk({ usage });
        }

        if (choice?.finish_reason) {
          onChunk({ finishReason: choice.finish_reason });
        }
      });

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
    const url = joinApiUrl(baseUrl, '/chat/completions');
    const startedAt = Date.now();
    const { signal, cleanup } = createCombinedSignal(timeoutMs, request.signal);

    const messages = request.systemPrompt
      ? [{ role: 'system' as const, content: request.systemPrompt }, ...request.messages]
      : request.messages;

    const body = {
      model: request.model,
      messages,
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      stream: false,
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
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

      const payload = (await response.json()) as OpenAIChatResponse;
      const content = payload.choices?.[0]?.message?.content ?? '';
      const usage: TokenUsage | undefined = payload.usage
        ? {
            promptTokens: payload.usage.prompt_tokens ?? 0,
            completionTokens: payload.usage.completion_tokens ?? 0,
            totalTokens: payload.usage.total_tokens ?? 0,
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
