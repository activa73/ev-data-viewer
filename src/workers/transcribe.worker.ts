import { env, pipeline } from '@huggingface/transformers';

interface TranscribeRequest {
  id: number;
  audio: Float32Array;
  language: string;
  model: string;
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<TranscribeRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

env.useBrowserCache = true;
env.allowLocalModels = false;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Transcriber = any;

const TECHNICAL_PROMPT =
  'Notes vocales en français pendant un essai routier d’une Renault 5 E-Tech électrique. ' +
  'Vocabulaire technique : OBD, ECU, DID, capture continue, télémétrie, batterie, autonomie, ' +
  'régénération, recharge, température, tension, courant, puissance, pourcentage, kilomètres, ' +
  'Renault 5 E-Tech, Vgate, vLinker, Kamereon.';

const transcribers = new Map<string, Promise<Transcriber>>();

function postProgress(id: number, file: string, progress: number): void {
  ctx.postMessage({ id, type: 'progress', file, progress });
}

async function getTranscriber(id: number, modelId: string): Promise<Transcriber> {
  const cached = transcribers.get(modelId);
  if (cached) return cached;
  const progressCallback = (event: unknown) => {
    const data = event as { status?: string; file?: string; progress?: number };
    if (data.status === 'progress' && typeof data.progress === 'number') {
      postProgress(id, data.file ?? '', data.progress);
    }
  };
  const create = async (device: 'webgpu' | 'wasm'): Promise<Transcriber> => {
    const dtype =
      device === 'webgpu'
        ? { encoder_model: 'fp32' as const, decoder_model_merged: 'q4' as const }
        : 'q8';
    return await pipeline('automatic-speech-recognition', modelId, {
      device,
      dtype,
      progress_callback: progressCallback,
    });
  };
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const promise = (
    hasWebGpu ? create('webgpu').catch(() => create('wasm')) : create('wasm')
  ).catch((error) => {
    transcribers.delete(modelId);
    throw error;
  });
  transcribers.set(modelId, promise);
  return promise;
}

interface PromptDecoder {
  ids: number[];
  textIds: number[];
}

function buildPromptDecoderIds(transcriber: Transcriber): PromptDecoder | null {
  try {
    const tokenizer = transcriber.tokenizer;
    const generationConfig =
      transcriber.model?.generation_config ?? transcriber.model?.config ?? {};
    const langMap: Record<string, number> =
      generationConfig.lang_to_id ?? transcriber.model?.config?.lang_to_id ?? {};
    const taskMap: Record<string, number> = generationConfig.task_to_id ?? {};
    const tokenToId = (token: string): number | undefined => {
      const id = tokenizer?.convert_tokens_to_ids?.(token);
      if (typeof id === 'number') return id;
      return tokenizer?.token_to_id?.(token) ?? tokenizer?.model?.tokens_to_ids?.get?.(token);
    };
    const startOfPrev = tokenToId('<|startofprev|>');
    const sot = tokenToId('<|startoftranscript|>') ?? generationConfig.decoder_start_token_id;
    const lang = langMap['<|fr|>'] ?? tokenToId('<|fr|>');
    const task = taskMap['transcribe'] ?? tokenToId('<|transcribe|>');
    const noTs = generationConfig.no_timestamps_token_id ?? tokenToId('<|notimestamps|>');
    if ([startOfPrev, sot, lang, task, noTs].some((value) => typeof value !== 'number')) {
      return null;
    }
    const textIds: number[] = tokenizer.encode(` ${TECHNICAL_PROMPT}`, {
      add_special_tokens: false,
    });
    if (!Array.isArray(textIds) || textIds.length === 0) return null;
    return {
      ids: [
        startOfPrev as number,
        ...textIds,
        sot as number,
        lang as number,
        task as number,
        noTs as number,
      ],
      textIds,
    };
  } catch {
    return null;
  }
}

function stripPrompt(text: string, transcriber: Transcriber, prompt: PromptDecoder): string {
  try {
    const decodedPrompt: string = transcriber.tokenizer
      .decode(prompt.textIds, { skip_special_tokens: true })
      .trim();
    if (!decodedPrompt) return text;
    return text.split(decodedPrompt).join(' ').replace(/\s+/g, ' ').trim();
  } catch {
    return text;
  }
}

ctx.onmessage = async (event) => {
  const { id, audio, language, model } = event.data;
  try {
    ctx.postMessage({ id, type: 'status', label: 'Chargement du modèle Whisper…' });
    const transcriber = await getTranscriber(id, model);
    ctx.postMessage({ id, type: 'status', label: 'Transcription en cours…' });
    const promptIds = false ? buildPromptDecoderIds(transcriber) : null;
    const output = await transcriber(audio, {
      language,
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
      ...(promptIds ? { decoder_input_ids: promptIds.ids } : {}),
    });
    let text = Array.isArray(output) ? output.map((item) => item.text).join(' ') : output.text;
    if (promptIds) text = stripPrompt(text, transcriber, promptIds);
    ctx.postMessage({ id, ok: true, text: text.trim() });
  } catch (error) {
    ctx.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
