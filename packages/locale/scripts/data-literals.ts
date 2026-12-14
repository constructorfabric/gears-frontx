type DataLiteral = string | number | readonly DataLiteral[] | { readonly [key: string]: DataLiteral };

function quote(text: string): string {
  const escaped = JSON.stringify(text).slice(1, -1).replaceAll('\\"', '"');
  return `'${escaped.replaceAll("'", "\\'")}'`;
}

function compactArray(values: readonly DataLiteral[]): string {
  return `[${values.map((value) => Array.isArray(value) ? compactArray(value) : atom(value)).join(', ')}]`;
}

function atom(value: DataLiteral): string {
  return typeof value === 'string' ? quote(value) : String(value);
}

function isArray(value: DataLiteral): value is readonly DataLiteral[] {
  return Array.isArray(value);
}

export function arrayLiteral(values: readonly DataLiteral[], depth = 0): string {
  const indent = '  '.repeat(depth);
  const items = values.map((value) => `${indent}  ${valueLiteral(value, depth + 1)},\n`);
  return `[\n${items.join('')}${indent}]`;
}

export function objectLiteral(values: Readonly<Record<string, DataLiteral>>, depth = 0): string {
  const indent = '  '.repeat(depth);
  const items = Object.entries(values).map(([key, value]) => {
    const property = /^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key);
    return `${indent}  ${property}: ${valueLiteral(value, depth + 1)},\n`;
  });
  return `{\n${items.join('')}${indent}}`;
}

function valueLiteral(value: DataLiteral, depth: number): string {
  if (isArray(value)) {
    if (depth === 1 && value.some(isArray)) {
      return arrayLiteral(value, depth);
    }
    const compact = compactArray(value);
    if (depth !== 1 || compact.length + 3 <= 100) {
      return compact;
    }

    // Pack the numeric pattern indexes into 100-column rows.
    const rows: string[] = [];
    let row = '    ';
    for (const index of value) {
      const item = isArray(index) ? compactArray(index) : atom(index);
      if (row.length + item.length + 1 > 100) {
        rows.push(row.trimEnd());
        row = '    ';
      }
      row += `${item}, `;
    }
    rows.push(row.trimEnd());
    return `[\n${rows.join('\n')}\n  ]`;
  }
  return typeof value === 'object' ? objectLiteral(value, depth) : atom(value);
}
