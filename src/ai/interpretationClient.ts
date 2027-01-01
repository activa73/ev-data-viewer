import type { AiChatMessage } from '../lib/interpretationAi';

export interface AiInterpretationProgress {
  phase: 'model' | 'status' | 'generate';
  label: string;
  progress?: number;
}

interface WorkerResponse {
  id: number;
  type: 'status' | 'progress' | 'generate' | 'result';
  label?: string;
  file?: string;
  progress?: number;
  tokens?: number;
  ok?: boolean;
  text?: string;
  error?: string;
}

let worker: Worker | null = null;
let nextId = 1;

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../workers/interpret.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker;
}

function formatModelName(file: string): string {
  const name = file.split('/').pop() ?? file;
  return name.replace(/\.onnx.*$/i, '');
}

/** Lance l'analyse IA locale via le worker transformers.js (Qwen2.5 0.5B). */
export function generateAiInterpretation(
  messages: AiChatMessage[],
  onProgress: (progress: AiInterpretationProgress) => void,
): Promise<string> {
  const instance = ensureWorker();
  return new Promise<string>((resolve, reject) => {
    const id = nextId++;
    const onMessage = (event: MessageEvent<WorkerResponse>) => {
      const data = event.data;
      if (data.id !== id) return;
      if (data.type === 'status') {
        onProgress({ phase: 'status', label: data.label ?? 'Analyse IA en cours…' });
        return;
      }
      if (data.type === 'progress') {
        const percent = Math.max(0, Math.min(100, Math.round((data.progress ?? 0) * 100)));
        onProgress({
          phase: 'model',
          label: `Téléchargement du modèle IA (${formatModelName(data.file ?? 'fichier')}) · ${percent} %`,
          progress: percent,
        });
        return;
      }
      if (data.type === 'generate') {
        onProgress({
          phase: 'generate',
          label: `Analyse IA en cours… ${data.tokens ?? 0} tokens`,
          progress: data.tokens,
        });
        return;
      }
      instance.removeEventListener('message', onMessage);
      instance.removeEventListener('error', onError);
      if (data.ok) resolve(data.text ?? '');
      else reject(new Error(data.error ?? 'Échec de l’analyse IA locale.'));
    };
    const onError = () => {
      instance.removeEventListener('message', onMessage);
      instance.removeEventListener('error', onError);
      reject(new Error('Worker d’analyse IA indisponible.'));
    };
    instance.addEventListener('message', onMessage);
    instance.addEventListener('error', onError);
    instance.postMessage({ id, type: 'generate', messages });
  });
}
