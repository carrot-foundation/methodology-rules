import { logger } from '@carrot-fndn/shared/helpers';
import { TextractDeadlineError } from '@carrot-fndn/shared/text-extractor';

import type {
  AttachmentInfo,
  CrossValidationConfig,
  CrossValidationInput,
  CrossValidationResult,
} from './cross-validation.types';
import type { BaseExtractedData } from './document-extractor.types';

import {
  DOCUMENT_EXTRACTION_COMMENTS,
  type DocumentExtractionCommentKey,
} from './document-extraction.constants';
import {
  type DocumentExtractorService,
  getDocumentExtractionInputError,
  NoMatchingLayoutError,
} from './document-extractor.service';

const recordExtractionFailure = (
  error: unknown,
  attachmentInfo: AttachmentInfo,
  result: CrossValidationResult,
): void => {
  if (error instanceof TextractDeadlineError) {
    throw error;
  }

  const inputError = getDocumentExtractionInputError(error);

  if (!inputError) {
    throw error;
  }

  const isLayoutNotRecognized = inputError instanceof NoMatchingLayoutError;

  if (!isLayoutNotRecognized) {
    logger.error(
      { attachmentInfo, error: inputError },
      'Failed to extract document for cross-validation',
    );
  }

  const code = (
    isLayoutNotRecognized ? 'LAYOUT_NOT_RECOGNIZED' : 'EXTRACTION_FAILED'
  ) satisfies DocumentExtractionCommentKey;
  // eslint-disable-next-line security/detect-object-injection
  const description = DOCUMENT_EXTRACTION_COMMENTS[code](
    attachmentInfo.attachmentId,
    inputError.message,
  );

  result.failMessages.push(description);
  result.failReasons.push({ code, description });
};

// The audit report shows which fields a LOW_CONFIDENCE or BLANK_FIELD review reason flagged, across every attachment
const recordFlaggedFields = (
  key: 'blankFields' | 'lowConfidenceFields',
  fields: string[],
  result: CrossValidationResult,
): void => {
  if (fields.length === 0) {
    return;
  }

  // eslint-disable-next-line security/detect-object-injection
  const recorded: unknown = result.crossValidation[key];
  const previous = Array.isArray(recorded)
    ? recorded.filter((field): field is string => typeof field === 'string')
    : [];

  // eslint-disable-next-line security/detect-object-injection
  result.crossValidation[key] = [...new Set([...previous, ...fields])];
};

const processInput = async <
  TEventData,
  TExtractedData extends BaseExtractedData,
  TCrossValidation extends object,
>(
  input: CrossValidationInput<TEventData>,
  config: CrossValidationConfig<TEventData, TExtractedData, TCrossValidation>,
  extractor: DocumentExtractorService,
  result: CrossValidationResult,
  comparisonsByAttachment: Map<string, TCrossValidation> | undefined,
  deadlineMs?: number,
): Promise<void> => {
  const { attachmentInfo, eventData } = input;

  try {
    const extractorConfig = config.getExtractorConfig(eventData);

    if (!extractorConfig) {
      result.reviewRequired = true;
      result.reviewReasons.push({
        code: 'UNKNOWN_DOCUMENT_TYPE' satisfies DocumentExtractionCommentKey,
        description: DOCUMENT_EXTRACTION_COMMENTS.UNKNOWN_DOCUMENT_TYPE(
          attachmentInfo.attachmentId,
        ),
      });

      return;
    }

    const extractionResult = await extractor.extract<TExtractedData>(
      {
        ...(deadlineMs !== undefined && { deadlineMs }),
        s3Bucket: attachmentInfo.s3Bucket,
        s3Key: attachmentInfo.s3Key,
      },
      extractorConfig,
    );

    const validationResult = config.validate(extractionResult, eventData);

    if (validationResult.crossValidation) {
      Object.assign(result.crossValidation, validationResult.crossValidation);
      comparisonsByAttachment?.set(
        attachmentInfo.attachmentId,
        validationResult.crossValidation,
      );
    }

    result.extractionMetadata[attachmentInfo.attachmentId] = {
      ...validationResult.extractionMetadata,
      documentType:
        extractorConfig.documentType ?? extractionResult.data.documentType,
      layoutId: extractionResult.layoutId ?? null,
      layouts: extractorConfig.layouts ?? null,
      s3Uri: `s3://${attachmentInfo.s3Bucket}/${attachmentInfo.s3Key}`,
    };

    if (validationResult.failMessages.length > 0) {
      result.failMessages.push(...validationResult.failMessages);
    }

    if (validationResult.failReasons) {
      result.failReasons.push(...validationResult.failReasons);
    }

    if (validationResult.observations) {
      result.observations.push(...validationResult.observations);
    }

    if (validationResult.passMessage) {
      result.passMessages.push(validationResult.passMessage);
    }

    if (validationResult.reviewRequired === true) {
      result.reviewRequired = true;

      if (validationResult.reviewReasons) {
        result.reviewReasons.push(...validationResult.reviewReasons);
      }
    }

    if (extractionResult.reviewRequired) {
      result.reviewRequired = true;
      result.reviewReasons.push(...extractionResult.reviewReasons);
      recordFlaggedFields(
        'lowConfidenceFields',
        extractionResult.data.lowConfidenceFields,
        result,
      );
      recordFlaggedFields(
        'blankFields',
        extractionResult.data.blankFields ?? [],
        result,
      );
    }
  } catch (error) {
    recordExtractionFailure(error, attachmentInfo, result);
  }
};

export const crossValidateAttachments = async <
  TEventData,
  TExtractedData extends BaseExtractedData,
  TCrossValidation extends object = Record<string, unknown>,
>(
  inputs: CrossValidationInput<TEventData>[],
  config: CrossValidationConfig<TEventData, TExtractedData, TCrossValidation>,
  extractor: DocumentExtractorService,
  deadlineMs?: number,
): Promise<CrossValidationResult> => {
  const result: CrossValidationResult = {
    crossValidation: {},
    extractionMetadata: {},
    failMessages: [],
    failReasons: [],
    observations: [],
    passMessages: [],
    reviewReasons: [],
    reviewRequired: false,
  };
  const attachmentIds = new Set(
    inputs.map(({ attachmentInfo }) => attachmentInfo.attachmentId),
  );
  const comparisonsByAttachment =
    attachmentIds.size > 1 ? new Map<string, TCrossValidation>() : undefined;

  for (const input of inputs) {
    await processInput(
      input,
      config,
      extractor,
      result,
      comparisonsByAttachment,
      deadlineMs,
    );
  }

  if (comparisonsByAttachment && comparisonsByAttachment.size > 0) {
    result.crossValidationByAttachment = Object.fromEntries(
      comparisonsByAttachment,
    );
  }

  return result;
};
