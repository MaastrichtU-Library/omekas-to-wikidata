/** Render the Omeka source parts and effective values in the Mapping modal. */

import { fetchEntityLabels } from '../../../api/wikidata.js';
import { extractPropertyValueDetails } from '../../../reconciliation/core/reconciliation-data.js';
import { createElement } from '../../../ui/components.js';
import { EXTRACTION_MODES, getExtractionModeLabel } from '../../core/value-resolution.js';
import { isWebUrl } from '../../core/value-parts.js';

const cachedLabels = new Map();

function externalLink(url, label = url) {
    return createElement('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label);
}

async function updateItemLabels(linksById) {
    const missingIds = [...linksById.keys()].filter(id => !cachedLabels.has(id));
    if (missingIds.length > 0) {
        const request = fetchEntityLabels(missingIds);
        missingIds.forEach(id => cachedLabels.set(id, request));
    }

    await Promise.all([...linksById].map(async ([id, links]) => {
        const request = cachedLabels.get(id);
        const labels = await request;
        const label = labels[id];
        if (!label || label === id) {
            if (cachedLabels.get(id) === request) cachedLabels.delete(id);
            return;
        }
        links.forEach(link => { link.textContent = `${label} (${id})`; });
    }));
}

function describeMappingValue(detail, datatype) {
    if (detail.reviewMessage) return detail.reviewMessage;
    if (detail.wasTransformed) return 'Transformation applied';
    if (detail.itemMatch?.method === 'identifier') {
        return `Matched via ${detail.itemMatch.label} (${detail.itemMatch.propertyId})`;
    }
    if (detail.itemMatch) return 'Direct Wikidata link';
    if (detail.extractedIdentifier && detail.originalUrl) return 'Identifier extracted from the source URL';
    if (datatype === 'wikibase-item') {
        if (isWebUrl(detail.value)) return 'Search by URL';
        if (detail.extractedIdentifier) return 'Identifier used as search text';
        return detail.matchedPart === 'o:label' ? 'Search by label' : 'Search by text';
    }
    if (datatype === 'url') return 'Full source URL';
    return null;
}

function renderSampleDetail(detail, property, linksById) {
    const sample = createElement('div', { className: 'sample-value-detail' });
    const badges = createElement('div', { className: 'sample-value-badges' });
    if (detail.segmentLabel) {
        badges.appendChild(createElement('span', { className: 'sample-segment-badge' }, detail.segmentLabel));
    }
    if (detail.sourceLabel) {
        badges.appendChild(createElement('span', { className: 'sample-source-badge' }, detail.sourceLabel));
    }
    sample.appendChild(badges);

    const source = createElement('div', { className: 'sample-original-value' });
    const { originalLabel, originalUrl, originalUri, originalText, originalIdentifier } = detail;
    const originalValue = originalLabel || originalText;
    if (originalValue && originalValue !== originalUrl && (!property || originalValue !== detail.value || originalUri || originalUrl)) {
        source.appendChild(createElement('div', { className: 'sample-original-label' }, originalValue));
    }
    if (originalUrl) {
        source.appendChild(createElement('div', { className: 'sample-original-url' }, externalLink(originalUrl)));
    } else if (originalUri) {
        source.appendChild(createElement('div', { className: 'sample-original-url' }, originalUri));
    }
    if (originalIdentifier && (!property || originalIdentifier.identifierValue !== detail.value)) {
        source.appendChild(createElement('small', { className: 'sample-original-id' }, [
            `${originalIdentifier.label} `, createElement('span', {}, originalIdentifier.identifierValue)
        ]));
    }
    if (source.childElementCount > 0) sample.appendChild(source);

    if (property || detail.wasTransformed) {
        const result = createElement('div', { className: 'sample-mapping-output' },
            createElement('span', { className: 'sample-mapping-caption' }, property ? 'Used for this mapping' : 'Transformation preview'));
        const itemId = detail.itemMatch?.id;
        let output = detail.value;
        if (itemId && itemId === detail.value) {
            output = externalLink(`https://www.wikidata.org/wiki/${itemId}`, itemId);
            const links = linksById.get(itemId) ?? [];
            links.push(output);
            linksById.set(itemId, links);
        }
        result.appendChild(createElement('span', { className: 'sample-value-text' }, output));
        const method = describeMappingValue(detail, property?.datatype);
        if (method) {
            result.appendChild(createElement('small', {
                className: `sample-mapping-method${detail.reviewMessage ? ' sample-mapping-method--warning' : ''}`
            }, method));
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
    const linksById = new Map();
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
            details.map(detail => renderSampleDetail(detail, previewTarget, linksById))));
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
    void updateItemLabels(linksById);
}

export function createMappingValueOptions(keyData, onChange) {
    const savedField = keyData.selectedAtField;
    const savedIndex = keyData.selectedObjectIndex;
    const hasSavedSelection = Boolean(savedField || Number.isInteger(savedIndex));
    const select = createElement('select', {
        className: 'extraction-mode-select',
        'aria-label': 'Source value to use',
        onChange: event => {
            const mode = event.target.value;
            keyData.selectedAtField = mode === 'saved' ? savedField : undefined;
            keyData.selectedObjectIndex = mode === 'saved' ? savedIndex : undefined;
            keyData.extractionMode = mode === 'saved' ? EXTRACTION_MODES.AUTO : mode;
            onChange();
        }
    });
    const section = createElement('details', { className: 'mapping-value-options' }, [
        createElement('summary', {}, 'Advanced value options'),
        createElement('label', {}, ['Source value to use', select]),
        createElement('p', { className: 'field-override-help' }, 'Explicit choices skip entries that lack the selected part. The Wikidata property still determines how that part is used.')
    ]);
    section.open = hasSavedSelection || Boolean(keyData.extractionMode && keyData.extractionMode !== EXTRACTION_MODES.AUTO);

    return {
        section,
        update(detailsByItem, property) {
            const details = detailsByItem.flat();
            const mode = keyData.selectedAtField || Number.isInteger(keyData.selectedObjectIndex)
                ? 'saved'
                : keyData.extractionMode || EXTRACTION_MODES.AUTO;
            const options = new Map([[EXTRACTION_MODES.AUTO, 'Automatic for the Wikidata property']]);
            if (details.some(detail => detail.originalLabel)) options.set(EXTRACTION_MODES.LABEL_ONLY, getExtractionModeLabel(EXTRACTION_MODES.LABEL_ONLY));
            if (details.some(detail => detail.originalUrl)) options.set(EXTRACTION_MODES.SOURCE_URL, getExtractionModeLabel(EXTRACTION_MODES.SOURCE_URL));
            if (details.some(({ originalIdentifier }) => originalIdentifier && (
                property?.datatype !== 'external-id' || originalIdentifier.propertyId === property.id
            ))) options.set(EXTRACTION_MODES.DETECTED_IDENTIFIER, getExtractionModeLabel(EXTRACTION_MODES.DETECTED_IDENTIFIER));
            if (hasSavedSelection) options.set('saved', 'Use saved field selection');
            if (!options.has(mode)) options.set(mode, getExtractionModeLabel(mode));

            select.replaceChildren(...[...options].map(([value, label]) => createElement('option', { value }, label)));
            select.value = mode;
            section.hidden = options.size < 2;
        }
    };
}
