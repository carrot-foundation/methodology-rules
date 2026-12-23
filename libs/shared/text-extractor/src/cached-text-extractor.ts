import { logger } from '@carrot-fndn/shared/helpers';
import { readFile } from 'node:fs/promises';

import type {
  TextExtractionInput,
  TextExtractionResult,
  TextExtractor,
} from './text-extractor.types';

import {
  computeLocalFileCacheKey,
  computeStringHash,
  loadCachedResult,
  saveCachedResult,
} from './textract-cache';

export class CachedTextExtractor implements TextExtractor {
  constructor(
    private readonly delegate: TextExtractor,
    private readonly cacheDirectory: string,
  ) {}

  async extractText(
    input: TextExtractionInput,
    suppliedBytes?: Uint8Array,
  ): Promise<TextExtractionResult> {
    if (suppliedBytes) {
      return this.delegate.extractText(input, suppliedBytes);
    }

    const localFileBytes = input.filePath
      ? await this.readLocalBytes(input.filePath)
      : undefined;
    const cacheKey = await this.computeCacheKey(input, localFileBytes);

    if (cacheKey) {
      const cached = await loadCachedResult(this.cacheDirectory, cacheKey);

      if (cached) {
        logger.info(`Using cached Textract output (...${cacheKey.slice(-8)})`);

        return cached;
      }
    }

    const result = localFileBytes
      ? await this.delegate.extractText(input, localFileBytes)
      : await this.delegate.extractText(input);

    if (!cacheKey) {
      return result;
    }

    await saveCachedResult(this.cacheDirectory, cacheKey, result);
    logger.info(`Cached Textract output (...${cacheKey.slice(-8)})`);

    return result;
  }

  private async computeCacheKey(
    input: TextExtractionInput,
    localFileBytes: Uint8Array | undefined,
  ): Promise<string | undefined> {
    if (input.filePath) {
      return localFileBytes && computeLocalFileCacheKey(localFileBytes);
    }

    if (input.s3Bucket && input.s3Key) {
      return computeStringHash(`s3://${input.s3Bucket}/${input.s3Key}`);
    }

    return undefined;
  }

  private async readLocalBytes(
    filePath: string,
  ): Promise<Uint8Array | undefined> {
    try {
      return await readFile(filePath);
    } catch {
      // The delegate owns file access and reports its own extraction errors.
      return;
    }
  }
}
