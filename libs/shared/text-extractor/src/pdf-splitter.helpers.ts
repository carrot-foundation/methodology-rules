import { logger } from '@carrot-fndn/shared/helpers';
import { PDFDocument, type PDFPage } from 'pdf-lib';

import { UnreadableDocumentError } from './text-extraction.errors';

export const splitPdfPages = async (
  pdfBytes: Uint8Array,
): Promise<Uint8Array[]> => {
  let sourceDocument: PDFDocument;
  let pageCount: number;

  try {
    sourceDocument = await PDFDocument.load(pdfBytes);
    pageCount = sourceDocument.getPageCount();
  } catch (error) {
    throw new UnreadableDocumentError(
      'Unable to read PDF for text extraction',
      { cause: error },
    );
  }

  logger.info(`Splitting PDF into ${pageCount} individual pages`);

  const pages: Uint8Array[] = [];

  for (let index = 0; index < pageCount; index++) {
    const singlePageDocument = await PDFDocument.create();
    let copiedPage: PDFPage | undefined;

    try {
      [copiedPage] = await singlePageDocument.copyPages(sourceDocument, [
        index,
      ]);
    } catch (error) {
      throw new UnreadableDocumentError('Unable to copy source PDF page', {
        cause: error,
      });
    }

    /* v8 ignore next -- defensive: copyPages always returns requested pages */
    if (!copiedPage) {
      throw new Error(`Failed to copy page ${index + 1} from PDF`);
    }

    singlePageDocument.addPage(copiedPage);
    pages.push(await singlePageDocument.save());
  }

  return pages;
};
