import type { Logger } from 'pino';

import { getAuditUrl } from '@carrot-fndn/shared/env';
import {
  formatHttpStatus,
  isNonEmptyObject,
  logger as pinoLogger,
} from '@carrot-fndn/shared/helpers';
import { httpRequest } from '@carrot-fndn/shared/http-request';
import {
  type InboundDocument,
  type NonEmptyString,
  NonEmptyStringSchema,
  type Uri,
} from '@carrot-fndn/shared/types';
import { faker } from '@faker-js/faker';

import type { ApiDocumentCreateDto } from './document.seeds.types';

const stubMethodologyDocument = (): InboundDocument => ({
  category: faker.string.sample(),
  createdAt: new Date().toISOString(),
  currentValue: faker.number.int(),
  dataSetName: 'TEST' as InboundDocument['dataSetName'],
  externalCreatedAt: new Date().toISOString(),
  id: faker.string.uuid(),
  isPubliclySearchable: faker.datatype.boolean(),
  measurementUnit: faker.string.sample(),
  primaryAddress: {
    city: faker.location.city(),
    countryCode: faker.location.countryCode(),
    countryState: faker.location.state(),
    id: faker.string.uuid(),
    latitude: faker.location.latitude(),
    longitude: faker.location.longitude(),
    neighborhood: faker.string.sample(),
    number: faker.string.numeric(),
    participantId: faker.string.uuid(),
    piiSnapshotId: faker.string.uuid(),
    street: faker.location.street(),
    zipCode: faker.location.zipCode(),
  },
  primaryParticipant: {
    countryCode: faker.location.countryCode(),
    id: faker.string.uuid(),
    name: faker.person.fullName(),
    piiSnapshotId: faker.string.uuid(),
    taxId: faker.string.numeric(14),
    taxIdType: faker.string.sample(),
    type: faker.string.sample(),
  },
  status: 'OPEN',
  updatedAt: new Date().toISOString(),
});

const mapDocumentParts = (
  document: Partial<InboundDocument>,
): NonNullable<ApiDocumentCreateDto['parts']> =>
  document.externalEvents?.map((event) => ({
    part: event,
    partId: event.id,
    path: 'externalEvents',
  })) ?? [];

const validationFields = new Set([
  'deduplicationId',
  'document',
  'documentId',
  'part',
  'partId',
  'parts',
  'path',
  'removed',
  'syncOrigin',
  'versionDate',
]);
const validationCodes = new Set([
  'custom',
  'invalid_format',
  'invalid_type',
  'invalid_value',
  'too_big',
  'too_small',
  'unrecognized_keys',
]);
const typeMismatchMessage =
  /^Invalid input: expected (?:array|boolean|date|number|object|string), received (?:array|boolean|date|null|number|object|string|undefined)$/u;

// Keep validation details from the audit API without echoing input or arbitrary text.
const sanitizeValidationIssues = (
  issues: unknown[],
  partCount: number,
): Record<string, unknown>[] =>
  issues.flatMap<Record<string, unknown>>((issue) => {
    if (!isNonEmptyObject(issue)) {
      return [];
    }

    const { code, errors, message, path } = issue;

    if (code === 'invalid_union' && Array.isArray(errors)) {
      const groups = errors.map((group: unknown) =>
        Array.isArray(group) ? sanitizeValidationIssues(group, partCount) : [],
      );

      return groups.some((group) => group.length > 0)
        ? [{ code, errors: groups }]
        : [];
    }

    if (
      typeof code !== 'string' ||
      !validationCodes.has(code) ||
      !Array.isArray(path)
    ) {
      return [];
    }

    if (
      !path.every(
        (part: unknown, index): part is number | string =>
          (typeof part === 'string' && validationFields.has(part)) ||
          (typeof part === 'number' &&
            path[0] === 'parts' &&
            index === 1 &&
            Number.isInteger(part) &&
            part >= 0 &&
            part < partCount),
      )
    ) {
      return [];
    }

    return [
      {
        code,
        message:
          typeof message === 'string' && typeMismatchMessage.test(message)
            ? message
            : undefined,
        path,
      },
    ];
  });

export const seedDocument = async ({
  logger = pinoLogger,
  partialDocument = {},
}: {
  logger?: Logger;
  partialDocument?: Partial<InboundDocument>;
} = {}): Promise<NonEmptyString> => {
  const documentId = faker.string.uuid();
  const endpoint: Uri = `${getAuditUrl()}/documents`;

  const document: InboundDocument = {
    ...stubMethodologyDocument(),
    ...partialDocument,
    createdAt: new Date().toISOString(),
    externalCreatedAt: new Date().toISOString(),
    id: documentId,
    status: 'OPEN',
    tags: {
      'e2e-test': 'true',
      'test-source': 'methodology-rules',
    },
  };

  const parts = mapDocumentParts(partialDocument);
  const data: ApiDocumentCreateDto = {
    deduplicationId: faker.string.uuid(),
    document,
    documentId,
    parts,
    versionDate: new Date().toISOString(),
  };

  const response = await httpRequest(
    {
      baseURL: endpoint,
      data,
      method: 'POST',
    },
    { logger },
  );

  if (!isNonEmptyObject(response)) {
    throw new Error(
      `Unexpected response from ${endpoint}: HTTP ${formatHttpStatus()}`,
    );
  }

  const responseData: unknown = response.data;

  if (response.status >= 400 && response.status < 500) {
    const message = isNonEmptyObject(responseData)
      ? responseData['message']
      : undefined;
    const issues = Array.isArray(message)
      ? sanitizeValidationIssues(message, parts.length)
      : [];
    const details =
      issues.length > 0 ? ` ${JSON.stringify({ message: issues })}` : '';

    throw new Error(
      `Seed refused by ${endpoint}: HTTP ${formatHttpStatus(response.status)}${details}`,
    );
  }

  if (
    !isNonEmptyObject(responseData) ||
    !isNonEmptyObject(responseData['document'])
  ) {
    throw new Error(
      `Unexpected response shape from ${endpoint}: HTTP ${formatHttpStatus(response['status'])}`,
    );
  }

  const id = NonEmptyStringSchema.parse(responseData['document']['id']);

  logger.info(`Created document with { documentId: ${id} }`);

  return id;
};
