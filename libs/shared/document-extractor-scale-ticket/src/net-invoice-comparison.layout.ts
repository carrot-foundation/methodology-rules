const ENTRY_HEADER = /^entrada$/i;
const EXIT_HEADER = /^saida$/i;
const COMPARISON_HEADER = /^peso liquido \(comparar com a nf\)$/i;
const INVOICE_LABEL = /^peso da nf\b|^diferenca de origem\b/i;

export const INVOICE_COMPARISON_WEIGHING_LABEL = /^peso(?: \(kg\)|\(kg\))? ?:/i;

interface InvoiceComparisonLayout {
  sections?: InvoiceComparisonSections;
}

interface InvoiceComparisonSections {
  entryLines: string[];
  exitLines: string[];
  hasRepeatedSection: boolean;
  netLines: string[];
}

export const findInvoiceComparisonLayout = (
  text: string,
): InvoiceComparisonLayout | undefined => {
  const lines = text
    .split('\n')
    .map((line) => line.trim().replaceAll(/\s+/g, ' '));
  const comparison = lines.findIndex((line) => COMPARISON_HEADER.test(line));

  if (comparison === -1) {
    return undefined;
  }

  const invoice = lines.findIndex(
    (line, index) => index > comparison && INVOICE_LABEL.test(line),
  );
  const entry = lines.findIndex((line) => ENTRY_HEADER.test(line));
  const exit = lines.findIndex(
    (line, index) => index > entry && EXIT_HEADER.test(line),
  );

  if (entry === -1 || exit === -1 || exit > comparison) {
    return invoice === -1 ? undefined : {};
  }

  const entryLines = lines.slice(entry + 1, exit);
  const exitLines = lines.slice(exit + 1, comparison);
  const hasWeightLabels = [entryLines, exitLines].every((section) =>
    section.some((line) => INVOICE_COMPARISON_WEIGHING_LABEL.test(line)),
  );

  // Identify a cropped form from its weighing labels, while requiring the
  // invoice boundary before reading a net number.
  if (invoice === -1 && !hasWeightLabels) {
    return undefined;
  }

  const body = lines.slice(entry, invoice === -1 ? comparison + 1 : invoice);

  return {
    sections: {
      entryLines,
      exitLines,
      hasRepeatedSection:
        [ENTRY_HEADER, EXIT_HEADER].some(
          (heading) => body.filter((line) => heading.test(line)).length > 1,
        ) ||
        lines.findLastIndex((line) => COMPARISON_HEADER.test(line)) !==
          comparison,
      netLines: invoice === -1 ? [] : lines.slice(comparison + 1, invoice),
    },
  };
};
