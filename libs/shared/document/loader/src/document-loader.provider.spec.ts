import { S3Client } from '@aws-sdk/client-s3';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { stubDocumentEntity } from './document.stubs';

const key = { key: 'synthetic-key' };

describe('provideDocumentLoaderService', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'document-provider-'));
    vi.stubEnv('DOCUMENT_BUCKET_NAME', 'synthetic-bucket');
    vi.stubEnv('AWS_REGION', 'us-east-1');
    vi.stubEnv('AWS_PROFILE', 'cache-fixture');
    vi.stubEnv(
      'AWS_SHARED_CREDENTIALS_FILE',
      path.join(directory, 'credentials'),
    );
    vi.stubEnv('AWS_IGNORE_CONFIGURED_ENDPOINT_URLS', undefined);
    vi.stubEnv('AWS_ENDPOINT_URL', undefined);
    vi.stubEnv('AWS_ENDPOINT_URL_S3', undefined);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
    await rm(directory, { force: true, recursive: true });
  });

  it('uses the document repository directly when the disk cache is disabled', async () => {
    vi.stubEnv('DOCUMENT_CACHE_DIR', undefined);
    const document = stubDocumentEntity();
    const send = vi.spyOn(S3Client.prototype, 'send').mockResolvedValue({
      Body: { transformToString: () => JSON.stringify(document) },
    } as never);
    const { provideDocumentLoaderService } =
      await import('./document-loader.provider');

    await expect(provideDocumentLoaderService.load(key)).resolves.toStrictEqual(
      document,
    );
    await expect(provideDocumentLoaderService.load(key)).resolves.toStrictEqual(
      document,
    );
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('loads without caching when the source fails and retries on a later load', async () => {
    vi.stubEnv('DOCUMENT_CACHE_DIR', path.join(directory, 'cache'));
    const document = stubDocumentEntity();
    const { DocumentRepository } = await import('./document.repository');
    const source = vi
      .spyOn(DocumentRepository.prototype, 'getCacheSource')
      .mockRejectedValueOnce(new Error('synthetic source resolution failure'))
      .mockResolvedValue('test-source');
    const send = vi.spyOn(S3Client.prototype, 'send').mockResolvedValue({
      Body: { transformToString: () => JSON.stringify(document) },
    } as never);
    const { provideDocumentLoaderService } =
      await import('./document-loader.provider');

    await expect(provideDocumentLoaderService.load(key)).resolves.toStrictEqual(
      document,
    );
    await expect(provideDocumentLoaderService.load(key)).resolves.toStrictEqual(
      document,
    );
    await expect(provideDocumentLoaderService.load(key)).resolves.toStrictEqual(
      document,
    );
    expect(source).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('isolates identical bucket and key across endpoints resolved from shared AWS configs', async () => {
    const first = stubDocumentEntity();
    const second = stubDocumentEntity();
    const configA = path.join(directory, 'config-a');
    const configB = path.join(directory, 'config-b');

    await Promise.all([
      writeFile(
        configA,
        '[profile cache-fixture]\nendpoint_url = http://127.0.0.1:19001\n',
      ),
      writeFile(
        configB,
        '[profile cache-fixture]\nendpoint_url = http://127.0.0.1:19002\n',
      ),
    ]);
    vi.stubEnv('DOCUMENT_CACHE_DIR', path.join(directory, 'cache'));
    const send = vi
      .spyOn(S3Client.prototype, 'send')
      .mockResolvedValueOnce({
        Body: { transformToString: () => JSON.stringify(first) },
      } as never)
      .mockResolvedValueOnce({
        Body: { transformToString: () => JSON.stringify(second) },
      } as never);

    vi.stubEnv('AWS_CONFIG_FILE', configA);
    const { provideDocumentLoaderService: firstProvider } =
      await import('./document-loader.provider');
    await expect(firstProvider.load(key)).resolves.toStrictEqual(first);
    await expect(firstProvider.load(key)).resolves.toStrictEqual(first);

    vi.resetModules();
    vi.stubEnv('AWS_CONFIG_FILE', configB);
    const { provideDocumentLoaderService: secondProvider } =
      await import('./document-loader.provider');
    await expect(secondProvider.load(key)).resolves.toStrictEqual(second);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
