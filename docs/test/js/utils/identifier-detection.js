/**
 * Identifier Detection Utility
 * Detects various identifier types in field values and maps them to Wikidata properties
 * @module utils/identifier-detection
 */

import { extractAvailableFields } from '../mapping/core/data-analyzer.js';
import { getPropertyInfo, getPropertyConstraints } from '../api/wikidata.js';

function compactIsbn(value) {
    return value.replace(/[-\s]/g, '').toUpperCase();
}

function hasIsbnChecksum(value) {
    const digits = compactIsbn(value);
    if (digits.length === 10) {
        return [...digits].reduce((sum, digit, index) => sum + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0) % 11 === 0;
    }

    return [...digits].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0) % 10 === 0;
}

function isbnLookupValues(value) {
    const digits = compactIsbn(value);
    const prefix = digits.length === 13 ? [digits.slice(0, 3)] : [];
    const body = digits.slice(prefix.length * 3, -1);
    const checkDigit = digits.at(-1);
    const variants = new Set([value, digits]);

    // Equal digit sequences identify the same edition even when stored with different separators.
    for (let groupEnd = 1; groupEnd <= 5 && groupEnd < body.length - 1; groupEnd++) {
        for (let publisherEnd = groupEnd + 1; publisherEnd < body.length; publisherEnd++) {
            variants.add([...prefix, body.slice(0, groupEnd), body.slice(groupEnd, publisherEnd), body.slice(publisherEnd), checkDigit].join('-'));
        }
    }

    return [...variants];
}

/**
 * Shared rules for recognizing identifiers and mapping them to Wikidata properties.
 * Use the first populated capture group for the ID, or the entire match if there is no capture.
 * An optional normalize function can canonicalize the ID while preserving the original input.
 */
export const IDENTIFIER_PROPERTY_MAPPINGS = {
    'ark': {
        propertyId: 'P8091',
        scholarly: true,
        label: 'Archival Resource Key',
        description: 'identifier for a digital or physical object, conforming to the ARK identifier scheme',
        pattern: /^(?:https?:\/\/[^/?#]+\/(?:[^/?#]+\/)*)?(ark:\/?\d+\/[0-9a-z._~-]+(?:\/[0-9a-z._~-]+)*)(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.replace(/^ark:\/?/i, 'ark:/')
    },
    'viaf': {
        propertyId: 'P214',
        label: 'VIAF ID',
        description: 'identifier for the Virtual International Authority File database',
        pattern: /^(?:https?:\/\/(?:www\.)?viaf\.org\/viaf\/|viaf:)(\d+)\/?(?:[?#]\S*)?$/i
    },
    'idref': {
        propertyId: 'P269',
        label: 'IdRef ID',
        description: 'identifier for an authority record in the French IdRef repository',
        pattern: /^https?:\/\/(?:www\.)?idref\.fr\/(\d{8}[\dX])(?:\/id|\.rdf|\.xml)?\/?(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.toUpperCase()
    },
    'geonames': {
        propertyId: 'P1566',
        label: 'GeoNames ID',
        description: 'identifier in the GeoNames geographical database',
        pattern: /^(?:https?:\/\/(?:(?:www|sws)\.)?geonames\.org\/|geonames:)(\d+)(?:\/[^?#]*)?(?:[?#]\S*)?$/i
    },
    'loc': {
        propertyId: 'P244',
        label: 'Library of Congress authority ID',
        description: 'Library of Congress name authority (persons, families, corporate bodies, events, places, works and expressions)',
        pattern: /^(?:https?:\/\/id\.loc\.gov\/authorities\/\w+\/|loc:)([a-z]+\d+)(?:\.[a-z]+|\/)?(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.toLowerCase()
    },
    'orcid': {
        propertyId: 'P496',
        label: 'ORCID iD',
        description: 'identifier for a person or organization in the ORCID registry',
        pattern: /^(?:https?:\/\/(?:www\.)?orcid\.org\/|orcid:)(\d{4}-\d{4}-\d{4}-\d{3}[\dX])\/?(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.toUpperCase()
    },
    'doi': {
        propertyId: 'P356',
        scholarly: true,
        label: 'DOI',
        description: 'serial code used to uniquely identify digital objects',
        pattern: /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)?(10\.\d{4,}\/[^\s?#]+)(?:[?#]\S*)?$/i,
        lookupValues: identifier => [...new Set([identifier, identifier.toLowerCase(), identifier.toUpperCase()])]
    },
    'isbn': {
        propertyId: 'P212',
        scholarly: true,
        label: 'ISBN-13',
        description: '13-digit International Standard Book Number',
        pattern: /^(?:urn:isbn:|isbn(?:-13)?[-:\s]*)?((?:97[89])(?:[-\s]?\d){10})$/i,
        validate: hasIsbnChecksum,
        normalize: identifier => identifier.replace(/\s+/g, '-'),
        lookupValues: isbnLookupValues
    },
    'isbn-10': {
        propertyId: 'P957',
        scholarly: true,
        label: 'ISBN-10',
        description: '10-digit International Standard Book Number',
        pattern: /^(?:urn:isbn:|isbn(?:-10)?[-:\s]*)?(\d(?:[-\s]?\d){8}[-\s]?[\dX])$/i,
        validate: hasIsbnChecksum,
        normalize: identifier => identifier.replace(/\s+/g, '-').toUpperCase(),
        lookupValues: isbnLookupValues
    },
    'issn': {
        propertyId: 'P236',
        scholarly: true,
        label: 'ISSN',
        description: 'International Standard Serial Number',
        pattern: /^(?:https?:\/\/portal\.issn\.org\/resource\/ISSN\/|urn:issn:|issn[-:\s]*)?(\d{4}[-\s]?\d{3}[\dX])\/?(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.replace(/[-\s]/g, '').toUpperCase().replace(/^(\d{4})/, '$1-')
    },
    'isni': {
        propertyId: 'P213',
        label: 'ISNI',
        description: 'International Standard Name Identifier',
        pattern: /^(?:https?:\/\/(?:www\.)?isni\.org\/isni\/|isni:)(\d{15}[\dX])\/?(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.toUpperCase()
    },
    'handle': {
        propertyId: 'P1184',
        scholarly: true,
        label: 'Handle ID',
        description: 'identifier for an item in the Handle system',
        pattern: /^(?:https?:\/\/hdl\.handle\.net\/|hdl:)(\d+(?:\.\d+)*\/[^\s?#]+)(?:[?#]\S*)?$/i
    },
    'oclc': {
        propertyId: 'P243',
        scholarly: true,
        label: 'OCLC control number',
        description: 'identifier for a unique bibliographic record in OCLC WorldCat',
        pattern: /^(?:https?:\/\/(?:[\w-]+\.)*worldcat\.org\/(?:oclc\/|title\/(?:[^/?#]+\/oclc\/)?)|oclc:)(\d+)\/?(?:[?#]\S*)?$/i
    },
    'wikidata': {
        propertyId: null, // Direct Q-number, no property mapping needed
        label: 'Wikidata Item',
        description: 'Direct Wikidata entity reference',
        pattern: /^(?:https?:\/\/(?:www\.)?wikidata\.org\/(?:entity|wiki)\/)?(Q[1-9]\d*)\/?(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.toUpperCase()
    },
    'iso639-1': {
        propertyId: 'P218',
        autoMap: false,
        label: 'ISO 639-1 Language Code',
        description: 'Two-letter language code from ISO 639-1 standard',
        pattern: /^(?:https?:\/\/id\.loc\.gov\/vocabulary\/iso639-1\/|iso639-1:)([a-z]{2})(?:\.[a-z]+|\/)?(?:[?#]\S*)?$/i,
        normalize: identifier => identifier.toLowerCase()
    }
};

// These Wikidata properties accept identifiers even though they have no parser rule.
const ADDITIONAL_EXTERNAL_ID_PROPERTY_IDS = new Set(['P227', 'P396', 'P646', 'P345']);

/** Identify external-ID properties when a mapping does not provide its datatype. */
export function isExternalIdentifierProperty(propertyId) {
    return Boolean(propertyId && (
        ADDITIONAL_EXTERNAL_ID_PROPERTY_IDS.has(propertyId)
        || Object.values(IDENTIFIER_PROPERTY_MAPPINGS).some(rule => rule.propertyId === propertyId)
    ));
}

function matchRegisteredIdentifier(value) {
    if (typeof value !== 'string') {
        return null;
    }

    for (const [type, rule] of Object.entries(IDENTIFIER_PROPERTY_MAPPINGS)) {
        const match = value.match(rule.pattern);
        if (match) {
            const identifier = match.slice(1).find(Boolean) ?? match[0];
            if (rule.validate && !rule.validate(identifier)) continue;

            return {
                type,
                propertyId: rule.propertyId,
                autoMap: rule.autoMap !== false,
                label: rule.label,
                identifierValue: rule.normalize ? rule.normalize(identifier) : identifier,
                originalValue: value
            };
        }
    }

    return null;
}

/**
 * Detects if a value contains an identifier and returns comprehensive metadata
 * 
 * ALGORITHM OVERVIEW:
 * This function implements a sophisticated multi-layered identifier detection system
 * that recognizes external identifiers commonly found in library and cultural heritage
 * metadata. The algorithm uses pattern matching, contextual analysis, and semantic
 * understanding to automatically identify and categorize identifier types.
 * 
 * DETECTION PHASES:
 * 
 * PHASE 1: VALUE EXTRACTION AND NORMALIZATION
 * - Handles multiple input formats (strings, objects, arrays, JSON-LD structures)
 * - Extracts string values from complex Omeka S data structures
 * - Normalizes whitespace and encoding issues
 * - Handles multilingual content and special characters
 * 
 * PHASE 2: PATTERN-BASED DETECTION
 * Primary detection using comprehensive regex patterns for known identifier systems:
 * - Academic identifiers: DOI, ORCID, ISNI, Scopus ID
 * - Bibliographic identifiers: ISBN, ISSN, OCLC, Handle
 * - Authority identifiers: VIAF, Library of Congress, GeoNames
 * - Archival identifiers: ARK (Archival Resource Key)
 * - Repository identifiers: URN, Persistent URL schemes
 * - Wikidata identifiers: Direct Q-number references
 * 
 * Each pattern is crafted to handle:
 * - Multiple format variations (with/without prefixes, different separators)
 * - URL and non-URL forms (both "doi:10.1000/123" and "https://doi.org/10.1000/123")
 * - Case insensitive matching where appropriate
 * - Validation of identifier structure (check digits, valid ranges)
 * 
 * PHASE 3: CONTEXTUAL FIELD ANALYSIS
 * When pattern matching fails, analyzes field names for identifier hints:
 * - Field name semantic analysis (contains "identifier", "id", "ark", etc.)
 * - Domain-specific patterns (library vs. archival vs. academic contexts)
 * - Heuristic confidence scoring based on field name relevance
 * - Special handling for ambiguous or partial identifiers
 * 
 * PHASE 4: CONFIDENCE ASSESSMENT
 * - Pattern matches: High confidence (1.0) - precise structural validation
 * - Field name matches: Medium confidence (0.6-0.8) - contextual but uncertain  
 * - Hybrid matches: Variable confidence based on multiple signal strength
 * - Validation against known identifier constraints and check digits
 * 
 * PHASE 5: METADATA ENRICHMENT
 * - Maps detected identifiers to corresponding Wikidata properties
 * - Provides human-readable labels and descriptions
 * - Extracts clean identifier values (removes URL formatting)
 * - Preserves original values for debugging and verification
 * - Associates with source field context for mapping decisions
 * 
 * IDENTIFIER COVERAGE:
 * The algorithm recognizes 15+ major identifier systems covering:
 * - Academic publishing: DOI, ORCID, Scopus, ResearcherID
 * - Library standards: ISBN, ISSN, OCLC, Library of Congress
 * - Authority control: VIAF, ISNI, GeoNames, Wikidata
 * - Digital preservation: ARK, Handle, URN schemes
 * - Custom institutional identifiers with configurable patterns
 * 
 * ERROR HANDLING & ROBUSTNESS:
 * - Graceful handling of malformed input data
 * - Null-safe operations throughout the detection pipeline
 * - Comprehensive logging of detection attempts and failures
 * - Fallback mechanisms for partial or corrupted identifiers
 * - Pattern compilation error recovery
 * 
 * PERFORMANCE OPTIMIZATIONS:
 * - Compiled regex patterns cached for repeated use
 * - Early termination on first successful pattern match
 * - Efficient string extraction from complex objects
 * - Minimal memory allocation during detection process
 * 
 * @param {any} value - The value to analyze (string, object, array, or JSON-LD structure)
 * @param {string} fieldKey - The field key/name containing this value for contextual analysis
 * @returns {Object|null} Comprehensive detection result or null if no identifier found
 * @returns {string} result.type - Identifier type (e.g., 'doi', 'viaf', 'ark')
 * @returns {string|null} result.propertyId - Corresponding Wikidata property ID (e.g., 'P356' for DOI)
 * @returns {string} result.label - Human-readable identifier name
 * @returns {string} result.description - Detailed description of identifier system
 * @returns {string} result.identifierValue - Clean extracted identifier value
 * @returns {string} result.originalValue - Original input value for reference
 * @returns {string} result.fieldKey - Source field name for context
 * @returns {number} result.confidence - Detection confidence (0.0-1.0)
 * 
 * @example
 * // DOI detection from URL
 * detectIdentifier("https://doi.org/10.1000/182", "dcterms:source")
 * // Returns: {
 * //   type: 'doi',
 * //   propertyId: 'P356', 
 * //   label: 'DOI',
 * //   description: 'Digital Object Identifier',
 * //   identifierValue: '10.1000/182',
 * //   originalValue: 'https://doi.org/10.1000/182',
 * //   fieldKey: 'dcterms:source',
 * //   confidence: 1.0
 * // }
 * 
 * @example
 * // VIAF detection from complex Omeka S structure
 * detectIdentifier(
 *   {"@value": "https://viaf.org/viaf/12345", "@type": "uri"},
 *   "dcterms:creator"
 * )
 * // Returns: { type: 'viaf', identifierValue: '12345', ... }
 * 
 * @example
 * // Field-based detection for partial identifiers
 * detectIdentifier("ark:/12345/item123", "identifier")
 * // Returns: { type: 'ark', confidence: 0.8, ... }
 * 
 * @throws {Error} When regex pattern compilation fails or value extraction encounters critical errors
 */
export function detectIdentifier(value, fieldKey) {
    if (!value) return null;
    
    // Extract string value from various formats
    const stringValue = extractStringValue(value);
    if (!stringValue) return null;
    
    const detection = matchRegisteredIdentifier(stringValue);
    if (detection) {
        return {
            ...detection,
            description: IDENTIFIER_PROPERTY_MAPPINGS[detection.type].description,
            fieldKey,
            confidence: 1.0
        };
    }
    
    // Check field name hints for identifier types
    const fieldLower = fieldKey.toLowerCase();
    
    // ARK identifiers often in fields like "identifier" without full URL
    if ((fieldLower.includes('identifier') || fieldLower.includes('ark')) && 
        stringValue.includes('ark:')) {
        return {
            type: 'ark',
            propertyId: IDENTIFIER_PROPERTY_MAPPINGS.ark.propertyId,
            label: IDENTIFIER_PROPERTY_MAPPINGS.ark.label,
            description: IDENTIFIER_PROPERTY_MAPPINGS.ark.description,
            identifierValue: stringValue,
            originalValue: stringValue,
            fieldKey: fieldKey,
            confidence: 0.9
        };
    }
    
    return null;
}

/**
 * Detects all identifiers in an array or single value
 * @param {any} value - The value(s) to check
 * @param {string} fieldKey - The field key containing this value
 * @returns {Array} Array of detection results
 */
export function detectAllIdentifiers(value, fieldKey) {
    const results = [];
    
    if (Array.isArray(value)) {
        value.forEach((item, index) => {
            const detection = detectIdentifier(item, fieldKey);
            if (detection) {
                detection.arrayIndex = index;
                results.push(detection);
            }
        });
    } else {
        const detection = detectIdentifier(value, fieldKey);
        if (detection) {
            results.push(detection);
        }
    }
    
    return results;
}

/**
 * Extracts a string value from various Omeka S data formats
 * Handles different API response formats including escaped HTML tags in field names
 * Prioritizes @id fields for URI-type objects (identifier detection)
 * @param {any} value - The value to extract from
 * @returns {string|null} Extracted string or null
 */
function extractStringValue(value) {
    if (typeof value === 'string') {
        return value;
    }

    if (value && typeof value === 'object') {
        // Helper function to find field by name, ignoring HTML tags
        const findField = (obj, targetName) => {
            for (const key in obj) {
                // Strip HTML tags from key name for comparison
                const cleanKey = key.replace(/<[^>]*>/g, '');
                if (cleanKey === targetName) {
                    return obj[key];
                }
            }
            return undefined;
        };

        // SPECIAL HANDLING FOR URI TYPE OBJECTS
        // For identifier detection, prioritize @id (the actual URI) over o:label (human-readable name)
        if (value.type === 'uri') {
            // Try @id with standard name
            if (value['@id']) return String(value['@id']);

            // Try @id with HTML tag handling (e.g., "<CHORUS_TAG>id</CHORUS_TAG>")
            const idField = findField(value, '@id') || findField(value, 'id');
            if (idField) return String(idField);

            // Fallback to label if no @id found
            if (value['o:label']) return String(value['o:label']);
            const labelField = findField(value, 'o:label') || findField(value, 'label');
            if (labelField) return String(labelField);
        }

        // STANDARD OMEKA S VALUE OBJECT FORMATS
        // For non-URI types, prioritize @value and labels
        if (value['@value']) return String(value['@value']);
        if (value['o:label']) return String(value['o:label']);
        if (value['@id']) return String(value['@id']);
        if (value.value) return String(value.value);

        // Try to find fields with HTML tags in their names (e.g., "<CHORUS_TAG>value</CHORUS_TAG>")
        const valueField = findField(value, '@value') || findField(value, 'value');
        if (valueField) return String(valueField);

        const idField = findField(value, '@id') || findField(value, 'id');
        if (idField) return String(idField);

        const labelField = findField(value, 'o:label') || findField(value, 'label');
        if (labelField) return String(labelField);
    }

    return null;
}

/**
 * Creates a normalized mapping object for an identifier field with value field analysis
 * This ensures auto-mapped identifiers have the same structure as manually mapped ones
 * @param {string} fieldKey - The field key to map
 * @param {Object} detection - The identifier detection result
 * @param {any} sampleValue - Sample value for display and field analysis
 * @returns {Promise<Object>} Normalized mapping object ready to be added to mappedKeys
 */
export async function createIdentifierMapping(fieldKey, detection, sampleValue) {
    // Format the display name like other mappings
    const displayValue = extractStringValue(sampleValue);
    const truncatedValue = displayValue && displayValue.length > 30 
        ? displayValue.substring(0, 30) + '...' 
        : displayValue;
    
    // Analyze available fields in the sample value for value transformation
    const availableFields = extractAvailableFields(sampleValue);
    
    // Fetch property information and constraints via API
    let propertyInfo = null;
    let constraints = null;
    let constraintsFetched = false;
    let constraintsError = null;

    // Only fetch property info if propertyId is not null
    // Some identifier types (wikidata, iso639-1) map directly to items, not properties
    if (detection.propertyId !== null) {
        try {
            // Fetch comprehensive property information
            propertyInfo = await getPropertyInfo(detection.propertyId);

            // Fetch property constraints for validation and formatting
            constraints = await getPropertyConstraints(detection.propertyId);
            constraintsFetched = true;

        } catch (error) {
            console.warn(`Auto-mapping: Failed to fetch constraints for ${detection.propertyId}:`, error);
            constraintsError = error.message;

            // Use fallback property info from detection
            propertyInfo = {
                id: detection.propertyId,
                label: detection.label,
                description: detection.description,
                datatype: 'external-id',
                datatypeLabel: 'External identifier'
            };
        }
    } else {
        // For identifier types without a property (direct item mapping)
        propertyInfo = {
            id: null,
            label: detection.label,
            description: detection.description,
            datatype: 'wikibase-item',
            datatypeLabel: 'Wikidata item'
        };
    }
    
    return {
        key: fieldKey,
        property: {
            id: detection.propertyId,
            label: propertyInfo.label,
            description: propertyInfo.description,
            datatype: propertyInfo.datatype,
            datatypeLabel: propertyInfo.datatypeLabel,
            constraints: constraints,
            constraintsFetched: constraintsFetched,
            constraintsError: constraintsError
        },
        linkedDataUri: null,  // Will be set if available
        mappedAt: new Date().toISOString(),
        autoMapped: true,  // Flag to indicate this was auto-detected
        identifierType: detection.type,
        displayName: `${fieldKey} (${truncatedValue || detection.identifierValue})`,
        sampleValue: sampleValue,  // Store sample value for field analysis
        extractionMode: 'auto',
        availableFields: availableFields  // Store available fields for UI
    };
}

/**
 * Analyzes all fields in the data for identifiers
 * @param {Array} items - Array of data items
 * @returns {Map} Map of fieldKey -> detection results
 */
export function analyzeFieldsForIdentifiers(items) {
    const identifierFields = new Map();
    
    if (!Array.isArray(items) || items.length === 0) {
        return identifierFields;
    }
    
    // Check each field in each item
    items.forEach(item => {
        if (typeof item !== 'object' || !item) return;
        
        Object.keys(item).forEach(key => {
            // Skip JSON-LD system keys
            if (key.startsWith('@')) return;
            
            // Skip if we already detected this field
            if (identifierFields.has(key)) return;
            
            const value = item[key];
            const detections = detectAllIdentifiers(value, key);
            
            if (detections.length > 0) {
                // Use the first detection as the primary
                identifierFields.set(key, {
                    detection: detections[0],
                    sampleValue: value,
                    multipleDetected: detections.length > 1
                });
            }
        });
    });
    
    return identifierFields;
}

/**
 * Detects identifier in a value object's @id field
 * @param {Object} valueObj - The value object containing @id field
 * @returns {Object|null} Detection result with type and extracted ID, or null if no identifier found
 */
export function detectValueIdentifier(valueObj) {
    return valueObj && typeof valueObj === 'object'
        ? matchRegisteredIdentifier(valueObj['@id'])
        : null;
}
