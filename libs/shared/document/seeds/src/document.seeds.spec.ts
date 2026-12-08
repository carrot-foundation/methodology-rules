import { getAuditUrl } from '@carrot-fndn/shared/env';
import { httpRequest } from '@carrot-fndn/shared/http-request';
import { stubDocumentEvent } from '@carrot-fndn/shared/methodologies/bold/testing';
import { faker } from '@faker-js/faker';

import { seedDocument } from './document.seeds';

vi.mock('@carrot-fndn/shared/env', () => ({
  getAuditUrl: vi.fn(),
}));
vi.mock('@carrot-fndn/shared/http-request', () => ({
  httpRequest: vi.fn(),
}));

const mockGetAuditUrl = vi.mocked(getAuditUrl);
const mockHttpRequest = vi.mocked(httpRequest);

describe('seedDocument', () => {
  beforeEach(() => {
    mockGetAuditUrl.mockReturnValue('https://audit.example');
    vi.clearAllMocks();
  });

  it('should report the validation issues when the audit API refuses the seed', async () => {
    const responseSecret = faker.string.uuid();
    const validationIssue = {
      code: 'invalid_type',
      message: 'Invalid input: expected string, received undefined',
      path: ['deduplicationId'],
    };

    mockHttpRequest.mockResolvedValue({
      data: {
        authorization: responseSecret,
        error: 'Bad Request',
        message: [
          {
            code: 'invalid_union',
            errors: [
              [
                {
                  ...validationIssue,
                  message: responseSecret,
                  path: ['syncOrigin'],
                },
                { code: 'unrecognized_keys', keys: [responseSecret], path: [] },
                { ...validationIssue, path: [responseSecret] },
                { ...validationIssue, path: ['parts', 0, 'partId'] },
                { code: responseSecret, path: ['document'] },
                responseSecret,
              ],
              [{ ...validationIssue, input: responseSecret }],
              responseSecret,
            ],
            message: 'Invalid input',
            path: [],
          },
        ],
        statusCode: 400,
      },
      status: 400,
    } as never);

    const result = seedDocument();

    await expect(result).rejects.toThrow('HTTP 400');
    await expect(result).rejects.toThrow(JSON.stringify(validationIssue));
    await expect(result).rejects.toThrow('["parts",0,"partId"]');
    await expect(result).rejects.not.toThrow(responseSecret);
  });

  it.each([
    'refusal without a JSON body',
    { message: 'refusal without validation issues' },
    { message: [{ code: 'unrecognized', path: [] }] },
  ])(
    'should report only the status for an unrecognized refusal body %#',
    async (data) => {
      mockHttpRequest.mockResolvedValue({ data, status: 400 } as never);

      await expect(seedDocument()).rejects.toThrow(
        /^Seed refused by https:\/\/audit\.example\/documents: HTTP 400$/u,
      );
    },
  );

  it('should exclude an invalid response body from its error', async () => {
    const responseSecret = faker.string.uuid();

    mockHttpRequest.mockResolvedValue({
      data: { authorization: responseSecret },
      status: 500,
    } as never);

    await expect(seedDocument()).rejects.toThrow(
      'Unexpected response shape from https://audit.example/documents: HTTP 500',
    );
    await expect(seedDocument()).rejects.not.toThrow(responseSecret);
  });

  it('should exclude a non-object response from its error', async () => {
    const responseSecret = faker.string.uuid();

    mockHttpRequest.mockResolvedValue(responseSecret as never);

    await expect(seedDocument()).rejects.toThrow(
      'Unexpected response from https://audit.example/documents: HTTP N/A',
    );
    await expect(seedDocument()).rejects.not.toThrow(responseSecret);
  });

  it('should return the created document identifier', async () => {
    const documentId = faker.string.uuid();
    const externalEvent = stubDocumentEvent();

    mockHttpRequest.mockResolvedValue({
      data: { document: { id: documentId } },
      status: 201,
    } as never);

    await expect(
      seedDocument({ partialDocument: { externalEvents: [externalEvent] } }),
    ).resolves.toBe(documentId);

    expect(mockHttpRequest.mock.calls[0]?.[0].data).toEqual({
      deduplicationId: expect.stringMatching(/^.+$/),
      document: expect.objectContaining({ externalEvents: [externalEvent] }),
      documentId: expect.any(String),
      parts: [
        {
          part: externalEvent,
          partId: externalEvent.id,
          path: 'externalEvents',
        },
      ],
      versionDate: expect.any(String),
    });
  });
});
