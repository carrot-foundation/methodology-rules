import { S3Client } from '@aws-sdk/client-s3';
import { TextractClient } from '@aws-sdk/client-textract';

import type {
  TextExtractionInput,
  TextExtractor,
} from './text-extractor.types';

import { CachedTextExtractor } from './cached-text-extractor';
import { renderSinglePagePdf } from './pdf-page-renderer';
import { PdfTextLayerExtractor } from './pdf-text-layer.extractor';
import { TextractService } from './textract.service';

const region = process.env['AWS_REGION'];
const regionConfig = region ? { region } : {};

const textractClient = new TextractClient(regionConfig);
const s3Client = new S3Client(regionConfig);

export const uncachedTextExtractor: TextExtractor = new TextractService(
  textractClient,
  s3Client,
);
const cacheDirectory = process.env['TEXTRACT_CACHE_DIR'];

export const textExtractor: TextExtractor = cacheDirectory
  ? new CachedTextExtractor(uncachedTextExtractor, cacheDirectory)
  : uncachedTextExtractor;

export const pdfTextLayerExtractor: TextExtractor = new PdfTextLayerExtractor(
  s3Client,
);

export const pdfPageRenderer = (
  input: TextExtractionInput,
  localFileBytes?: Uint8Array,
) => renderSinglePagePdf(input, s3Client, localFileBytes);
