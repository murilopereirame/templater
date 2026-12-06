import { UnprocessableEntityException } from '@nestjs/common';
import { TemplateEngine } from './template-engine.js';

describe('TemplateEngine', () => {
  const key = { id: 't1', updatedAt: new Date(1000) };

  it('fills the template and escapes HTML in values', async () => {
    const engine = new TemplateEngine();
    const html = await engine.fill(
      key,
      () =>
        Promise.resolve(
          '<h1>{{title}}</h1>{{#each items}}<i>{{this}}</i>{{/each}}',
        ),
      { title: '<b>x</b>', items: [1, 2] },
    );
    expect(html).toBe('<h1>&lt;b&gt;x&lt;/b&gt;</h1><i>1</i><i>2</i>');
  });

  it('compiles once per template version', async () => {
    const engine = new TemplateEngine();
    const source = vi.fn(() => Promise.resolve('{{a}}'));
    await engine.fill(key, source, { a: 1 });
    expect(await engine.fill(key, source, { a: 2 })).toBe('2');
    expect(source).toHaveBeenCalledTimes(1);

    await engine.fill({ ...key, updatedAt: new Date(2000) }, source, {});
    expect(source).toHaveBeenCalledTimes(2);
  });

  it('answers 422 for a syntax error', async () => {
    const engine = new TemplateEngine();
    await expect(
      engine.fill(key, () => Promise.resolve('{{#if}}'), {}),
    ).rejects.toThrow(UnprocessableEntityException);
  });
});
