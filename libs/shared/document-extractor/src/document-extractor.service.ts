import type {
  TextExtractionInput,
  TextExtractionResult,
  TextExtractor,
} from '@carrot-fndn/shared/text-extractor';

import { logger } from '@carrot-fndn/shared/helpers';
import { getUnreadableDocumentError } from '@carrot-fndn/shared/text-extractor';

import type {
  BaseExtractedData,
  DocumentExtractorConfig,
  DocumentParser,
  ExtractionOutput,
} from './document-extractor.types';

import { isExtractedEntityGroup, isExtractedField } from './confidence.helpers';
import {
  getParser,
  getRegisteredLayouts,
  selectBestParser,
  selectBestParserGlobal,
} from './layout-registry.helpers';
import {
  applyTextLayerMerge,
  canRecoverSingleWasteCode,
  compareDocumentAnchors,
  highConfidenceFieldsAgree,
  mergeTextLayerFields,
  WASTE_CODE_FIELD,
} from './text-layer-merge.helpers';
import { stripAccents } from './text-parsing.helpers';

const EXPECTED_TEXT_LAYER_ERRORS = new Set(['InvalidPDFException', 'ZodError']);
const MTR_TAX_ID_ROLES = ['generator', 'hauler'] as const;

// Rendering alone took about 22 s in a 256 MB Lambda; one image OCR call follows it.
const RENDERED_PAGE_OCR_RETRY_MS = 30_000;

type MtrRetryData = BaseExtractedData &
  Partial<Record<'documentNumber' | MtrTaxIdRole, unknown>>;
type MtrTaxIdRole = (typeof MTR_TAX_ID_ROLES)[number];
type PdfBaseline<T extends BaseExtractedData> = {
  output: ExtractionOutput<T>;
  unmergedTextLayer?: T;
};
type SinglePagePdfRenderer = (
  input: TextExtractionInput,
) => Promise<Uint8Array | undefined>;

const getEmptyTaxIdRoles = (data: MtrRetryData): MtrTaxIdRole[] =>
  MTR_TAX_ID_ROLES.filter((role) => {
    // eslint-disable-next-line security/detect-object-injection -- role comes from the fixed allow-list
    const group = data[role];
    const taxId = isExtractedEntityGroup(group) ? group['taxId'] : undefined;

    return (
      isExtractedField(taxId) &&
      taxId.confidence === 'low' &&
      taxId.parsed === '' &&
      taxId.blank !== true
    );
  });

const getMatchingTaxIdFields = (
  baseline: MtrRetryData,
  image: MtrRetryData,
  roles: readonly MtrTaxIdRole[],
): string[] =>
  roles.flatMap((role) => {
    // eslint-disable-next-line security/detect-object-injection -- role comes from the fixed allow-list
    const primary = baseline[role];
    // eslint-disable-next-line security/detect-object-injection -- role comes from the fixed allow-list
    const candidate = image[role];

    return isExtractedEntityGroup(primary) &&
      isExtractedEntityGroup(candidate) &&
      highConfidenceFieldsAgree(primary['name'], candidate['name'])
      ? [`${role}.taxId`]
      : [];
  });

const hasLowLayoutScore = (output: ExtractionOutput<BaseExtractedData>) =>
  output.reviewReasons.some(({ code }) => code === 'LOW_LAYOUT_MATCH_SCORE');

const normalizeAccents = (
  result: TextExtractionResult,
): TextExtractionResult => ({
  blocks: result.blocks.map((block) => ({
    ...block,
    ...(block.text !== undefined && { text: stripAccents(block.text) }),
  })),
  rawText: stripAccents(result.rawText),
});

export interface DocumentExtractorService {
  extract<T extends BaseExtractedData>(
    input: TextExtractionInput,
    config: DocumentExtractorConfig,
  ): Promise<ExtractionOutput<T>>;
}

class DocumentExtractionInputError extends Error {}

export class DocumentExtractor implements DocumentExtractorService {
  constructor(
    private readonly textExtractor: TextExtractor,
    private readonly textLayerExtractor?: TextExtractor,
    private readonly renderSinglePagePdf?: SinglePagePdfRenderer,
  ) {}

  async extract<T extends BaseExtractedData>(
    input: TextExtractionInput,
    config: DocumentExtractorConfig,
  ): Promise<ExtractionOutput<T>> {
    const { documentType, layouts, textExtractionResult } = config;
    const rawResult =
      textExtractionResult ?? (await this.textExtractor.extractText(input));
    const extractionResult = normalizeAccents(rawResult);
    const parser = this.resolveParser<T>(
      { documentType, layouts },
      extractionResult,
    );

    return this.parseWithFallbacks(parser, input, extractionResult);
  }

  private async parseWithFallbacks<T extends BaseExtractedData>(
    parser: DocumentParser<T>,
    input: TextExtractionInput,
    extractionResult: TextExtractionResult,
  ): Promise<ExtractionOutput<T>> {
    const output = {
      ...parser.parse(extractionResult),
      layoutId: parser.layoutId,
      textExtractionResult: extractionResult,
    };

    if (parser.documentType !== 'transportManifest') {
      return output;
    }

    const baseline = await this.parseWithTextLayer(parser, input, output);

    return this.retryWithImageOcr(parser, input, baseline);
  }

  private async parseWithTextLayer<T extends BaseExtractedData>(
    parser: DocumentParser<T>,
    input: TextExtractionInput,
    output: ExtractionOutput<T>,
  ): Promise<PdfBaseline<T>> {
    if (!this.textLayerExtractor) {
      return { output };
    }

    try {
      const textLayerData = parser.parse(
        normalizeAccents(await this.textLayerExtractor.extractText(input)),
      ).data;
      const merge = mergeTextLayerFields(
        output.data,
        textLayerData,
        parser.textLayerBlankFields,
      );

      if (
        merge.outcome === 'filled' &&
        merge.filledWasteCode &&
        parser.getExtractionConfidence
      ) {
        merge.data.extractionConfidence = parser.getExtractionConfidence(
          merge.data,
        );
      }

      logger.info(
        {
          mismatchedField:
            merge.outcome === 'disagreement'
              ? merge.mismatchedField
              : undefined,
          outcome: merge.outcome,
        },
        'PDF text layer compared with OCR',
      );

      return {
        output: applyTextLayerMerge(output, merge),
        ...(merge.outcome === 'unverified' && {
          unmergedTextLayer: textLayerData,
        }),
      };
    } catch (error) {
      if (
        !getUnreadableDocumentError(error) &&
        !(error instanceof Error && EXPECTED_TEXT_LAYER_ERRORS.has(error.name))
      ) {
        throw error;
      }

      logger.info(
        { err: error, input },
        'No usable PDF text layer, using OCR only',
      );

      return { output };
    }
  }

  private resolveParser<T extends BaseExtractedData>(
    { documentType, layouts }: DocumentExtractorConfig,
    extractionResult: TextExtractionResult,
  ): DocumentParser<T> {
    if (!documentType) {
      const bestMatch = selectBestParserGlobal<T>(extractionResult);

      if (!bestMatch) {
        throw new DocumentExtractionInputError(
          'No matching parser found across any document type',
        );
      }

      return bestMatch.parser;
    }

    const resolvedLayouts =
      layouts && layouts.length > 0
        ? layouts
        : getRegisteredLayouts()
            .filter((l) => l.documentType === documentType)
            .map((l) => l.layoutId);

    if (resolvedLayouts.length === 0) {
      throw new DocumentExtractionInputError(
        `No layouts found for document type "${documentType}"`,
      );
    }

    if (resolvedLayouts.length === 1) {
      const layoutId = resolvedLayouts[0];

      /* v8 ignore next -- unreachable: guarded by length === 1 check */
      if (layoutId === undefined) {
        throw new Error('At least one layout must be provided');
      }

      const parser = getParser<T>({ documentType, layoutId });

      if (!parser) {
        throw new DocumentExtractionInputError(
          `No parser found for document type "${documentType}" with layout "${layoutId}"`,
        );
      }

      return parser;
    }

    const bestMatch = selectBestParser<T>(
      extractionResult,
      documentType,
      resolvedLayouts,
    );

    if (!bestMatch) {
      const hasUnregisteredLayout = resolvedLayouts.some(
        (layoutId) => getParser({ documentType, layoutId }) === undefined,
      );

      if (hasUnregisteredLayout) {
        throw new DocumentExtractionInputError(
          `No parser found for document type "${documentType}" with layouts: ${resolvedLayouts.join(', ')}`,
        );
      }

      throw new NoMatchingLayoutError(documentType, resolvedLayouts);
    }

    return bestMatch.parser;
  }

  private async retryWithImageOcr<T extends BaseExtractedData>(
    parser: DocumentParser<T>,
    input: TextExtractionInput,
    { output: baseline, unmergedTextLayer }: PdfBaseline<T>,
  ): Promise<ExtractionOutput<T>> {
    const roles = getEmptyTaxIdRoles(baseline.data);
    const retryWasteCode = canRecoverSingleWasteCode(baseline.data);

    if (
      !this.renderSinglePagePdf ||
      !parser.getExtractionConfidence ||
      (roles.length === 0 && !retryWasteCode) ||
      hasLowLayoutScore(baseline) ||
      baseline.reviewReasons.some(({ code }) => code === 'TEXT_LAYER_MISMATCH')
    ) {
      return baseline;
    }

    if (
      unmergedTextLayer &&
      compareDocumentAnchors(baseline.data, unmergedTextLayer).outcome ===
        'disagreement'
    ) {
      logger.info(
        { outcome: 'text_layer_disagreement' },
        'Rendered PDF page OCR retry',
      );

      return baseline;
    }

    const remainingMs =
      input.deadlineMs === undefined
        ? undefined
        : input.deadlineMs - Date.now();

    if (remainingMs !== undefined && remainingMs < RENDERED_PAGE_OCR_RETRY_MS) {
      logger.info(
        {
          outcome: 'insufficient_time',
          remainingMs,
          requiredMs: RENDERED_PAGE_OCR_RETRY_MS,
        },
        'Rendered PDF page OCR retry',
      );

      return baseline;
    }

    let imageText: TextExtractionResult;

    try {
      const image = await this.renderSinglePagePdf(input);

      if (!image) {
        logger.info({ outcome: 'not_rendered' }, 'Rendered PDF page OCR retry');

        return baseline;
      }

      imageText = await this.textExtractor.extractText(
        { ...input, filePath: 'rendered-mtr.png' },
        image,
      );
    } catch (error) {
      if (!getUnreadableDocumentError(error)) {
        throw error;
      }

      logger.info({ outcome: 'unreadable' }, 'Rendered PDF page OCR retry');

      return baseline;
    }

    const image = parser.parse(normalizeAccents(imageText));
    const primary: MtrRetryData = baseline.data;
    const candidate: MtrRetryData = image.data;

    if (
      hasLowLayoutScore(image) ||
      !highConfidenceFieldsAgree(
        primary.documentNumber,
        candidate.documentNumber,
      )
    ) {
      logger.info({ outcome: 'unverified' }, 'Rendered PDF page OCR retry');

      return baseline;
    }

    const fields = new Set(getMatchingTaxIdFields(primary, candidate, roles));

    if (retryWasteCode) {
      fields.add(WASTE_CODE_FIELD);
    }

    const merge = mergeTextLayerFields(baseline.data, image.data, [], fields);

    logger.info({ outcome: merge.outcome }, 'Rendered PDF page OCR retry');

    if (merge.outcome !== 'filled') {
      return baseline;
    }

    merge.data.extractionConfidence = parser.getExtractionConfidence(
      merge.data,
    );

    return applyTextLayerMerge(baseline, merge);
  }
}

export class NoMatchingLayoutError extends DocumentExtractionInputError {
  constructor(documentType: string, layouts: string[]) {
    super(
      `No matching parser found for document type "${documentType}" among layouts: ${layouts.join(', ')}`,
    );
    this.name = 'NoMatchingLayoutError';
  }
}

export const getDocumentExtractionInputError = (
  error: unknown,
): Error | undefined =>
  error instanceof DocumentExtractionInputError
    ? error
    : getUnreadableDocumentError(error);

export const createDocumentExtractor = (
  textExtractor: TextExtractor,
  textLayerExtractor?: TextExtractor,
  renderSinglePagePdf?: SinglePagePdfRenderer,
): DocumentExtractorService =>
  new DocumentExtractor(textExtractor, textLayerExtractor, renderSinglePagePdf);
