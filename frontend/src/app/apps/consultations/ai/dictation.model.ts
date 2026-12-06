import { TextField } from '../consultations.model';

/** T-51 (D-59): one dictation lasts at most 60 s, then the recording stops by itself. */
export const DICTATION_MAX_SECONDS = 60;
/** Opus at 32 kbit/s: 60 s ≈ 240 kB, far below the 3 MiB cap of the API. */
export const DICTATION_BITS_PER_SECOND = 32_000;

/**
 * Microphone capture for speech (D-62): one channel, with the browser's echo cancellation,
 * noise suppression and automatic gain, so Whisper gets a clean, level voice.
 */
export const DICTATION_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/** Fields that take dictated text (the CIM-10 code is a code, never dictated). */
export const DICTATION_FIELDS: readonly TextField[] = [
  'visit_reason',
  'anamnesis',
  'examination',
  'diagnosis',
  'plan',
];
export const DEFAULT_DICTATION_FIELD: TextField = 'anamnesis';

export function isDictationField(field: TextField): boolean {
  return DICTATION_FIELDS.includes(field);
}

export interface Insertion {
  readonly value: string;
  /** Caret position right after the inserted text. */
  readonly caret: number;
}

/**
 * Puts `text` in place of the selection `[start, end)` of `value` (the cursor when they are
 * equal), with one space on each side when it would otherwise touch a word.
 */
export function insertAt(value: string, start: number, end: number, text: string): Insertion {
  const from = clamp(Math.min(start, end), value.length);
  const to = clamp(Math.max(start, end), value.length);
  const before = value.slice(0, from);
  const after = value.slice(to);
  const spoken = text.trim();
  // A space after a word or punctuation, never after « ( » or an apostrophe; a space before the
  // next word only, so « 145/92, FC » keeps its comma against the dictated text.
  const lead = /[\p{L}\p{N}.,;:!?)»]$/u.test(before) ? ' ' : '';
  const trail = /^[\p{L}\p{N}(«]/u.test(after) ? ' ' : '';
  const inserted = `${lead}${spoken}${trail}`;
  return {
    value: `${before}${inserted}${after}`,
    caret: before.length + lead.length + spoken.length,
  };
}

/** Elapsed recording time as `m:ss`. */
export function clockLabel(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The best audio container the browser records (Chrome/Edge WebM, Firefox Ogg, Safari MP4). */
export function recordingMimeType(isSupported: (type: string) => boolean): string | undefined {
  return ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(isSupported);
}

function clamp(position: number, length: number): number {
  return Math.max(0, Math.min(Number.isFinite(position) ? position : length, length));
}
