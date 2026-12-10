/** Read labels, literal text, and URLs from Omeka value objects. */

export const LABEL_VALUE_FIELDS = ['o:label', 'display_title', 'label', 'name', 'title'];
export const LITERAL_VALUE_FIELDS = ['@value', 'value'];
export const URI_VALUE_FIELDS = ['@id', 'id'];
export const SKIP_PROFILE_FIELDS = new Set(['property_id', 'type', 'is_public']);

export function isWebUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\/\S+$/i.test(value)) {
        return false;
    }

    try {
        return Boolean(new URL(value).hostname);
    } catch {
        return false;
    }
}

export function getSourceUrl({ uriValue, literalValue }) {
    return [uriValue, literalValue].find(isWebUrl) ?? null;
}

export function getOmekaRecordTitle(item) {
    const title = getValueCandidates(item?.['o:title'] || item?.['dcterms:title'] || item?.display_title || item?.title);
    return title.labelValue || title.literalValue;
}

export function getValueCandidates(rawValue) {
    const emptyResult = {
        labelValue: null,
        literalValue: null,
        uriValue: null,
        fallbackValue: null,
        language: null
    };

    if (rawValue === null || rawValue === undefined) {
        return emptyResult;
    }

    if (typeof rawValue === 'string' || typeof rawValue === 'number' || typeof rawValue === 'boolean') {
        const value = String(rawValue);
        return {
            ...emptyResult,
            literalValue: value,
            fallbackValue: value
        };
    }

    if (Array.isArray(rawValue)) {
        for (const entry of rawValue) {
            const resolvedEntry = getValueCandidates(entry);
            if (resolvedEntry.labelValue || resolvedEntry.literalValue || resolvedEntry.uriValue || resolvedEntry.fallbackValue) {
                return resolvedEntry;
            }
        }
        return emptyResult;
    }

    if (typeof rawValue !== 'object') {
        const value = String(rawValue);
        return {
            ...emptyResult,
            fallbackValue: value
        };
    }

    const language = typeof rawValue['@language'] === 'string' && rawValue['@language'].trim()
        ? rawValue['@language'].trim()
        : typeof rawValue.language === 'string' && rawValue.language.trim()
            ? rawValue.language.trim()
            : null;

    const labelValue = LABEL_VALUE_FIELDS
        .map(field => rawValue[field])
        .find(candidate => candidate !== undefined && candidate !== null && String(candidate).trim() !== '');

    const literalValue = LITERAL_VALUE_FIELDS
        .map(field => rawValue[field])
        .find(candidate => candidate !== undefined && candidate !== null && String(candidate).trim() !== '');

    const uriValue = URI_VALUE_FIELDS
        .map(field => rawValue[field])
        .find(candidate => candidate !== undefined && candidate !== null && String(candidate).trim() !== '');

    let fallbackValue = null;
    for (const [field, fieldValue] of Object.entries(rawValue)) {
        if (SKIP_PROFILE_FIELDS.has(field)) {
            continue;
        }

        if (typeof fieldValue === 'string' && fieldValue.trim() !== '') {
            fallbackValue = fieldValue;
            break;
        }
    }

    return {
        labelValue: labelValue !== undefined && labelValue !== null ? String(labelValue) : null,
        literalValue: literalValue !== undefined && literalValue !== null ? String(literalValue) : null,
        uriValue: uriValue !== undefined && uriValue !== null ? String(uriValue) : null,
        fallbackValue: fallbackValue !== undefined && fallbackValue !== null ? String(fallbackValue) : null,
        language
    };
}
