import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { parseParsPackErrorResponse, formatErrorAsParsPackError, ParsPackHttpError } from '../out-test/api/errorCatalog.js';
import { SseParser } from '../out-test/api/sseParser.js';
import { normalizeBaseUrl, joinApiUrl } from '../out-test/api/urlUtils.js';
import { OpenAICompatibleProvider } from '../out-test/api/openAIProvider.js';
import { AnthropicCompatibleProvider } from '../out-test/api/anthropicProvider.js';
import { ProviderFactory } from '../out-test/api/providerFactory.js';
import { ShellExecutor, SHELL_TOOL_DEFINITION } from '../out-test/services/shellExecutor.js';
import { ChatController } from '../out-test/services/chatController.js';

describe('urlUtils', () => {
  it('normalizes trailing slashes and joins OpenAI /v1 paths cleanly', () => {
    assert.equal(normalizeBaseUrl('https://ai.parspack.com/v1///'), 'https://ai.parspack.com/v1');
    assert.equal(joinApiUrl('https://ai.parspack.com/v1/', '/models'), 'https://ai.parspack.com/v1/models');
    assert.equal(joinApiUrl('https://ai.parspack.com/v1', '/v1/chat/completions'), 'https://ai.parspack.com/v1/chat/completions');
    assert.equal(joinApiUrl('https://ai.parspack.com/anthropic/', '/v1/messages'), 'https://ai.parspack.com/anthropic/v1/messages');
  });

  it('rejects insecure non-localhost HTTP and embedded credentials', () => {
    assert.throws(() => normalizeBaseUrl('http://ai.parspack.com/v1'), /Insecure Base URL/);
    assert.throws(() => normalizeBaseUrl('https://user:pass@ai.parspack.com/v1'), /embedded credentials/);
    assert.equal(normalizeBaseUrl('http://127.0.0.1:4000/v1'), 'http://127.0.0.1:4000/v1');
  });
});

describe('SseParser', () => {
  it('reassembles split chunks, CRLF endings, comments, and multi-line data', () => {
    const parser = new SseParser();
    const out1 = parser.push(': keep-alive\r\nevent: content_block_delta\r\ndata: {"a":');
    assert.equal(out1.length, 0);
    const out2 = parser.push('1}\r\n\r\ndata: line1\ndata: line2\n\n');
    assert.equal(out2.length, 2);
    assert.equal(out2[0].event, 'content_block_delta');
    assert.equal(out2[0].data, '{"a":1}');
    assert.equal(out2[1].data, 'line1\nline2');
  });
});

describe('ParsPack errorCatalog', () => {
  it('maps documented ParsPack AI Studio error codes to recovery guidance', () => {
    const insufficient = parseParsPackErrorResponse(
      402,
      JSON.stringify({ error: { code: 'insufficient_balance', message: 'Please check your account balances.' } })
    );
    assert.equal(insufficient.httpStatus, 402);
    assert.equal(insufficient.code, 'insufficient_balance');
    assert.equal(insufficient.retryable, false);
    assert.match(insufficient.recovery, /credit balance/i);

    const ipErr = parseParsPackErrorResponse(
      403,
      JSON.stringify({ code: 'disallowed_ip', message: 'IP blocked' })
    );
    assert.equal(ipErr.code, 'disallowed_ip');
    assert.match(ipErr.recovery, /allowlisted/i);

    const rateErr = parseParsPackErrorResponse(
      429,
      JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'RPM rate limit exceeded' } })
    );
    assert.equal(rateErr.retryable, true);
    assert.match(rateErr.recovery, /RPM/);

    const wrapped = formatErrorAsParsPackError(new ParsPackHttpError(rateErr));
    assert.equal(wrapped.code, 'rate_limit_exceeded');
  });
});

describe('LLM Providers against local mock server', () => {
  it('streams OpenAI chat completions and lists models', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/models' && req.method === 'GET') {
        assert.equal(req.headers.authorization, 'Bearer test-key');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          data: [
            {
              id: 'qwen/qwen3-coder',
              owned_by: 'qwen',
              input_token_price_per_million: 120000,
              output_token_price_per_million: 360000,
            },
            { id: 'deepseek/deepseek-v4-flash', owned_by: 'deepseek' },
          ],
        }));
        return;
      }

      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        let rawBody = '';
        req.on('data', (c) => { rawBody += c; });
        req.on('end', () => {
          const parsed = JSON.parse(rawBody || '{}');
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          if (parsed.tools && parsed.tools.length > 0) {
            res.write('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"run_shell_command","arguments":"{\\"comm"}}]}}]}\n\n');
            res.write('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"and\\":\\"echo ok\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n');
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }
          res.write('data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n');
          res.write('data: {"choices":[{"delta":{"content":"ParsPack"}}]}\n\n');
          res.write('data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }

      if (req.url === '/anthropic/v1/messages' && req.method === 'POST') {
        assert.equal(req.headers['x-api-key'], 'test-key');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n');
        res.write('data: {"type":"content_block_delta","delta":{"text":"Claude path ok"}}\n\n');
        res.write('data: {"type":"message_delta","usage":{"output_tokens":3},"delta":{"stop_reason":"end_turn"}}\n\n');
        res.end();
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}/v1`;
    const anthropicUrl = `http://127.0.0.1:${addr.port}/anthropic`;

    try {
      const factory = new ProviderFactory();
      const openAI = factory.create('openai');
      assert.equal(openAI.protocol, 'openai');
      assert.equal(typeof openAI.streamChat, 'function');
      assert.ok(new OpenAICompatibleProvider());

      const models = await openAI.listModels('test-key', baseUrl, 5000);
      assert.deepEqual(models.map((m) => m.id), ['deepseek/deepseek-v4-flash', 'qwen/qwen3-coder']);
      assert.equal(models[1].inputPricePerMillion, 120000);
      assert.equal(models[1].outputPricePerMillion, 360000);

      const deltas = [];
      const res = await openAI.streamChat(
        'test-key',
        baseUrl,
        {
          model: 'deepseek/deepseek-v4-flash',
          messages: [{ role: 'user', content: 'Hi' }],
          temperature: 0.2,
          maxTokens: 64,
          stream: true,
        },
        5000,
        (chunk) => {
          if (chunk.textDelta) deltas.push(chunk.textDelta);
        }
      );

      assert.equal(deltas.join(''), 'Hello ParsPack');
      assert.equal(res.usage?.totalTokens, 16);

      const anthropic = factory.create('anthropic');
      assert.equal(anthropic.protocol, 'anthropic');
      assert.equal(typeof anthropic.streamChat, 'function');
      assert.ok(new AnthropicCompatibleProvider());
      const aDeltas = [];
      const aRes = await anthropic.streamChat(
        'test-key',
        anthropicUrl,
        {
          model: 'deepseek/deepseek-v4-flash',
          messages: [{ role: 'user', content: 'Hi' }],
          temperature: 0.2,
          maxTokens: 64,
          stream: true,
        },
        5000,
        (chunk) => {
          if (chunk.textDelta) aDeltas.push(chunk.textDelta);
        }
      );

      assert.equal(aDeltas.join(''), 'Claude path ok');
      assert.equal(aRes.usage?.promptTokens, 10);
      assert.equal(aRes.usage?.completionTokens, 3);

      // Verify OpenAI streamed tool_calls accumulation
      const toolRes = await openAI.streamChat(
        'test-key',
        baseUrl,
        {
          model: 'deepseek/deepseek-v4-flash',
          messages: [{ role: 'user', content: 'Run echo ok' }],
          temperature: 0,
          maxTokens: 64,
          stream: true,
          tools: [SHELL_TOOL_DEFINITION],
        },
        5000,
        () => {}
      );
      assert.equal(toolRes.toolCalls?.length, 1);
      assert.equal(toolRes.toolCalls?.[0].name, 'run_shell_command');
      assert.deepEqual(JSON.parse(toolRes.toolCalls?.[0].argumentsJson ?? '{}'), { command: 'echo ok' });
    } finally {
      server.close();
    }
  });
});

describe('ShellExecutor', () => {
  it('runs a command, strips API keys from env, sets NO_COLOR=1, and handles non-zero exit', async () => {
    process.env.PARSPACK_API_KEY = 'secret-should-be-stripped';
    const exec = new ShellExecutor(() => process.cwd());
    try {
      const res = await exec.execute(
        'node -e "console.log((process.env.PARSPACK_API_KEY || \'STRIPPED\') + \':\' + process.env.NO_COLOR)"',
        { timeoutMs: 5000, maxOutputBytes: 4096 }
      );
      assert.equal(res.exitCode, 0);
      assert.equal(res.stdout.trim(), 'STRIPPED:1');
      assert.equal(res.timedOut, false);

      const failRes = await exec.execute(
        'node -e "console.error(\'boom\'); process.exit(2)"',
        { timeoutMs: 5000, maxOutputBytes: 4096 }
      );
      assert.equal(failRes.exitCode, 2);
      assert.match(failRes.stderr, /boom/);
    } finally {
      delete process.env.PARSPACK_API_KEY;
    }
  });
});

function createFakeControllerHarness(providerImpl, overrides = {}) {
  const saved = new Map();
  const settings = {
    baseUrl: 'https://ai.parspack.com/v1',
    anthropicBaseUrl: 'https://ai.parspack.com/anthropic',
    protocol: 'anthropic',
    model: 'deepseek/deepseek-v4-flash',
    temperature: 0.2,
    maxTokens: 512,
    systemPrompt: 'Test system prompt',
    requestTimeoutMs: 5000,
    inlineCompletionsEnabled: false,
    inlineCompletionsDebounceMs: 650,
    inlineCompletionsMaxTokens: 128,
    maxHistoryConversations: 30,
    maxContextFileBytes: 120000,
    shellApprovalMode: 'auto',
    shellTimeoutMs: 5000,
    shellMaxOutputBytes: 4096,
    shellMaxRounds: 1,
    ...overrides,
  };

  const historyStore = {
    listConversations: () => Array.from(saved.values()),
    getConversation: (id) => saved.get(id),
    saveConversation: async (conv) => {
      saved.set(conv.id, structuredClone(conv));
    },
    deleteConversation: async (id) => {
      saved.delete(id);
    },
    clearAll: async () => {
      saved.clear();
    },
  };

  const shellExecutor = {
    getWorkingDirectory: () => process.cwd(),
    execute: async (command) => ({
      exitCode: command.includes('fail') ? 1 : 0,
      stdout: command.includes('fail') ? '' : 'ok-out',
      stderr: command.includes('fail') ? 'cmd failed' : '',
      durationMs: 12,
      cwd: process.cwd(),
      truncated: false,
      timedOut: false,
    }),
  };

  const controller = new ChatController(
    {
      getSettings: () => settings,
      getActiveBaseUrl: () => settings.anthropicBaseUrl,
      updateSetting: async () => {},
    },
    {
      getApiKey: async () => 'fake-key',
      setApiKey: async () => {},
      clearApiKey: async () => {},
      hasApiKey: async () => true,
      getKeySource: async () => 'secretStorage',
    },
    { create: () => providerImpl },
    historyStore,
    { formatAttachmentsForPrompt: () => '' },
    shellExecutor,
    { record: () => {} },
    { appendLine: () => {} }
  );

  return { controller, saved, settings };
}

describe('ChatController', () => {
  it('Bug 1: preserves and saves the aborted conversation when New Chat is clicked mid-stream', async () => {
    let releaseAbort;
    const provider = {
      protocol: 'anthropic',
      listModels: async () => [],
      complete: async () => ({ content: '', model: 'm', latencyMs: 1 }),
      streamChat: async (_k, _u, req, _t, onChunk) => {
        onChunk({ textDelta: 'Partial answer' });
        await new Promise((_resolve, reject) => {
          const onAbort = () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          };
          req.signal.addEventListener('abort', onAbort, { once: true });
          releaseAbort = onAbort;
        });
        return { content: 'Partial answer', model: req.model, latencyMs: 5 };
      },
    };

    const { controller, saved } = createFakeControllerHarness(provider);
    const oldId = controller.getActiveConversation().id;
    const streamEnds = [];
    const callbacks = {
      onConversationUpdate: () => {},
      onStreamDelta: () => {},
      onStreamEnd: (conv) => streamEnds.push(conv.id),
      onStatusChange: () => {},
    };

    const turn = controller.sendMessage('Original prompt', [], callbacks);
    await new Promise((r) => setTimeout(r, 20));

    // Switch to a brand new chat mid-stream
    const newConv = controller.newConversation();
    assert.notEqual(newConv.id, oldId);
    await turn;

    const savedOld = saved.get(oldId);
    assert.ok(savedOld, 'Aborted conversation must be saved');
    assert.equal(savedOld.messages[0].content, 'Original prompt');
    assert.equal(savedOld.messages[1].content, 'Partial answer');
    assert.equal(saved.has(newConv.id), false, 'Untouched new conversation must not be overwritten by aborted turn');
    assert.deepEqual(streamEnds, [], 'Aborted background turn must not fire onStreamEnd for inactive chat');
    void releaseAbort;
  });

  it('Bug 2: waits for previous turn cleanup so stale idle status never clobbers a new turn', async () => {
    let callCount = 0;
    const provider = {
      protocol: 'anthropic',
      listModels: async () => [],
      complete: async () => ({ content: '', model: 'm', latencyMs: 1 }),
      streamChat: async (_k, _u, req, _t, onChunk) => {
        callCount += 1;
        const myCall = callCount;
        if (myCall === 1) {
          await new Promise((_resolve, reject) => {
            req.signal.addEventListener('abort', () => {
              setTimeout(() => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                reject(err);
              }, 30);
            }, { once: true });
          });
        }
        onChunk({ textDelta: 'Second reply' });
        return { content: 'Second reply', model: req.model, latencyMs: 5 };
      },
    };

    const { controller } = createFakeControllerHarness(provider);
    const statuses = [];
    const callbacks = {
      onConversationUpdate: () => {},
      onStreamDelta: () => {},
      onStreamEnd: () => {},
      onStatusChange: (busy) => statuses.push(busy),
    };

    const first = controller.sendMessage('First', [], callbacks);
    await new Promise((r) => setTimeout(r, 10));
    const second = controller.sendMessage('Second', [], callbacks);
    await Promise.all([first, second]);

    // Must never have [true, true, false, false] where turn 1 clears busy after turn 2 starts
    assert.deepEqual(statuses, [true, false, true, false]);
    const msgs = controller.getActiveConversation().messages;
    assert.equal(msgs[msgs.length - 1].content, 'Second reply');
  });

  it('Bug 3: sends tools + toolChoice=none on wrap-up round and empty-response fallback (Anthropic safe)', async () => {
    const seenStreamRequests = [];
    const seenCompleteRequests = [];
    let streamTurn = 0;

    const provider = {
      protocol: 'anthropic',
      listModels: async () => [],
      streamChat: async (_k, _u, req) => {
        seenStreamRequests.push(req);
        streamTurn += 1;
        if (streamTurn === 1) {
          return {
            content: '',
            model: req.model,
            latencyMs: 5,
            toolCalls: [{ id: 'toolu_1', name: 'run_shell_command', argumentsJson: '{"command":"fail_cmd"}' }],
          };
        }
        // Final wrap-up round returns empty text to also trigger fallback completion
        return { content: '', model: req.model, latencyMs: 5 };
      },
      complete: async (_k, _u, req) => {
        seenCompleteRequests.push(req);
        return { content: 'Recovered explanation of shell error', model: req.model, latencyMs: 5 };
      },
    };

    const { controller } = createFakeControllerHarness(provider, { shellMaxRounds: 1 });
    await controller.sendMessage('Run failing cmd', [], {
      onConversationUpdate: () => {},
      onStreamDelta: () => {},
      onStreamEnd: () => {},
      onStatusChange: () => {},
    });

    assert.equal(seenStreamRequests.length, 2);
    assert.equal(seenStreamRequests[0].toolChoice, 'auto');
    assert.ok(seenStreamRequests[0].tools?.length === 1);

    // Wrap-up round must include tools with toolChoice: 'none' because history has tool_use/tool_result
    assert.equal(seenStreamRequests[1].toolChoice, 'none');
    assert.ok(seenStreamRequests[1].tools?.length === 1);

    // Empty-response fallback must also keep tools + toolChoice: 'none'
    assert.equal(seenCompleteRequests.length, 1);
    assert.equal(seenCompleteRequests[0].toolChoice, 'none');
    assert.ok(seenCompleteRequests[0].tools?.length === 1);

    const msgs = controller.getActiveConversation().messages;
    assert.equal(msgs[msgs.length - 1].content, 'Recovered explanation of shell error');
  });
});
