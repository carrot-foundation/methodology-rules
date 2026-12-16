import type { S3Client } from '@aws-sdk/client-s3';

import path from 'node:path';
import pdfjsPackage from 'pdfjs-dist/package.json';
import { getResolvedPDFJS, renderPageAsImage } from 'unpdf';

import type { TextExtractionInput } from './text-extractor.types';

import { readDocumentBytes } from './document-bytes.helpers';
import { UnreadableDocumentError } from './text-extraction.errors';

const RENDER_SCALE = 200 / 72;
const MAX_PIXELS = 10_000_000;
const MAX_SIDE_PIXELS = 10_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UNREADABLE_PDF_ERRORS = new Set([
  'FormatError',
  'InvalidPDFException',
  'PasswordException',
]);

export const renderSinglePagePdf = async (
  input: TextExtractionInput,
  s3Client: S3Client,
  localFileBytes?: Uint8Array,
): Promise<Uint8Array | undefined> => {
  const data = await readDocumentBytes(input, s3Client, localFileBytes);

  if (!Buffer.from(data.subarray(0, 1024)).includes('%PDF-')) {
    return undefined;
  }

  const { getDocument, VerbosityLevel } = await getResolvedPDFJS();
  // Keep the font lookup in Node so webpack does not replace it with a bundled context.
  const pdfjsLocation = process
    .getBuiltinModule('node:module')
    .createRequire(__filename)
    .resolve(`${pdfjsPackage.name}/package.json`);
  const loadingTask = getDocument({
    data,
    standardFontDataUrl: path.join(
      path.dirname(pdfjsLocation),
      'standard_fonts',
      '/',
    ),
    verbosity: VerbosityLevel.ERRORS,
  });

  try {
    const document = await loadingTask.promise;

    if (document.numPages !== 1) {
      return undefined;
    }

    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: RENDER_SCALE });
    const width = Math.ceil(viewport.width);
    const height = Math.ceil(viewport.height);

    if (
      !(width > 0 && height > 0) ||
      width > MAX_SIDE_PIXELS ||
      height > MAX_SIDE_PIXELS ||
      width * height > MAX_PIXELS
    ) {
      return undefined;
    }

    const image = await renderPageAsImage(document, 1, {
      canvasImport: () => import('@napi-rs/canvas'),
      scale: RENDER_SCALE,
    });

    return image.byteLength <= MAX_IMAGE_BYTES
      ? new Uint8Array(image)
      : undefined;
  } catch (error) {
    if (error instanceof Error && UNREADABLE_PDF_ERRORS.has(error.name)) {
      throw new UnreadableDocumentError('Unable to render PDF page', {
        cause: error,
      });
    }

    throw error;
  } finally {
    await loadingTask.destroy();
  }
};
