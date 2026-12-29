import { parseLogCsv } from './parseLog';
import { parseSeriesCsv } from './parseSeries';
import type { LogData, SeriesData } from './types';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(message: string): void {
  for (const entry of pending.values()) entry.reject(new Error(message));
  pending.clear();
  worker?.terminate();
  worker = null;
}

function ensureWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    const instance = new Worker(new URL('../workers/parse.worker.ts', import.meta.url), {
      type: 'module',
    });
    instance.onmessage = (event: MessageEvent) => {
      const { id, ok, data, error } = event.data as {
        id: number;
        ok: boolean;
        data?: unknown;
        error?: string;
      };
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (ok) entry.resolve(data);
      else entry.reject(new Error(error ?? 'Erreur de parsing CSV.'));
    };
    instance.onerror = () => {
      workerFailed = true;
      failAll('Worker de parsing indisponible.');
    };
    worker = instance;
    return instance;
  } catch {
    workerFailed = true;
    return null;
  }
}

function parseDirect(kind: 'series' | 'log', text: string, fileName: string): SeriesData | LogData {
  return kind === 'series' ? parseSeriesCsv(text, fileName) : parseLogCsv(text, fileName);
}

/** Parse un CSV série/journal dans un Web Worker, avec repli synchrone si indisponible. */
export async function parseCsvOffThread(
  kind: 'series' | 'log',
  text: string,
  fileName: string,
): Promise<SeriesData | LogData> {
  const instance = ensureWorker();
  if (!instance) return parseDirect(kind, text, fileName);
  const id = nextId++;
  try {
    return (await new Promise<unknown>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        instance.postMessage({ id, kind, text, fileName });
      } catch (error) {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    })) as SeriesData | LogData;
  } catch {
    return parseDirect(kind, text, fileName);
  }
}
