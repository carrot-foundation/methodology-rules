import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { DocumentEntity, DocumentLoader } from './document-loader.types';

import { CachedDocumentLoaderService } from './cached-document-loader.service';
import { stubDocumentEntity, stubDocumentKeyDto } from './document.stubs';

const makeDelegate = (
  result: DocumentEntity,
  onLoad?: () => void,
): DocumentLoader =>
  ({
    load: () => {
      onLoad?.();

      return Promise.resolve(result);
    },
  }) as DocumentLoader;

describe('CachedDocumentLoaderService', () => {
  let temporaryDirectory: string;

  beforeEach(async () => {
    temporaryDirectory = await mkdtemp(
      path.join(os.tmpdir(), 'document-cache-'),
    );
  });

  afterEach(async () => {
    await rm(temporaryDirectory, { force: true, recursive: true });
  });

  it('should call delegate and return document on cache miss', async () => {
    const document = stubDocumentEntity();
    const service = new CachedDocumentLoaderService(
      makeDelegate(document),
      temporaryDirectory,
      'test-source',
    );

    const result = await service.load(stubDocumentKeyDto());

    expect(result).toStrictEqual(document);
  });

  it('should return cached document without calling delegate on second call with same key', async () => {
    const document = stubDocumentEntity();
    let delegateCallCount = 0;
    const service = new CachedDocumentLoaderService(
      makeDelegate(document, () => {
        delegateCallCount++;
      }),
      temporaryDirectory,
      'test-source',
    );
    const key = stubDocumentKeyDto();

    await service.load(key);
    const result = await service.load(key);

    expect(result).toStrictEqual(document);
    expect(delegateCallCount).toBe(1);
  });

  it('should use separate cache entries for different keys', async () => {
    const document1 = stubDocumentEntity();
    const document2 = stubDocumentEntity();
    let calls = 0;
    const delegate: DocumentLoader = {
      load: () => {
        calls++;

        return Promise.resolve(calls === 1 ? document1 : document2);
      },
    };
    const service = new CachedDocumentLoaderService(
      delegate,
      temporaryDirectory,
      'test-source',
    );

    const result1 = await service.load({ key: 'key-1' });
    const result2 = await service.load({ key: 'key-2' });

    expect(result1).toStrictEqual(document1);
    expect(result2).toStrictEqual(document2);
    expect(calls).toBe(2);
  });

  it('keeps the same key isolated across different sources', async () => {
    const key = stubDocumentKeyDto();
    const first = stubDocumentEntity();
    const second = stubDocumentEntity();
    const firstLoader = new CachedDocumentLoaderService(
      makeDelegate(first),
      temporaryDirectory,
      'first-source',
    );
    const secondLoader = new CachedDocumentLoaderService(
      makeDelegate(second),
      temporaryDirectory,
      'second-source',
    );

    await expect(firstLoader.load(key)).resolves.toStrictEqual(first);
    await expect(secondLoader.load(key)).resolves.toStrictEqual(second);
  });

  it('ignores legacy entries and falls back when a current envelope is invalid', async () => {
    const key = stubDocumentKeyDto();
    const freshDocument = stubDocumentEntity();
    const legacyHash = createHash('sha256').update(key.key).digest('hex');
    const service = new CachedDocumentLoaderService(
      makeDelegate(freshDocument),
      temporaryDirectory,
      'test-source',
    );

    await writeFile(
      path.join(temporaryDirectory, `${legacyHash}.json`),
      JSON.stringify(stubDocumentEntity()),
    );
    await expect(service.load(key)).resolves.toStrictEqual(freshDocument);

    const files = await readdir(temporaryDirectory);
    const currentFile = files.find((file) => file.startsWith('v1-'));
    expect(currentFile).toBeDefined();
    await writeFile(
      path.join(temporaryDirectory, currentFile!),
      '{"id":"invalid"}',
    );

    await expect(service.load(key)).resolves.toStrictEqual(freshDocument);
  });

  it('publishes a complete envelope when two delegates write the same key', async () => {
    const key = stubDocumentKeyDto();
    const first = stubDocumentEntity();
    const second = stubDocumentEntity();
    await Promise.all(
      [first, second].map((document) =>
        new CachedDocumentLoaderService(
          makeDelegate(document),
          temporaryDirectory,
          'test-source',
        ).load(key),
      ),
    );

    const files = await readdir(temporaryDirectory);
    expect(files).toHaveLength(1);
    const cached: unknown = JSON.parse(
      await readFile(path.join(temporaryDirectory, files[0]!), 'utf8'),
    );
    expect([first, second]).toContainEqual(cached);
  });

  it('should still return the document when cache write fails', async () => {
    const document = stubDocumentEntity();
    const readOnlyDirectory = path.join(temporaryDirectory, 'regular-file');
    await writeFile(readOnlyDirectory, 'not a directory');
    const service = new CachedDocumentLoaderService(
      makeDelegate(document),
      readOnlyDirectory,
      'test-source',
    );

    const result = await service.load(stubDocumentKeyDto());

    expect(result).toStrictEqual(document);
  });

  it('should create cache directory if it does not exist', async () => {
    const nestedCacheDirectory = path.join(
      temporaryDirectory,
      'nested',
      'cache',
    );
    const document = stubDocumentEntity();
    const service = new CachedDocumentLoaderService(
      makeDelegate(document),
      nestedCacheDirectory,
      'test-source',
    );

    const result = await service.load(stubDocumentKeyDto());

    expect(result).toStrictEqual(document);
  });
});
