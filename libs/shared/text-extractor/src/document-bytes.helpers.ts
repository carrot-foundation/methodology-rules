import type { S3Client } from '@aws-sdk/client-s3';

import { readFile } from 'node:fs/promises';

import type { TextExtractionInput } from './text-extractor.types';

import { downloadS3Object } from './s3-object.helpers';
import { assertTextExtractionInput } from './text-extractor.validators';

export const readDocumentBytes = async (
  input: TextExtractionInput,
  s3Client: S3Client,
  localFileBytes?: Uint8Array,
): Promise<Uint8Array> => {
  assertTextExtractionInput(input);

  if (input.filePath) {
    return new Uint8Array(localFileBytes ?? (await readFile(input.filePath)));
  }

  if (input.s3Bucket && input.s3Key) {
    return downloadS3Object(s3Client, input.s3Bucket, input.s3Key);
  }

  throw new Error(
    'Either filePath or both s3Bucket and s3Key must be provided',
  );
};
