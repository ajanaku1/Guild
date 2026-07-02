import type { CapEvent, CapEventStream } from '../caps.js';

/** In-memory event stream for tests: register handlers, then `emit` events at them. */
export class FakeStream implements CapEventStream {
  private readonly handlers = new Map<string, Array<(e: CapEvent) => void>>();
  closed = false;

  on(type: string, handler: (event: CapEvent) => void): void {
    const list = this.handlers.get(type) ?? [];
    list.push(handler);
    this.handlers.set(type, list);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, event: CapEvent): void {
    for (const handler of this.handlers.get(type) ?? []) handler(event);
  }
}

/** Wait a macrotask so queued promise callbacks (pay/deliver/getDelivery) run. */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
