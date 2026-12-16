import type {
  ExtractedEntityInfo,
  ExtractedEntityWithAddressInfo,
  ExtractedField,
  ReviewReason,
} from '@carrot-fndn/shared/document-extractor';
import type { DocumentAddress } from '@carrot-fndn/shared/types';

import { isBrazilianStateCode } from '@carrot-fndn/shared/document-extractor';
import {
  aggressiveNormalize,
  dateDifferenceInDays,
  foldOcrLookalikes,
  getTimezoneFromAddress,
  isAddressMatch,
  isNameMatch,
  isSameCountryState,
  utcIsoToLocalDate,
} from '@carrot-fndn/shared/helpers';

import type {
  EntityComparison,
  FieldComparison,
} from '../document-manifest-data.result-content.types';
import type { FieldValidationResult } from './cross-validation.helpers';

import { REVIEW_REASONS } from '../document-manifest-data.constants';
import {
  buildAddressString,
  formatScoreAsPercent,
  normalizeTaxId,
} from './cross-validation.helpers';

export interface ComparisonOutput<TDebug> {
  debug: TDebug;
  validation: FieldValidationResult[];
}

export interface EntityComparisonReasons {
  address?: {
    mismatchReason: (parameters: { score: number }) => ReviewReason;
    notExtractedReason?: ReviewReason;
  };
  name: {
    notExtractedReason?: ReviewReason;
  };
  taxId: {
    mismatchReason: () => ReviewReason;
    notExtractedReason?: ReviewReason;
  };
}

export const compareStringField = (
  field: ExtractedField<string> | undefined,
  eventValue: string | undefined,
  options: {
    compareFn?: (extracted: string, event: string) => boolean;
    notExtractedReason?: ReviewReason;
    onMismatch: (parameters: {
      event: string;
      extracted: string;
    }) => ReviewReason;
    routing: 'fail' | 'review';
  },
): ComparisonOutput<FieldComparison> => {
  const compareFunction = options.compareFn ?? ((a, b) => a === b);

  const debug: FieldComparison = {
    confidence: field?.confidence ?? null,
    event: eventValue ?? null,
    extracted: field?.parsed ?? null,
    isMatch:
      field !== undefined && eventValue !== undefined
        ? compareFunction(field.parsed, eventValue)
        : null,
  };

  if (!field) {
    return {
      debug,
      validation:
        options.notExtractedReason && eventValue !== undefined
          ? [{ reviewReason: options.notExtractedReason }]
          : [],
    };
  }

  if (field.confidence !== 'high' || eventValue === undefined) {
    return { debug, validation: [] };
  }

  if (debug.isMatch === true) {
    return { debug, validation: [] };
  }

  const reason = options.onMismatch({
    event: eventValue,
    extracted: field.parsed,
  });

  const withComparedFields = {
    ...reason,
    comparedFields: [
      {
        event: eventValue,
        extracted: field.parsed,
        field: 'value',
      },
    ],
  };

  return {
    debug,
    validation:
      options.routing === 'fail'
        ? [{ failReason: withComparedFields }]
        : [{ reviewReason: withComparedFields }],
  };
};

export interface DayDifferenceWindow {
  max: number;
  min: number;
}

interface DateDifference {
  daysDiff: number;
  event: string;
  extracted: string;
}

const isWithinWindow = (daysDiff: number, window: DayDifferenceWindow) =>
  daysDiff >= window.min && daysDiff <= window.max;

const observeAcceptedDifference = (
  difference: DateDifference,
  onAcceptedDifference:
    | ((parameters: DateDifference) => ReviewReason)
    | undefined,
): FieldValidationResult[] =>
  difference.daysDiff !== 0 && onAcceptedDifference
    ? [{ observation: onAcceptedDifference(difference) }]
    : [];

export const compareDateField = (
  field: ExtractedField<string> | undefined,
  eventDate: string | undefined,
  options: {
    acceptedWindow: DayDifferenceWindow;
    notExtractedReason?: ReviewReason;
    onAcceptedDifference?: (parameters: DateDifference) => ReviewReason;
    onMismatch: (parameters: DateDifference) => ReviewReason;
    reviewWindow: DayDifferenceWindow;
    timezone?: string;
  },
): ComparisonOutput<FieldComparison> => {
  const timezone = options.timezone ?? 'UTC';

  const localEventDate =
    eventDate === undefined ||
    (eventDate.includes('T') && Number.isNaN(Date.parse(eventDate)))
      ? undefined
      : utcIsoToLocalDate(eventDate, timezone);

  const signedDaysDiff =
    field?.parsed !== undefined && localEventDate !== undefined
      ? dateDifferenceInDays(field.parsed, localEventDate)
      : undefined;

  const daysDiff =
    signedDaysDiff === undefined ? null : Math.abs(signedDaysDiff);

  const debug: FieldComparison = {
    confidence: field?.confidence ?? null,
    daysDiff,
    event: eventDate ?? null,
    eventLocalDate: localEventDate ?? null,
    extracted: field?.parsed ?? null,
    isMatch: daysDiff === null ? null : daysDiff === 0,
    timezone,
  };

  if (!field) {
    return {
      debug,
      validation:
        options.notExtractedReason && localEventDate !== undefined
          ? [{ reviewReason: options.notExtractedReason }]
          : [],
    };
  }

  if (field.confidence !== 'high' || signedDaysDiff === undefined) {
    return { debug, validation: [] };
  }

  const difference: DateDifference = {
    daysDiff: Math.abs(signedDaysDiff),
    event: eventDate!,
    extracted: field.parsed,
  };

  if (isWithinWindow(signedDaysDiff, options.acceptedWindow)) {
    return {
      debug,
      validation: observeAcceptedDifference(
        difference,
        options.onAcceptedDifference,
      ),
    };
  }

  const reason = options.onMismatch(difference);

  const reasonWithComparedFields = {
    ...reason,
    comparedFields: [
      {
        event: eventDate!,
        extracted: field.parsed,
        field: 'date',
        similarity: `${difference.daysDiff} days`,
      },
    ],
  };

  if (!isWithinWindow(signedDaysDiff, options.reviewWindow)) {
    return { debug, validation: [{ failReason: reasonWithComparedFields }] };
  }

  return { debug, validation: [{ reviewReason: reasonWithComparedFields }] };
};

const ZONED_WHOLE_MINUTE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?:(?::00)?|:00\.0+)(?:[Zz]|[+-]\d{2}:?\d{2})$/u;

const isBrasiliaMidnight = (value: string): boolean => {
  // Date truncates sub-millisecond precision. Require an exact minute before parsing.
  if (!ZONED_WHOLE_MINUTE.test(value)) {
    return false;
  }

  const instant = new Date(value);

  return instant.getUTCHours() === 3 && instant.getUTCMinutes() === 0;
};

export const compareIssueDate = (
  field: ExtractedField<string> | undefined,
  eventIssueDate: string | undefined,
  countryCode: string | undefined,
  recyclerAddress: DocumentAddress | undefined,
): ComparisonOutput<FieldComparison> =>
  compareDateField(field, eventIssueDate, {
    acceptedWindow: { max: 0, min: 0 },
    notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
      field: 'issue date',
    }),
    onMismatch: ({ event, extracted }) =>
      REVIEW_REASONS.ISSUE_DATE_MISMATCH({
        eventIssueDate: event,
        extractedIssueDate: extracted,
      }),
    reviewWindow: { max: 1, min: -1 },
    // Some integrations encode a calendar date as midnight at UTC−03:00.
    // Its UTC date already carries the declared day.
    timezone:
      (countryCode ?? 'BR') === 'BR' &&
      eventIssueDate !== undefined &&
      isBrasiliaMidnight(eventIssueDate)
        ? 'UTC'
        : getTimezoneFromAddress(
            countryCode ?? 'BR',
            (recyclerAddress?.countryState ?? '')
              .trim()
              .toUpperCase()
              .replace(/^BR-/u, '') || undefined,
          ),
  });

const buildEntityNotExtractedReasons = (
  eventNames: readonly string[] | undefined,
  eventTaxId: string | undefined,
  eventAddress: DocumentAddress | undefined,
  reasons: EntityComparisonReasons,
): FieldValidationResult[] => {
  const validation: FieldValidationResult[] = [];

  if (
    eventNames !== undefined &&
    eventNames.length > 0 &&
    reasons.name.notExtractedReason
  ) {
    validation.push({ reviewReason: reasons.name.notExtractedReason });
  }

  if (eventTaxId !== undefined && reasons.taxId.notExtractedReason) {
    validation.push({ reviewReason: reasons.taxId.notExtractedReason });
  }

  if (eventAddress !== undefined && reasons.address?.notExtractedReason) {
    validation.push({ reviewReason: reasons.address.notExtractedReason });
  }

  return validation;
};

// A blank UF, or a stray token the parser took for one, must not count against the event's state.
const hasUsableState = (entityWithAddress: ExtractedEntityWithAddressInfo) =>
  isBrazilianStateCode(entityWithAddress.state.parsed);

const buildExtractedAddress = (
  entityWithAddress: ExtractedEntityWithAddressInfo,
): string =>
  [
    entityWithAddress.address.parsed,
    entityWithAddress.city.parsed,
    hasUsableState(entityWithAddress) ? entityWithAddress.state.parsed : '',
  ]
    .filter(Boolean)
    .join(', ');

// The document prints the UF while the event may spell the same state another way (its name, its
// ISO 3166-2 code): the event takes the document's spelling so only a different state weighs.
const buildEventAddressString = (
  entityWithAddress: ExtractedEntityWithAddressInfo,
  eventAddress: DocumentAddress,
): string => {
  if (!hasUsableState(entityWithAddress)) {
    return buildAddressString({ ...eventAddress, countryState: '' });
  }

  const extractedState = entityWithAddress.state.parsed;

  return buildAddressString(
    isSameCountryState(
      eventAddress.countryCode,
      extractedState,
      eventAddress.countryState,
    )
      ? { ...eventAddress, countryState: extractedState }
      : eventAddress,
  );
};

const buildAddressDebug = (
  entityWithAddress: ExtractedEntityWithAddressInfo,
  eventAddress: DocumentAddress | undefined,
): NonNullable<EntityComparison['address']> => {
  const extractedAddress = buildExtractedAddress(entityWithAddress);

  if (!eventAddress) {
    return {
      confidence: entityWithAddress.address.confidence,
      extracted: extractedAddress,
    };
  }

  const eventAddressString = buildEventAddressString(
    entityWithAddress,
    eventAddress,
  );
  const { score } = isAddressMatch(extractedAddress, eventAddressString);

  return {
    addressSimilarity: formatScoreAsPercent(score),
    confidence: entityWithAddress.address.confidence,
    event: eventAddressString,
    extracted: extractedAddress,
  };
};

const CONTAINED_CITY_MIN_SCORE = 0.6;

const isWholeWordSubset = (
  words: ReadonlySet<string>,
  other: ReadonlySet<string>,
): boolean => [...words].every((word) => other.has(word));

// The whole-address score tolerates one missing word, which can be the city. A parsed city can
// carry the UF or a district, so the event city's words appearing in it also count. A city whose
// words all sit inside the other's is the same place when the UF agrees and the names are close.
const isSameCity = (
  extractedCity: string,
  eventCity: string,
  isSameState: boolean,
): boolean => {
  const extractedTokens = new Set(
    aggressiveNormalize(extractedCity).split(' '),
  );
  const eventTokens = new Set(aggressiveNormalize(eventCity).split(' '));

  return (
    extractedCity.trim() === '' ||
    isNameMatch(extractedCity, eventCity).isMatch ||
    isNameMatch(foldOcrLookalikes(extractedCity), foldOcrLookalikes(eventCity))
      .isMatch ||
    isWholeWordSubset(eventTokens, extractedTokens) ||
    (isSameState &&
      isWholeWordSubset(extractedTokens, eventTokens) &&
      isNameMatch(extractedCity, eventCity).score >= CONTAINED_CITY_MIN_SCORE)
  );
};

const validateEntityAddress = (
  entityWithAddress: ExtractedEntityWithAddressInfo,
  eventAddress: DocumentAddress,
  addressReasons: NonNullable<EntityComparisonReasons['address']>,
): FieldValidationResult | undefined => {
  // A street the document leaves blank still leaves its city and UF to compare.
  const isStreetBlank = entityWithAddress.address.blank === true;

  if (!isStreetBlank && entityWithAddress.address.confidence !== 'high') {
    return undefined;
  }

  const eventAddressString = buildEventAddressString(
    entityWithAddress,
    isStreetBlank ? { ...eventAddress, number: '', street: '' } : eventAddress,
  );
  const extractedAddress = buildExtractedAddress(entityWithAddress);
  const { isMatch, score } = isAddressMatch(
    extractedAddress,
    eventAddressString,
  );
  const extractedCity = entityWithAddress.city.parsed;
  const isSameState =
    hasUsableState(entityWithAddress) &&
    isSameCountryState(
      eventAddress.countryCode,
      entityWithAddress.state.parsed,
      eventAddress.countryState,
    );
  const sameCity = isSameCity(extractedCity, eventAddress.city, isSameState);
  // Without a street the whole-address score cannot tell two states apart.
  const isRestMatch = isStreetBlank
    ? isSameState || !hasUsableState(entityWithAddress)
    : isMatch;

  if (isRestMatch && sameCity) {
    return undefined;
  }

  return {
    reviewReason: {
      ...addressReasons.mismatchReason({ score }),
      comparedFields: [
        {
          event: eventAddressString,
          extracted: extractedAddress,
          field: 'address',
          similarity: formatScoreAsPercent(score),
        },
        ...(sameCity
          ? []
          : [
              {
                event: eventAddress.city,
                extracted: extractedCity,
                field: 'city',
                similarity: formatScoreAsPercent(
                  isNameMatch(extractedCity, eventAddress.city).score,
                ),
              },
            ]),
      ],
    },
  };
};

const resolveEntityIsMatch = (taxIdMatch: boolean | null): boolean | null =>
  taxIdMatch;

const toEntityWithAddress = (
  entity: ExtractedEntityInfo,
): ExtractedEntityWithAddressInfo | undefined => {
  const hasAddress =
    'address' in entity && 'city' in entity && 'state' in entity;

  return hasAddress ? (entity as ExtractedEntityWithAddressInfo) : undefined;
};

export const getParticipantNames = (
  participant: undefined | { businessName?: string | undefined; name: string },
): string[] | undefined => {
  if (!participant) {
    return undefined;
  }

  return [participant.name, participant.businessName].filter(
    (n): n is string => n !== undefined,
  );
};

export const compareEntity = (
  entity: ExtractedEntityInfo | undefined,
  eventNames: readonly string[] | undefined,
  eventTaxId: string | undefined,
  reasons: EntityComparisonReasons,
  eventAddress?: DocumentAddress,
): ComparisonOutput<EntityComparison | null> => {
  if (!entity) {
    return {
      debug: null,
      validation: buildEntityNotExtractedReasons(
        eventNames,
        eventTaxId,
        eventAddress,
        reasons,
      ),
    };
  }

  const nameResult = (() => {
    if (eventNames === undefined || eventNames.length === 0) {
      return;
    }

    let best: undefined | { isMatch: boolean; score: number };

    for (const name of eventNames) {
      const result = isNameMatch(entity.name.parsed, name, undefined, true);

      if (best === undefined || result.score > best.score) {
        best = result;
      }
    }

    return best;
  })();

  const nameSimilarity =
    nameResult === undefined ? null : formatScoreAsPercent(nameResult.score);

  const taxIdMatch =
    eventTaxId === undefined
      ? null
      : normalizeTaxId(entity.taxId.parsed) === normalizeTaxId(eventTaxId);

  const entityWithAddress = toEntityWithAddress(entity);

  const base: EntityComparison = {
    confidence: entity.name.confidence,
    eventNames: eventNames ?? null,
    eventTaxId: eventTaxId ?? null,
    extractedName: entity.name.parsed,
    extractedTaxId: entity.taxId.parsed,
    isMatch: resolveEntityIsMatch(taxIdMatch),
    nameSimilarity,
    taxIdMatch,
  };

  if (entityWithAddress) {
    base.address = buildAddressDebug(entityWithAddress, eventAddress);
  }

  const validation: FieldValidationResult[] = [];

  if (entity.taxId.confidence === 'high' && taxIdMatch === false) {
    validation.push({
      failReason: {
        ...reasons.taxId.mismatchReason(),
        comparedFields: [
          {
            event: eventTaxId!,
            extracted: entity.taxId.parsed,
            field: 'taxId',
          },
        ],
      },
    });
  }

  if (entityWithAddress && eventAddress && reasons.address) {
    const addressResult = validateEntityAddress(
      entityWithAddress,
      eventAddress,
      reasons.address,
    );

    if (addressResult) {
      validation.push(addressResult);
    }
  }

  return { debug: base, validation };
};
