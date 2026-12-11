const UNREADABLE_DOCUMENT_ERROR_NAMES = new Set([
  'BadDocumentException',
  'DocumentTooLargeException',
  'NoSuchKey',
  'UnsupportedDocumentException',
]);

export class UnreadableDocumentError extends Error {}

export class TextractDeadlineError extends Error {
  constructor() {
    super('Textract extraction deadline exceeded');
    this.name = 'TextractDeadlineError';
  }
}

export const getUnreadableDocumentError = (
  error: unknown,
): Error | undefined =>
  error instanceof Error &&
  (error instanceof UnreadableDocumentError ||
    UNREADABLE_DOCUMENT_ERROR_NAMES.has(error.name))
    ? error
    : undefined;
