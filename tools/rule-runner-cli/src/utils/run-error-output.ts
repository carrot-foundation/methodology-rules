import { formatAsJson } from '@carrot-fndn/shared/cli';
import { logger } from '@carrot-fndn/shared/helpers';

interface DocumentIdentifiers {
  auditDocumentId: string;
  auditedDocumentId: string;
  methodologyExecutionId: string;
}

export const logRunError = (
  error: unknown,
  json: boolean,
  document?: DocumentIdentifiers,
): void => {
  const outcome = 'NOT_EVALUATED';
  const message = error instanceof Error ? error.message : String(error);

  if (json) {
    logger.error(formatAsJson({ ...document, error: message, outcome }));

    return;
  }

  const identifier = document ? ` [${document.methodologyExecutionId}]` : '';

  logger.error(`Outcome: ${outcome}${identifier}: ${message}`);
};
