export class CsvError extends Error {}

export function parseRosterCsv(source) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const endField = () => {
    record.push(field.trim());
    field = '';
    closed = false;
  };
  const endRecord = () => {
    endField();
    if (record.some(Boolean)) records.push(record);
    record = [];
  };
  const csv = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (csv[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === ',') endField();
    else if (char === '\n') endRecord();
    else if (char === '"' && !field && !closed) quoted = true;
    else if (closed || char === '"') throw new CsvError('Check the quotation marks in the CSV.');
    else field += char;
  }
  if (quoted) throw new CsvError('Close the quoted entry in the CSV.');
  endRecord();
  const header = records.shift()?.map(column => column.toLowerCase());
  if (header?.join(',') !== 'name,email' || !records.length || records.some(row => row.length !== 2)) {
    throw new CsvError('Use the columns name,email and include at least one participant.');
  }
  return records.map(([name, email]) => ({ name, email }));
}