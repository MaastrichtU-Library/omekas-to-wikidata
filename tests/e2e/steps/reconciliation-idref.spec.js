import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { OmekaToWikidataPage } from '../../helpers/page-objects.js';

test('IdRef URLs resolve to Wikidata items and normalize to bare P269 values @reconciliation', async ({ page }) => {
  const app = new OmekaToWikidataPage(page);
  const exactMatches = {
    '028017099': { id: 'Q1703019', label: 'Moritz Prozor' },
    '165197641': { id: 'Q61108982', label: 'Greta Prozor' },
    '027333779': { id: 'Q7724', label: 'August Strindberg' }
  };
  const lookupIds = [];

  await page.route('https://query.wikidata.org/sparql?**', async route => {
    const query = new URL(route.request().url()).searchParams.get('query');
    const id = query.includes('wdt:P269') ? query.match(/VALUES \?identifier \{ "(\d{8}[\dX])"/)?.[1] : undefined;
    lookupIds.push(id);
    const match = exactMatches[id];
    const bindings = match ? [{ item: { value: `http://www.wikidata.org/entity/${match.id}` }, itemLabel: { value: match.label } }] : [];
    await route.fulfill({ json: { results: { bindings } } });
  });
  await page.route('https://wikidata.reconci.link/**', route => route.fulfill({ json: { q1: { result: [] } } }));
  await page.route('https://www.wikidata.org/w/api.php?**', async route => {
    const params = new URL(route.request().url()).searchParams;
    const match = Object.values(exactMatches).find(item => item.id === params.get('search'));
    await route.fulfill({ json: { search: match ? [match] : [], entities: {} } });
  });

  const dataset = await readFile(new URL('../../../src/assets/test-data/idref-omeka.json', import.meta.url), 'utf8');
  await app.goto();
  await app.verifyPageTitle();
  await app.openManualJsonInput();
  await app.enterManualJson(dataset);
  await app.processManualJson();
  await app.proceedToMapping();
  await expect(app.mapping.nonLinkedKeys).toContainText('dcterms:contributor');

  const mapping = {
    version: '1.0',
    mappings: {
      mapped: [
        {
          key: 'dcterms:creator',
          mappingId: 'dcterms:creator::P50',
          extractionMode: 'auto',
          property: { id: 'P50', label: 'author', datatype: 'wikibase-item' }
        },
        {
          key: 'dcterms:contributor',
          mappingId: 'dcterms:contributor::P1817',
          extractionMode: 'auto',
          property: { id: 'P1817', label: 'addressee', datatype: 'wikibase-item' }
        },
        {
          key: 'dcterms:contributor',
          mappingId: 'dcterms:contributor::P269',
          extractionMode: 'auto',
          property: { id: 'P269', label: 'IdRef ID', datatype: 'external-id' }
        }
      ]
    }
  };
  await app.mapping.loadMappingFileInput.setInputFiles({
    name: 'idref-mapping.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(mapping))
  });
  await expect(app.mapping.mappedKeys).toContainText('IdRef ID');
  await app.enableTestMode();
  await app.navigateToStep(3);

  const table = app.reconciliation.reconciliationTable;
  const values = table.locator('.property-cell .value-text');
  await expect(values.getByText('Strindberg, August (1849-1912)', { exact: true })).toHaveCount(2);
  const authorCell = table.locator('.property-value').filter({ has: page.getByRole('link', { name: 'https://idref.fr/027333779', exact: true }) });
  const authorValue = authorCell.locator('.value-text');
  await expect(authorValue).toHaveText('Strindberg, August (1849-1912)');
  await expect(values.getByText('Prozor, Greta (1886-1978). Propriétaire précédent', { exact: true })).toBeVisible();
  await expect(values.getByText('165197641', { exact: true })).toBeVisible();

  const authorSourceUrl = 'https://idref.fr/027333779';
  const authorSourceLink = app.reconciliation.reconciliationTable.getByRole('link', { name: authorSourceUrl, exact: true });
  await expect(authorSourceLink).toHaveAttribute('href', authorSourceUrl);
  await page.context().route(authorSourceUrl, route => route.fulfill({ body: 'IdRef authority record' }));
  const [sourcePage] = await Promise.all([page.waitForEvent('popup'), authorSourceLink.click()]);
  await expect(sourcePage).toHaveURL(authorSourceUrl);
  await expect(app.modalContainer).toBeHidden();
  await sourcePage.close();

  await authorValue.click();
  await expect(app.modalTitle).toHaveText('IdRef test — August Strindberg control');
  await expect(app.modalContent.locator('.reconciliation-modal-context__eyebrow')).toHaveText('Item 2 / value 1');
  await expect(app.modalContent.locator('.reconciliation-modal-context__value')).toContainText('Strindberg, August (1849-1912)');
  await expect(app.modalContent.getByRole('link', { name: authorSourceUrl, exact: true })).toHaveAttribute('href', authorSourceUrl);
  await expect(app.modalContent.locator('.item-match-route')).toHaveText('Matched via IdRef ID (P269) · 027333779');
  await expect(app.modalContent.locator('[data-match-id="Q7724"]')).toContainText('August Strindberg');
  await expect(app.modalContent.getByLabel('Apply this choice', { exact: false })).toHaveCount(0);
  await app.modalCloseBtn.click();

  await values.getByText('028017099', { exact: true }).click();
  await expect(page.locator('#external-id-input')).toHaveValue('028017099');
  await page.locator('#confirm-btn').click();
  await expect(app.modalContainer).toBeHidden();

  await values.getByText('Prozor, Maurice (1848-1928). Destinataire de lettres', { exact: true }).click();
  const match = page.locator('[data-match-id="Q1703019"]');
  await expect(match).toContainText('Moritz Prozor');
  await match.click();

  const savedMatches = await page.evaluate(() => {
    const { properties } = window.debugState.getState().reconciliationData['item-0'];
    return {
      idref: properties['dcterms:contributor::P269'].reconciled[0].selectedMatch,
      item: properties['dcterms:contributor::P1817'].reconciled[0].selectedMatch
    };
  });
  expect(savedMatches.idref).toMatchObject({ type: 'custom', datatype: 'external-id', value: '028017099' });
  expect(savedMatches.item).toMatchObject({ type: 'wikidata', id: 'Q1703019' });
  const prozorSourceUrl = 'http://www.idref.fr/028017099/id';
  const addresseeRow = app.reconciliation.reconciliationTable.getByRole('row').filter({ has: page.getByRole('link', { name: 'P1817', exact: true }) });
  await expect(addresseeRow.getByRole('link', { name: prozorSourceUrl, exact: true })).toHaveAttribute('href', prozorSourceUrl);
  expect([...new Set(lookupIds)].sort()).toEqual(['027333779', '028017099']);
});
