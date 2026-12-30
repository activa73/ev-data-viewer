import { env, pipeline } from '@huggingface/transformers';

interface TranscribeRequest {
  id: number;
  audio: Float32Array;
  language: string;
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<TranscribeRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

env.useBrowserCache = true;
env.allowLocalModels = false;

type Transcriber = Awaited<ReturnType<typeof pipeline<'automatic-speech-recognition'>>>;

let transcriberPromise: Promise<Transcriber> | null = null;
let activeId: number | null = null;

function postProgress(id: number, file: string, progress: number): void {
  ctx.postMessage({ id, type: 'progress', file, progress });
}

async function getTranscriber(id: number): Promise<Transcriber> {
  if (transcriberPromise) return transcriberPromise;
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
    return (await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', {
      device,
      dtype,
      progress_callback: progressCallback,
    })) as Transcriber;
  };
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  transcriberPromise = (hasWebGpu ? create('webgpu').catch(() => create('wasm')) : create('wasm')).catch(
    (error) => {
      transcriberPromise = null;
      throw error;
    },
  );
  return transcriberPromise;
}

ctx.onmessage = async (event) => {
  const { id, audio, language } = event.data;
  activeId = id;
  try {
    ctx.postMessage({ id, type: 'status', label: 'Chargement du modèle Whisper…' });
    const transcriber = await getTranscriber(id);
    if (activeId !== id) return;
    ctx.postMessage({ id, type: 'status', label: 'Transcription en cours…' });
    const output = await transcriber(audio, {
      language,
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
    });
    if (activeId !== id) return;
    const text = Array.isArray(output) ? output.map((item) => item.text).join(' ') : output.text;
    ctx.postMessage({ id, ok: true, text: text.trim() });
  } catch (error) {
    ctx.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (activeId === id) activeId = null;
  }
};
