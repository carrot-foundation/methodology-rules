const ENTRY_HEADER = /^entrada$/i;
const EXIT_HEADER = /^saida$/i;
const COMPARISON_HEADER = /^peso liquido \(comparar com a nf\)$/i;
const INVOICE_LABEL = /^peso da nf\b|^diferenca de origem\b/i;

interface InvoiceComparisonSections {
  entryLines: string[];
  exitLines: string[];
  multipleComparisons: boolean;
  netLines: string[];
}

export const findInvoiceComparisonSections = (
  text: string,
): InvoiceComparisonSections | undefined => {
  const lines = text
    .split('\n')
    .map((line) => line.trim().replaceAll(/\s+/g, ' '));
  const entry = lines.findIndex((line) => ENTRY_HEADER.test(line));
  const exit = lines.findIndex(
    (line, index) => index > entry && EXIT_HEADER.test(line),
  );
  const comparison = lines.findIndex(
    (line, index) => index > exit && COMPARISON_HEADER.test(line),
  );
  const invoice = lines.findIndex(
    (line, index) => index > comparison && INVOICE_LABEL.test(line),
  );

  if ([comparison, entry, exit, invoice].includes(-1)) {
    return undefined;
  }

  return {
    entryLines: lines.slice(entry + 1, exit),
    exitLines: lines.slice(exit + 1, comparison),
    multipleComparisons:
      lines.findLastIndex((line) => COMPARISON_HEADER.test(line)) !==
      comparison,
    netLines: lines.slice(comparison + 1, invoice),
  };
};
