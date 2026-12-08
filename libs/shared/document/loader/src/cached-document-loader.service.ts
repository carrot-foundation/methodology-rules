import { logger } from '@carrot-fndn/shared/helpers';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type {
  DocumentEntity,
  DocumentKeyDto,
  DocumentLoader,
} from './document-loader.types';

import { assertDocumentEntity } from './document.validators';

export class CachedDocumentLoaderService implements DocumentLoader {
  constructor(
    private readonly delegate: DocumentLoader,
    private readonly cacheDirectory: string,
    private readonly source: Promise<string> | string,
  ) {}

  async load(dto: DocumentKeyDto): Promise<DocumentEntity> {
    const cacheKey = createHash('sha256')
      .update(JSON.stringify([await this.source, dto.key]))
      .digest('hex');
    const filePath = path.join(this.cacheDirectory, `v1-${cacheKey}.json`);

    try {
      const content = await readFile(filePath, 'utf8');
      const cached = assertDocumentEntity(JSON.parse(content));

      logger.info(`Using cached document (...${cacheKey.slice(-8)})`);

      return cached;
    } catch {
      // cache miss — fall through to delegate
    }

    const result = await this.delegate.load(dto);

    const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await mkdir(this.cacheDirectory, { mode: 0o700, recursive: true });
      await writeFile(temporaryPath, JSON.stringify(result), {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });
      await rename(temporaryPath, filePath);
      logger.info(`Cached document (...${cacheKey.slice(-8)})`);
    } catch (error) {
      try {
        await rm(temporaryPath, { force: true });
      } catch {
        // The cache path may be inaccessible.
      }

      logger.warn(
        { err: error },
        `Failed to cache document (...${cacheKey.slice(-8)})`,
      );
    }

    return result;
  }
}
