/**
 * Singleton Multi-Worker Pool for SlashFX WASM Renderer
 * Shares one compiled WebAssembly.Module across 2..6 Web Workers with priority scheduling
 * and group cancellation so switching studio views never reloads WASM.
 */

export interface SlashScenePayload {
  key: number;
  files: [string, string];
}

export interface SlashAskOptions {
  scene?: SlashScenePayload;
  bytes?: Uint8Array;
  rank?: number;
  group?: string;
}

export interface SlashPresets {
  paths: Record<string, any>;
  elements: Record<string, { traits: Record<string, number>; colours: Record<string, any>; layers?: Record<string, number> }>;
}

interface CrewWorker {
  worker: Worker;
  busy: boolean;
}

interface QueuedJob {
  rank: number;
  group: string;
  ok: (out: Uint8Array) => void;
  no: (err: Error) => void;
  msg: {
    id: number;
    op: string;
    args: any[];
    bytes?: Uint8Array;
    key?: number;
    files?: [string, string];
  };
}

const dec = new TextDecoder();

class SlashFxPool {
  private crew: CrewWorker[] = [];
  private queue: QueuedJob[] = [];
  private waiting = new Map<number, { job: QueuedJob; slot: CrewWorker }>();
  private serial = 0;
  private initPromise: Promise<SlashPresets> | null = null;
  private cachedPresets: SlashPresets | null = null;

  get workerCount(): number {
    return this.crew.length;
  }

  nextSerial(): number {
    return ++this.serial;
  }

  private feed() {
    for (const slot of this.crew) {
      if (slot.busy || !this.queue.length) continue;
      let best = 0;
      for (let i = 1; i < this.queue.length; i++) {
        if (this.queue[i].rank < this.queue[best].rank) best = i;
      }
      const job = this.queue.splice(best, 1)[0];
      slot.busy = true;
      this.waiting.set(job.msg.id, { job, slot });
      slot.worker.postMessage(job.msg);
    }
  }

  private handleMessage = (ev: MessageEvent) => {
    const data = ev.data || {};
    const entry = this.waiting.get(data.id);
    if (!entry) return;
    this.waiting.delete(data.id);
    entry.slot.busy = false;
    this.feed();
    if (data.error === undefined) {
      entry.job.ok(data.out as Uint8Array);
    } else {
      entry.job.no(new Error(String(data.error)));
    }
  };

  async ensureReady(): Promise<SlashPresets> {
    if (this.cachedPresets) return this.cachedPresets;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const wasmUrl = new URL("./slashfx/slashfx.wasm", window.location.href).href;
      const res = await fetch(wasmUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch SlashFX WASM (${res.status}): ${wasmUrl}`);
      }
      const buf = await res.arrayBuffer();
      const module = await WebAssembly.compile(buf);

      const count = Math.min(6, Math.max(2, (navigator.hardwareConcurrency || 4) - 1));
      for (let i = 0; i < count; i++) {
        const worker = new Worker(new URL("./slashfx-worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = this.handleMessage;
        worker.postMessage({ wasm: module });
        this.crew.push({ worker, busy: false });
      }

      const rawBytes = await this.ask("presets", [], { rank: 0 });
      const raw = JSON.parse(dec.decode(rawBytes));
      this.cachedPresets = {
        paths: Object.fromEntries(raw.paths),
        elements: Object.fromEntries(raw.elements)
      };
      return this.cachedPresets;
    })().catch(err => {
      this.initPromise = null;
      throw err;
    });

    return this.initPromise;
  }

  ask(op: string, args: any[], opts: SlashAskOptions = {}): Promise<Uint8Array> {
    const { scene, bytes, rank = 1, group = "" } = opts;
    return new Promise((ok, no) => {
      this.queue.push({
        rank,
        group,
        ok,
        no,
        msg: {
          id: ++this.serial,
          op,
          args,
          bytes,
          key: scene?.key,
          files: scene?.files
        }
      });
      this.feed();
    });
  }

  drop(group: string) {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].group === group) {
        this.queue.splice(i, 1);
      }
    }
  }
}

export const slashFxPool = new SlashFxPool();
