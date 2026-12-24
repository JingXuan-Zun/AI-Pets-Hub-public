// Background listening hears far more than it is told (12-17: 843 sounds were waiting for a slow
// recognizer, and the call "are you there" waited behind all of them). One at a time, and only the
// newest one waits: an old sound is not worth recognizing any more.
export function createLatestOnlyQueue<T>(work: (item: T) => Promise<void>, onDropped?: (count: number) => void) {
  let running = false;
  let waiting: { item: T } | null = null;
  let dropped = 0;
  const run = async (item: T) => {
    running = true;
    try {
      await work(item);
    } catch {
      // The work reports its own failures; the next one still gets its turn.
    }
    running = false;
    const next = waiting;
    waiting = null;
    if (dropped) {
      onDropped?.(dropped);
      dropped = 0;
    }
    if (next) void run(next.item);
  };
  return {
    clear: () => { waiting = null; },
    push: (item: T) => {
      if (!running) {
        void run(item);
        return;
      }
      if (waiting) dropped += 1;
      waiting = { item };
    },
  };
}
