import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { OmekaToWikidataPage } from '../../helpers/page-objects.js';

test.describe('Mapping source selection guidance @mapping', () => {
  test('keeps entry filters separate from the advanced value choice', async ({ page }) => {
    const app = new OmekaToWikidataPage(page);

    await page.addInitScript(() => {
      localStorage.clear();
    });

    await app.goto();
    await app.verifyPageTitle();
    await app.enableTestMode();

    await page.evaluate(() => {
      window.debugState.updateState('selectedTemplates', ['7']);
      window.debugState.updateState('resourceTemplates', [
        {
          'o:id': 7,
          'o:resource_template_property': [
            {
              'o:property': { 'o:id': 8, 'o:term': 'schema:author' },
              'o:data_type': ['literal', 'uri', 'valuesuggest:oclc:viaf']
            }
          ]
        }
      ]);
      window.debugState.updateState('fetchedData', [
        {
          '@context': { schema: 'https://schema.org/' },
          'o:resource_template': { 'o:id': 7 },
          'schema:author': [
            {
              property_id: 8,
              type: 'literal',
              '@value': 'Anne Author'
            },
            {
              property_id: 8,
              type: 'valuesuggest:oclc:viaf',
              '@id': 'https://viaf.org/viaf/12345',
              'o:label': 'Author, Anne'
            }
          ]
        }
      ]);
      window.debugState.updateState('mappings.mappedKeys', [
        {
          key: 'schema:author',
          mappingId: 'schema:author::P50',
          property: {
            id: 'P50',
            label: 'author',
            datatype: 'wikibase-item'
          }
        }
      ]);
    });

    await app.navigateToStep(2);
    await page.locator('#mapped-keys li').filter({ hasText: 'schema:author' }).first().click();

    await expect(page.locator('.field-profile-summary')).not.toContainText('Recommended extraction');
    await expect(page.locator('.field-profile-summary')).toContainText('template allows literal');
    await expect(page.locator('.extraction-mode-select')).toBeHidden();
    await expect(page.locator('#at-field-select-schema_author')).toHaveCount(0);
    await expect(page.getByText('Which entries to include', { exact: true })).toBeVisible();
    await expect(page.locator('.value-family-group__heading').filter({ hasText: 'Literal entries' })).toContainText('1 values across 1 items');
    await expect(page.locator('.value-family-group__heading').filter({ hasText: 'ValueSuggest / authority-linked entries' })).toContainText('1 values across 1 items');
    await page.getByText('Advanced value options', { exact: true }).click();
    await expect(page.getByLabel('Source value to use')).toHaveValue('auto');
  });

  test('previews source and target values from the downloadable Omeka fixture', async ({ page }) => {
    test.setTimeout(45000);
    const app = new OmekaToWikidataPage(page);
    const properties = {
      P1817: { label: 'addressee', datatype: 'wikibase-item' },
      P269: { label: 'IdRef ID', datatype: 'external-id' },
      P973: { label: 'described at URL', datatype: 'url' },
      P1476: { label: 'title', datatype: 'monolingualtext' },
      P356: { label: 'DOI', datatype: 'external-id' }
    };
    const labels = { Q1703019: 'Moritz Prozor', Q7724: 'August Strindberg', Q42: 'Douglas Adams', Q61108982: 'Greta Prozor' };
    const authorityMatches = { '028017099': 'Q1703019', '027333779': 'Q7724', '165197641': 'Q61108982', '55339292': 'Q1703019' };

    await page.route('https://query.wikidata.org/sparql?**', route => {
      const query = new URL(route.request().url()).searchParams.get('query');
      const match = authorityMatches[query.match(/"(\d+)"/)?.[1]];
      const bindings = match ? [{ item: { value: `http://www.wikidata.org/entity/${match}` } }] : [];
      return route.fulfill({ json: { results: { bindings } } });
    });
    await page.route('https://www.wikidata.org/w/api.php?**', route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('action') === 'wbsearchentities') {
        const id = params.get('search');
        const property = properties[id];
        return route.fulfill({ json: { search: property ? [{ id, label: property.label }] : [] } });
      }

      const entities = Object.fromEntries((params.get('ids') || '').split('|').filter(Boolean).map(id => {
        const property = properties[id];
        return [id, { datatype: property?.datatype, labels: { en: { value: property?.label || labels[id] || id } }, claims: {} }];
      }));
      return route.fulfill({ json: { entities } });
    });

    const fixtureUrl = new URL('../../../src/assets/test-data/mapping-value-variations.json', import.meta.url);
    await app.goto();
    await app.openManualJsonInput();
    await app.enterManualJson(await readFile(fixtureUrl, 'utf8'));
    await app.processManualJson();
    await app.proceedToMapping();

    const modal = app.modalContent;
    const sampleValues = modal.locator('.sample-value-detail');
    const sample = text => sampleValues.filter({ hasText: text }).first();
    const output = text => sample(text).locator('.sample-value-text');
    const chooseProperty = async id => {
      await modal.locator('#property-search-input').fill(id);
      await modal.locator('.property-suggestion-item').filter({ hasText: id }).locator('.property-label').first().click();
      await expect(modal.locator('.constraint-datatype').first()).toBeAttached();
    };

    await app.mapping.nonLinkedKeys.locator('li').filter({ hasText: 'dcterms:contributor' }).first().click();
    const prozorUrl = 'http://www.idref.fr/028017099/id';
    await expect(sample('Prozor, Maurice').getByRole('link', { name: prozorUrl })).toHaveAttribute('href', prozorUrl);
    await expect(modal.getByText('Choose a Wikidata property to see which value will be used.')).toBeVisible();

    await chooseProperty('P1817');
    await expect(output('Prozor, Maurice')).toHaveText('Moritz Prozor (Q1703019)');
    await expect(sample('Prozor, Maurice')).toContainText('Matched via IdRef (P269)');
    await expect(output('Douglas Adams')).toHaveText('Douglas Adams (Q42)');
    await expect(sample('Douglas Adams')).toContainText('Direct Wikidata link');
    await expect(output('Anne Author')).toHaveText('Anne Author');
    await expect(sample('Anne Author')).toContainText('Search by label');
    await expect(output('Maurice Prozor via VIAF')).toHaveText('Maurice Prozor via VIAF');
    await expect(sample('/032274432/id')).toContainText('Search by label');
    await expect(sample('example.net/record/17')).toContainText('Search by URL');

    await chooseProperty('P269');
    await expect(output('Prozor, Maurice')).toHaveText('028017099');
    await expect(sample('Anne Author')).toContainText('No matching identifier was extracted');

    await chooseProperty('P973');
    await expect(output('Prozor, Maurice')).toHaveText(prozorUrl);
    await expect(output('Anne Author')).toHaveText('https://example.org/people/anne-author');
    await expect(sample('Claire Martin')).toContainText('No usable URL');

    await chooseProperty('P1476');
    await expect(output('Anne Author')).toHaveText('Anne Author');
    await expect(output('Claire Martin')).toHaveText('Claire Martin');

    await chooseProperty('P1817');
    await modal.getByText('Advanced value options', { exact: true }).click();
    const mode = modal.getByLabel('Source value to use');
    await mode.selectOption('source_url');
    await expect(output('Prozor, Maurice')).toHaveText(prozorUrl);
    await expect(sampleValues.filter({ hasText: 'Claire Martin' })).toHaveCount(0);
    await mode.selectOption('label_only');
    await expect(output('Prozor, Maurice')).toHaveText('Prozor, Maurice (1848–1928)');
    await expect(sampleValues.filter({ hasText: 'example.net/record/17' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();

    await app.mapping.mappedKeys.locator('li').filter({ hasText: 'dcterms:contributor' }).first().click();
    await expect(mode).toHaveValue('label_only');
    await app.modalCloseBtn.click();
    await app.enableTestMode();
    await app.navigateToStep(3);
    await expect(app.reconciliation.reconciliationTable.locator('.value-text').getByText('Prozor, Maurice (1848–1928)', { exact: true })).toBeVisible();

    await app.navigateToStep(2);
    await page.locator('#non-linked-keys li, #mapped-keys li').filter({ hasText: 'dcterms:identifier' }).first().click();
    await expect(app.modalTitle).toContainText('DOI (P356)');
    await expect(output('https://doi.org/10.1000/182')).toHaveText('10.1000/182');
    await expect(modal.locator('.sample-value-text').filter({ hasText: /^10\.1000\/182$/ })).toHaveCount(2);
    await expect(sample('WorldCat catalogue record')).toContainText('Source contains OCLC control number (P243)');
    await expect(output('WorldCat catalogue record')).toHaveText('https://maastrichtuniversity.on.worldcat.org/oclc/1453617041');
    await modal.getByText('Advanced value options', { exact: true }).click();
    await mode.selectOption('detected_identifier');
    await expect(sampleValues).toHaveCount(1);
    await expect(output('https://doi.org/10.1000/182')).toHaveText('10.1000/182');
  });
});
