import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { OmekaToWikidataPage } from '../../helpers/page-objects.js';
import { IDENTIFIER_PROPERTY_MAPPINGS } from '../../../src/js/utils/identifier-detection.js';
import { extractPropertyValueDetails } from '../../../src/js/reconciliation/core/reconciliation-data.js';

const examples = [
  ['ark', 'P8091', 'ark:/12148/btv1b530291367', 'Q90480793'],
  ['viaf', 'P214', '120062731', 'Q447070'],
  ['idref', 'P269', '028017099', 'Q1703019'],
  ['geonames', 'P1566', '935877', 'Q1049644'],
  ['loc', 'P244', 'n79022935', 'Q5582'],
  ['orcid', 'P496', '0000-0002-1003-5675', 'Q8134165'],
  ['doi', 'P356', '10.1371/journal.pone.0029797', 'Q15567682', '10.1371/JOURNAL.PONE.0029797'],
  ['isbn', 'P212', '9782267027006', 'Q22137041', '978-2-26-702700-6'],
  ['isbn-10', 'P957', '052122151X', 'Q14422206', '0-521-22151-X'],
  ['issn', 'P236', '0261-3077', 'Q11148'],
  ['isni', 'P213', '0000000122974701', 'Q39'],
  ['handle', 'P1184', '20.500.11794/34239', 'Q63615887'],
  ['oclc', 'P243', '57722711', 'Q4413440'],
  ['wikidata', null, 'Q42', 'Q42'],
  ['iso639-1', 'P218', 'ja', 'Q5287']
];

const key = 'dcterms:relation';
const itemProperty = { id: 'P921', label: 'main subject', datatype: 'wikibase-item' };
const mapping = { key, mappingId: key + '::P921', property: itemProperty };
const fixtureUrl = new URL('../../../src/assets/test-data/identifier-registry-omeka.json', import.meta.url);
const fixture = JSON.parse(await readFile(fixtureUrl, 'utf8'));
const binding = id => ({ item: { value: 'http://www.wikidata.org/entity/' + id }, itemLabel: { value: 'Item ' + id } });

async function loadMapping(app, entries) {
  await app.goto();
  await app.page.waitForFunction(() => window.debugState);
  await app.openManualJsonInput();
  await app.enterManualJson(JSON.stringify(entries));
  await app.processManualJson();
  await app.proceedToMapping();
  await app.mapping.loadMappingFileInput.setInputFiles({
    name: 'identifier-mapping.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: '1.0', mappings: { mapped: [mapping] } }))
  });
  await expect(app.mapping.mappedKeys).toContainText('main subject');
}

test('routes every registry identifier through Mapping and Reconciliation @reconciliation', async ({ page }) => {
  test.setTimeout(60000);
  expect(examples.map(([type]) => type).sort()).toEqual(Object.keys(IDENTIFIER_PROPERTY_MAPPINGS).sort());
  const app = new OmekaToWikidataPage(page);
  const values = fixture[0][key];
  const lookups = {};

  await page.route('https://www.wikidata.org/w/api.php?**', async route => {
    const ids = new URL(route.request().url()).searchParams.get('ids');
    const entities = Object.fromEntries((ids || '').split('|').filter(Boolean).map(id => [id, {
      datatype: id === itemProperty.id ? itemProperty.datatype : undefined,
      labels: { en: { value: id === itemProperty.id ? itemProperty.label : 'Item ' + id } }, claims: {}
    }]));
    await route.fulfill({ json: { entities, search: [] } });
  });
  await page.route(/^https:\/\/query(?:-scholarly)?\.wikidata\.org\/sparql\?/, async route => {
    const url = new URL(route.request().url());
    const query = url.searchParams.get('query');
    const pid = query.match(/wdt:(P\d+)/)?.[1];
    const example = examples.find(([, property]) => property === pid);
    if (!example) return route.fulfill({ json: { results: { bindings: [] } } });
    const [, , value, id, storedValue = value] = example;
    const scholarly = url.hostname === 'query-scholarly.wikidata.org';
    const lookupKey = scholarly ? pid + '-scholarly' : pid;
    lookups[lookupKey] = (lookups[lookupKey] || 0) + 1;
    const matches = scholarly === (pid === 'P356') && query.includes(JSON.stringify(storedValue)) ? [binding(id)] : [];
    await route.fulfill({ json: { results: { bindings: matches } } });
  });

  for (const [index, [type, pid, identifier, id]] of examples.entries()) {
    const input = { [key]: [values[index]] };
    const [item] = extractPropertyValueDetails(input, mapping);
    if (pid) {
      expect(item.itemLookup).toMatchObject({ method: 'identifier', type, propertyId: pid, identifierValue: identifier });
      const [external] = extractPropertyValueDetails(input, { key, property: { id: pid, datatype: 'external-id' } });
      expect(external).toMatchObject({ value: identifier, reviewMessage: null, itemLookup: null });
    } else {
      expect(item.itemLookup).toEqual({ method: 'direct', id });
    }
  }

  await loadMapping(app, fixture);
  await app.mapping.mappedKeys.locator('li').filter({ hasText: key }).click();
  await expect(app.modalContent.getByRole('link', { name: 'Item Q90480793 (Q90480793)' })).toBeVisible();
  for (const [index, [, pid, , id]] of examples.entries()) {
    const sample = app.modalContent.locator('.sample-value-detail').filter({ hasText: values[index]['o:label'] });
    await sample.scrollIntoViewIfNeeded();
    await expect(sample.getByRole('link', { name: 'Item ' + id + ' (' + id + ')', exact: true })).toBeVisible();
    await expect(sample.locator('.sample-mapping-method')).toContainText(pid ? '(' + pid + ')' : 'Direct Wikidata link');
  }
  await app.modalCloseBtn.click();
  await app.enableTestMode();
  await app.navigateToStep(3);

  const table = app.reconciliation.reconciliationTable;
  await table.getByText('ARK sample', { exact: true }).click();
  for (const [index, [, pid, , id]] of examples.entries()) {
    const cell = table.locator('.property-value').filter({ has: page.getByText(pid ? values[index]['o:label'] : id, { exact: true }) });
    await expect(cell).toHaveAttribute('data-status', 'pending');
    const candidate = app.modalContent.locator('[data-match-id="' + id + '"]');
    await expect(candidate).toHaveText(/Item Q/);
    await candidate.locator('.match-label').click();
    await expect(cell).toHaveAttribute('data-status', 'reconciled');
  }
  await expect(app.modalContainer).toBeHidden();
  const expectedRequests = examples.flatMap(([type, pid]) =>
    pid ? [[pid, 1], ...(IDENTIFIER_PROPERTY_MAPPINGS[type].scholarly ? [[pid + '-scholarly', 1]] : [])] : []
  );
  expect(lookups).toEqual(Object.fromEntries(expectedRequests));
});

test('keeps ambiguous matches for review and searches by label when an identifier lookup fails @reconciliation', async ({ page }) => {
  const app = new OmekaToWikidataPage(page);
  const entries = structuredClone(fixture);
  entries[0][key] = [
    { type: 'uri', '@id': 'https://www.worldcat.org/oclc/57722711', 'o:label': 'Two exact candidates' },
    { type: 'uri', '@id': 'https://viaf.org/viaf/12345', 'o:label': 'Searchable fallback' }
  ];
  let failedLookups = 0;
  await page.route('https://query-scholarly.wikidata.org/sparql?**', route => route.fulfill({ json: { results: { bindings: [] } } }));
  await page.route('https://query.wikidata.org/sparql?**', async route => {
    const query = new URL(route.request().url()).searchParams.get('query');
    if (query.includes('wdt:P243')) {
      await route.fulfill({ json: { results: { bindings: [binding('Q4413440'), binding('Q42')] } } });
    } else {
      failedLookups++;
      await route.fulfill({ status: 503 });
    }
  });
  await page.route('https://www.wikidata.org/w/api.php?**', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('search') === 'Searchable fallback') {
      return route.fulfill({ json: { search: [{ id: 'Q1', label: 'Label result' }] } });
    }
    return route.fulfill({ json: { entities: {}, search: [] } });
  });
  await page.route('https://wikidata.reconci.link/**', route => route.fulfill({ json: { q1: { result: [] } } }));

  await loadMapping(app, entries);
  await app.mapping.mappedKeys.locator('li').filter({ hasText: key }).click();
  await expect(app.modalContent.getByText('2 exact matches via OCLC control number (P243)')).toBeVisible();
  await expect(app.modalContent.getByText('Lookup unavailable via VIAF ID (P214) · Search by label')).toBeVisible();
  await app.modalCloseBtn.click();
  await app.enableTestMode();
  await app.navigateToStep(3);

  const table = app.reconciliation.reconciliationTable;
  const row = table.getByRole('row').filter({ has: page.getByRole('link', { name: 'P921', exact: true }) });
  await row.getByRole('button', { name: 'Reconcile field' }).click();
  const ambiguous = row.locator('.property-value').filter({ hasText: 'Two exact candidates' });
  await expect(ambiguous).toContainText('Wikidata candidate to review');
  await expect(ambiguous).not.toHaveAttribute('data-status', 'reconciled');
  await ambiguous.locator('.value-text').click();
  await expect(app.modalContent.locator('[data-match-id="Q4413440"]')).toBeVisible();
  await app.modalContent.locator('[data-match-id="Q42"] .match-label').click();
  await expect(ambiguous).toHaveAttribute('data-status', 'reconciled');

  await expect(app.modalContent.getByText(/Lookup unavailable for VIAF ID/)).toBeVisible();
  await expect(app.modalContent.locator('[data-match-id="Q1"]')).toContainText('Label result');
  expect(failedLookups).toBeGreaterThan(1);
});

test('previews all records, groups multiple values, and loads identifier candidates on scroll @reconciliation', async ({ page }) => {
  const app = new OmekaToWikidataPage(page);
  const largerFixture = new URL('../../../src/assets/test-data/mapping-reconciliation-30-records.json', import.meta.url);
  const entries = JSON.parse(await readFile(largerFixture, 'utf8'));
  let finalIdentifierRequests = 0;
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('https://www.wikidata.org/w/api.php?**', route => route.fulfill({
    json: { entities: { P921: { datatype: itemProperty.datatype, labels: { en: { value: itemProperty.label } }, claims: {} } }, search: [] }
  }));
  await page.route(/^https:\/\/query(?:-scholarly)?\.wikidata\.org\/sparql\?/, route => {
    const query = new URL(route.request().url()).searchParams.get('query');
    const isFinalIdentifier = query.includes('"027333779"');
    if (isFinalIdentifier) finalIdentifierRequests++;
    return route.fulfill({ json: { results: { bindings: isFinalIdentifier ? [binding('Q7724')] : [] } } });
  });

  await loadMapping(app, entries);
  await app.mapping.mappedKeys.locator('li').filter({ hasText: key }).click();
  const preview = app.modalContent;
  const records = preview.locator('.sample-item');
  await expect(records).toHaveCount(30);
  await expect(records.nth(20).locator('.sample-value-detail')).toHaveCount(2);
  await expect(preview.locator('.sample-value-detail')).toHaveCount(33);
  await expect(records.nth(27).getByText('10.1371/journal.pone.0029797', { exact: true })).toBeVisible();
  await preview.getByText('Supported identifiers', { exact: true }).click();
  await expect(preview.locator('.mapping-supported-identifiers').getByText('IdRef ID (P269)', { exact: true })).toBeVisible();
  await expect(preview.getByText(/More sources can be added on request/)).toBeVisible();
  await preview.getByText('Supported identifiers', { exact: true }).click();
  expect(finalIdentifierRequests).toBe(0);
  await records.last().scrollIntoViewIfNeeded();
  await expect(records.last().getByRole('link', { name: 'Item Q7724 (Q7724)' })).toBeVisible();
  expect(finalIdentifierRequests).toBe(1);
  expect(pageErrors).toEqual([]);
});

test('uses cleaned names in both reconciliation paths and counts only confirmations in Mapping @reconciliation', async ({ page }) => {
  const app = new OmekaToWikidataPage(page);
  const entries = structuredClone(fixture);
  const strindberg = 'Strindberg, August (1849-1912)';
  const prozor = 'Prozor, Maurice (1848–1928). Destinataire de lettres';
  entries[0][key] = [
    { type: 'valuesuggest:idref:all', '@id': 'https://www.idref.fr/032274432/id', 'o:label': strindberg },
    { type: 'valuesuggest:idref:all', '@id': 'https://www.idref.fr/028017099/id', 'o:label': prozor }
  ];
  const nameSearches = [];
  const fieldSearches = [];
  await page.route('https://query.wikidata.org/sparql?**', route => route.fulfill({ json: { results: { bindings: [] } } }));
  await page.route('https://www.wikidata.org/w/api.php?**', route => {
    const search = new URL(route.request().url()).searchParams.get('search');
    if (search) nameSearches.push(search);
    const results = search === 'August Strindberg' ? [{ id: 'Q7724', label: search }]
      : search === strindberg ? [{ id: 'Q18588601', label: 'Portrait of August Strindberg' }] : [];
    return route.fulfill({ json: { entities: {}, search: results } });
  });
  await page.route('https://wikidata.reconci.link/**', route => {
    const body = new URLSearchParams(route.request().postData());
    const queries = JSON.parse(body.get('queries'));
    fieldSearches.push(queries);
    return route.fulfill({ json: Object.fromEntries(Object.entries(queries).map(([id, { query }]) => [
      id, { result: query === 'Maurice Prozor' ? [{ id: 'Q1703019', name: query, score: 100 }]
        : query === prozor ? [{ id: 'Q999', name: 'Another result', score: 100 }] : [] }
    ])) });
  });

  await loadMapping(app, entries);
  const mappedField = app.mapping.mappedKeys.locator('li').filter({ hasText: key });
  await mappedField.click();
  await expect(app.modalContent.getByText('0 of 2 confirmed', { exact: true })).toBeVisible();
  await expect(app.modalContent.getByText(/Search by label · August Strindberg/)).toBeVisible();
  await app.modalCloseBtn.click();
  await app.enableTestMode();
  await app.navigateToStep(3);

  const table = app.reconciliation.reconciliationTable;
  await table.getByText(strindberg, { exact: true }).click();
  await expect(app.modalContent.locator('[data-match-id="Q7724"]')).toContainText('August Strindberg');
  await expect(app.modalContent.locator('[data-match-id="Q7724"] .item-match-evidence')).toHaveText('Found by searching “August Strindberg”');
  await expect(app.modalContent.locator('#existing-matches .wikidata-match-item').first()).toHaveAttribute('data-match-id', 'Q7724');
  expect(nameSearches).toEqual(expect.arrayContaining([strindberg, 'August Strindberg']));
  await app.modalContent.locator('[data-match-id="Q7724"] .match-label').click();
  await expect(app.modalContent.locator('#wikidata-search')).toHaveValue(prozor);
  await expect.poll(() => app.modalContent.evaluate(element => element.scrollTop)).toBe(0);
  await app.modalCloseBtn.click();

  await table.getByRole('button', { name: 'Reconcile field' }).click();
  const remaining = table.locator('.property-value').filter({ hasText: prozor });
  await expect(remaining).toContainText('Wikidata candidate to review');
  await expect(remaining.locator('.value-status')).toHaveAttribute('title', 'Name search candidate: Maurice Prozor');
  await expect(remaining).toHaveAttribute('data-status', 'pending');
  expect(fieldSearches).toEqual(expect.arrayContaining([expect.objectContaining({
    q1: expect.objectContaining({ query: prozor }),
    q2: expect.objectContaining({ query: 'Maurice Prozor' })
  })]));

  await app.navigateToStep(2);
  await mappedField.click();
  await expect(app.modalContent.getByText('1 of 2 confirmed', { exact: true })).toBeVisible();
});
