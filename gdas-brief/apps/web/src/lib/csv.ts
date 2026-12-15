/** Quotes a value for CSV when it holds a comma, a quote or a line break. */
const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Builds a CSV file in the browser and downloads it. Nothing is sent anywhere. */
export function saveCsv(filename: string, head: string[], rows: (string | number | null)[][]) {
  const lines = [head.map(esc).join(',')].concat(
    rows.map((r) => r.map((v) => esc(v === null ? '' : String(v))).join(',')),
  );
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
