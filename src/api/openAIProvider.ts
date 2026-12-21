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
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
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
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  model?: string;
}

function serializeOpenAIMessages(
  messages: ApiMessageParam[],
  systemPrompt?: string
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (systemPrompt) {
    out.push({ role: 'system', content: systemPrompt });
  }
  for (const m of messages) {
    if (m.role === 'tool' && m.toolCallId) {
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId,
        content: m.content,
      });
    } else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      out.push({
        role: 'assistant',
        content: m.content || '',
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.argumentsJson || '{}',
          },
        })),
      });
    } else {
      out.push({
        role: m.role,
        content: m.content,
      });
    }
  }
  return out;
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

    const messages = serializeOpenAIMessages(request.messages, request.systemPrompt);

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
      body.tool_choice = request.toolChoice ?? 'auto';
    }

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
      let reasoningFallback = '';
      let usage: TokenUsage | undefined;
      let finishReason: string | undefined;
      const toolCallsByIndex = new Map<number, ToolCallRequest>();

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
        const reasoningDelta = choice?.delta?.reasoning_content;
        if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
          reasoningFallback += reasoningDelta;
        }

        const deltaToolCalls = choice?.delta?.tool_calls;
        if (Array.isArray(deltaToolCalls)) {
          for (const tc of deltaToolCalls) {
            const idx = typeof tc.index === 'number' ? tc.index : 0;
            const current = toolCallsByIndex.get(idx) ?? {
              id: tc.id ?? `call_${idx}`,
              name: '',
              argumentsJson: '',
            };
            if (tc.id) {
              current.id = tc.id;
            }
            if (tc.function?.name) {
              current.name += tc.function.name;
            }
            if (tc.function?.arguments) {
              current.argumentsJson += tc.function.arguments;
            }
            toolCallsByIndex.set(idx, current);
          }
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
          finishReason = choice.finish_reason;
          onChunk({ finishReason: choice.finish_reason });
        }
      });

      const toolCalls = Array.from(toolCallsByIndex.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, tc]) => tc)
        .filter((tc) => tc.name.trim().length > 0);

      if (toolCalls.length > 0) {
        onChunk({ toolCalls });
      } else if (!fullContent.trim() && reasoningFallback.trim()) {
        fullContent = reasoningFallback.trim();
        onChunk({ textDelta: fullContent });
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
    const url = joinApiUrl(baseUrl, '/chat/completions');
    const startedAt = Date.now();
    const { signal, cleanup } = createCombinedSignal(timeoutMs, request.signal);

    const messages = serializeOpenAIMessages(request.messages, request.systemPrompt);

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      stream: false,
    };
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
      body.tool_choice = request.toolChoice ?? 'auto';
    }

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
      const choice = payload.choices?.[0];
      const content =
        (choice?.message?.content ?? '').trim() ||
        (choice?.message?.reasoning_content ?? '').trim();
      const toolCalls: ToolCallRequest[] = (choice?.message?.tool_calls ?? [])
        .filter((tc) => Boolean(tc.function?.name))
        .map((tc, idx) => ({
          id: tc.id ?? `call_${idx}`,
          name: tc.function?.name ?? '',
          argumentsJson: tc.function?.arguments ?? '{}',
        }));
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
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        finishReason: choice?.finish_reason ?? undefined,
      };
    } finally {
      cleanup();
    }
  }
}
