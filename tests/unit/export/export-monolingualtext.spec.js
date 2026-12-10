import { setupExportStep } from '../../../src/js/steps/export.js';
import { eventSystem } from '../../../src/js/events.js';

describe('steps/export monolingual text output', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div class="export-container">
        <section id="export-summary" hidden></section>
        <div class="quick-statements-output">
          <textarea id="quick-statements"></textarea>
          <button id="copy-quick-statements"></button>
          <button id="download-quick-statements"></button>
          <button id="open-quick-statements"></button>
        </div>
      </div>
    `;
  });

  test('exports monolingual text and counts new, linked, and skipped records in the summary', () => {
    const state = {
      getState: () => ({
        currentStep: 1,
        reconciliationData: {
          'item-0': {
            originalData: {
              '@id': 'https://example.org/api/items/1'
            },
            properties: {
              'dcterms:title::P1476': {
                reconciled: [
                  {
                    selectedMatch: {
                      type: 'custom',
                      value: 'Example Title',
                      datatype: 'monolingualtext',
                      language: 'en'
                    }
                  }
                ]
              }
            }
          },
          'item-1': {
            properties: {
              'dcterms:title::P1476': {
                reconciled: [{ selectedMatch: { type: 'string', value: 'Linked title' } }]
              }
            }
          },
          'item-2': {
            properties: {
              'dcterms:title::P1476': {
                reconciled: [{ status: 'skipped' }]
              }
            }
          }
        },
        mappings: {
          mappedKeys: [
            {
              key: 'dcterms:title',
              property: {
                id: 'P1476',
                label: 'title',
                datatype: 'monolingualtext'
              }
            }
          ],
          manualProperties: []
        },
        references: {
          propertyReferences: {},
          itemReferences: {},
          customReferences: []
        },
        linkedItems: { 'item-1': 'Q42' }
      })
    };

    setupExportStep(state);
    eventSystem.publish(eventSystem.Events.STEP_CHANGED, { newStep: 5 });

    expect(document.getElementById('quick-statements').value).toContain('CREATE');
    expect(document.getElementById('quick-statements').value).toContain('LAST\tP1476\ten:"Example Title"');
    expect(document.getElementById('quick-statements').value).toContain('Q42\tP1476\t"Linked title"');
    const metrics = Object.fromEntries([...document.querySelectorAll('#export-summary dl div')].map(row => [
      row.querySelector('dt').textContent, row.querySelector('dd').textContent
    ]));
    expect(metrics).toMatchObject({
      'New items': '1',
      'Existing items to update': '1',
      'Changes in the batch': '2',
      'Values skipped': '1',
      'Records with no output': '1'
    });
  });
});
