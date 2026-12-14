import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { stubObject } from '@carrot-fndn/shared/testing';
import { faker } from '@faker-js/faker';
import { z } from 'zod';

import {
  InvalidS3ObjectJsonError,
  S3BucketRepository,
} from './s3-bucket.repository';
import {
  assertS3BucketTestData,
  stubS3BucketTestData,
} from './s3-bucket.stubs';

vi.mock('@aws-sdk/client-s3');

const S3ClientMock = new S3Client({});
const assertNumber = (value: unknown) => z.number().parse(value);

describe('S3BucketRepository', () => {
  const S3_BUCKET_NAME = faker.string.uuid();

  class S3BucketTestRepository extends S3BucketRepository {
    constructor() {
      super(S3_BUCKET_NAME);
    }
  }
  const repository = new S3BucketTestRepository();

  describe('getCacheSource', () => {
    it.each([
      { endpoint: undefined, provider: undefined },
      {
        endpoint: 'http://127.0.0.1:19000',
        provider: () => Promise.resolve('http://127.0.0.1:19000'),
      },
    ])(
      'includes the effective endpoint ($endpoint) without sending a request',
      async ({ endpoint, provider }) => {
        vi.stubEnv('AWS_PROFILE', 'fixture-profile');
        Object.defineProperty(S3Client.prototype, 'config', {
          configurable: true,
          value: {
            region: () => Promise.resolve('us-east-1'),
            serviceConfiguredEndpoint: provider,
          },
        });

        try {
          const cacheSource =
            await new S3BucketTestRepository().getCacheSource();
          expect(JSON.parse(cacheSource)).toEqual([
            S3_BUCKET_NAME,
            'us-east-1',
            'fixture-profile',
            endpoint ?? null,
          ]);
        } finally {
          Reflect.deleteProperty(S3Client.prototype, 'config');
          vi.unstubAllEnvs();
        }
      },
    );
  });

  describe('readFromS3', () => {
    it('reuses one client per repository and preserves bucket selection and errors', async () => {
      vi.clearAllMocks();
      class NamedBucket extends S3BucketRepository {
        constructor(bucketName: string) {
          super(bucketName);
        }
      }

      const first = new NamedBucket('first-bucket');
      const second = new NamedBucket('second-bucket');
      const failure = new Error('synthetic read failure');
      const load = vi
        .spyOn(S3ClientMock, 'send')
        .mockResolvedValueOnce({
          Body: { transformToString: () => '1' },
        } as never)
        .mockResolvedValueOnce({
          Body: { transformToString: () => '2' },
        } as never)
        .mockRejectedValueOnce(failure);

      await expect(first.readFromS3('first', assertNumber)).resolves.toBe(1);
      await expect(first.readFromS3('second', assertNumber)).resolves.toBe(2);
      await expect(second.readFromS3('first', assertNumber)).rejects.toBe(
        failure,
      );
      expect(S3Client).toHaveBeenCalledTimes(2);
      expect(load.mock.contexts[0]).toBe(load.mock.contexts[1]);
      expect(load.mock.contexts[0]).not.toBe(load.mock.contexts[2]);
      expect(GetObjectCommand).toHaveBeenNthCalledWith(1, {
        Bucket: 'first-bucket',
        Key: 'first',
      });
      expect(GetObjectCommand).toHaveBeenNthCalledWith(2, {
        Bucket: 'first-bucket',
        Key: 'second',
      });
      expect(GetObjectCommand).toHaveBeenNthCalledWith(3, {
        Bucket: 'second-bucket',
        Key: 'first',
      });
    });

    it('should throw error if Body was not returned', async () => {
      vi.spyOn(S3ClientMock, 'send').mockResolvedValueOnce({} as never);

      await expect(
        repository.readFromS3(faker.string.uuid(), (input: unknown) =>
          z.unknown().parse(input),
        ),
      ).rejects.toThrow('S3 did not return an object body');
    });

    it('identifies malformed JSON after the object body loads', async () => {
      vi.spyOn(S3ClientMock, 'send').mockResolvedValueOnce({
        Body: { transformToString: () => 'invalid json' },
      } as never);

      await expect(
        repository.readFromS3('test-document', assertNumber),
      ).rejects.toBeInstanceOf(InvalidS3ObjectJsonError);
    });

    it('propagates an error while reading the object body', async () => {
      const error = new SyntaxError('Synthetic object body read failure');

      vi.spyOn(S3ClientMock, 'send').mockResolvedValueOnce({
        Body: { transformToString: () => Promise.reject(error) },
      } as never);

      await expect(
        repository.readFromS3('test-document', assertNumber),
      ).rejects.toBe(error);
    });

    it('should throw error if stored data is invalid', async () => {
      const data = stubObject();

      vi.spyOn(S3ClientMock, 'send').mockResolvedValueOnce({
        Body: {
          transformToString: () => JSON.stringify(data),
        },
      } as never);

      await expect(
        repository.readFromS3(faker.string.uuid(), assertS3BucketTestData),
      ).rejects.toThrow(z.ZodError);
    });

    it('should return the stored data', async () => {
      const data = stubS3BucketTestData();

      vi.spyOn(S3ClientMock, 'send').mockResolvedValueOnce({
        Body: {
          transformToString: () => JSON.stringify(data),
        },
      } as never);

      const result = await repository.readFromS3(
        faker.string.uuid(),
        assertS3BucketTestData,
      );

      expect(result).toEqual(data);
    });
  });
});
