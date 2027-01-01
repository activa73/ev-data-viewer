import { env, pipeline, TextStreamer } from '@huggingface/transformers';
import { AI_INTERPRETATION_MODEL, type AiChatMessage } from '../lib/interpretationAi';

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

async function getGenerator(id: number): Promise<Generator> {
  if (generatorPromise) return generatorPromise;
  const progressCallback = (event: unknown) => {
    const data = event as { status?: string; file?: string; progress?: number };
    if (data.status === 'progress' && typeof data.progress === 'number') {
      ctx.postMessage({ id, type: 'progress', file: data.file ?? '', progress: data.progress });
    }
  };
  const create = async (device: 'webgpu' | 'wasm'): Promise<Generator> => {
    const dtype = device === 'webgpu' ? 'q4f16' : 'q4';
    return await pipeline('text-generation', AI_INTERPRETATION_MODEL, {
      device,
      dtype,
      progress_callback: progressCallback,
    });
  };
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const promise = (
    hasWebGpu ? create('webgpu').catch(() => create('wasm')) : create('wasm')
  ).catch((error) => {
    generatorPromise = null;
    throw error;
  });
  generatorPromise = promise;
  return promise;
}

ctx.onmessage = async (event) => {
  const { id, messages } = event.data;
  try {
    ctx.postMessage({ id, type: 'status', label: 'Chargement du modèle IA local (Qwen2.5 1.5B)…' });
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
