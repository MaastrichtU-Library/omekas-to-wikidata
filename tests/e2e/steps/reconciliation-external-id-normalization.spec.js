import { test, expect } from '@playwright/test';
import { OmekaToWikidataPage } from '../../helpers/page-objects.js';

test.describe('Reconciliation external-id normalization @reconciliation', () => {
  test('recognized identifier URLs are reduced to bare IDs during reconciliation', async ({ page }) => {
    const app = new OmekaToWikidataPage(page);

    await page.addInitScript(() => {
      localStorage.clear();
    });

    await app.goto();
    await app.verifyPageTitle();

    const dataset = `{
      "@type": ["o:Item"],
      "@id": "https://example.org/api/items/1",
      "schema:sameAs": [
        {
          "type": "uri",
          "@id": "https://maastrichtuniversity.on.worldcat.org/oclc/1453617041"
        }
      ]
    }`;

    await app.openManualJsonInput();
    await app.enterManualJson(dataset);
    await app.processManualJson();
    await app.enableTestMode();

    await page.evaluate(() => {
      window.debugState.updateState('mappings.mappedKeys', [
        {
          key: 'schema:sameAs',
          mappingId: 'schema:sameAs::@id::obj0::P243',
          selectedAtField: '@id',
          selectedObjectIndex: 0,
          property: {
            id: 'P243',
            label: 'OCLC control number'
          }
        }
      ]);
    });

    await app.navigateToStep(3);

    const firstValue = page.locator('.property-cell .value-text').first();
    await expect(firstValue).toHaveText('1453617041');
    const sourceUrl = 'https://maastrichtuniversity.on.worldcat.org/oclc/1453617041';
    await expect(app.reconciliation.reconciliationTable.getByRole('link', { name: sourceUrl, exact: true })).toHaveAttribute('href', sourceUrl);

    await firstValue.click();
    await expect(page.locator('#external-id-input')).toHaveValue('1453617041');
    await expect(app.modalContent.getByRole('link', { name: sourceUrl, exact: true })).toHaveAttribute('href', sourceUrl);
    await page.locator('#confirm-btn').click();
    await expect(page.locator('#modal-container')).toBeHidden();

    const selectedMatch = await page.evaluate(() => {
      const state = window.debugState.getState();
      return state.reconciliationData['item-0'].properties['schema:sameAs::@id::obj0::P243'].reconciled[0].selectedMatch;
    });

    expect(selectedMatch).toMatchObject({
      type: 'custom',
      datatype: 'external-id',
      value: '1453617041'
    });
  });

  test('one parser rule supplies the bare ID, original URL, and external-ID editor', async ({ page }) => {
    const app = new OmekaToWikidataPage(page);
    const sourceUrl = 'https://archive.example/record/00ab9';
    await app.goto();
    const detectedId = await page.evaluate(async uri => {
      const { IDENTIFIER_PROPERTY_MAPPINGS, detectValueIdentifier } = await import('/src/js/utils/identifier-detection.js');
      IDENTIFIER_PROPERTY_MAPPINGS.testArchive = {
        propertyId: 'P99999999',
        label: 'Test archive ID',
        description: 'identifier in the test archive',
        pattern: /^https:\/\/archive\.example\/record\/([a-z0-9]+)$/i,
        normalize: value => value.toUpperCase()
      };
      return detectValueIdentifier({ '@id': uri })?.identifierValue;
    }, sourceUrl);
    expect(detectedId).toBe('00AB9');

    await app.openManualJsonInput();
    await app.enterManualJson(JSON.stringify([{
      '@type': ['o:Item'],
      'dcterms:identifier': [{ type: 'uri', '@id': sourceUrl, 'o:label': 'Test archive record' }]
    }]));
    await app.processManualJson();
    await app.enableTestMode();
    await page.evaluate(() => {
      window.debugState.updateState('mappings.mappedKeys', [{
        key: 'dcterms:identifier',
        mappingId: 'dcterms:identifier::P99999999',
        property: { id: 'P99999999', label: 'Test archive ID' }
      }]);
    });

    await app.navigateToStep(3);
    const value = app.reconciliation.reconciliationTable.locator('.property-cell .value-text');
    await expect(value).toHaveText('00AB9');
    await expect(app.reconciliation.reconciliationTable.getByRole('link', { name: sourceUrl })).toHaveAttribute('href', sourceUrl);

    await value.click();
    await expect(page.locator('#external-id-input')).toHaveValue('00AB9');
    await expect(app.modalContent.getByRole('link', { name: sourceUrl })).toHaveAttribute('href', sourceUrl);
  });
});
