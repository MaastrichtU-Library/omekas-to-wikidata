/**
 * Reconciliation Data Processing Module
 * Handles data structures, initialization, and data processing for reconciliation
 * @module reconciliation/core/reconciliation-data
 */

import { getMockItemsData, getMockMappingData } from '../../data/mock-data.js';
import { applyTransformationChain } from '../../transformations.js';
import { isExternalIdentifierProperty } from '../../utils/identifier-detection.js';
import { resolveOmekaValue, buildIncludedSegmentsSignature } from '../../mapping/core/data-analyzer.js';
import { getUrlReviewMessage, resolveWikidataTargetValue } from '../../mapping/core/target-value.js';

function getResourceClassUri(rawValue, fallbackUri = null) {
    if (typeof rawValue === 'string' && /^https?:\/\//i.test(rawValue)) {
        return rawValue;
    }

    if (typeof rawValue === 'number' || (typeof rawValue === 'string' && /^\d+$/.test(rawValue.trim()))) {
        return fallbackUri;
    }

    if (rawValue && typeof rawValue === 'object') {
        if (typeof rawValue['@id'] === 'string' && rawValue['@id'].trim()) {
            return rawValue['@id'].trim();
        }
        if (typeof rawValue.id === 'string' && rawValue.id.trim()) {
            return rawValue.id.trim();
        }
    }

    return fallbackUri;
}

function hydrateResourceClassValue(rawValue, keyOrKeyObj, state) {
    const fallbackUri = keyOrKeyObj?.resourceClassUri || null;
    const resourceClassUri = getResourceClassUri(rawValue, fallbackUri);
    const cache = typeof state?.getState === 'function'
        ? state.getState()?.resourceClassCache || {}
        : {};
    const cachedClass = resourceClassUri ? cache[resourceClassUri] : null;

    const baseValue = rawValue && typeof rawValue === 'object'
        ? rawValue
        : {};

    return {
        ...cachedClass,
        ...baseValue,
        '@id': resourceClassUri || baseValue['@id'] || cachedClass?.['@id'] || null,
        'o:label': baseValue['o:label']
            || cachedClass?.['o:label']
            || keyOrKeyObj?.resourceClassLabel
            || null,
        'o:term': baseValue['o:term']
            || cachedClass?.['o:term']
            || keyOrKeyObj?.resourceClassTerm
            || null,
        'o:local_name': baseValue['o:local_name']
            || cachedClass?.['o:local_name']
            || null
    };
}

function getSegmentSignatureForKey(keyObj = {}) {
    return keyObj.segmentSignature || buildIncludedSegmentsSignature(keyObj.includedSegments);
}

function getMappingIdForKey(keyObj, state) {
    const keyName = typeof keyObj === 'string' ? keyObj : keyObj?.key;
    if (!keyName) {
        return 'unknown';
    }

    if (state && typeof keyObj === 'object' && keyObj.property) {
        return state.generateMappingId(
            keyName,
            keyObj.property.id,
            keyObj.selectedAtField,
            keyObj.selectedObjectIndex,
            getSegmentSignatureForKey(keyObj)
        );
    }

    return keyName;
}

function getApplicableTransformationBlocks(state, keyObj, keyName, propertyId, selectedAtField, selectedObjectIndex) {
    if (!state || typeof state.getTransformationBlocks !== 'function') {
        return [];
    }

    const possibleMappingIds = [];
    const keyObject = typeof keyObj === 'object' ? keyObj : null;

    if (propertyId && typeof state.generateMappingId === 'function') {
        possibleMappingIds.push(
            state.generateMappingId(
                keyName,
                propertyId,
                selectedAtField,
                selectedObjectIndex,
                getSegmentSignatureForKey(keyObject || {})
            )
        );
    }

    if (keyObject?.previewMappingId) {
        possibleMappingIds.push(keyObject.previewMappingId);
    }

    if (keyName) {
        possibleMappingIds.push(`temp_${keyName}`);
    }

    if (keyObject?.isCustomProperty === true || keyName?.startsWith('custom_')) {
        possibleMappingIds.push('temp_custom_property');
    }

    for (const mappingId of possibleMappingIds) {
        const blocks = state.getTransformationBlocks(mappingId);
        if (Array.isArray(blocks) && blocks.length > 0) {
            return blocks;
        }
    }

    return [];
}

function createPendingReconciledValues(values = []) {
    return values.map(() => ({
        status: 'pending',
        matches: [],
        selectedMatch: null,
        manualValue: null,
        qualifiers: {},
        confidence: 0
    }));
}

function createValueFingerprint(valueDetails = []) {
    return JSON.stringify((valueDetails || []).map(detail => ({
        value: detail?.value ?? null,
        language: detail?.language ?? null,
        sourceKey: detail?.sourceKey ?? null,
        segmentKey: detail?.segmentKey ?? null,
        ...(detail?.itemLookup?.method === 'identifier' && {
            identifier: [detail.itemLookup.propertyId, detail.itemLookup.identifierValue]
        })
    })));
}

function createMappingSignature(keyObj, state = null, mappingId = null) {
    if (!keyObj || typeof keyObj !== 'object') {
        return JSON.stringify({ key: keyObj || null });
    }

    const effectiveMappingId = mappingId || getMappingIdForKey(keyObj, state);
    const transformationBlocks = state && typeof state.getTransformationBlocks === 'function'
        ? state.getTransformationBlocks(effectiveMappingId) || []
        : [];

    return JSON.stringify({
        key: keyObj.key || null,
        propertyId: keyObj.property?.id || null,
        selectedAtField: keyObj.selectedAtField || null,
        selectedObjectIndex: Number.isInteger(keyObj.selectedObjectIndex) ? keyObj.selectedObjectIndex : null,
        includedValueSources: Array.isArray(keyObj.includedValueSources) ? [...keyObj.includedValueSources].sort() : [],
        includedSegments: Array.isArray(keyObj.includedSegments) ? [...keyObj.includedSegments].sort() : [],
        segmentSignature: getSegmentSignatureForKey(keyObj),
        guidedSourceMode: keyObj.guidedSourceMode || null,
        guidedManualText: keyObj.guidedManualText || null,
        transformationBlocks
    });
}

function createPropertyReconciliationEntry(item, keyObj, state = null) {
    const keyName = typeof keyObj === 'string' ? keyObj : keyObj.key;
    const mappingId = getMappingIdForKey(keyObj, state);
    const valueDetails = extractPropertyValueDetails(item, keyObj, state);
    const values = valueDetails.map(detail => detail.value);

    return {
        originalValues: values,
        originalValueDetails: valueDetails,
        valueFingerprint: createValueFingerprint(valueDetails),
        mappingSignature: createMappingSignature(keyObj, state, mappingId),
        references: [],
        propertyMetadata: typeof keyObj === 'object' ? keyObj : null,
        keyName,
        mappingId,
        reconciled: createPendingReconciledValues(values)
    };
}

/**
 * Calculates total reconciliable cells for accurate progress tracking
 * 
 * This function performs sophisticated analysis of the data structure to determine
 * exactly how many individual property values need reconciliation. The calculation
 * is critical for:
 * - Accurate progress reporting during batch processing
 * - Resource planning and performance estimation
 * - User expectation management for large datasets
 */
export function calculateTotalReconciliableCells(data, mappedKeys) {
    let total = 0;
    data.forEach(item => {
        // Count mapped property cells
        mappedKeys.forEach(keyObj => {
            // Pass the full keyObj to extractPropertyValues to handle @ field selection
            const values = extractPropertyValues(item, keyObj);
            total += values.length;
        });
    });
    return total;
}

/**
 * Extracts property values from Omeka S items with comprehensive format handling
 * 
 * Omeka S stores property values in various complex formats depending on the
 * property type, resource relationships, and export configuration. This function
 * normalizes all these formats into consistent string arrays for reconciliation.
 * 
 * Supported value formats:
 * - Simple strings and primitives
 * - Arrays of value objects with @value annotations
 * - Resource references with o:label properties
 * - Mixed arrays containing different value types
 * - Nested objects with various value properties
 * - JSON-LD @ fields (e.g., @id, @value, @type) for duplicate mappings
 * 
 * @param {Object} item - Single Omeka S item object
 * @param {string|Object} keyOrKeyObj - Property key or key object with selectedAtField
 * @param {Object} [state] - Optional state object to apply transformations
 * @returns {Array<string>} Array of normalized string values for reconciliation (transformed if transformations exist)
 * 
 * @example
 * // Omeka S multi-value property:
 * extractPropertyValues(item, "dcterms:subject");
 * // Input: [{"@value": "Art"}, {"o:label": "History"}]
 * // Output: ["Art", "History"]
 * 
 * // With @ field selection:
 * extractPropertyValues(item, {key: "schema:itemLocation", selectedAtField: "@id"});
 * // Input: [{"@id": "http://example.org/loc1", "@value": "Location 1"}]
 * // Output: ["http://example.org/loc1"]
 * 
 * // With transformations (state provided):
 * extractPropertyValues(item, keyObj, state);
 * // Output: Values after applying configured transformations
 * 
 * @description
 * The normalization process is essential because Wikidata reconciliation
 * requires consistent string representations of values. The function prioritizes
 * human-readable labels (o:label) over technical values (@value) when both exist.
 * 
 * When a state object is provided, the function will also check for and apply
 * any configured transformations before returning the values.
 */
export function extractPropertyValues(item, keyOrKeyObj, state = null) {
    return extractPropertyValueDetails(item, keyOrKeyObj, state).map(detail => detail.value);
}

/** Compare authority-linked entries by their identifier when applying a choice to repeated values. */
export function getComparableReconciliationValue(propertyEntry, index, fallbackValue) {
    const lookup = propertyEntry?.originalValueDetails?.[index]?.itemLookup;
    if (lookup?.method === 'identifier') {
        return JSON.stringify(['identifier', lookup.propertyId, lookup.identifierValue]);
    }
    const value = String(propertyEntry?.originalValues?.[index] ?? fallbackValue ?? '').trim();
    return value && JSON.stringify(['value', value]);
}

/**
 * Extract value details from Omeka S items, preserving useful metadata like source language.
 * @param {Object} item - Single Omeka S item object
 * @param {string|Object} keyOrKeyObj - Property key or key object with selectedAtField
 * @param {Object} [state] - Optional state object to apply transformations
 * @returns {Array<Object>} Array of value detail objects
 */
export function extractPropertyValueDetails(item, keyOrKeyObj, state = null) {
    const inferPropertyDatatypeFromId = (propertyId) => {
        if (!propertyId) {
            return null;
        }

        const monolingualPropertyIds = ['P1476', 'P1448', 'P1705', 'P2561', 'P1449', 'P1477', 'P1813', 'P1810', 'P1533'];
        const timePropertyIds = ['P571', 'P577', 'P569', 'P570', 'P580', 'P582', 'P585', 'P1619', 'P1249'];

        if (monolingualPropertyIds.includes(propertyId)) {
            return 'monolingualtext';
        }

        if (isExternalIdentifierProperty(propertyId)) {
            return 'external-id';
        }

        if (timePropertyIds.includes(propertyId)) {
            return 'time';
        }

        return null;
    };

    // Handle both string keys and key objects
    let key, selectedAtField, selectedObjectIndex, isCustomProperty, propertyDatatype, extractionMode, fieldProfile, includedSegments, guidedSourceMode, guidedManualText;
    if (typeof keyOrKeyObj === 'object' && keyOrKeyObj.key) {
        key = keyOrKeyObj.key;
        selectedAtField = keyOrKeyObj.selectedAtField;
        selectedObjectIndex = keyOrKeyObj.selectedObjectIndex;
        isCustomProperty = keyOrKeyObj.isCustomProperty === true;
        propertyDatatype = keyOrKeyObj.property?.datatype || inferPropertyDatatypeFromId(keyOrKeyObj.property?.id);
        extractionMode = keyOrKeyObj.extractionMode;
        fieldProfile = keyOrKeyObj.fieldProfile || null;
        includedSegments = keyOrKeyObj.includedSegments || null;
        guidedSourceMode = keyOrKeyObj.guidedSourceMode || null;
        guidedManualText = typeof keyOrKeyObj.guidedManualText === 'string'
            ? keyOrKeyObj.guidedManualText.trim()
            : '';
    } else {
        key = keyOrKeyObj;
    }
    
    // Check if this is a custom property
    if (!isCustomProperty && key) {
        isCustomProperty = key.startsWith('custom_');
    }
    
    // Special handling for custom properties - they generate values through transformations
    if (isCustomProperty) {
        
        // Custom properties don't extract from data, they generate through compose patterns
        // Return a placeholder value that will be transformed
        let extractedValues = [''];  // Empty string as base value for transformation
        
        // Apply transformations if state is provided
        if (state) {
            try {
                let propertyId;
                if (typeof keyOrKeyObj === 'object' && keyOrKeyObj.property && keyOrKeyObj.property.id) {
                    propertyId = keyOrKeyObj.property.id;
                }
                
                
                // Generate mapping ID to look up transformations
                if (propertyId) {
                    const mappingId = state.generateMappingId(
                        key,
                        propertyId,
                        selectedAtField,
                        selectedObjectIndex,
                        getSegmentSignatureForKey(typeof keyOrKeyObj === 'object' ? keyOrKeyObj : {})
                    );
                    const transformationBlocks = state.getTransformationBlocks(mappingId);
                    
                    
                    if (transformationBlocks && transformationBlocks.length > 0) {
                        // For custom properties, create per-item blocks with current item as sourceData
                        // This ensures each item uses its own data for field replacements
                        const enhancedBlocks = transformationBlocks.map(block => {
                            if (block.type === 'compose') {
                                // Always use current item as sourceData for compose transformations
                                // This ensures each item gets its own field values
                                return {
                                    ...block,
                                    config: {
                                        ...block.config,
                                        sourceData: item
                                    }
                                };
                            }
                            return block;
                        });
                        
                        
                        // Apply transformations
                        extractedValues = extractedValues.map(originalValue => {
                            const transformationResult = applyTransformationChain(originalValue, enhancedBlocks);
                            // Get the final transformed value
                            const finalValue = transformationResult[transformationResult.length - 1]?.value || originalValue;
                            return finalValue;
                        });
                    } else {
                    }
                } else {
                }
            } catch (error) {
                console.warn('[EXTRACT] Error applying transformations to custom property:', error);
            }
        } else {
        }
        
        return extractedValues.map(value => ({
            value,
            language: null,
            matchedPart: 'generated',
            resolvedMode: 'generated'
        }));
    }
    
    const prepareRawValue = (rawValue) => {
        if (key === 'o:resource_class') {
            return hydrateResourceClassValue(rawValue, keyOrKeyObj, state);
        }

        return rawValue;
    };

    // Helper function to extract value details from a single object
    const extractFromObject = (v) => {
        const preparedValue = prepareRawValue(v);
        const resolvedValue = resolveOmekaValue(preparedValue, {
            extractionMode,
            propertyDatatype,
            fieldProfile,
            selectedAtField,
            includedValueSources: keyOrKeyObj.includedValueSources,
            includedSegments
        });

        if (!resolvedValue || resolvedValue.value === null || resolvedValue.value === undefined || String(resolvedValue.value).trim() === '') {
            return null;
        }

        const targetValue = resolveWikidataTargetValue(resolvedValue, {
            key,
            propertyId: keyOrKeyObj.property?.id,
            propertyDatatype,
            automatic: !selectedAtField && (!extractionMode || extractionMode === 'auto')
        });
        if (!targetValue) return null;

        const { itemLookup, value } = targetValue;
        const directItem = itemLookup?.method === 'direct';

        return {
            ...targetValue,
            language: directItem ? null : resolvedValue.language ?? null,
            matchedPart: directItem ? '@id' : resolvedValue.matchedPart ?? null,
            resolvedMode: resolvedValue.resolvedMode ?? extractionMode ?? 'auto',
            sourceType: resolvedValue.sourceType ?? resolvedValue.valueSource ?? null,
            sourceKey: resolvedValue.sourceKey ?? resolvedValue.sourceType ?? resolvedValue.valueSource ?? null,
            sourceLabel: resolvedValue.sourceLabel ?? null,
            sourceDetail: resolvedValue.sourceDetail ?? null,
            segmentKey: resolvedValue.segmentKey ?? null,
            segmentLabel: resolvedValue.segmentLabel ?? null,
            segmentPreview: resolvedValue.segmentPreview ?? null,
            segmentKind: resolvedValue.segmentKind ?? null,
            dedupeKey: itemLookup?.method === 'identifier'
                ? JSON.stringify([resolvedValue.sourceKey, itemLookup.propertyId, itemLookup.identifierValue])
                : directItem
                ? `${resolvedValue.sourceKey}::${value}`
                : resolvedValue.dedupeKey ?? `${String(value).trim().toLowerCase()}::${resolvedValue.sourceKey ?? resolvedValue.sourceType ?? resolvedValue.valueSource ?? 'value'}`
        };
    };

    let extractedDetails;
    if (guidedSourceMode === 'manual_text' && guidedManualText) {
        extractedDetails = [{
            value: guidedManualText,
            language: null,
            matchedPart: 'manual',
            resolvedMode: 'manual',
            sourceType: 'literal',
            sourceKey: 'manual_text',
            sourceLabel: 'Manual text',
            sourceDetail: 'Manual instance-of text',
            segmentKey: 'literal::manual-instance-of',
            segmentLabel: 'Manual text values',
            segmentPreview: guidedManualText,
            segmentKind: 'literal',
            dedupeKey: `manual::${guidedManualText.trim().toLowerCase()}`
        }];
    } else {
        const value = item[key];
        if (!value) return [];

        // Handle different data structures
        if (Array.isArray(value)) {
            const valuesToExtract = Number.isInteger(selectedObjectIndex) && value[selectedObjectIndex] !== undefined
                ? [value[selectedObjectIndex]]
                : value;

            // Filter out null values to only include objects that have the requested field
            extractedDetails = valuesToExtract
                .map(v => extractFromObject(v))
                .filter(detail => detail && detail.value !== null);
        } else {
            const extracted = extractFromObject(value);
            extractedDetails = extracted !== null && extracted.value !== null ? [extracted] : [];
        }
    }

    const seenDedupeKeys = new Set();
    extractedDetails = extractedDetails.filter(detail => {
        const dedupeKey = detail.dedupeKey || `${String(detail.value).trim().toLowerCase()}::${detail.sourceKey || detail.sourceType || 'value'}`;
        if (seenDedupeKeys.has(dedupeKey)) {
            return false;
        }
        seenDedupeKeys.add(dedupeKey);
        return true;
    });
    
    // Apply transformations if state is provided
    if (state && extractedDetails.length > 0) {
        try {
            // Get property information for generating mapping ID
            let propertyId;
            if (typeof keyOrKeyObj === 'object' && keyOrKeyObj.property && keyOrKeyObj.property.id) {
                propertyId = keyOrKeyObj.property.id;
            }
            
            // Generate mapping ID to look up transformations
            const transformationBlocks = getApplicableTransformationBlocks(
                state,
                typeof keyOrKeyObj === 'object' ? keyOrKeyObj : null,
                key,
                propertyId,
                selectedAtField,
                selectedObjectIndex
            );

            if (transformationBlocks.length > 0) {
                // Apply transformations to each extracted value
                extractedDetails = extractedDetails.map(detail => {
                    const transformationResult = applyTransformationChain(detail.value, transformationBlocks);
                    const value = transformationResult[transformationResult.length - 1]?.value || detail.value;
                    if (value === detail.value) return detail;

                    return {
                        ...detail,
                        value,
                        itemLookup: null,
                        wasTransformed: true,
                        reviewMessage: getUrlReviewMessage(value, propertyDatatype)
                    };
                });
            }
        } catch (error) {
            console.warn('Error applying transformations to extracted values:', error);
            // Return original values if transformation fails
        }
    }
    
    return extractedDetails;
}

/**
 * Combine and sort all properties (mapped and manual) to prioritize label, description, aliases, and instance of
 */
function buildTemplateDisplayLabelMap(resourceTemplates = [], selectedTemplateIds = []) {
    const selectedIdSet = new Set((selectedTemplateIds || []).map(id => String(id)));
    const displayLabelByTerm = new Map();

    (resourceTemplates || []).forEach(template => {
        if (!selectedIdSet.has(String(template['o:id']))) {
            return;
        }

        const templateProperties = Array.isArray(template['o:resource_template_property'])
            ? template['o:resource_template_property']
            : [];

        templateProperties.forEach(templateProperty => {
            const term = templateProperty?.['o:property']?.['o:term'];
            const alternateLabel = typeof templateProperty?.['o:alternate_label'] === 'string'
                ? templateProperty['o:alternate_label'].trim()
                : '';
            const propertyLabel = typeof templateProperty?.['o:property']?.['o:label'] === 'string'
                ? templateProperty['o:property']['o:label'].trim()
                : '';

            if (!term || displayLabelByTerm.has(term)) {
                return;
            }

            displayLabelByTerm.set(term, alternateLabel || propertyLabel || null);
        });
    });

    return displayLabelByTerm;
}

export function combineAndSortProperties(mappedKeys, manualProperties = [], options = {}) {
    const getMappedPropertyPriority = (item) => {
        if (item.type !== 'mapped') {
            return 10;
        }

        const propertyId = item.data?.property?.id;
        if (propertyId === 'label') {
            return 0;
        }
        if (propertyId === 'P31') {
            return 1;
        }
        return 5;
    };

    const getSortIndex = (item) => {
        if (item.type === 'mapped') {
            return item.data?.sortIndex ?? Number.MAX_SAFE_INTEGER;
        }
        return Number.MAX_SAFE_INTEGER;
    };

    // Create array with mapped and manual properties
    const allProperties = [];
    const templateDisplayLabelByTerm = buildTemplateDisplayLabelMap(
        options.resourceTemplates,
        options.selectedTemplateIds
    );
    
    // Add mapped properties with a type indicator
    mappedKeys.forEach((keyObj, index) => {
        const enrichedKeyObj = keyObj?.templateDisplayLabel || keyObj?.templateAlternateLabel
            ? keyObj
            : {
                ...keyObj,
                templateDisplayLabel: templateDisplayLabelByTerm.get(keyObj?.key) || keyObj?.templateDisplayLabel || null
            };
        allProperties.push({
            type: 'mapped',
            data: enrichedKeyObj,
            originalIndex: index
        });
    });
    
    // Add manual properties with a type indicator
    manualProperties.forEach((manualProp, index) => {
        allProperties.push({
            type: 'manual',
            data: manualProp,
            originalIndex: index
        });
    });
    
    // Sort the array
    return allProperties.sort((a, b) => {
        const aPriority = getMappedPropertyPriority(a);
        const bPriority = getMappedPropertyPriority(b);
        if (aPriority !== bPriority) {
            return aPriority - bPriority;
        }

        const aSortIndex = getSortIndex(a);
        const bSortIndex = getSortIndex(b);
        if (aSortIndex !== bSortIndex) {
            return aSortIndex - bSortIndex;
        }
        
        // If same priority, maintain original order
        return a.originalIndex - b.originalIndex;
    });
}

/**
 * Load mock data for testing purposes
 * Note: This function will need to be called with state and initializeReconciliation function from orchestrator
 */
export function createMockDataLoader(state, initializeReconciliation) {
    return function loadMockDataForTesting() {
        
        const mockItems = getMockItemsData();
        const mockMapping = getMockMappingData();
        
        // Update state with mock data
        state.loadMockData(mockItems, mockMapping);
        
        
        // Initialize reconciliation with mock data
        setTimeout(() => {
            initializeReconciliation();
        }, 100);
    };
}

/**
 * Get original key information for a property
 */
export function createOriginalKeyInfoGetter(reconciliationData, state) {
    return function getOriginalKeyInfo(itemId, property) {
        // Get the original key name from the source data
        const originalData = reconciliationData[itemId]?.originalData;
        
        // Try to get the correct linked data URI from mapping information
        const currentState = state.getState();
        const mappedKeys = currentState.mappings?.mappedKeys || [];
        const mappingInfo = mappedKeys.find(keyObj => 
            (typeof keyObj === 'string' ? keyObj : keyObj.key) === property
        );
        
        let lodUri;
        if (mappingInfo && mappingInfo.linkedDataUri) {
            // Use the correct linked data URI from the mapping
            lodUri = mappingInfo.linkedDataUri;
        } else {
            // Fallback: try to extract from original data or generate generic URI
            lodUri = generateLodUri(property, originalData);
        }
        
        return {
            keyName: property,
            lodUri: lodUri
        };
    };
}

/**
 * Generate a LOD URI for the original key
 */
export function generateLodUri(property, originalData) {
    // Try to extract URI from the original data structure
    if (originalData && originalData[property]) {
        const value = originalData[property];
        
        // Check if it's an Omeka S structure with URI
        if (Array.isArray(value) && value[0] && value[0]['@id']) {
            return value[0]['@id'];
        } else if (typeof value === 'object' && value['@id']) {
            return value['@id'];
        }
    }
    
    // Fallback: create a generic ontology URI
    return `http://purl.org/dc/terms/${property}`;
}

/**
 * Determine why Wikidata item is required for this reconciliation
 */
export function createReconciliationRequirementReasonGetter(state, getPropertyDisplayInfo) {
    return function getReconciliationRequirementReason(property) {
        // Check if requirement comes from Entity Schema vs property constraint
        const currentState = state.getState();
        const entitySchemas = currentState.mappings?.entitySchemas || [];
        
        let reason = {
            explanation: "This property requires a Wikidata item to maintain linked data integrity.",
            links: []
        };
        
        // Check if this property is part of an Entity Schema
        if (entitySchemas.length > 0) {
            reason.explanation = "This property is required by the selected Entity Schema to be a Wikidata item.";
            reason.links.push(
                ...entitySchemas.map(schema => ({
                    label: `Entity Schema: ${schema.label || schema.id}`,
                    url: `https://www.wikidata.org/wiki/EntitySchema:${schema.id}`
                }))
            );
        }
        
        // Add property-specific investigation link
        const propertyInfo = getPropertyDisplayInfo(property);
        reason.links.push({
            label: `Property: ${propertyInfo.label} (${propertyInfo.pid})`,
            url: propertyInfo.wikidataUrl
        });
        
        return reason;
    };
}

/**
 * Validate reconciliation initialization requirements
 * Checks for required mappings, keys, and data availability
 */
export function validateReconciliationRequirements(currentState) {
    // Check for mapped keys
    if (!currentState.mappings || !currentState.mappings.mappedKeys || !currentState.mappings.mappedKeys.length) {
        return {
            isValid: false,
            error: 'No mapped keys available for reconciliation',
            details: currentState.mappings
        };
    }
    
    // Pre-filter check: ensure we have keys that exist in the current dataset
    const availableMappedKeys = currentState.mappings.mappedKeys.filter(keyObj => !keyObj.notInCurrentDataset);
    if (availableMappedKeys.length === 0) {
        return {
            isValid: false,
            error: 'No mapped keys are available in the current dataset for reconciliation',
            details: 'All mapped keys are from a different dataset or not present in current data'
        };
    }
    
    // Check for fetched data
    if (!currentState.fetchedData) {
        return {
            isValid: false,
            error: 'No fetched data available for reconciliation',
            details: currentState.fetchedData
        };
    }
    
    return {
        isValid: true,
        availableMappedKeys
    };
}

/**
 * Initialize reconciliation data structure
 * Creates the complex reconciliation data structure for all items and properties
 * @param {Array} data - Array of Omeka S items
 * @param {Array} mappedKeys - Array of mapped key objects
 * @param {Array} manualProperties - Array of manual properties
 * @param {Object} [state] - Optional state object for applying transformations
 */
export function initializeReconciliationDataStructure(data, mappedKeys, state = null) {
    const reconciliationData = {};

    data.forEach((item, index) => {
        const itemId = `item-${index}`;
        reconciliationData[itemId] = {
            originalData: item,
            properties: {}
        };

        mappedKeys.forEach(keyObj => {
            const propertyEntry = createPropertyReconciliationEntry(item, keyObj, state);
            reconciliationData[itemId].properties[propertyEntry.mappingId] = propertyEntry;
        });

    });

    return reconciliationData;
}

/**
 * Intelligently merges existing reconciliation data with new property mappings
 * Preserves existing reconciliation work while adding support for new properties
 * 
 * @param {Object} existingReconciliationData - Current reconciliation data to preserve
 * @param {Array} data - Array of Omeka S items
 * @param {Array} currentMappedKeys - All current mapped keys (existing + new)
 * @param {Object} [state] - Optional state object for applying transformations
 * @returns {Object} Merged reconciliation data with preserved existing work and new properties
 */
function migrateLookupFingerprint(existingEntry, freshEntry) {
    const previousDetails = existingEntry.originalValueDetails;
    if (!Array.isArray(previousDetails) || previousDetails.length !== freshEntry.originalValueDetails.length) {
        return existingEntry.valueFingerprint;
    }

    return createValueFingerprint(previousDetails.map((detail, index) => {
        const fresh = freshEntry.originalValueDetails[index];
        if (!detail || detail.itemLookup || fresh.itemLookup?.method !== 'identifier' || detail.originalUrl !== fresh.originalUrl) return detail;

        const usedPreselectedQid = detail.itemMatch?.propertyId === fresh.itemLookup.propertyId && detail.itemMatch.id === detail.value;
        return {
            ...detail,
            itemLookup: fresh.itemLookup,
            ...(usedPreselectedQid && { value: fresh.value, language: fresh.language })
        };
    }));
}

export function mergeReconciliationData(existingReconciliationData, data, currentMappedKeys, state = null) {
    const mergedData = {};

    data.forEach((item, index) => {
        const itemId = `item-${index}`;
        const existingItemData = existingReconciliationData?.[itemId];

        mergedData[itemId] = {
            originalData: item,
            properties: {}
        };

        currentMappedKeys.forEach(keyObj => {
            const freshEntry = createPropertyReconciliationEntry(item, keyObj, state);
            const existingEntry = existingItemData?.properties?.[freshEntry.mappingId];
            const canPreserveExistingEntry = existingEntry
                && (
                    (existingEntry.mappingSignature === freshEntry.mappingSignature
                        && migrateLookupFingerprint(existingEntry, freshEntry) === freshEntry.valueFingerprint)
                    || (!existingEntry.mappingSignature
                        && JSON.stringify(existingEntry.originalValues || []) === JSON.stringify(freshEntry.originalValues || []))
                )
                && Array.isArray(existingEntry.reconciled)
                && existingEntry.reconciled.length === freshEntry.reconciled.length;

            if (canPreserveExistingEntry) {
                freshEntry.reconciled = existingEntry.reconciled;
                freshEntry.references = existingEntry.references || [];
            }

            mergedData[itemId].properties[freshEntry.mappingId] = freshEntry;
        });
    });

    return mergedData;
}

/**
 * Detect if reconciliation data is in old format (using keyName as keys)
 * @param {Object} reconciliationData - The reconciliation data to check
 * @returns {boolean} True if data is in old format, false if already migrated
 */
export function isOldFormatReconciliationData(reconciliationData) {
    if (!reconciliationData || Object.keys(reconciliationData).length === 0) {
        return false; // Empty data is not old format
    }

    // Check if any property in the data structure doesn't have mappingId
    for (const itemData of Object.values(reconciliationData)) {
        if (itemData.properties) {
            for (const propData of Object.values(itemData.properties)) {
                // Old format: doesn't have mappingId field
                // New format: has mappingId field
                if (!propData.mappingId) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * Migrate reconciliation data from old format to new format
 * Old format: properties keyed by keyName
 * New format: properties keyed by mappingId
 *
 * @param {Object} oldReconciliationData - Reconciliation data in old format
 * @param {Array} currentMappedKeys - Current mapped keys with property information
 * @param {Object} state - State object with generateMappingId function
 * @returns {Object} Migrated reconciliation data in new format
 */
export function migrateReconciliationData(oldReconciliationData, currentMappedKeys, state) {
    const migratedData = {};

    Object.keys(oldReconciliationData).forEach(itemId => {
        const itemData = oldReconciliationData[itemId];
        migratedData[itemId] = {
            originalData: itemData.originalData,
            properties: {}
        };

        // For each property in the old data (keyed by keyName)
        Object.keys(itemData.properties).forEach(keyName => {
            const propData = itemData.properties[keyName];

            // Find the corresponding keyObj from currentMappedKeys
            const keyObj = currentMappedKeys.find(k =>
                (typeof k === 'string' ? k : k.key) === keyName
            );

            if (keyObj && typeof keyObj === 'object' && keyObj.property) {
                // Generate the new mappingId
                const mappingId = state.generateMappingId(
                    keyName,
                    keyObj.property.id,
                    keyObj.selectedAtField,
                    keyObj.selectedObjectIndex,
                    getSegmentSignatureForKey(keyObj)
                );

                // Migrate the property data to use mappingId as key
                migratedData[itemId].properties[mappingId] = {
                    ...propData,
                    keyName: keyName,  // Add keyName field if missing
                    mappingId: mappingId  // Add mappingId field
                };
            } else {
                // If we can't find the keyObj, keep using keyName as mappingId
                // This handles edge cases where mappings have changed
                migratedData[itemId].properties[keyName] = {
                    ...propData,
                    keyName: keyName,
                    mappingId: keyName
                };
            }
        });
    });

    return migratedData;
}
