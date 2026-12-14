import type { BoldDocument } from '@carrot-fndn/shared/methodologies/bold/types';
import type { Maybe } from '@carrot-fndn/shared/types';

import { NoSuchKey } from '@aws-sdk/client-s3';
import { type DocumentLoader } from '@carrot-fndn/shared/document/loader';
import { isNonEmptyString, logger } from '@carrot-fndn/shared/helpers';
import { InvalidS3ObjectJsonError } from '@carrot-fndn/shared/s3-bucket';
import { ZodError } from 'zod';

import { validateDocument } from './document-helpers.validators';

const isInvalidDocumentLoadError = (error: unknown): boolean =>
  error instanceof NoSuchKey ||
  error instanceof InvalidS3ObjectJsonError ||
  error instanceof ZodError;

export const loadDocument = async (
  loaderService: DocumentLoader,
  key: Maybe<string>,
): Promise<BoldDocument | undefined> => {
  if (!isNonEmptyString(key)) {
    logger.info(`[loadDocument] Invalid key provided: ${key}`);

    return undefined;
  }

  try {
    const { document } = await loaderService.load({ key });

    const validation = validateDocument(document);

    if (!validation.success) {
      logger.error(
        {
          documentKey: key,
          err: validation.error,
          operation: 'loadDocument',
          validationIssues: validation.error.issues,
        },
        '[loadDocument] Invalid document',
      );

      return undefined;
    }

    return validation.data;
  } catch (error) {
    // The loader wraps storage and snapshot errors with the document key.
    if (
      !isInvalidDocumentLoadError(error) &&
      !(error instanceof Error && isInvalidDocumentLoadError(error.cause))
    ) {
      throw error;
    }

    logger.warn({ error }, `[loadDocument] Failed to load document: ${key}`);

    return undefined;
  }
};
