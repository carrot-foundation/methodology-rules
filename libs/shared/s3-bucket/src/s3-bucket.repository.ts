import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

export class InvalidS3ObjectJsonError extends SyntaxError {
  constructor(cause: unknown) {
    super('Stored S3 object is not valid JSON', { cause });
    this.name = 'InvalidS3ObjectJsonError';
  }
}

export abstract class S3BucketRepository {
  private client?: S3Client;
  private readonly S3_BUCKET_NAME: string;

  protected constructor(S3_BUCKET_NAME: string) {
    this.S3_BUCKET_NAME = S3_BUCKET_NAME;
  }

  async getCacheSource(): Promise<string> {
    const { region, serviceConfiguredEndpoint } = this.getClient().config;
    const [resolvedRegion, customEndpoint] = await Promise.all([
      region(),
      serviceConfiguredEndpoint?.(),
    ]);

    return JSON.stringify([
      this.S3_BUCKET_NAME,
      resolvedRegion,
      process.env['AWS_PROFILE'],
      customEndpoint,
    ]);
  }

  async readFromS3<T>(
    key: string,
    assertBody: (input: unknown) => T,
  ): Promise<T> {
    const { Body } = await this.getClient().send(
      new GetObjectCommand({
        Bucket: this.S3_BUCKET_NAME,
        Key: key,
      }),
    );

    if (!Body) {
      throw new Error('S3 did not return an object body');
    }

    const bodyText = await Body.transformToString();
    let body: unknown;

    try {
      body = JSON.parse(bodyText);
    } catch (error) {
      throw new InvalidS3ObjectJsonError(error);
    }

    return assertBody(body);
  }
  private getClient(): S3Client {
    this.client ??= new S3Client();

    return this.client;
  }
}
