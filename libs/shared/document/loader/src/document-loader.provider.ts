import { getDocumentBucketName } from '@carrot-fndn/shared/env';

import type { DocumentLoader } from './document-loader.types';

import { CachedDocumentLoaderService } from './cached-document-loader.service';
import { DocumentLoaderService } from './document-loader.service';
import { DocumentRepository } from './document.repository';

let resolvedService: DocumentLoader | undefined;

const getService = (): DocumentLoader => {
  if (!resolvedService) {
    const documentBucketName = getDocumentBucketName();
    const repository = new DocumentRepository(documentBucketName);
    const documentLoaderService = new DocumentLoaderService(repository);
    const cacheDirectory = process.env['DOCUMENT_CACHE_DIR'];

    resolvedService = cacheDirectory
      ? new CachedDocumentLoaderService(
          documentLoaderService,
          cacheDirectory,
          () => repository.getCacheSource(),
        )
      : documentLoaderService;
  }

  return resolvedService;
};

export const provideDocumentLoaderService: DocumentLoader = {
  load: (dto) => getService().load(dto),
};
