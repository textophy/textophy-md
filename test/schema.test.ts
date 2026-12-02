import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import schema from '../schema/ast.schema.json';
import { parse } from '../src/index.js';

const ajv = new Ajv2020({ allErrors: true });
const validate = ajv.compile(schema);
const dirs = ['examples', 'test/ai'];

describe('AST matches the JSON schema', () => {
  for (const dir of dirs) {
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.md'));
    } catch {}
    for (const f of files)
      it(`${dir}/${f}`, () => {
        const doc = JSON.parse(JSON.stringify(parse(readFileSync(`${dir}/${f}`, 'utf8'))));
        const ok = validate(doc);
        expect(validate.errors ?? []).toEqual([]);
        expect(ok).toBe(true);
      });
  }
  it('a document with every feature', () => {
    const src = '---\npage: slide\n---\n\n# T\n\n[A]!box!red!dashed^a@1,2~3,4 (B)!blue [C](https://x)!round\n![i](x.png)~20\n[a, B, C]!arrow!both "x"\n\n---\n\nnext';
    const ok = validate(JSON.parse(JSON.stringify(parse(src))));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });
});
