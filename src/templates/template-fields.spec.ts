import { sampleData, templateFields } from './template-fields.js';

describe('templateFields', () => {
  it('lists plain, raw and nested values', () => {
    expect(
      templateFields('<h1>{{title}}</h1>{{{body}}}<p>{{author.name}}</p>'),
    ).toEqual([
      { name: 'title', type: 'text' },
      { name: 'body', type: 'html' },
      {
        name: 'author',
        type: 'object',
        fields: [{ name: 'name', type: 'text' }],
      },
    ]);
  });

  it('reads #each items, #with objects and #if flags', () => {
    const fields = templateFields(`
      {{#if paid}}PAID{{/if}}
      {{#each items}}{{name}} x{{qty}} {{@index}} {{../currency}}{{/each}}
      {{#each tags}}{{this}}{{/each}}
      {{#with customer}}{{name}}{{/with}}
      {{#unless customer}}none{{/unless}}
    `);
    expect(fields).toEqual([
      { name: 'paid', type: 'boolean' },
      {
        name: 'items',
        type: 'list',
        fields: [
          { name: 'name', type: 'text' },
          { name: 'qty', type: 'text' },
        ],
      },
      { name: 'currency', type: 'text' },
      { name: 'tags', type: 'list' },
      {
        name: 'customer',
        type: 'object',
        fields: [{ name: 'name', type: 'text' }],
      },
    ]);
  });

  it('reads helper arguments and @root, but not helper names', () => {
    expect(
      templateFields(
        '{{lookup labels lang}}{{#each rows}}{{@root.title}}{{/each}}',
      ),
    ).toEqual([
      { name: 'labels', type: 'text' },
      { name: 'lang', type: 'text' },
      { name: 'rows', type: 'list' },
      { name: 'title', type: 'text' },
    ]);
  });

  it('throws for a broken template', () => {
    expect(() => templateFields('{{#if}}')).toThrow();
  });
});

describe('sampleData', () => {
  it('builds example values in the same shape', () => {
    expect(
      sampleData(
        templateFields(
          '{{title}}{{#if paid}}{{/if}}{{#each items}}{{name}}{{/each}}{{#each tags}}{{this}}{{/each}}',
        ),
      ),
    ).toEqual({
      title: 'title',
      paid: true,
      items: [{ name: 'name' }],
      tags: ['tag'],
    });
  });
});
