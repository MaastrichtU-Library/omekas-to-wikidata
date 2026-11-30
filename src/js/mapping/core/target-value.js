/** Apply Wikidata target rules while retaining the original Omeka value parts. */

import { detectIdentifier, IDENTIFIER_PROPERTY_MAPPINGS } from '../../utils/identifier-detection.js';
import { EXTRACTION_MODES } from './value-resolution.js';
import { getSourceUrl, isWebUrl } from './value-parts.js';

function getDirectWikidataItem(sourceUrl) {
    if (!sourceUrl) return null;

    const { hostname, pathname } = new URL(sourceUrl);
    return /^(?:www\.)?wikidata\.org$/.test(hostname)
        ? pathname.match(/^\/(?:wiki|entity)\/(Q[1-9]\d*)\/?$/i)?.[1]?.toUpperCase() ?? null
        : null;
}

export function resolveWikidataTargetValue(rawValue, resolvedValue, { key, propertyId, propertyDatatype, automatic }) {
    const { sourceParts } = resolvedValue;
    const originalUrl = getSourceUrl(sourceParts);
    const detectedIdentifier = detectIdentifier(originalUrl || resolvedValue.value, key);
    const originalIdentifier = detectedIdentifier?.propertyId ? detectedIdentifier : null;
    let value = resolvedValue.value;
    let itemMatch = null;
    let reviewMessage = null;

    if (propertyDatatype === 'wikibase-item' && automatic) {
        const directItem = getDirectWikidataItem(originalUrl);
        const idrefItem = rawValue?.identifier_matched_to_wikidata_item;
        if (directItem) {
            itemMatch = { id: directItem, method: 'direct' };
        } else if (IDENTIFIER_PROPERTY_MAPPINGS.idref.pattern.test(originalUrl || '') && /^Q[1-9]\d*$/.test(idrefItem)) {
            itemMatch = { id: idrefItem, method: 'identifier', label: 'IdRef', propertyId: 'P269' };
        }
    }

    const useDetectedIdentifier = resolvedValue.resolvedMode === EXTRACTION_MODES.DETECTED_IDENTIFIER;
    const expectsIdentifier = propertyDatatype === 'external-id';
    const valueIdentifier = useDetectedIdentifier || value === originalUrl || !originalUrl
        ? originalIdentifier
        : expectsIdentifier ? detectIdentifier(value, key) : null;
    const matchesTarget = valueIdentifier?.propertyId && (!expectsIdentifier || valueIdentifier.propertyId === propertyId);

    if (useDetectedIdentifier && !matchesTarget) return null;

    const extractedIdentifier = matchesTarget && (expectsIdentifier || useDetectedIdentifier) ? valueIdentifier : null;
    if (itemMatch) {
        value = itemMatch.id;
    } else if (extractedIdentifier) {
        value = extractedIdentifier.identifierValue;
    } else if (expectsIdentifier && valueIdentifier?.propertyId) {
        reviewMessage = `Source contains ${valueIdentifier.label} (${valueIdentifier.propertyId}). Check the identifier for ${propertyId}.`;
    } else if (expectsIdentifier && (isWebUrl(value) || resolvedValue.matchedPart === 'o:label')) {
        reviewMessage = 'No matching identifier was extracted. Check the value in Reconciliation.';
    }

    return {
        value,
        originalLabel: sourceParts.labelValue,
        originalText: sourceParts.literalValue,
        originalUri: sourceParts.uriValue,
        originalUrl,
        sourceUrl: detectedIdentifier && originalUrl ? originalUrl : null,
        originalIdentifier,
        extractedIdentifier,
        itemMatch,
        reviewMessage: reviewMessage ?? getUrlReviewMessage(value, propertyDatatype)
    };
}

export function getUrlReviewMessage(value, propertyDatatype) {
    return propertyDatatype === 'url' && !isWebUrl(value)
        ? 'No usable URL for this value. Supply one in Reconciliation.'
        : null;
}
