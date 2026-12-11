import { formatAsJson } from '@carrot-fndn/shared/cli';
import { logger } from '@carrot-fndn/shared/helpers';

interface DocumentIdentifiers {
  auditDocumentId: string;
  auditedDocumentId: string;
  methodologyExecutionId: string;
}

export const logRunError = (
  error: string,
  json: boolean,
  document?: DocumentIdentifiers,
): void => {
  const outcome = 'NOT_EVALUATED';

  if (json) {
    logger.error(formatAsJson({ ...document, error, outcome }));

    return;
  }

  const identifier = document ? ` [${document.methodologyExecutionId}]` : '';
  logger.error(`Outcome: ${outcome}${identifier}: ${error}`);
};
