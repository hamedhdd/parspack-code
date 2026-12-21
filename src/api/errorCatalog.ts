import { ParsPackApiError } from '../core/types.js';

interface CatalogEntry {
  recovery: string;
  retryable: boolean;
}

const ERROR_CODE_CATALOG: Readonly<Record<string, CatalogEntry>> = {
  missing_model: {
    recovery: 'Select a valid model ID in ParsPack Code settings or from the model picker.',
    retryable: false,
  },
  missing_required_parameter: {
    recovery: 'Ensure the prompt message is non-empty and try again.',
    retryable: false,
  },
  model_not_allowed: {
    recovery: 'This API key is not permitted to use the selected model. Pick an allowed model or update key permissions in ParsPack AI Studio.',
    retryable: false,
  },
  modality_not_allowed: {
    recovery: 'The selected model does not support this input/output modality. Switch to a text/code model.',
    retryable: false,
  },
  provider_bad_request: {
    recovery: 'The upstream provider rejected the request parameters. Lower max tokens or simplify the prompt.',
    retryable: false,
  },
  provider_conflict: {
    recovery: 'A conflict occurred on the upstream model provider. Retry after a few seconds.',
    retryable: true,
  },
  provider_payload_too_large: {
    recovery: 'The request payload exceeds the provider limit. Remove large attached files or shorten your selection.',
    retryable: false,
  },
  provider_unsupported_media_type: {
    recovery: 'Unsupported input format sent to the model provider.',
    retryable: false,
  },
  provider_unprocessable_entity: {
    recovery: 'Request structure is valid, but its content could not be processed. Review attached context.',
    retryable: false,
  },
  provider_context_length_exceeded: {
    recovery: 'Prompt + history exceeded the model context window. Start a new chat, detach files, or select a larger-context model.',
    retryable: false,
  },
  provider_content_filtered: {
    recovery: 'The upstream provider safety filter blocked this input or response. Edit the prompt and try again.',
    retryable: false,
  },
  insufficient_balance: {
    recovery: 'Your ParsPack AI Studio credit balance is insufficient. Top up your balance in the ParsPack panel and retry.',
    retryable: false,
  },
  disallowed_ip: {
    recovery: 'Your current IP address is not allowlisted for this API key. Add your IP in ParsPack AI Studio key settings.',
    retryable: false,
  },
  forbidden: {
    recovery: 'Access denied for this API key or account. Verify key status, expiration, and permissions in ParsPack AI Studio.',
    retryable: false,
  },
  model_not_found: {
    recovery: 'The configured model ID does not exist. Click Refresh Models and pick an active model.',
    retryable: false,
  },
  not_found: {
    recovery: 'The requested API resource or endpoint was not found. Check your Base URL (default: https://ai.parspack.com/v1).',
    retryable: false,
  },
  conflict: {
    recovery: 'A pending transaction or resource conflict is active on your account. Wait a moment and retry.',
    retryable: true,
  },
  operation_not_supported_error: {
    recovery: 'The selected model adapter does not support this operation. Switch protocol (OpenAI/Anthropic) or choose another model.',
    retryable: false,
  },
  integration_error: {
    recovery: 'Internal ParsPack AI Studio integration error. Retry shortly or check service status.',
    retryable: true,
  },
  integration_timeout: {
    recovery: 'Internal ParsPack AI Studio integration timed out. Retry after a few seconds.',
    retryable: true,
  },
  database_error: {
    recovery: 'Upstream database error in AI Studio. Retry shortly.',
    retryable: true,
  },
  provider_not_found: {
    recovery: 'The requested model is temporarily unavailable. Select another model or retry later.',
    retryable: true,
  },
  provider_authentication_failed: {
    recovery: 'Upstream provider authentication failed. Retry shortly or try another model.',
    retryable: true,
  },
  provider_permission_denied: {
    recovery: 'Upstream provider denied access for this model. Retry later or pick another model.',
    retryable: false,
  },
  provider_timeout: {
    recovery: 'The upstream model provider timed out. Retry or reduce prompt size / max tokens.',
    retryable: true,
  },
  provider_unavailable: {
    recovery: 'The upstream model provider is temporarily unavailable. Wait briefly or switch models.',
    retryable: true,
  },
  provider_server_error: {
    recovery: 'Internal upstream model provider error. Retry in a few seconds.',
    retryable: true,
  },
  provider_connection_error: {
    recovery: 'Could not connect to the upstream model provider. Retry shortly.',
    retryable: true,
  },
  provider_invalid_response: {
    recovery: 'The upstream model provider returned an invalid response. Retry your request.',
    retryable: true,
  },
  provider_error: {
    recovery: 'Upstream provider error. Retry or try another model.',
    retryable: true,
  },
  rate_limit_exceeded: {
    recovery: 'Rate or budget limit reached (RPM, TPM, daily, or budget cap). Wait for the limit window to reset or raise the key budget in AI Studio.',
    retryable: true,
  },
  provider_insufficient_balance: {
    recovery: 'The upstream provider has insufficient credit right now. Retry later or pick another model.',
    retryable: true,
  },
  provider_rate_limited: {
    recovery: 'Upstream model provider is rate limiting requests. Wait a few seconds and retry.',
    retryable: true,
  },
  invalid_api_key: {
    recovery: 'API key is invalid or expired. Run "ParsPack Code: Set API Key" with a valid key from ParsPack AI Studio.',
    retryable: false,
  },
};

export function parseParsPackErrorResponse(httpStatus: number, rawBody: string): ParsPackApiError {
  let code = '';
  let message = '';

  const trimmed = rawBody.trim();
  if (trimmed) {
    try {
      const json = JSON.parse(trimmed) as {
        error?: { code?: string; type?: string; message?: string } | string;
        code?: string;
        message?: string;
      };
      if (json.error && typeof json.error === 'object') {
        code = String(json.error.code ?? json.error.type ?? json.code ?? '').trim();
        message = String(json.error.message ?? json.message ?? '').trim();
      } else if (typeof json.error === 'string') {
        message = json.error.trim();
        code = String(json.code ?? '').trim();
      } else {
        code = String(json.code ?? '').trim();
        message = String(json.message ?? '').trim();
      }
    } catch {
      message = trimmed.slice(0, 400);
    }
  }

  if (!code) {
    code = inferCodeFromStatus(httpStatus);
  }
  if (!message) {
    message = `HTTP ${httpStatus} request failed.`;
  }

  const catalogEntry = ERROR_CODE_CATALOG[code] ?? inferFallbackRecovery(httpStatus);
  return {
    httpStatus,
    code,
    message,
    recovery: catalogEntry.recovery,
    retryable: catalogEntry.retryable,
  };
}

export class ParsPackHttpError extends Error {
  public readonly apiError: ParsPackApiError;

  constructor(apiError: ParsPackApiError) {
    super(`${apiError.message} (${apiError.code || `HTTP ${apiError.httpStatus}`})`);
    this.name = 'ParsPackHttpError';
    this.apiError = apiError;
  }
}

export function formatErrorAsParsPackError(err: unknown): ParsPackApiError {
  if (err instanceof ParsPackHttpError) {
    return err.apiError;
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    'apiError' in err &&
    isParsPackApiError((err as { apiError: unknown }).apiError)
  ) {
    return (err as { apiError: ParsPackApiError }).apiError;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError') {
      return {
        httpStatus: 0,
        code: 'request_aborted',
        message: 'Generation cancelled.',
        recovery: 'Send a new message whenever ready.',
        retryable: true,
      };
    }
    return {
      httpStatus: 0,
      code: 'network_error',
      message: err.message,
      recovery: 'Verify internet connectivity, proxy settings, and Base URL (https://ai.parspack.com/v1).',
      retryable: true,
    };
  }
  return {
    httpStatus: 0,
    code: 'unknown_error',
    message: String(err),
    recovery: 'Check the ParsPack Code output channel for details and retry.',
    retryable: true,
  };
}

function isParsPackApiError(value: unknown): value is ParsPackApiError {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.httpStatus === 'number' &&
    typeof v.code === 'string' &&
    typeof v.message === 'string' &&
    typeof v.recovery === 'string' &&
    typeof v.retryable === 'boolean'
  );
}

function inferCodeFromStatus(status: number): string {
  switch (status) {
    case 401:
      return 'invalid_api_key';
    case 402:
      return 'insufficient_balance';
    case 403:
      return 'forbidden';
    case 404:
      return 'not_found';
    case 409:
      return 'conflict';
    case 429:
      return 'rate_limit_exceeded';
    default:
      return `http_${status}`;
  }
}

function inferFallbackRecovery(status: number): CatalogEntry {
  if (status === 401) {
    return ERROR_CODE_CATALOG.invalid_api_key;
  }
  if (status >= 500) {
    return {
      recovery: 'Server error returned by ParsPack AI Studio. Wait a few seconds and retry.',
      retryable: true,
    };
  }
  return {
    recovery: 'Check your API key, selected model, and Base URL in ParsPack Code settings.',
    retryable: false,
  };
}
