import { computePeaks } from '../lib/peaks';

interface PeaksRequest {
  id: number;
  samples: Float32Array;
  targetPeaks: number;
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<PeaksRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

ctx.onmessage = (event) => {
  const { id, samples, targetPeaks } = event.data;
  const peaks = computePeaks(samples, targetPeaks);
  ctx.postMessage({ id, peaks }, [peaks.buffer]);
};
