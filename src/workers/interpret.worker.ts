import { env, pipeline, TextStreamer } from '@huggingface/transformers';
import {
  AI_INTERPRETATION_FALLBACK_MODEL,
  AI_INTERPRETATION_MODEL,
  type AiChatMessage,
} from '../lib/interpretationAi';

interface InterpretRequest {
  id: number;
  type: 'generate';
  messages: AiChatMessage[];
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<InterpretRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

env.useBrowserCache = true;
env.allowLocalModels = false;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Generator = any;

let generatorPromise: Promise<Generator> | null = null;

interface ModelAttempt {
  model: string;
  label: string;
  device: 'webgpu' | 'wasm';
  dtype: 'q4f16' | 'q4';
}

function modelAttempts(): ModelAttempt[] {
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const attempts: ModelAttempt[] = [];
  if (hasWebGpu) {
    attempts.push(
      {
        model: AI_INTERPRETATION_MODEL,
        label: 'Qwen2.5 1.5B (WebGPU)',
        device: 'webgpu',
        dtype: 'q4f16',
      },
      {
        model: AI_INTERPRETATION_FALLBACK_MODEL,
        label: 'Qwen2.5 0.5B (WebGPU)',
        device: 'webgpu',
        dtype: 'q4f16',
      },
      {
        model: AI_INTERPRETATION_FALLBACK_MODEL,
        label: 'Qwen2.5 0.5B (WASM)',
        device: 'wasm',
        dtype: 'q4',
      },
    );
  } else {
    // Sans WebGPU, le 1.5B WASM (~1,8 Go) provoque souvent std::bad_alloc :
    // on tente directement le modèle léger 0.5B (~0,8 Go).
    attempts.push({
      model: AI_INTERPRETATION_FALLBACK_MODEL,
      label: 'Qwen2.5 0.5B (WASM)',
      device: 'wasm',
      dtype: 'q4',
    });
  }
  return attempts;
}

async function getGenerator(id: number): Promise<Generator> {
  if (generatorPromise) return generatorPromise;
  const progressCallback = (event: unknown) => {
    const data = event as { status?: string; file?: string; progress?: number };
    if (data.status === 'progress' && typeof data.progress === 'number') {
      ctx.postMessage({ id, type: 'progress', file: data.file ?? '', progress: data.progress });
    }
  };
  const promise = (async () => {
    let lastError: unknown = null;
    const attempts = modelAttempts();
    for (let index = 0; index < attempts.length; index++) {
      const attempt = attempts[index];
      ctx.postMessage({
        id,
        type: 'status',
        label: `Chargement du modèle IA local ${attempt.label}${index > 0 ? ' (repli mémoire)' : ''}…`,
      });
      try {
        return await pipeline('text-generation', attempt.model, {
          device: attempt.device,
          dtype: attempt.dtype,
          progress_callback: progressCallback,
        });
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('Impossible de charger un modèle IA local compatible avec ce navigateur.');
  })().catch((error) => {
    generatorPromise = null;
    throw error;
  });
  generatorPromise = promise;
  return promise;
}

ctx.onmessage = async (event) => {
  const { id, messages } = event.data;
  try {
    const generator = await getGenerator(id);
    ctx.postMessage({ id, type: 'status', label: 'Génération de l’analyse IA locale…' });
    let tokens = 0;
    const streamer = new TextStreamer(generator.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      token_callback_function: () => {
        tokens++;
        if (tokens % 4 === 0) {
          ctx.postMessage({ id, type: 'generate', tokens });
        }
      },
      callback_function: () => undefined,
    });
    const output = await generator(messages, {
      max_new_tokens: 1250,
      do_sample: false,
      repetition_penalty: 1.05,
      streamer,
    });
    const first = Array.isArray(output) ? output[0] : output;
    let text = '';
    const generated = first?.generated_text;
    if (Array.isArray(generated)) {
      const last = generated[generated.length - 1];
      text = typeof last?.content === 'string' ? last.content : '';
    } else if (typeof generated === 'string') {
      text = generated;
    }
    if (!text.trim()) throw new Error('Réponse vide du modèle IA local.');
    ctx.postMessage({ id, type: 'result', ok: true, text: text.trim() });
  } catch (error) {
    ctx.postMessage({
      id,
      type: 'result',
      ok: false,
      error: error instanceof Error ? error.message : 'Erreur du modèle IA local.',
    });
  }
};
