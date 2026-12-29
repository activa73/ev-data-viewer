import { parseLogCsv } from '../lib/parseLog';
import { parseSeriesCsv } from '../lib/parseSeries';

interface ParseRequest {
  id: number;
  kind: 'series' | 'log';
  text: string;
  fileName: string;
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<ParseRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

ctx.onmessage = (event) => {
  const { id, kind, text, fileName } = event.data;
  try {
    const data =
      kind === 'series' ? parseSeriesCsv(text, fileName) : parseLogCsv(text, fileName);
    ctx.postMessage({ id, ok: true, data });
  } catch (error) {
    ctx.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
