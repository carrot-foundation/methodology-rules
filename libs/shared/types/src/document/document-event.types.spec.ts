import {
  DocumentAuthorSchema,
  DocumentEventAttributeSchema,
  DocumentEventAttributeValueSchema,
  DocumentEventSchema,
  DocumentParticipantSchema,
  isApprovedExceptionAttributeValue,
} from './index';

describe('DocumentParticipantSchema', () => {
  const validParticipant = {
    countryCode: 'BR',
    id: 'participant-1',
    name: 'Test Participant',
    piiSnapshotId: 'pii-1',
    taxId: '12345678901',
    taxIdType: 'CPF',
    type: 'ACTOR',
  };

  it('should accept a valid participant', () => {
    expect(DocumentParticipantSchema.safeParse(validParticipant).success).toBe(
      true,
    );
  });

  it('should reject a participant with empty required fields', () => {
    expect(
      DocumentParticipantSchema.safeParse({ ...validParticipant, id: '' })
        .success,
    ).toBe(false);
  });

  it('should accept optional businessName', () => {
    const result = DocumentParticipantSchema.safeParse({
      ...validParticipant,
      businessName: 'Acme Corp',
    });

    expect(result.success).toBe(true);
  });

  it('should strip unknown fields (z.object default behavior)', () => {
    const result = DocumentParticipantSchema.safeParse({
      ...validParticipant,
      extraField: 'should-be-stripped',
    });

    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('extraField');
  });
});

describe('DocumentEventSchema', () => {
  const validEvent = {
    address: {
      city: 'Test City',
      countryCode: 'BR',
      countryState: 'SP',
      id: 'addr-1',
      latitude: -23.5,
      longitude: -46.6,
      neighborhood: 'Test Neighborhood',
      number: '123',
      participantId: 'participant-1',
      piiSnapshotId: 'pii-1',
      street: 'Test Street',
      zipCode: '01000-000',
    },
    author: {
      clientId: 'client-1',
      dataSetName: 'TEST',
      participantId: 'participant-1',
    },
    externalCreatedAt: '2026-01-01T00:00:00+00:00',
    id: 'event-1',
    isPublic: true,
    name: 'Weighing',
    participant: {
      countryCode: 'BR',
      id: 'participant-1',
      name: 'Test Participant',
      piiSnapshotId: 'pii-1',
      taxId: '12345678901',
      taxIdType: 'CPF',
      type: 'ACTOR',
    },
  };

  it('should accept a valid document event', () => {
    expect(DocumentEventSchema.safeParse(validEvent).success).toBe(true);
  });

  it('should reject empty id', () => {
    expect(
      DocumentEventSchema.safeParse({ ...validEvent, id: '' }).success,
    ).toBe(false);
  });

  it('should strip unknown fields (z.object default behavior)', () => {
    const result = DocumentEventSchema.safeParse({
      ...validEvent,
      extraField: 'should-be-stripped',
    });

    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('extraField');
  });
});

describe('DocumentEventAttributeSchema', () => {
  it('should accept an attribute without a value', () => {
    expect(
      DocumentEventAttributeSchema.safeParse({
        isPublic: false,
        name: 'Rule Result Details',
      }).success,
    ).toBe(true);
  });

  it('should reject an attribute without isPublic', () => {
    expect(
      DocumentEventAttributeSchema.safeParse({ name: 'Rule Result Details' })
        .success,
    ).toBe(false);
  });
});

describe('DocumentAuthorSchema', () => {
  it('should reject invalid dataSetName', () => {
    expect(
      DocumentAuthorSchema.safeParse({
        clientId: 'client-1',
        dataSetName: 'INVALID',
        participantId: 'participant-1',
      }).success,
    ).toBe(false);
  });

  it('should accept valid author', () => {
    expect(
      DocumentAuthorSchema.safeParse({
        clientId: 'client-1',
        dataSetName: 'TEST',
        participantId: 'participant-1',
      }).success,
    ).toBe(true);
  });
});

describe('isApprovedExceptionAttributeValue', () => {
  it('should return true for a valid approved exception array', () => {
    const valid = [
      {
        'Attribute Location': {
          Asset: { Category: 'MassID' },
          Event: 'Weighing',
        },
        'Attribute Name': 'Tare',
        'Exception Type': 'Exemption for Mandatory Attribute',
        Reason: 'Test reason',
      },
    ];

    expect(isApprovedExceptionAttributeValue(valid)).toBe(true);
  });

  it('should return false for invalid input', () => {
    expect(isApprovedExceptionAttributeValue('not-an-array')).toBe(false);
    expect(isApprovedExceptionAttributeValue([{ invalid: true }])).toBe(false);
  });
});

describe('DocumentEventAttributeValueSchema', () => {
  it('should keep the approved address of an approved exception', () => {
    const approvedExceptions = [
      {
        'Approved Address': 'Rodovia XX, 100, Cidade Exemplo',
        'Attribute Location': {
          Asset: { Category: 'MassID' },
          Event: 'Drop-off',
        },
        'Attribute Name': 'Address',
        'Exception Type': 'Approved Address Equivalence',
        Reason: 'Manually verified as the accredited facility',
      },
    ];

    expect(DocumentEventAttributeValueSchema.parse(approvedExceptions)).toEqual(
      approvedExceptions,
    );
  });
});
