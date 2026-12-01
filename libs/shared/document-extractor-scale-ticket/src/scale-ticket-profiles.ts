import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  createHighConfidenceField,
  type DocumentParser,
  type ExtractionOutput,
  finalizeExtraction,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  readScaleTicketWeights,
  type ScaleTicketLayoutDefinition,
  scaleTicketProfileMatchScore,
} from './scale-ticket-diagnostic';

export const createScaleTicketProfileParser = (
  definition: ScaleTicketLayoutDefinition,
) =>
  class implements DocumentParser<ScaleTicketExtractedData> {
    readonly documentType = 'scaleTicket' as const;
    readonly layoutId = definition.id;

    diagnose(extraction: TextExtractionResult) {
      return readScaleTicketWeights(extraction, definition);
    }

    getMatchScore(extraction: TextExtractionResult): number {
      return scaleTicketProfileMatchScore(extraction, definition);
    }

    parse(
      extraction: TextExtractionResult,
    ): ExtractionOutput<ScaleTicketExtractedData> {
      const reading = this.diagnose(extraction);
      const weight = reading.wouldAccept
        ? reading.candidates.find(({ role }) => role === 'net')
        : undefined;
      const netWeight = weight
        ? createHighConfidenceField({ unit: 'kg', value: weight.kg })
        : undefined;
      const partialData: Partial<ScaleTicketExtractedData> = {};

      if (netWeight) {
        partialData.netWeight = netWeight;
      }

      if (reading.state === 'blank') {
        partialData.blankFields = ['netWeight'];
      }

      return finalizeExtraction<ScaleTicketExtractedData>({
        allFields: ['netWeight'],
        confidenceFields: [netWeight],
        documentType: this.documentType,
        matchScore: this.getMatchScore(extraction),
        partialData,
        rawText: extraction.rawText,
      });
    }
  };

const experimentalLayouts = [
  {
    associations: ['inline', 'right'],
    fields: [
      {
        aliases: ['peso'],
        role: 'gross',
        section: {
          before: 'peso liquido',
          endsAt: ['saida'],
          startsAt: 'entrada',
        },
      },
      {
        aliases: ['peso'],
        role: 'tare',
        section: { before: 'peso liquido', endsAt: [], startsAt: 'saida' },
      },
      { aliases: ['peso liquido'], role: 'net' },
    ],
    id: 'scale-ticket-entry-exit-sections',
    markers: ['entrada', 'saida', 'peso liquido'],
    numberFormat: 'pt-BR',
    reconciliation: 'absolute',
    unitWhenMissing: 'kg',
  },
  {
    associations: ['inline', 'right', 'below'],
    fields: [
      { aliases: ['entrada'], role: 'gross' },
      { aliases: ['saida'], role: 'tare' },
      { aliases: ['liquido'], role: 'net' },
    ],
    id: 'scale-ticket-entry-exit-columns',
    markers: ['entrada balanca', 'saida balanca', 'peso manual'],
    numberFormat: 'pt-BR',
    rowHeading: 'peso manual',
  },
] as const satisfies readonly ScaleTicketLayoutDefinition[];

// Experimental readers can report evidence, but only parsers explicitly registered
// in the shared registry can be selected by accreditation Layout IDs.
export const diagnosticScaleTicketProfiles = experimentalLayouts.map(
  (definition) => {
    const Profile = createScaleTicketProfileParser(definition);

    return new Profile();
  },
);
