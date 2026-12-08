import { STSClient } from '@aws-sdk/client-sts';
import { fromContainerMetadata } from '@aws-sdk/credential-providers';
import { faker } from '@faker-js/faker';

import { signRequest, type SignRequestInput } from './aws-http.service.helpers';

const stubSignRequestInput = (): SignRequestInput => ({
  method: faker.internet.httpMethod(),
  url: new URL(faker.internet.url()),
});

vi.mock('@aws-sdk/credential-providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aws-sdk/credential-providers')>()),
  fromContainerMetadata: vi.fn(),
}));

describe('signRequest', () => {
  const environment = { ...process.env };
  const mockFromContainerMetadata = vi.mocked(fromContainerMetadata);

  beforeEach(() => {
    process.env = {
      ...environment,
      AWS_ACCESS_KEY_ID: faker.string.uuid(),
      AWS_SECRET_ACCESS_KEY: faker.string.uuid(),
    };

    vi.spyOn(STSClient.prototype, 'send').mockResolvedValue({
      Credentials: {
        AccessKeyId: faker.string.uuid(),
        SecretAccessKey: faker.string.uuid(),
        SessionToken: faker.string.uuid(),
      },
    } as never);
  });

  afterEach(() => {
    process.env = environment;
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it.each([undefined, null, ''])('should omit the body if %s', async (body) => {
    const input: SignRequestInput = {
      ...stubSignRequestInput(),
      body,
    };

    const result = await signRequest(input, faker.string.uuid());

    expect(result.body).not.toBeDefined();
  });

  it('should reject cleartext URLs before resolving credentials', async () => {
    const credentials = vi.fn();

    await expect(
      signRequest(
        { method: 'POST', url: new URL('http://smaug.example') },
        faker.string.uuid(),
        credentials,
      ),
    ).rejects.toThrow('Signed requests require HTTPS');

    expect(credentials).not.toHaveBeenCalled();
  });

  it('should sanitize credential and signing failures', async () => {
    const sensitiveMarker = faker.string.alpha(24);
    const credentials = vi.fn().mockRejectedValue(new Error(sensitiveMarker));
    let caughtError: Error | undefined;

    try {
      await signRequest(
        { method: 'POST', url: new URL('https://smaug.example') },
        faker.string.uuid(),
        credentials,
      );
    } catch (error: unknown) {
      if (error instanceof Error) {
        caughtError = error;
      }
    }

    expect(caughtError).toEqual(new Error('Request signing failed'));
    expect(caughtError?.cause).toBeUndefined();
    expect(caughtError?.stack).not.toContain(sensitiveMarker);
  });

  it('should return http request object with authorization header, body and query', async () => {
    const input: SignRequestInput = {
      ...stubSignRequestInput(),
      body: { [faker.string.sample()]: faker.string.sample() },
      query: { [faker.string.sample()]: faker.string.sample() },
    };

    const result = await signRequest(input, faker.string.uuid());

    expect(result).toMatchObject({
      body: JSON.stringify(input.body),
      headers: expect.objectContaining({
        authorization: expect.any(String),
        Host: input.url.host,
      }),
      query: input.query,
    });
  });

  it('should preserve the SigV4 authorization for a fixed callback', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'));

    try {
      const request = await signRequest(
        {
          body: { taskToken: 'synthetic-token' },
          method: 'POST',
          query: { tag: ['a b', 'a+b'] },
          url: new URL('https://audit.example/callbacks/example'),
        },
        'us-east-1',
        () =>
          Promise.resolve({
            accessKeyId: 'test-access-key',
            secretAccessKey: 'test-secret-key',
            sessionToken: 'test-session-token',
          }),
      );

      expect(request.headers).toMatchObject({
        authorization:
          'AWS4-HMAC-SHA256 Credential=test-access-key/20260102/us-east-1/execute-api/aws4_request, ' +
          'SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token, ' +
          'Signature=fcef8e05155acef0b73abfb2438aa8739848eb3096de0e0657b6b1a51f68db34',
        'x-amz-date': '20260102T030405Z',
        'x-amz-security-token': 'test-session-token',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['development', 'production'])(
    'should return http request object with authorization header for %s',
    async (nodeEnvironment) => {
      const input = stubSignRequestInput();

      const awsExecutionEnvironment =
        nodeEnvironment === 'production'
          ? { AWS_EXECUTION_ENV: 'AWS_ECS' }
          : {};

      mockFromContainerMetadata.mockReturnValue(
        vi.fn().mockResolvedValue({
          accessKeyId: faker.string.uuid(),
          secretAccessKey: faker.string.uuid(),
          sessionToken: faker.string.uuid(),
        }),
      );

      process.env = {
        AWS_ACCESS_KEY_ID: faker.string.uuid(), // required by "fromEnv()"
        AWS_SECRET_ACCESS_KEY: faker.string.uuid(), // required by "fromEnv()"
        NODE_ENV: nodeEnvironment,
        ...awsExecutionEnvironment,
      };

      const result = await signRequest(input, faker.string.uuid());

      expect(result).toMatchObject({
        headers: expect.objectContaining({
          authorization: expect.any(String),
          Host: input.url.host,
        }),
      });
    },
  );
});
