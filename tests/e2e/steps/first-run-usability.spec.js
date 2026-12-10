import { test, expect } from '@playwright/test';
import { OmekaToWikidataPage } from '../../helpers/page-objects.js';

test('a first-time user can go from the built-in sample to a reviewed export @first-run', async ({ page }) => {
  test.setTimeout(75000);
  const app = new OmekaToWikidataPage(page);
  const entities = {
    P269: { label: 'IdRef ID', datatype: 'external-id' },
    P921: { label: 'main subject', datatype: 'wikibase-item' },
    Q1172284: { label: 'data set' },
    Q7724: { label: 'August Strindberg' },
    Q1703019: { label: 'Moritz Prozor' },
    Q42: { label: 'Douglas Adams' }
  };
  await page.route('https://www.wikidata.org/w/api.php?**', route => {
    const params = new URL(route.request().url()).searchParams;
    const search = params.get('search');
    const entries = (params.get('ids') || '').split('|').filter(Boolean).map(id => [id, {
      id,
      datatype: entities[id]?.datatype,
      labels: { en: { value: entities[id]?.label || id } },
      descriptions: {},
      claims: {}
    }]);
    return route.fulfill({ json: {
      entities: Object.fromEntries(entries),
      search: entities[search] ? [{ id: search, ...entities[search] }] : []
    } });
  });
  await page.route('https://query.wikidata.org/sparql?**', route => {
    const query = new URL(route.request().url()).searchParams.get('query');
    const ids = query.includes('027333779') ? ['Q7724'] : ['Q1703019', 'Q42'];
    return route.fulfill({ json: { results: { bindings: ids.map(id => ({
      item: { value: 'http://www.wikidata.org/entity/' + id },
      itemLabel: { value: entities[id].label }
    })) } } });
  });
  let liveOmekaRequests = 0;
  await page.route('**/first-run-omeka.json', async route => {
    const response = await route.fetch();
    const sample = await response.json();
    delete sample[1]['dcterms:title'][0]['@language'];
    await route.fulfill({ response, json: sample });
  });
  await page.route('https://digitalcollections.library.maastrichtuniversity.nl/**', route => {
    liveOmekaRequests++;
    return route.abort();
  });

  await app.goto();
  await page.waitForFunction(() => window.debugState);
  await expect(page.getByRole('button', { name: 'Try a sample' })).toBeInViewport();
  await expect(page.locator('#api-page')).toBeHidden();
  await page.getByRole('button', { name: 'Try a sample' }).click();
  await expect(page.locator('#data-status')).toContainText('Practice sample loaded');
  await expect(page.locator('#data-status')).toContainText('Items found: 2');
  expect(liveOmekaRequests).toBe(0);
  await app.proceedToMapping();

  const subject = page.locator('#mapped-keys li').filter({ hasText: 'dcterms:subject' });
  await expect(subject).toContainText('Suggested from identifier');
  await subject.getByRole('button', { name: 'Review mapping' }).click();
  await expect(app.modalContent).toContainText('stores the identifier itself');
  await expect(page.locator('#property-search-input')).toHaveValue(/P269/);
  await page.locator('#property-search-input').fill('P921');
  await page.locator('.property-suggestion-item .property-label').filter({ hasText: 'main subject' }).click();

  const confirmMapping = page.locator('#modal-footer').getByRole('button', { name: 'Confirm', exact: true });
  await confirmMapping.click();
  await expect(subject).toContainText('P921');
  await expect(subject).not.toContainText('Suggested from identifier');

  await page.getByRole('button', { name: 'Set Label' }).click();
  await app.modalContent.locator('select.guided-field-selector__select').selectOption('dcterms:title');
  await confirmMapping.click();
  await page.getByRole('button', { name: 'Set Instance of' }).click();
  await app.modalContent.locator('select.guided-field-selector__select').selectOption('dcterms:type');
  await confirmMapping.click();
  await page.locator('#proceed-to-reconciliation').click();

  const table = app.reconciliation.reconciliationTable;
  const firstTitle = 'Practice dataset about August Strindberg';
  const secondTitle = 'Practice dataset about Maurice Prozor';
  await expect(table.getByRole('columnheader', { name: new RegExp(firstTitle) })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: new RegExp(secondTitle) })).toBeVisible();
  const labelRow = table.locator('.reconciliation-row').filter({ has: page.locator('[data-label-language]') });
  await expect(labelRow).toContainText('Language required');
  await page.getByLabel('Default label language', { exact: true }).selectOption('fr');
  await expect(labelRow).toContainText('Default language · French (fr)');
  const reviewFilter = page.getByLabel('Show only values that need review');
  const reviewNext = page.getByRole('button', { name: 'Review next value' });
  const [checkbox, filterText, nextButton] = await Promise.all([
    reviewFilter.boundingBox(),
    page.getByText('Show only values that need review', { exact: true }).boundingBox(),
    reviewNext.boundingBox()
  ]);
  const verticalCenter = box => box.y + box.height / 2;
  expect(checkbox.x + checkbox.width).toBeLessThan(filterText.x);
  expect(filterText.x + filterText.width).toBeLessThan(nextButton.x);
  expect(Math.abs(verticalCenter(checkbox) - verticalCenter(filterText))).toBeLessThan(2);
  expect(Math.abs(verticalCenter(filterText) - verticalCenter(nextButton))).toBeLessThan(2);
  await reviewFilter.check();
  await reviewNext.click();
  await expect(app.modalTitle).toHaveText(firstTitle);
  await expect(app.modalContent).toContainText('Enter confirms');
  await page.keyboard.press('Enter');
  await expect(app.modalTitle).toHaveText(secondTitle);
  await app.modalCloseBtn.click();
  await labelRow.getByRole('button', { name: 'Confirm all' }).click();
  await expect(labelRow.locator('.property-value[data-status="reconciled"]')).toHaveCount(2);

  await reviewNext.click();
  const classCandidate = app.modalContent.locator('[data-match-id="Q1172284"]');
  await expect(app.modalTitle).toHaveText(firstTitle);
  await expect(classCandidate).toBeVisible();
  await expect(app.modalContent).toContainText('Enter uses a single suggestion');
  await page.keyboard.press('Enter');
  await expect(app.modalTitle).toHaveText(secondTitle);
  await classCandidate.getByRole('button', { name: 'Use this item' }).click();
  await expect(app.modalTitle).toHaveText(firstTitle);
  await app.modalCloseBtn.click();

  const subjectRow = table.locator('.reconciliation-row').filter({ has: page.getByRole('link', { name: 'P921', exact: true }) });
  await expect(subjectRow.getByRole('button', { name: 'Reconcile field' })).toBeVisible();
  await subjectRow.getByRole('button', { name: 'Confirm all' }).click();
  await expect(subjectRow.locator('.property-value[data-status="reconciled"]')).toHaveCount(1);
  await expect(subjectRow.locator('.property-value[data-status="pending"]')).toHaveCount(1);
  await reviewNext.click();
  await expect(app.modalTitle).toHaveText(secondTitle);
  await expect(app.modalContent.getByRole('button', { name: 'Use this item' })).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(app.modalTitle).toHaveText(secondTitle);
  await app.modalContent.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByText('All values have been reviewed.')).toBeVisible();
  await expect(reviewNext).toBeDisabled();
  await expect(table.locator('.reconciliation-row:visible')).toHaveCount(0);
  await reviewFilter.uncheck();
  await expect(table.locator('.reconciliation-row:visible')).toHaveCount(3);

  await page.locator('#proceed-to-designer').click();
  await page.getByText('Add custom reference', { exact: true }).click();
  const referenceModal = page.locator('.custom-reference-modal');
  await referenceModal.getByPlaceholder('custom reference', { exact: true }).fill('Sample source');
  const urls = referenceModal.getByPlaceholder('https://example.com/reference');
  await urls.first().fill('https://idref.fr/027333779');
  await urls.last().fill('');
  await referenceModal.getByRole('button', { name: 'Add Reference', exact: true }).click();
  const subjectReferences = page.locator('#references-list li').filter({ has: page.getByRole('link', { name: 'P921', exact: true }) });
  const referenceSelection = page.getByRole('button', { name: 'Selected for assignment' });
  await expect(referenceSelection).toHaveAttribute('aria-pressed', 'true');
  await expect(subjectReferences).toContainText('No references assigned');
  await subjectReferences.getByRole('button', { name: 'Assign selected references to main subject' }).click();
  await expect(subjectReferences).toContainText('1 reference assigned');

  await page.getByRole('button', { name: 'Continue to Export' }).click();
  const summary = page.getByRole('region', { name: 'Proposed changes' });
  await expect(summary.locator('dl div').filter({ hasText: 'New items' }).locator('dd')).toHaveText('2');
  await expect(summary.locator('dl div').filter({ hasText: 'Existing items to update' }).locator('dd')).toHaveText('0');
  await expect(summary.locator('dl div').filter({ hasText: 'Changes in the batch' }).locator('dd')).toHaveText('5');
  await expect(summary.locator('dl div').filter({ hasText: 'Statements with references' }).locator('dd')).toHaveText('1');
  await expect(summary.locator('dl div').filter({ hasText: 'Values skipped' }).locator('dd')).toHaveText('1');
  await expect(page.locator('#quick-statements')).toHaveValue(/P921\tQ7724\tS854\t"https:\/\/idref\.fr\/027333779"/);
  await expect(page.locator('#quick-statements')).toHaveValue(/Len\t"Practice dataset about August Strindberg"/);
  await expect(page.locator('#quick-statements')).toHaveValue(/Lfr\t"Practice dataset about Maurice Prozor"/);
  await expect(page.getByRole('button', { name: 'Open batch in QuickStatements' })).toBeVisible();
});
