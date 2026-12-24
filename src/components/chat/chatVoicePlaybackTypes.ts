export interface PlayVoiceTextOptions {
  force?: boolean;
  petId?: string | null;
  /** Aborted: this line stops (another one that has started since does not). */
  signal?: AbortSignal;
  source?: 'reply' | 'manual';
}
