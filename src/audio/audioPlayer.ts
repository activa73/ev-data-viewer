export interface AudioTrack {
  file: File;
  name: string;
  size: number;
  url: string;
  duration: number;
}

export class AudioPlayer {
  readonly element: HTMLAudioElement;
  private url: string | null = null;
  private loadedTrack: AudioTrack | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly detachElement: () => void;

  constructor() {
    this.element = new Audio();
    this.element.preload = 'metadata';
    const events = [
      'timeupdate',
      'play',
      'pause',
      'ended',
      'seeking',
      'seeked',
      'loadedmetadata',
      'durationchange',
      'ratechange',
      'volumechange',
      'error',
    ];
    const handler = () => this.emit();
    for (const event of events) this.element.addEventListener(event, handler);
    this.detachElement = () => {
      for (const event of events) this.element.removeEventListener(event, handler);
    };
  }

  get track(): AudioTrack | null {
    return this.loadedTrack;
  }

  get currentTime(): number {
    return this.element.currentTime || 0;
  }

  get duration(): number {
    return this.loadedTrack?.duration ?? (Number.isFinite(this.element.duration) ? this.element.duration : 0);
  }

  get paused(): boolean {
    return this.element.paused;
  }

  get playbackRate(): number {
    return this.element.playbackRate;
  }

  get volume(): number {
    return this.element.volume;
  }

  on(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  async load(file: File): Promise<AudioTrack> {
    this.unload();
    const url = URL.createObjectURL(file);
    this.url = url;
    this.element.src = url;
    this.element.load();
    try {
      await new Promise<void>((resolve, reject) => {
        if (this.element.readyState >= 1 && Number.isFinite(this.element.duration)) {
          resolve();
          return;
        }
        const cleanup = () => {
          window.clearTimeout(timer);
          this.element.removeEventListener('loadedmetadata', onLoaded);
          this.element.removeEventListener('error', onError);
        };
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("Impossible de lire le fichier audio (format non pris en charge)."));
        };
        const timer = window.setTimeout(() => {
          cleanup();
          reject(new Error("Délai dépassé lors du chargement de l'audio."));
        }, 20_000);
        this.element.addEventListener('loadedmetadata', onLoaded);
        this.element.addEventListener('error', onError);
      });
    } catch (error) {
      this.unload();
      throw error;
    }
    const duration = Number.isFinite(this.element.duration) ? this.element.duration : 0;
    this.loadedTrack = { file, name: file.name, size: file.size, url, duration };
    this.emit();
    return this.loadedTrack;
  }

  unload(): void {
    try {
      this.element.pause();
    } catch {
      // Ignoré.
    }
    this.element.removeAttribute('src');
    try {
      this.element.load();
    } catch {
      // Ignoré.
    }
    if (this.url) {
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
    this.loadedTrack = null;
    this.emit();
  }

  async play(): Promise<void> {
    if (!this.loadedTrack) return;
    await this.element.play();
  }

  pause(): void {
    this.element.pause();
  }

  toggle(): void {
    if (!this.loadedTrack) return;
    if (this.element.paused) void this.play().catch(() => undefined);
    else this.pause();
  }

  seek(seconds: number): void {
    if (!this.loadedTrack) return;
    const max = Math.max(0, this.duration);
    const target = Math.min(max, Math.max(0, seconds));
    try {
      this.element.currentTime = target;
    } catch {
      // Ignoré.
    }
    this.emit();
  }

  seekBy(deltaSeconds: number): void {
    if (!this.loadedTrack) return;
    this.seek(this.currentTime + deltaSeconds);
  }

  setRate(rate: number): void {
    const clamped = Math.min(4, Math.max(0.25, rate));
    this.element.playbackRate = clamped;
    this.element.defaultPlaybackRate = clamped;
    this.emit();
  }

  setVolume(volume: number): void {
    this.element.volume = Math.min(1, Math.max(0, volume));
    this.emit();
  }

  destroy(): void {
    this.pause();
    this.detachElement();
    this.unload();
    this.listeners.clear();
  }
}
