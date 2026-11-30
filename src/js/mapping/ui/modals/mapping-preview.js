/** Render the Omeka source parts and effective values in the Mapping modal. */

import { extractPropertyValueDetails } from '../../../reconciliation/core/reconciliation-data.js';
import { createButton, createElement } from '../../../ui/components.js';
import { describeItemLookup, resolveItemCandidates } from '../../../utils/identifier-resolver.js';
import { EXTRACTION_MODES } from '../../core/value-resolution.js';
import { isWebUrl } from '../../core/value-parts.js';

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

async function showItemCandidates(value, method, detail) {
    const lookup = detail.itemLookup;
    const reason = describeItemLookup(lookup);
    const result = await resolveItemCandidates(lookup);
    if (result.matches.length === 0) {
        const outcome = result.status === 'unavailable' ? 'Lookup unavailable' : 'No exact match';
        method.textContent = `${outcome} via ${reason}. ${describeMappingValue(detail, 'wikibase-item')}.`;
        return;
    }

    value.replaceChildren(...result.matches.map(({ id, label }) => createElement('span', { className: 'sample-item-candidate' },
        externalLink(`https://www.wikidata.org/wiki/${id}`, label === id ? id : `${label} (${id})`))));
    if (lookup.method === 'direct') {
        method.textContent = reason;
    } else if (result.status === 'ambiguous') {
        const count = result.moreMatches ? `First ${result.matches.length}` : `${result.matches.length}`;
        method.textContent = `${count} exact matches via ${reason}. Choose in Reconciliation.`;
    } else {
        method.textContent = `Matched via ${reason}`;
    }
    if (result.incomplete) method.textContent += '. One Wikidata lookup was unavailable.';
}

function renderSampleDetail(detail, property) {
    const sample = createElement('div', { className: 'sample-value-detail' });
    const badges = createElement('div', { className: 'sample-value-badges' });
    const sourceLabel = detail.segmentLabel || detail.sourceLabel;
    if (sourceLabel) {
        badges.appendChild(createElement('span', { className: 'sample-source-badge' }, sourceLabel));
    }
    sample.appendChild(badges);

    const source = createElement('div', { className: 'sample-original-value' });
    const { originalLabel, originalUrl, originalUri, originalText } = detail;
    const originalValue = originalLabel || originalText;
    if (originalValue && originalValue !== originalUrl && (!property || originalValue !== detail.value || originalUri || originalUrl)) {
        source.appendChild(createElement('div', { className: 'sample-original-label' }, originalValue));
    }
    if (originalUrl) {
        source.appendChild(createElement('div', { className: 'sample-original-url' }, externalLink(originalUrl)));
    } else if (originalUri) {
        source.appendChild(createElement('div', { className: 'sample-original-url' }, originalUri));
    }
    if (source.childElementCount > 0) sample.appendChild(source);

    if (property || detail.wasTransformed) {
        const isItem = property?.datatype === 'wikibase-item';
        const result = createElement('div', { className: 'sample-mapping-output' },
            createElement('span', { className: 'sample-mapping-caption' }, isItem ? 'Reconciliation route' : property ? 'Used for this mapping' : 'Transformation preview'));
        const output = createElement('span', { className: 'sample-value-text' },
            isItem && detail.value === originalUrl ? '' : detail.value);
        result.appendChild(output);
        const method = detail.itemLookup
            ? `Checking ${describeItemLookup(detail.itemLookup)}`
            : describeMappingValue(detail, property?.datatype);
        if (method) {
            const methodLabel = createElement('small', {
                className: `sample-mapping-method${detail.reviewMessage ? ' sample-mapping-method--warning' : ''}`
            }, method);
            result.appendChild(methodLabel);
            if (detail.itemLookup) void showItemCandidates(output, methodLabel, detail);
        }
        sample.appendChild(result);
    } else if (source.childElementCount === 0) {
        sample.appendChild(createElement('span', { className: 'sample-value-text' }, detail.value));
    }

    return sample;
}

export function renderMappingSamples(container, keyData, state, property) {
    const fetchedData = state.getState().fetchedData;
    const items = Array.isArray(fetchedData) ? fetchedData : fetchedData ? [fetchedData] : [];
    const samples = [];
    const previewMapping = { ...keyData, property };
    const previewTarget = property?.datatype && property.datatype !== 'unknown' ? property : null;

    for (const item of items) {
        if (samples.length >= 5) break;
        if (item?.[keyData.key] === undefined) continue;
        const details = extractPropertyValueDetails(item, previewMapping, state);
        if (details.length === 0) continue;

        const sample = createElement('div', { className: 'sample-item' });
        if (typeof item['o:title'] === 'string' && item['o:title']) {
            sample.appendChild(createElement('strong', { className: 'sample-item-title' }, item['o:title']));
        }
        sample.appendChild(createElement('div', { className: 'sample-value-stack' },
            details.map(detail => renderSampleDetail(detail, previewTarget))));
        samples.push(sample);
    }

    if (samples.length === 0) {
        container.replaceChildren(createElement('div', { className: 'no-samples' }, 'No sample values match these settings.'));
        return;
    }

    if (!previewTarget) {
        const message = property ? 'Waiting for the Wikidata property type.' : 'Choose a Wikidata property to see which value will be used.';
        samples.unshift(createElement('p', { className: 'field-override-help' }, message));
    }
    container.replaceChildren(...samples);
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
