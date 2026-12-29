import { computePeaks, targetPeakCount } from '../lib/peaks';

let peaksWorker: Worker | null = null;
let peaksWorkerFailed = false;
let nextId = 1;
interface PeaksPending {
  resolve: (peaks: Float32Array) => void;
  reject: (error: Error) => void;
}
const pending = new Map<number, PeaksPending>();

function ensurePeaksWorker(): Worker | null {
  if (peaksWorkerFailed || typeof Worker === 'undefined') return null;
  if (peaksWorker) return peaksWorker;
  try {
    const instance = new Worker(new URL('../workers/peaks.worker.ts', import.meta.url), {
      type: 'module',
    });
    instance.onmessage = (event: MessageEvent) => {
      const { id, peaks } = event.data as { id: number; peaks: ArrayBuffer };
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.resolve(new Float32Array(peaks));
    };
    instance.onerror = () => {
      peaksWorkerFailed = true;
      for (const entry of pending.values()) entry.reject(new Error('Worker onde indisponible.'));
      pending.clear();
      instance.terminate();
      peaksWorker = null;
    };
    peaksWorker = instance;
    return instance;
  } catch {
    peaksWorkerFailed = true;
    return null;
  }
}

function peaksInWorker(samples: Float32Array, targetPeaks: number): Promise<Float32Array> {
  const instance = ensurePeaksWorker();
  if (!instance) return Promise.resolve(computePeaks(samples, targetPeaks));
  const id = nextId++;
  const copy = samples.slice();
  return new Promise<Float32Array>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      instance.postMessage({ id, samples: copy, targetPeaks }, [copy.buffer]);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  }).catch(() => computePeaks(samples, targetPeaks));
}

export interface DecodedWaveform {
  peaks: Float32Array;
  durationSec: number;
}

/** Décode l'audio via Web Audio puis calcule l'enveloppe de l'onde dans un worker. */
export async function decodeAudioPeaks(file: File): Promise<DecodedWaveform> {
  const buffer = await file.arrayBuffer();
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) throw new Error('Web Audio API indisponible.');
  const context = new AudioCtor();
  try {
    const audioBuffer = await context.decodeAudioData(buffer);
    const length = audioBuffer.length;
    const channels = audioBuffer.numberOfChannels;
    const samples = new Float32Array(length);
    if (channels === 1) {
      samples.set(audioBuffer.getChannelData(0));
    } else {
      for (let channel = 0; channel < channels; channel++) {
        const data = audioBuffer.getChannelData(channel);
        for (let i = 0; i < length; i++) samples[i] += data[i] / channels;
      }
    }
    const peaks = await peaksInWorker(samples, targetPeakCount(audioBuffer.duration));
    return { peaks, durationSec: audioBuffer.duration };
  } finally {
    try {
      await context.close();
    } catch {
      // Ignoré.
    }
  }
}
