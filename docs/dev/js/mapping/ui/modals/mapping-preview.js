/** Render the Omeka source parts and effective values in the Mapping modal. */

import { eventSystem } from '../../../events.js';
import { extractPropertyValueDetails } from '../../../reconciliation/core/reconciliation-data.js';
import { createButton, createElement } from '../../../ui/components.js';
import { IDENTIFIER_PROPERTY_MAPPINGS } from '../../../utils/identifier-detection.js';
import { describeItemLookup, resolveItemCandidates } from '../../../utils/identifier-resolver.js';
import { getWikidataSearchQueries } from '../../../utils/wikidata-search.js';
import { EXTRACTION_MODES } from '../../core/value-resolution.js';
import { isWebUrl } from '../../core/value-parts.js';

const previewObservers = new WeakMap();

function externalLink(url, label = url) {
    return createElement('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label);
}

function describeMappingValue(detail, datatype) {
    if (detail.reviewMessage) return detail.reviewMessage;
    if (detail.wasTransformed) return 'Transformation applied';
    if (detail.extractedIdentifier && detail.originalUrl) return 'Identifier extracted from the source URL';
    if (datatype === 'wikibase-item') {
        if (isWebUrl(detail.value)) return 'Manual search needed because this entry has no label';
        if (detail.extractedIdentifier) return 'Identifier used as search text';
        return detail.matchedPart === 'o:label' ? 'Search by label' : 'Search by text';
    }
    if (datatype === 'url') return 'Full source URL';
    return null;
}

function describeSearch(detail) {
    const [, nameVariant] = getWikidataSearchQueries(detail.value);
    const method = describeMappingValue(detail, 'wikibase-item');
    return nameVariant ? `${method} · ${nameVariant}` : method;
}

async function showItemCandidates(value, method, detail) {
    const lookup = detail.itemLookup;
    const reason = describeItemLookup(lookup);
    const result = await resolveItemCandidates(lookup);
    if (result.matches.length === 0) {
        const outcome = result.status === 'unavailable' ? 'Lookup unavailable' : 'No exact match';
        method.textContent = `${outcome} via ${reason} · ${describeSearch(detail)}`;
        return;
    }

    value.replaceChildren(...result.matches.flatMap(({ id, label }, index) => [
        ...(index > 0 ? [' · '] : []),
        externalLink(`https://www.wikidata.org/wiki/${id}`, label === id ? id : `${label} (${id})`)
    ]));
    if (lookup.method === 'direct') {
        method.textContent = reason;
    } else if (result.status === 'ambiguous') {
        const count = result.moreMatches ? `First ${result.matches.length}` : `${result.matches.length}`;
        method.textContent = `${count} exact matches via ${reason}`;
    } else {
        method.textContent = `Matched via ${reason}`;
    }
    if (result.incomplete) method.textContent += ' · Partial results';
}

function renderSampleDetail(detail, property, lookups) {
    const sample = createElement('div', { className: 'sample-value-detail' });
    const isItem = property?.datatype === 'wikibase-item';

    const source = createElement('div', { className: 'sample-original-value' });
    const { originalLabel, originalUrl, originalUri, originalText } = detail;
    const originalValue = originalLabel || originalText;
    if (originalValue && originalValue !== originalUrl && (isItem || !property || originalValue !== detail.value || originalUri || originalUrl)) {
        source.appendChild(createElement('div', { className: 'sample-original-label' }, originalValue));
    }
    if (originalUrl) {
        source.appendChild(createElement('div', { className: 'sample-original-url' }, externalLink(originalUrl)));
    } else if (originalUri) {
        source.appendChild(createElement('div', { className: 'sample-original-url' }, originalUri));
    }
    if (source.childElementCount > 0) sample.appendChild(source);

    if (property || detail.wasTransformed) {
        const result = createElement('div', { className: `sample-mapping-output${isItem ? ' sample-mapping-output--item' : ''}` });
        const sourceShown = detail.value === originalUrl || detail.value === originalUri ||
            (detail.value === originalValue && source.childElementCount > 0);
        const output = createElement('span', { className: 'sample-value-text' },
            isItem && (sourceShown || detail.itemLookup) ? '' : detail.value);
        const method = detail.itemLookup
            ? describeItemLookup(detail.itemLookup)
            : isItem ? describeSearch(detail) : describeMappingValue(detail, property?.datatype);
        if (!isItem) {
            result.appendChild(createElement('span', { className: 'sample-mapping-caption' }, property ? 'Used for this mapping' : 'Transformation preview'));
            result.appendChild(output);
        }
        if (method) {
            const methodLabel = createElement('small', {
                className: `sample-mapping-method${detail.reviewMessage ? ' sample-mapping-method--warning' : ''}`
            }, method);
            result.appendChild(methodLabel);
            if (detail.itemLookup) {
                lookups.set(sample, () => {
                    methodLabel.textContent = `Checking ${method}`;
                    void showItemCandidates(output, methodLabel, detail);
                });
            }
        }
        if (isItem) result.appendChild(output);
        sample.appendChild(result);
    } else if (source.childElementCount === 0) {
        sample.appendChild(createElement('span', { className: 'sample-value-text' }, detail.value));
    }

    return sample;
}

function loadVisibleLookups(container, lookups) {
    if (lookups.size === 0) return;
    const observer = new IntersectionObserver(entries => {
        for (const { isIntersecting, target } of entries) {
            if (!isIntersecting) continue;
            observer.unobserve(target);
            lookups.get(target)?.();
            lookups.delete(target);
            if (lookups.size === 0) cleanup();
        }
    }, { root: container.closest('.mapping-column'), rootMargin: '120px 0px' });
    const unsubscribe = eventSystem.subscribe(eventSystem.Events.UI_MODAL_CLOSED, () => cleanup());
    const cleanup = () => {
        observer.disconnect();
        unsubscribe();
        previewObservers.delete(container);
    };
    previewObservers.set(container, cleanup);
    lookups.forEach((_, element) => observer.observe(element));
}

export function renderMappingSamples(container, keyData, state, property) {
    previewObservers.get(container)?.();
    const fetchedData = state.getState().fetchedData;
    const items = Array.isArray(fetchedData) ? fetchedData : fetchedData ? [fetchedData] : [];
    const samples = [];
    const lookups = new Map();
    const previewMapping = { ...keyData, property };
    const previewTarget = property?.datatype && property.datatype !== 'unknown' ? property : null;

    for (const [index, item] of items.entries()) {
        if (item?.[keyData.key] === undefined) continue;
        const details = extractPropertyValueDetails(item, previewMapping, state);
        if (details.length === 0) continue;

        const sample = createElement('div', { className: 'sample-item' });
        const title = typeof item['o:title'] === 'string' && item['o:title'].trim() ? item['o:title'] : `Record ${index + 1}`;
        sample.appendChild(createElement('strong', { className: 'sample-item-title' }, title));
        sample.appendChild(createElement('div', { className: 'sample-value-stack' },
            details.map(detail => renderSampleDetail(detail, previewTarget, lookups))));
        samples.push(sample);
    }

    if (samples.length === 0) {
        container.replaceChildren(createElement('div', { className: 'no-samples' }, 'No values match these settings.'));
        return;
    }

    if (!previewTarget) {
        const message = property ? 'Waiting for the Wikidata property type.' : 'Choose a Wikidata property to see which value will be used.';
        samples.unshift(createElement('p', { className: 'field-override-help' }, message));
    }
    container.replaceChildren(...samples);
    loadVisibleLookups(container, lookups);
}

export function createSupportedIdentifiers() {
    const identifiers = Object.values(IDENTIFIER_PROPERTY_MAPPINGS)
        .filter(rule => rule.propertyId && rule.lookup !== false)
        .map(rule => createElement('li', {}, `${rule.label} (${rule.propertyId})`));
    return createElement('details', { className: 'mapping-supported-identifiers' }, [
        createElement('summary', {}, 'Supported identifiers'),
        createElement('p', {}, 'Wikidata links use their QID. The identifiers below support exact lookup from recognized links. More sources can be added on request.'),
        createElement('ul', {}, identifiers)
    ]);
}

export function createSavedValueOverride(keyData, onChange) {
    const hasOverride = keyData.selectedAtField || Number.isInteger(keyData.selectedObjectIndex)
        || (keyData.extractionMode && keyData.extractionMode !== EXTRACTION_MODES.AUTO);
    if (!hasOverride) return null;

    const section = createElement('div', { className: 'mapping-value-options' }, [
        createElement('p', { className: 'field-override-help' }, 'This mapping uses a saved value override.'),
        createButton('Use automatic mapping', { onClick: () => {
            keyData.selectedAtField = undefined;
            keyData.selectedObjectIndex = undefined;
            keyData.extractionMode = EXTRACTION_MODES.AUTO;
            section.remove();
            onChange();
        } })
    ]);
    return section;
}
