export interface TranscribeProgress {
  kind: 'model' | 'status' | 'transcribe';
  label: string;
  /** Pourcentage 0..100 quand la progression est connue. */
  progress?: number;
}

import type { TranscriptSegment } from '../lib/transcript';

export type { TranscriptSegment } from '../lib/transcript';

export interface TranscriptResult {
  text: string;
  segments: TranscriptSegment[];
}

interface WorkerResponse {
  id: number;
  type?: 'status' | 'progress' | 'transcribe-progress';
  label?: string;
  file?: string;
  progress?: number;
  ok?: boolean;
  text?: string;
  segments?: TranscriptSegment[];
  error?: string;
}

let worker: Worker | null = null;
let nextId = 1;

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../workers/transcribe.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker;
}

export interface AudioPrepareProgress {
  phase: 'decode' | 'resample';
  percent?: number;
  durationSec?: number;
}

/**
 * Décode un fichier audio et le convertit en mono 16 kHz (format attendu par Whisper).
 * Le rééchantillonnage est découpé en petits blocs avec un pourcentage réel.
 */
export async function decodeAudioForTranscription(
  file: File,
  onProgress?: (progress: AudioPrepareProgress) => void,
): Promise<Float32Array> {
  onProgress?.({ phase: 'decode' });
  const buffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('Décodage audio indisponible dans ce navigateur.');
  const context = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(buffer);
  } finally {
    if (context.state !== 'closed') void context.close();
  }
  const durationSec = decoded.duration;
  onProgress?.({ phase: 'resample', percent: 0, durationSec });
  const targetRate = 16000;
  const sourceRate = decoded.sampleRate;
  const length = Math.max(1, Math.ceil(durationSec * targetRate));
  const output = new Float32Array(length);
  const channelCount = Math.max(1, decoded.numberOfChannels);
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < channelCount; channel++) {
    channels.push(decoded.getChannelData(channel));
  }
  const ratio = sourceRate / targetRate;
  const sourceLength = decoded.length;
  const chunkSize = 65536;
  let lastPercent = -1;
  for (let index = 0; index < length; index++) {
    const position = index * ratio;
    const before = Math.min(sourceLength - 1, Math.floor(position));
    const after = Math.min(sourceLength - 1, before + 1);
    const fraction = position - before;
    let sample = 0;
    for (const data of channels) {
      sample += data[before] * (1 - fraction) + data[after] * fraction;
    }
    output[index] = sample / channelCount;
    if ((index + 1) % chunkSize === 0 || index === length - 1) {
      const percent = Math.min(100, Math.round(((index + 1) / length) * 100));
      onProgress?.({ phase: 'resample', percent, durationSec });
      if (percent !== lastPercent || index === length - 1) {
        lastPercent = percent;
        if (index < length - 1) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }
    }
  }
  return output;
}

function formatModelName(file: string): string {
  const name = file.split('/').pop() ?? file;
  return name.replace(/\.onnx.*$/i, '');
}

export function transcribeAudio(
  audio: Float32Array,
  language: string,
  model: string,
  onProgress: (progress: TranscribeProgress) => void,
): Promise<TranscriptResult> {
  const instance = ensureWorker();
  return new Promise<TranscriptResult>((resolve, reject) => {
    const id = nextId++;
    const onMessage = (event: MessageEvent<WorkerResponse>) => {
      const data = event.data;
      if (data.id !== id) return;
      if (data.type === 'status') {
        onProgress({ kind: 'status', label: data.label ?? 'Transcription en cours…' });
        return;
      }
      if (data.type === 'progress') {
        const percent = Math.max(0, Math.min(100, Math.round((data.progress ?? 0) * 100)));
        onProgress({
          kind: 'model',
          label: `Téléchargement du modèle (${formatModelName(data.file ?? 'fichier')}) · ${percent} %`,
          progress: percent,
        });
        return;
      }
      if (data.type === 'transcribe-progress') {
        const percent = Math.max(0, Math.min(100, Math.round((data.progress ?? 0) * 100)));
        onProgress({
          kind: 'transcribe',
          label: 'Transcription en cours…',
          progress: percent,
        });
        return;
      }
      instance.removeEventListener('message', onMessage);
      instance.removeEventListener('error', onError);
      if (data.ok) {
        resolve({ text: data.text ?? '', segments: data.segments ?? [] });
      } else {
        reject(new Error(data.error ?? 'Échec de la transcription.'));
      }
    };
    const onError = () => {
      instance.removeEventListener('message', onMessage);
      instance.removeEventListener('error', onError);
      reject(new Error('Worker de transcription indisponible.'));
    };
    instance.addEventListener('message', onMessage);
    instance.addEventListener('error', onError);
    // Copie le tampon pour ne pas détacher l'envoyeur.
    const copy = audio.slice();
    instance.postMessage({ id, audio: copy, language, model }, [copy.buffer]);
  });
}
