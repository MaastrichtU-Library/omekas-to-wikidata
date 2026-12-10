/** Apply Wikidata target rules while retaining the original Omeka value parts. */

import { detectIdentifier } from '../../utils/identifier-detection.js';
import { getItemLookup } from '../../utils/identifier-resolver.js';
import { EXTRACTION_MODES } from './value-resolution.js';
import { getSourceUrl, isWebUrl } from './value-parts.js';

export function resolveWikidataTargetValue(resolvedValue, { key, propertyId, propertyDatatype, automatic }) {
    const { sourceParts } = resolvedValue;
    const originalUrl = getSourceUrl(sourceParts);
    const detectedIdentifier = detectIdentifier(originalUrl || sourceParts.uriValue || sourceParts.literalValue || resolvedValue.value, key);
    const originalIdentifier = detectedIdentifier?.propertyId ? detectedIdentifier : null;
    let value = resolvedValue.value;
    const itemLookup = propertyDatatype === 'wikibase-item' && automatic ? getItemLookup(detectedIdentifier) : null;
    let reviewMessage = null;

    const useDetectedIdentifier = resolvedValue.resolvedMode === EXTRACTION_MODES.DETECTED_IDENTIFIER;
    const expectsIdentifier = propertyDatatype === 'external-id';
    const valueIdentifier = useDetectedIdentifier || value === originalUrl || !originalUrl
        ? originalIdentifier
        : expectsIdentifier ? detectIdentifier(value, key) : null;
    const matchesTarget = valueIdentifier?.propertyId && (!expectsIdentifier || valueIdentifier.propertyId === propertyId);

    if (useDetectedIdentifier && !matchesTarget) return null;

    const extractedIdentifier = matchesTarget && (expectsIdentifier || useDetectedIdentifier) ? valueIdentifier : null;
    if (itemLookup?.method === 'direct') {
        value = itemLookup.id;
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
        sourceUrl: originalUrl,
        originalIdentifier,
        extractedIdentifier,
        itemLookup,
        reviewMessage: reviewMessage ?? getUrlReviewMessage(value, propertyDatatype)
    };
}

export function getUrlReviewMessage(value, propertyDatatype) {
    return propertyDatatype === 'url' && !isWebUrl(value)
        ? 'No usable URL for this value. Supply one in Reconciliation.'
        : null;
}
