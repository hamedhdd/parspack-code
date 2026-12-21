import os
import pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(r'C:\Users\Hamed\.gemini\antigravity\scratch\parspack-code')
OUT_DIR = ROOT / 'docs' / 'screenshots'
OUT_DIR.mkdir(parents=True, exist_ok=True)

CSS_URI = (ROOT / 'media' / 'webview' / 'main.css').resolve().as_uri()
JS_URI = (ROOT / 'media' / 'webview' / 'main.js').resolve().as_uri()

PREVIEW_HTML = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="{CSS_URI}" />
  <title>ParsPack Code Preview</title>
</head>
<body>
  <div id="app" class="app-shell"></div>
  <script src="{JS_URI}"></script>
</body>
</html>
"""

SAMPLE_CONVERSATION = {
    'id': 'demo-conv-1',
    'title': 'Add retry backoff to fetchClient',
    'createdAt': 1797855000000,
    'updatedAt': 1797855120000,
    'messages': [
        {
            'id': 'm1',
            'role': 'user',
            'content': 'Add bounded exponential backoff for HTTP 429 and 5xx responses while keeping AbortSignal cancellation intact.',
            'createdAt': 1797855000000,
            'attachments': [
                {'id': 'a1', 'kind': 'selection', 'label': 'src/http/client.ts:18-46', 'content': ''}
            ]
        },
        {
            'id': 'm2',
            'role': 'assistant',
            'model': 'deepseek/deepseek-v4-flash',
            'createdAt': 1797855012000,
            'latencyMs': 840,
            'usage': {'promptTokens': 312, 'completionTokens': 198, 'totalTokens': 510},
            'content': (
                'Ran `git status -s` to check modified files before applying changes.'
            ),
            'shellRuns': [
                {
                    'id': 'sr1',
                    'command': 'git status -s',
                    'cwd': 'C:\\Users\\dev\\my-project',
                    'status': 'completed',
                    'exitCode': 0,
                    'durationMs': 42,
                    'stdout': ' M src/http/client.ts\n?? test/client.test.ts'
                }
            ]
        },
        {
            'id': 'm3',
            'role': 'assistant',
            'model': 'deepseek/deepseek-v4-flash',
            'createdAt': 1797855015000,
            'latencyMs': 840,
            'usage': {'promptTokens': 312, 'completionTokens': 198, 'totalTokens': 510},
            'content': (
                'Here is a minimal retry wrapper that honors `AbortSignal`.\n\n'
                '```typescript\n'
                'export async function fetchWithRetry(\n'
                '  url: string,\n'
                '  init: RequestInit,\n'
                '  retries = 3\n'
                '): Promise<Response> {\n'
                '  for (let i = 0; i <= retries; i++) {\n'
                '    const res = await fetch(url, init);\n'
                '    if (res.status !== 429 && res.status < 500)\n'
                '      return res;\n'
                '    if (i === retries) return res;\n'
                '    await sleep(250 * 2 ** i, init.signal);\n'
                '  }\n'
                '  throw new Error("Retries exhausted");\n'
                '}\n'
                '```'
            )
        }
    ]
}

SAMPLE_MODELS = [
    {'id': 'deepseek/deepseek-v4-flash', 'ownedBy': 'deepseek'},
    {'id': 'qwen/qwen3-coder', 'ownedBy': 'qwen'},
    {'id': 'Grok 4', 'ownedBy': 'xai'},
]

SAMPLE_HISTORY = [
    {'id': 'demo-conv-1', 'title': 'Add retry backoff to fetchClient', 'updatedAt': 1797855120000, 'messageCount': 2},
    {'id': 'demo-conv-2', 'title': 'Explain SSE chunk framing bug', 'updatedAt': 1797841000000, 'messageCount': 4},
]

SAMPLE_USAGE = {'requestCount': 7, 'promptTokens': 2410, 'completionTokens': 1185, 'totalTokens': 3595}

preview_file = ROOT / 'scripts' / '_preview.html'
preview_file.write_text(PREVIEW_HTML, encoding='utf-8')

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        # Standard VS Code sidebar width (420px) x crisp height (860px) at 2x DPR
        page = browser.new_page(viewport={'width': 420, 'height': 860}, device_scale_factor=2)
        page.goto(preview_file.resolve().as_uri(), wait_until='networkidle')

        # 1. Dark chat view
        page.evaluate("""(data) => window.__parspackPreview(data)""", {
            'theme': 'dark',
            'tab': 'chat',
            'keySource': 'secretStorage',
            'models': SAMPLE_MODELS,
            'conversation': SAMPLE_CONVERSATION,
            'history': SAMPLE_HISTORY,
            'usage': SAMPLE_USAGE,
        })
        page.wait_for_timeout(150)
        page.screenshot(path=str(OUT_DIR / 'chat-dark.png'))

        # 2. Light chat view
        page.evaluate("""(data) => window.__parspackPreview(data)""", {
            'theme': 'light',
            'tab': 'chat',
        })
        page.wait_for_timeout(150)
        page.screenshot(path=str(OUT_DIR / 'chat-light.png'))

        # 3. Settings & Connection Diagnostics view (dark)
        page.evaluate("""(data) => window.__parspackPreview(data)""", {
            'theme': 'dark',
            'tab': 'settings',
            'connectionResult': {
                'ok': True,
                'latencyMs': 218,
                'modelCount': 3,
                'protocol': 'openai',
                'baseUrl': 'https://ai.parspack.com/v1'
            }
        })
        page.wait_for_timeout(150)
        page.screenshot(path=str(OUT_DIR / 'settings-view.png'))

        browser.close()
finally:
    if preview_file.exists():
        preview_file.unlink()

print('Captured screenshots:', os.listdir(OUT_DIR))
