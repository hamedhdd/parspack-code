export const EXTENSION_ID = 'parspackCode';
export const VIEW_ID = 'parspackCode.chatView';
export const DIFF_SCHEME = 'parspack-code-diff';

export const SECRET_KEY_NAME = 'parspackCode.apiKey';
export const HISTORY_STATE_KEY = 'parspackCode.conversations.v1';
export const MODELS_CACHE_KEY = 'parspackCode.modelsCache.v1';

export const DEFAULT_OPENAI_BASE_URL = 'https://ai.parspack.com/v1';
export const DEFAULT_ANTHROPIC_BASE_URL = 'https://ai.parspack.com/anthropic';
export const DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';
export const PARSPACK_DOCS_URL = 'https://docs.parspack.com/ai-studio/';
export const PARSPACK_API_KEYS_URL = 'https://docs.parspack.com/ai-studio/api-keys/';

export const DEFAULT_SYSTEM_PROMPT =
  'You are ParsPack Code, a concise and precise software engineering assistant running inside VS Code. Prefer minimal, correct, idiomatic code changes. Format code blocks with accurate language identifiers and keep explanations direct.';

export const ENV_API_KEY_NAMES = ['PARSPACK_API_KEY', 'ABRHA_API_KEY'] as const;

export const FALLBACK_MODELS = [
  'deepseek/deepseek-v4-flash',
];
