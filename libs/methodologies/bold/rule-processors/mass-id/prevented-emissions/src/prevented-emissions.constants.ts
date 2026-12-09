import {
  BoldAttributeName,
  BoldBaseline,
  MassIDOrganicSubtype,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { NonEmptyString } from '@carrot-fndn/shared/types';

import { type OthersIfOrganicCarbonEntry } from './prevented-emissions.types';

const { BASELINES, EXCEEDING_EMISSION_COEFFICIENT } = BoldAttributeName;

const formatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 3,
  roundingMode: 'floor',
  useGrouping: false,
});

export const formatNumber = (number_: number): string =>
  formatter.format(number_);

export const RESULT_COMMENTS = {
  failed: {
    MISSING_EXCEEDING_EMISSION_COEFFICIENT: `The "${EXCEEDING_EMISSION_COEFFICIENT}" attribute was not found in the "Recycler Accreditation" document or it is invalid.`,
    MISSING_RECYCLING_BASELINE_FOR_WASTE_SUBTYPE: (
      wasteSubtype: MassIDOrganicSubtype,
    ) =>
      `The "${BASELINES}" was not found in the "Recycler Accreditation" document for the waste subtype "${wasteSubtype}" or it is invalid.`,
    OTHERS_IF_ORGANIC_NO_CARBON_FRACTION: (code: string) =>
      `No carbon fraction available for the "Others (if organic)" local waste classification code "${code}": the author has not defined one and the waste generator has no valid registered fraction.`,
  },
  passed: {
    EMISSIONS_CALCULATED: (
      preventedEmissions: number,
      preventedEmissionsByWasteSubtypeAndBaselinePerTon: number,
      exceedingEmissionCoefficient: number,
      currentValue: number,
    ) =>
      `The prevented emissions were calculated as ${formatNumber(preventedEmissions)} kg CO₂e using the formula (${currentValue} x ${preventedEmissionsByWasteSubtypeAndBaselinePerTon}) - (${currentValue} x ${exceedingEmissionCoefficient}) = ${formatNumber(preventedEmissions)} [formula: (current_value x prevented_emissions_by_waste_subtype_and_baseline_per_ton) - (current_value x exceeding_emission_coefficient) = prevented_emissions].`,
  },
  reviewRequired: {
    OTHERS_IF_ORGANIC_AWAITING_LAUDO: (code: string) =>
      `No carbon fraction available for the "Others (if organic)" local waste classification code "${code}" — the author has not defined one and the waste generator has no valid registered fraction. Awaiting laudo.`,
    OTHERS_IF_ORGANIC_EXPIRED_FRACTION: (
      code: string,
      analysisDate: string,
      pickUpDate: string,
    ) =>
      `The waste generator's registered carbon fraction for code "${code}" expired: analysed ${analysisDate}, MassID picked up ${pickUpDate} (valid 2 years). Awaiting a new laudo.`,
  },
} as const;

export const CDM_CODE_OTHERS_IF_ORGANIC = '8.7D';

/** Subtypes that use static factors. OTHERS_IF_ORGANIC is computed by formula. */
export type StaticFactorSubtype = Exclude<
  MassIDOrganicSubtype,
  typeof MassIDOrganicSubtype.OTHERS_IF_ORGANIC
>;

/**
 * Read the file README.md for more information about the constants in this file.
 * OTHERS_IF_ORGANIC is excluded; its factor is computed via baseline-specific
 * linear formulas from carbon fraction per local waste classification code.
 */
export const PREVENTED_EMISSIONS_BY_WASTE_SUBTYPE_AND_BASELINE_PER_TON: Record<
  StaticFactorSubtype,
  Record<BoldBaseline, number>
> = {
  [MassIDOrganicSubtype.DOMESTIC_SLUDGE]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.066_584,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 0.227_18,
    [BoldBaseline.OPEN_AIR_DUMP]: 0.155_804,
  },
  [MassIDOrganicSubtype.EFB_SIMILAR_TO_GARDEN_YARD_AND_PARK_WASTE]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.629_488,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 1.250_643,
    [BoldBaseline.OPEN_AIR_DUMP]: 0.974_574,
  },
  [MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.459_152,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 0.940_301,
    [BoldBaseline.OPEN_AIR_DUMP]: 0.726_812,
  },
  [MassIDOrganicSubtype.GARDEN_YARD_AND_PARK_WASTE]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.499_788,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 1.120_943,
    [BoldBaseline.OPEN_AIR_DUMP]: 0.844_874,
  },
  [MassIDOrganicSubtype.INDUSTRIAL_SLUDGE]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.223_611,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 0.512_684,
    [BoldBaseline.OPEN_AIR_DUMP]: 0.384_207,
  },
  [MassIDOrganicSubtype.PULP_PAPER_AND_CARDBOARD]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 1.053_36,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 2.021_634,
    [BoldBaseline.OPEN_AIR_DUMP]: 1.591_29,
  },
  [MassIDOrganicSubtype.TEXTILES]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.579_982,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 1.160_946,
    [BoldBaseline.OPEN_AIR_DUMP]: 0.902_74,
  },
  [MassIDOrganicSubtype.TOBACCO]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.459_152,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 0.940_301,
    [BoldBaseline.OPEN_AIR_DUMP]: 0.726_812,
  },
  [MassIDOrganicSubtype.WOOD_AND_WOOD_PRODUCTS]: {
    [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: 0.720_371,
    [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: 1.415_883,
    [BoldBaseline.OPEN_AIR_DUMP]: 1.106_767,
  },
};

export const OTHERS_IF_ORGANIC_BASELINE_FORMULA: Record<
  BoldBaseline,
  { intercept: string; slope: string }
> = {
  [BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS]: {
    intercept: '-0.129701',
    slope: '3.795947',
  },
  [BoldBaseline.LANDFILLS_WITHOUT_FLARING_OF_METHANE_GAS]: {
    intercept: '-0.1297003',
    slope: '6.901715',
  },
  [BoldBaseline.OPEN_AIR_DUMP]: {
    intercept: '-0.1297013',
    slope: '5.521373',
  },
};

export type OthersIfOrganicCarbonFractionsByCode = Record<
  NonEmptyString,
  OthersIfOrganicCarbonEntry
>;

/**
 * Carbon fractions per local waste classification code (Ibama, Brazil) for subtype
 * "Others (if organic)" (CDM 8.7D).
 *
 * Keys MUST be the canonical local waste classification code as it appears in
 * `WASTE_CLASSIFICATION_CODES.BR` (e.g. '02 01 06').
 */
export const OTHERS_IF_ORGANIC_CARBON_FRACTION_BY_LOCAL_CODE: OthersIfOrganicCarbonFractionsByCode =
  {
    // Author-defined carbon fractions (Prof. Caio), confirmed for production.
    '02 01 06': { carbonFraction: '0.15' },
    '02 04 04': { carbonFraction: '0.014' }, // Parsaee et al., 2019
    '02 04 05': { carbonFraction: '0.33' }, // Inácio et al., 2018
    '02 07 02': { carbonFraction: '0.086' }, // Inácio et al., 2018
    '04 01 01': { carbonFraction: '0.18' }, // Sugito & Ratnawati, 2020
    '04 01 08': { carbonFraction: '0.33' }, // Inácio et al., 2018
    '04 02 10': { carbonFraction: '0.18' }, // Sugito & Ratnawati, 2020
    '04 02 15': { carbonFraction: '0.18' }, // Sugito & Ratnawati, 2020
    '10 02 15': { carbonFraction: '0.09' }, // similar to Industrial Sludge
    '11 01 10': { carbonFraction: '0.09' }, // similar to Industrial Sludge
    '16 03 06': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '17 05 06': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '19 02 03': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '19 02 06': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '19 05 01': { carbonFraction: '0.15' }, // similar to Food Waste
    '19 05 02': { carbonFraction: '0.15' }, // similar to Food Waste
    '19 05 03': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '19 07 03': { carbonFraction: '0.09' }, // similar to Industrial Sludge
    '19 08 01': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '19 08 12': { carbonFraction: '0.09' }, // similar to Industrial Sludge
    '19 08 14': { carbonFraction: '0.09' }, // similar to Industrial Sludge
    '19 09 01': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '20 03 01': { carbonFraction: '0.05' }, // similar to Domestic Sludge
    '20 03 03': { carbonFraction: '0.2' }, // similar to Garden, yard and park waste
    '20 03 99': { carbonFraction: '0.05' }, // similar to Domestic Sludge
  };
