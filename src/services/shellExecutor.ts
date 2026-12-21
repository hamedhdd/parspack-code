import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { ENV_API_KEY_NAMES } from '../core/constants.js';
import { IShellExecutor } from '../core/interfaces.js';
import { ShellExecutionResult } from '../core/types.js';

export const SHELL_TOOL_NAME = 'run_shell_command';

export const SHELL_TOOL_DEFINITION = {
  name: SHELL_TOOL_NAME,
  description:
    'Execute a shell command inside the user active VS Code workspace directory and return exit code, stdout, and stderr. Use concise, non-interactive commands only.',
  parameters: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: 'The shell command to execute in the workspace directory.',
      },
      reason: {
        type: 'string',
        description: 'Brief one-sentence explanation of why this command is needed.',
      },
    },
    required: ['command'],
  },
};

function sanitizeChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NO_COLOR: '1',
    TERM: 'dumb',
  };
  for (const secretName of ENV_API_KEY_NAMES) {
    delete env[secretName];
  }
  return env;
}

export class ShellExecutor implements IShellExecutor {
  constructor(private readonly getWorkspaceRoot: () => string | undefined) {}

  public getWorkingDirectory(): string {
    const ws = this.getWorkspaceRoot();
    if (ws && existsSync(ws)) {
      return ws;
    }
    return homedir();
  }

  public execute(
    command: string,
    options: { timeoutMs: number; maxOutputBytes: number; cwd?: string; signal?: AbortSignal }
  ): Promise<ShellExecutionResult> {
    const trimmed = command.trim();
    if (!trimmed) {
      return Promise.resolve({
        exitCode: 1,
        stdout: '',
        stderr: 'Command cannot be empty.',
        durationMs: 0,
        cwd: options.cwd ?? this.getWorkingDirectory(),
        truncated: false,
        timedOut: false,
      });
    }

    const cwd = options.cwd && path.isAbsolute(options.cwd) && existsSync(options.cwd)
      ? options.cwd
      : this.getWorkingDirectory();
    const maxBytes = Math.max(1024, options.maxOutputBytes);
    const timeoutMs = Math.max(1000, options.timeoutMs);
    const startedAt = Date.now();

    const isPosix = process.platform !== 'win32';

    return new Promise((resolve) => {
      const child = spawn(trimmed, {
        cwd,
        shell: true,
        detached: isPosix,
        env: sanitizeChildEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let truncated = false;
      let timedOut = false;
      let settled = false;
      let sigkillTimer: ReturnType<typeof setTimeout> | undefined;
      let forceFinishTimer: ReturnType<typeof setTimeout> | undefined;

      const appendChunk = (target: Buffer[], chunk: Buffer, isStdout: boolean) => {
        const current = isStdout ? stdoutBytes : stderrBytes;
        const remaining = maxBytes - current;
        if (remaining <= 0) {
          truncated = true;
          return;
        }
        const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
        if (chunk.byteLength > remaining) {
          truncated = true;
        }
        target.push(slice);
        if (isStdout) {
          stdoutBytes += slice.byteLength;
        } else {
          stderrBytes += slice.byteLength;
        }
      };

      const killChild = () => {
        try {
          if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
              stdio: 'ignore',
              windowsHide: true,
            });
          } else if (isPosix && child.pid) {
            try {
              process.kill(-child.pid, 'SIGTERM');
            } catch {
              child.kill('SIGTERM');
            }
            if (!sigkillTimer) {
              sigkillTimer = setTimeout(() => {
                if (!settled && child.pid) {
                  try {
                    process.kill(-child.pid, 'SIGKILL');
                  } catch {
                    try {
                      child.kill('SIGKILL');
                    } catch {
                      // Already exited.
                    }
                  }
                }
              }, 1000);
            }
          } else {
            child.kill('SIGTERM');
          }
        } catch {
          // Process may have already exited.
        }
        // Guarantee settlement even if a grandchild holds stdio open after kill.
        if (!forceFinishTimer) {
          forceFinishTimer = setTimeout(() => finish(timedOut ? 124 : 1), 1500);
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killChild();
      }, timeoutMs);

      const onAbort = () => {
        killChild();
      };
      if (options.signal) {
        if (options.signal.aborted) {
          killChild();
        } else {
          options.signal.addEventListener('abort', onAbort, { once: true });
        }
      }

      const finish = (exitCode: number | null, extraStderr?: string) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (sigkillTimer) {
          clearTimeout(sigkillTimer);
        }
        if (forceFinishTimer) {
          clearTimeout(forceFinishTimer);
        }
        if (options.signal) {
          options.signal.removeEventListener('abort', onAbort);
        }
        const stdout = Buffer.concat(stdoutChunks).toString('utf8');
        let stderr = Buffer.concat(stderrChunks).toString('utf8');
        if (extraStderr) {
          stderr = stderr ? `${stderr}\n${extraStderr}` : extraStderr;
        }
        if (timedOut) {
          stderr = stderr
            ? `${stderr}\n[Command timed out after ${timeoutMs} ms]`
            : `[Command timed out after ${timeoutMs} ms]`;
        }
        resolve({
          exitCode,
          stdout,
          stderr,
          durationMs: Date.now() - startedAt,
          cwd,
          truncated,
          timedOut,
        });
      };

      child.stdout?.on('data', (chunk: Buffer) => appendChunk(stdoutChunks, chunk, true));
      child.stderr?.on('data', (chunk: Buffer) => appendChunk(stderrChunks, chunk, false));
      child.on('error', (err) => finish(1, err.message));
      child.on('close', (code) => finish(code));
    });
  }
}
