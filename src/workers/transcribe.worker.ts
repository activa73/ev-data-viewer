import { env, pipeline, WhisperTextStreamer } from '@huggingface/transformers';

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
  'Essai routier Renault 5 E-Tech électrique. OBD, ECU, DID, UCE, calculateur, trames CAN, Vgate vLinker. ' +
  'Batterie traction, batterie 12 V, réseau 14 V, convertisseur DC/DC, charge, chargeur, prise, câble, wallbox, recharge, ' +
  'autonomie, consommation, kWh, SOC, régénération, freinage régénératif, one-pedal, préconditionnement, climatisation, ' +
  'chauffage, température batterie, tension, courant, puissance, moteur, onduleur. ' +
  'Contact, démarrage, warnings, feux de détresse, clignotants, phares, essuie-glaces, régulateur, rapport, pédale, frein, ' +
  'direction, ABS, ESP, pneus, pression, portes, coffre, caméra, radar, tableau de bord, voyant.';

const transcribers = new Map<string, Promise<Transcriber>>();

function postProgress(id: number, file: string, progress: number): void {
  ctx.postMessage({ id, type: 'progress', file, progress });
}

function postTranscribeProgress(id: number, progress: number): void {
  ctx.postMessage({
    id,
    type: 'transcribe-progress',
    progress: Math.max(0, Math.min(1, progress)),
  });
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
    if ([startOfPrev, sot, lang, task].some((value) => typeof value !== 'number')) {
      return null;
    }
    const textIds: number[] = tokenizer.encode(` ${TECHNICAL_PROMPT}`, {
      add_special_tokens: false,
    });
    if (!Array.isArray(textIds) || textIds.length === 0) return null;
    // Sans <|notimestamps|> pour laisser Whisper générer les bornes temporelles.
    return {
      ids: [startOfPrev as number, ...textIds, sot as number, lang as number, task as number],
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

interface TranscriptSegment {
  startSec: number;
  endSec: number | null;
  text: string;
}

ctx.onmessage = async (event) => {
  const { id, audio, language, model } = event.data;
  try {
    ctx.postMessage({ id, type: 'status', label: 'Chargement du modèle Whisper…' });
    const transcriber = await getTranscriber(id, model);
    ctx.postMessage({ id, type: 'status', label: 'Transcription en cours…' });
    const promptIds = buildPromptDecoderIds(transcriber);
    const durationSec = audio.length / 16000;
    let lastPercent = -1;
    let windowBaseSec = 0;
    let windowPeakSec = 0;
    let lastRawSec = 0;
    const report = (timeSec: number, force = false): void => {
      if (!(durationSec > 0)) return;
      if (timeSec + 1 < lastRawSec && timeSec < 5) {
        // Whisper traite l'audio par fenêtres de 30 s (pas de 20 s avec le stride 5 s).
        windowBaseSec += 20;
        windowPeakSec = 0;
      }
      lastRawSec = timeSec;
      if (timeSec > windowPeakSec) windowPeakSec = timeSec;
      const processed = Math.min(durationSec, windowBaseSec + windowPeakSec);
      const percent = Math.max(0, Math.min(99, Math.round((processed / durationSec) * 100)));
      if (!force && percent <= lastPercent) return;
      lastPercent = percent;
      postTranscribeProgress(id, processed / durationSec);
    };
    let streamer: WhisperTextStreamer | null = null;
    try {
      if (transcriber.tokenizer) {
        streamer = new WhisperTextStreamer(transcriber.tokenizer, {
          skip_prompt: true,
          skip_special_tokens: true,
          callback_function: () => undefined,
          on_chunk_start: (time: number) => report(time),
          on_chunk_end: (time: number) => report(time),
          on_finalize: () => report(durationSec, true),
        });
      }
    } catch {
      streamer = null;
    }
    const options = {
      language,
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: 'word',
      ...(promptIds ? { decoder_input_ids: promptIds.ids } : {}),
      ...(streamer ? { streamer } : {}),
    };
    let output: unknown;
    try {
      output = await transcriber(audio, options);
    } catch (error) {
      if (!streamer) throw error;
      // Repli sans flux de progression si le streamer n'est pas supporté.
      streamer = null;
      output = await transcriber(audio, {
        language,
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: 'word',
        ...(promptIds ? { decoder_input_ids: promptIds.ids } : {}),
      });
    }
    postTranscribeProgress(id, 1);
    const item = Array.isArray(output) ? output[0] : output;
    const clean = (value: string): string => {
      let text = value ?? '';
      if (promptIds) text = stripPrompt(text, transcriber, promptIds);
      return text.replace(/\s+/g, ' ').trim();
    };
    const rawChunks: Array<{ timestamp?: [number, number | null]; text?: string }> =
      item && Array.isArray(item.chunks) ? item.chunks : [];
    const segments: TranscriptSegment[] = [];
    let current: { startSec: number; endSec: number | null; words: string[] } | null = null;
    let lastWordEnd: number | null = null;
    const flush = () => {
      if (!current) return;
      const text = current.words
        .join(' ')
        .replace(/\s+([,.;:!?…])/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) {
        segments.push({ startSec: current.startSec, endSec: current.endSec, text });
      }
      current = null;
      lastWordEnd = null;
    };
    for (const chunk of rawChunks) {
      const text = clean(chunk.text ?? '');
      if (!text) continue;
      const start = Array.isArray(chunk.timestamp) && typeof chunk.timestamp[0] === 'number'
        ? chunk.timestamp[0]
        : 0;
      const end =
        Array.isArray(chunk.timestamp) && typeof chunk.timestamp[1] === 'number'
          ? chunk.timestamp[1]
          : null;
      const gap = lastWordEnd != null ? start - lastWordEnd : 0;
      if (current && gap > 0.65) flush();
      if (!current) current = { startSec: start, endSec: end, words: [] };
      current.words.push(text);
      if (end != null) current.endSec = end;
      lastWordEnd = end ?? start;
      if (/[.!?…]$/.test(text)) flush();
    }
    flush();
    if (segments.length === 0) {
      const text = clean(item?.text ?? '');
      if (text) segments.push({ startSec: 0, endSec: null, text });
    }
    const text = segments.map((segment) => segment.text).join(' ').trim();
    ctx.postMessage({ id, ok: true, text, segments });
  } catch (error) {
    ctx.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
