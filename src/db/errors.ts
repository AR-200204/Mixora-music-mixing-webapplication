export type DatabaseErrorCode =
  | 'STORAGE_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'NOT_FOUND'
  | 'SAMPLE_PROTECTED'
  | 'VALIDATION_ERROR'
  | 'DUPLICATE_ASSET'
  | 'AUDIO_DECODE_FAILED'
  | 'DB_OPERATION_FAILED';

export class MixoraDatabaseError extends Error {
  readonly code: DatabaseErrorCode;
  readonly cause?: unknown;

  constructor(code: DatabaseErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'MixoraDatabaseError';
    this.code = code;
    this.cause = cause;
  }
}

/**
 * Converts any unknown error thrown by Dexie / IndexedDB into a user-friendly
 * `MixoraDatabaseError`.
 */
export function toDatabaseError(err: unknown, fallbackMessage = 'A local storage error occurred.'): MixoraDatabaseError {
  if (err instanceof MixoraDatabaseError) return err;

  if (err instanceof Error) {
    const name = err.name || '';
    const msg = err.message || '';
    if (name === 'QuotaExceededError' || /quota/i.test(msg)) {
      return new MixoraDatabaseError(
        'QUOTA_EXCEEDED',
        'Browser storage is full. Free up space or delete unused projects.',
        err,
      );
    }
    if (name === 'InvalidStateError' || name === 'SecurityError' || /indexeddb/i.test(msg)) {
      return new MixoraDatabaseError(
        'STORAGE_UNAVAILABLE',
        'Browser local storage (IndexedDB) is unavailable or blocked in this browsing mode.',
        err,
      );
    }
    return new MixoraDatabaseError('DB_OPERATION_FAILED', err.message || fallbackMessage, err);
  }

  return new MixoraDatabaseError('DB_OPERATION_FAILED', fallbackMessage, err);
}
