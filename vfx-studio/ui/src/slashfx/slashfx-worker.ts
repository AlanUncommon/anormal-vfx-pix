/**
 * SlashFX Dedicated WebAssembly Render Worker
 * Runs one isolated `slashfx.wasm` instance per worker with scene caching and automatic crash recovery.
 * Adapted from KanghyuckMoon/slashfx & UnplannedPlayer/SlashFX-Studio (MIT License).
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

interface SlashWasmExports {
  memory: WebAssembly.Memory;
  room: (len: number) => number;
  out: () => number;
  load: (pathLen: number) => number;
  presets: () => number;
  facts: () => number;
  shot: (...args: number[]) => number;
  frame: (...args: number[]) => number;
  cell: (...args: any[]) => number;
  info: (...args: any[]) => number;
  png: (...args: number[]) => number;
}

let wasmModule: WebAssembly.Module | null = null;
let exportsRef: SlashWasmExports | null = null;
let loadedKey = -1;

const putBytes = (bytes: Uint8Array) => {
  const x = exportsRef!;
  const at = x.room(bytes.length);
  new Uint8Array(x.memory.buffer).set(bytes, at);
};

const takeBytes = (len: number) => {
  const x = exportsRef!;
  return new Uint8Array(x.memory.buffer, x.out(), len).slice();
};

const ops: Record<string, (args: any[], bytes?: Uint8Array) => Uint8Array> = {
  presets: () => takeBytes(exportsRef!.presets()),
  facts: () => takeBytes(exportsRef!.facts()),
  shot: a => takeBytes(exportsRef!.shot(...a)),
  frame: a => takeBytes(exportsRef!.frame(...a)),
  cell: a => takeBytes(exportsRef!.cell(...a)),
  info: a => takeBytes(exportsRef!.info(...a)),
  png: (a, bytes) => {
    if (bytes) putBytes(bytes);
    return takeBytes(exportsRef!.png(...a));
  }
};

self.onmessage = async (ev: MessageEvent) => {
  const { id, wasm, op, args = [], key, files, bytes } = ev.data || {};
  if (wasm) {
    wasmModule = wasm;
    return;
  }
  try {
    if (!wasmModule) throw new Error("SlashFX WASM module not initialized");
    if (!exportsRef) {
      const inst = await WebAssembly.instantiate(wasmModule, {});
      exportsRef = inst.exports as unknown as SlashWasmExports;
      loadedKey = -1;
    }
    if (files && key !== loadedKey) {
      const [pathBytes, elemBytes] = (files as string[]).map(t => enc.encode(t));
      const combined = new Uint8Array(pathBytes.length + elemBytes.length);
      combined.set(pathBytes);
      combined.set(elemBytes, pathBytes.length);
      putBytes(combined);
      loadedKey = -1;
      const errLen = exportsRef.load(pathBytes.length);
      if (errLen) {
        throw new Error(dec.decode(takeBytes(errLen)));
      }
      loadedKey = key;
    }
    const fn = ops[op];
    if (!fn) throw new Error(`Unknown SlashFX op: ${String(op)}`);
    const out = fn(args, bytes);
    (self as unknown as Worker).postMessage({ id, out }, [out.buffer]);
  } catch (err: any) {
    if (err instanceof WebAssembly.RuntimeError) {
      exportsRef = null;
      loadedKey = -1;
    }
    (self as unknown as Worker).postMessage({ id, error: String(err?.message || err) });
  }
};
