export interface SseEvent {
  event?: string;
  data: string;
}

/**
 * Incremental Server-Sent Events parser compliant with WHATWG framing.
 * Handles CRLF/LF line endings, multi-line data fields, comments, and chunk splits.
 */
export class SseParser {
  private buffer = '';

  public push(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const events: SseEvent[] = [];

    let separatorIndex: number;
    while ((separatorIndex = this.buffer.indexOf('\n\n')) !== -1) {
      const rawBlock = this.buffer.slice(0, separatorIndex);
      this.buffer = this.buffer.slice(separatorIndex + 2);
      const parsed = this.parseBlock(rawBlock);
      if (parsed) {
        events.push(parsed);
      }
    }

    return events;
  }

  public flush(): SseEvent[] {
    if (!this.buffer.trim()) {
      this.buffer = '';
      return [];
    }
    const parsed = this.parseBlock(this.buffer);
    this.buffer = '';
    return parsed ? [parsed] : [];
  }

  private parseBlock(block: string): SseEvent | null {
    let eventName: string | undefined;
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) {
        continue;
      }
      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }

      if (field === 'event') {
        eventName = value;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length === 0) {
      return null;
    }

    return {
      event: eventName,
      data: dataLines.join('\n'),
    };
  }
}

export async function readSseStream(
  response: Response,
  onEvent: (event: SseEvent) => void
): Promise<void> {
  if (!response.body) {
    throw new Error('Response body is empty.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = new SseParser();

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      const text = decoder.decode(value, { stream: true });
      for (const evt of parser.push(text)) {
        onEvent(evt);
      }
    }
    const tail = decoder.decode();
    if (tail) {
      for (const evt of parser.push(tail)) {
        onEvent(evt);
      }
    }
    for (const evt of parser.flush()) {
      onEvent(evt);
    }
  } finally {
    reader.releaseLock();
  }
}
