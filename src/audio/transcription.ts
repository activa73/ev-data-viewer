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

/** Décode un fichier audio et le convertit en mono 16 kHz (format attendu par Whisper). */
export async function decodeAudioForTranscription(file: File): Promise<Float32Array> {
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
  const sampleRate = 16000;
  const length = Math.max(1, Math.ceil(decoded.duration * sampleRate));
  const offline = new OfflineAudioContext(1, length, sampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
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
