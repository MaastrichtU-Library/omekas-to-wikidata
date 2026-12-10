/**
 * Batch Processing Module
 * Handles batch reconciliation, auto-acceptance, and processing automation
 * @module reconciliation/core/batch-processor
 */

import { detectPropertyType, getInputFieldConfig, standardizeDateInput } from '../../utils/property-types.js';
import { isDateValue, tryReconciliationApi, tryDirectWikidataSearch } from './entity-matcher.js';
import { resolveItemCandidates } from '../../utils/identifier-resolver.js';
import { isWebUrl } from '../../mapping/core/value-parts.js';
import { showMessage } from '../../ui/components.js';

async function findBatchMatches(job) {
    const { itemLookup, value, propertyMetadata, property } = job;
    const exact = await resolveItemCandidates(itemLookup);
    if (exact.matches.length) {
        return exact.incomplete ? exact.matches.map(match => ({ ...match, bulkReviewOnly: true })) : exact.matches;
    }
    if (isWebUrl(value)) return [];

    let matches = await tryReconciliationApi(value, getResolvedPropertyObject(propertyMetadata) || property, []);
    if (!matches?.length) matches = await tryDirectWikidataSearch(value);
    return itemLookup ? matches?.map(match => ({
        ...match, requiresReview: true, bulkReviewOnly: exact.status === 'unavailable'
    })) : matches;
}

function getResolvedPropertyObject(propertyMetadata) {
    if (!propertyMetadata || typeof propertyMetadata !== 'object') {
        return null;
    }

    if (propertyMetadata.property && typeof propertyMetadata.property === 'object') {
        return propertyMetadata.property;
    }

    return propertyMetadata;
}

function getResolvedPropertyType(propertyName, propertyMetadata) {
    const resolvedProperty = getResolvedPropertyObject(propertyMetadata);

    if (resolvedProperty?.datatype) {
        return resolvedProperty.datatype;
    }

    if (propertyMetadata?.propertyType) {
        return propertyMetadata.propertyType;
    }

    return detectPropertyType(propertyName);
}

/**
 * Check if an error is retryable based on error message patterns
 * Determines whether a failed reconciliation operation should be retried
 * @param {Error} error - The error object to analyze
 * @returns {boolean} True if the error indicates a retryable condition (network, timeout, etc.)
 */
function isRetryableError(error) {
    const retryableMessages = [
        'timeout',
        'rate limited',
        'server error',
        'fetch',
        'network',
        'temporarily disabled'
    ];
    
    return retryableMessages.some(msg => 
        error.message.toLowerCase().includes(msg)
    );
}

/**
 * Store reconciliation error with enhanced metadata in the reconciliation data structure
 * Ensures proper data structure initialization and stores detailed error information
 * @param {Object} job - Reconciliation job object containing itemId, property, valueIndex, value
 * @param {Object} errorInfo - Error information with message, attempts, and retry status
 * @param {Object} reconciliationData - Main reconciliation data storage object
 */
function storeReconciliationError(job, errorInfo, reconciliationData) {

    const mappingId = job.mappingId || job.property; // Use mappingId from job

    // Ensure data structure exists
    if (!reconciliationData[job.itemId]) {
        reconciliationData[job.itemId] = { properties: {} };
    }
    if (!reconciliationData[job.itemId].properties[mappingId]) {
        reconciliationData[job.itemId].properties[mappingId] = {
            reconciled: [],
            references: []
        };
    }
    if (!reconciliationData[job.itemId].properties[mappingId].reconciled[job.valueIndex]) {
        reconciliationData[job.itemId].properties[mappingId].reconciled[job.valueIndex] = {};
    }

    // Store enhanced error information
    reconciliationData[job.itemId].properties[mappingId].reconciled[job.valueIndex] = {
        status: 'error',
        value: job.value,
        error: errorInfo.message,
        timestamp: errorInfo.timestamp,
        retryable: errorInfo.retryable,
        matches: [] // Empty matches array to indicate error state
    };
}

/**
 * Update cell display to show error state with appropriate visual indicators
 * Updates the UI to reflect reconciliation errors and retry options
 * @param {string} itemId - ID of the item containing the errored cell
 * @param {string} property - Property name that encountered the error
 * @param {number} valueIndex - Index of the specific value that errored
 * @param {Object} errorInfo - Error information object with message and retry status
 */
function updateCellDisplayWithError(itemId, mappingId, valueIndex, errorInfo) {
    const cellSelector = `[data-item-id="${itemId}"][data-mapping-id="${mappingId}"]`;
    const cell = document.querySelector(cellSelector);
    
    if (cell) {
        const allValueElements = cell.querySelectorAll('.property-value');
        const valueElement = allValueElements.length > 1 ? allValueElements[valueIndex] : allValueElements[0];
        
        if (valueElement) {
            valueElement.dataset.status = 'error';
            
            const statusSpan = valueElement.querySelector('.value-status');
            if (statusSpan) {
                if (errorInfo.retryable) {
                    statusSpan.textContent = '⚠️ Error - Click to retry';
                    statusSpan.className = 'value-status error retryable';
                    statusSpan.title = `Retryable error: ${errorInfo.message}`;
                } else {
                    statusSpan.textContent = '❌ Error - Click to reconcile';
                    statusSpan.className = 'value-status error';
                    statusSpan.title = `Error: ${errorInfo.message}`;
                }
            }
            
            // Add error styling
            valueElement.classList.remove('checking', 'high-confidence-match', 'partial-match', 'low-confidence-match');
            valueElement.classList.add('reconciliation-error');
        }
    }
}

/**
 * Create batch auto-acceptance processor for high-confidence reconciliation matches
 * Factory function that creates a processor capable of automatically accepting matches
 * that meet specified confidence thresholds, reducing manual review workload
 * @param {Object} dependencies - Dependency injection object containing required functions
 * @param {Function} dependencies.extractPropertyValueDetails - Function to extract values and lookup details from items
 * @param {Function} dependencies.markCellAsReconciled - Function to mark cells as reconciled
 * @param {Function} dependencies.storeAllMatches - Function to store reconciliation matches
 * @param {Function} dependencies.storeEmptyMatches - Function to store empty match results
 * @returns {Function} Batch processor function for auto-accepting high-confidence matches
 */
export function createBatchAutoAcceptanceProcessor(dependencies) {
    const {
        extractPropertyValueDetails,
        markCellAsReconciled,
        storeAllMatches,
        storeEmptyMatches,
        updateCellQueueStatus,
        updateCellLoadingState,
        updateCellDisplayAsNoMatches,
        updateProceedButton,
        reconciliationData,
        state
    } = dependencies;

    return async function performBatchAutoAcceptance(data, mappedKeys) {
        const batchJobs = [];
        let autoAcceptedCount = 0;
        
        // Collect all values that need checking
        data.forEach((item, index) => {
            const itemId = `item-${index}`;
            mappedKeys.forEach(keyObj => {
                const keyName = typeof keyObj === 'string' ? keyObj : keyObj.key;
                const mappingId = keyObj?.mappingId || keyName;
                const propertyMetadata = keyObj?.property || keyObj || null;
                const values = extractPropertyValueDetails(item, keyObj, state);

                values.forEach(({ value, itemLookup }, valueIndex) => {
                    batchJobs.push({
                        itemId,
                        property: keyName,
                        mappingId,  // NEW: Add mappingId to job
                        propertyMetadata,
                        valueIndex,
                        value,
                        itemLookup
                    });
                });
            });
        });
        
        // Group by property to batch API calls efficiently
        const batchByProperty = new Map();
        const dateValues = [];
        
        batchJobs.forEach(job => {
            const propertyType = getResolvedPropertyType(job.property, job.propertyMetadata);
            const inputConfig = getInputFieldConfig(propertyType);
            
            // Handle dates immediately (no API call needed)
            if (propertyType === 'time' ||
                (propertyType !== 'wikibase-item' && propertyType !== 'external-id' && isDateValue(job.value))) {
                // Standardize the date and detect precision
                const standardized = standardizeDateInput(job.value);
                
                dateValues.push({
                    ...job,
                    autoAcceptResult: {
                        type: 'custom',
                        value: standardized.date || job.value,
                        datatype: 'time',
                        qualifiers: {
                            autoAccepted: true,
                            reason: 'date value',
                            precision: standardized.precision,
                            displayValue: standardized.displayValue
                        }
                    }
                });
            } 
            // Group API-requiring properties
            else if (inputConfig.requiresReconciliation) {
                if (!batchByProperty.has(job.property)) {
                    batchByProperty.set(job.property, []);
                }
                batchByProperty.get(job.property).push(job);
            }
        });
        
        // Auto-accept all date values first
        dateValues.forEach(job => {
            updateCellQueueStatus(job.itemId, job.mappingId, job.valueIndex, 'processing');
            markCellAsReconciled(
                { itemId: job.itemId, property: job.property, mappingId: job.mappingId, valueIndex: job.valueIndex },
                job.autoAcceptResult
            );
            autoAcceptedCount++;
        });
        
        // Process each property group with enhanced error recovery and rate limiting
        let propertyIndex = 0;
        const totalProperties = batchByProperty.size;
        
        for (const [property, jobs] of batchByProperty) {
            propertyIndex++;
            
            // Add inter-property delay to prevent API rate limiting
            if (propertyIndex > 1) {
                const interPropertyDelay = Math.min(500 + (propertyIndex * 100), 2000); // Progressive delay, max 2s
                await new Promise(resolve => setTimeout(resolve, interPropertyDelay));
            }
            
            // Create batch promises for all jobs in this property
            const batchPromises = jobs.map(async (job) => {
                try {
                    updateCellQueueStatus(job.itemId, job.mappingId, job.valueIndex, 'queued');
                    
                    const matches = await findBatchMatches(job);
                    
                    if (matches && matches.length > 0) {
                        const bestMatch = matches[0];
                        
                        // Auto-accept 100% confidence matches
                        if (bestMatch.score >= 100 && !bestMatch.requiresReview) {
                            return {
                                ...job,
                                autoAcceptResult: {
                                    type: 'wikidata',
                                    id: bestMatch.id,
                                    label: bestMatch.name,
                                    description: bestMatch.description,
                                    qualifiers: {
                                        autoAccepted: true,
                                        reason: '100% confidence match',
                                        score: bestMatch.score
                                    }
                                }
                            };
                        } else {
                            // Store matches for manual review
                            return {
                                ...job,
                                allMatches: matches,
                                bestMatch: bestMatch
                            };
                        }
                    }
                    
                    return { ...job, noMatches: true }; // No matches found
                    
                } catch (error) {
                    console.error(`❌ Batch reconciliation error for "${job.value}" in property ${property}:`, error);
                    
                    // Enhanced error storage with retry capability
                    return {
                        ...job,
                        error: {
                            message: error.message,
                            timestamp: new Date().toISOString(),
                            retryable: isRetryableError(error)
                        }
                    };
                }
            });
            
            // Wait for all reconciliation calls for this property with controlled concurrency
            const batchSize = 3; // Reduced batch size for better stability
            const propertySuccessCount = { success: 0, error: 0, noMatches: 0 };
            
            for (let i = 0; i < batchPromises.length; i += batchSize) {
                const batchPromiseSlice = batchPromises.slice(i, i + batchSize);
                const batchJobSlice = jobs.slice(i, i + batchSize);
                
                // Mark current batch as processing
                batchJobSlice.forEach(job => {
                    updateCellQueueStatus(job.itemId, job.mappingId, job.valueIndex, 'processing');
                    updateCellLoadingState(job.itemId, job.mappingId, job.valueIndex, true);
                });

                const results = await Promise.all(batchPromiseSlice);

                // Process results with enhanced error handling
                results.forEach((result, index) => {
                    const job = batchJobSlice[index];

                    // Always clear loading and queue state first
                    updateCellLoadingState(job.itemId, job.mappingId, job.valueIndex, false);
                    updateCellQueueStatus(job.itemId, job.mappingId, job.valueIndex, 'clear');

                    if (result.error) {
                        // Handle errors with improved state management
                        propertySuccessCount.error++;
                        storeReconciliationError(job, result.error, reconciliationData);
                        updateCellDisplayWithError(job.itemId, job.mappingId, job.valueIndex, result.error);
                    } else if (result.autoAcceptResult) {
                        // Auto-accept 100% matches
                        propertySuccessCount.success++;
                        markCellAsReconciled(
                            { itemId: result.itemId, property: result.property, mappingId: result.mappingId, valueIndex: result.valueIndex },
                            result.autoAcceptResult
                        );
                        autoAcceptedCount++;
                    } else if (result.allMatches) {
                        // Store all matches for display
                        propertySuccessCount.success++;
                        storeAllMatches(
                            { itemId: result.itemId, property: result.property, mappingId: result.mappingId, valueIndex: result.valueIndex },
                            result.allMatches,
                            result.bestMatch
                        );
                    } else {
                        // No matches found - store empty matches array and set to pending
                        propertySuccessCount.noMatches++;
                        storeEmptyMatches({ itemId: job.itemId, property: job.property, mappingId: job.mappingId, valueIndex: job.valueIndex });
                        updateCellDisplayAsNoMatches(job.itemId, job.mappingId, job.valueIndex);
                    }
                });
                
                // Progressive delay between batches based on error rate
                if (i + batchSize < batchPromises.length) {
                    const errorRate = propertySuccessCount.error / (propertySuccessCount.success + propertySuccessCount.error + propertySuccessCount.noMatches);
                    const delay = errorRate > 0.5 ? 200 : 100; // Longer delay if high error rate
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
            
            // Log property completion stats
        }
        
        // Update proceed button
        updateProceedButton();
    };
}

/**
 * Reconcile a field or confirm values with just one available result.
 */
export function createColumnReconciliationProcessor(dependencies) {
    const {
        extractPropertyValueDetails,
        markCellAsReconciled,
        storeAllMatches,
        storeEmptyMatches,
        updateCellLoadingState,
        updateCellDisplayAsNoMatches,
        updateProceedButton,
        reconciliationData,
        state
    } = dependencies;
    const activeMappings = new Set();
    const isSettled = entry => ['reconciled', 'skipped', 'no-item'].includes(entry?.status);

    return async function reconcileColumn(property, keyObj, data, { confirmSingle = false, button } = {}) {
        const mappingId = keyObj?.mappingId || property;
        if (activeMappings.has(mappingId)) return;
        activeMappings.add(mappingId);

        const buttons = [...(button?.parentElement?.querySelectorAll('button') || [])];
        const initialText = button?.textContent;
        buttons.forEach(control => { control.disabled = true; });
        if (button) button.textContent = confirmSingle ? 'Confirming…' : 'Searching…';
        try {
            const isLabel = keyObj?.property?.id === 'label';
            const defaultLanguage = isLabel ? state.getState().labelLanguage : null;
            const jobs = data.flatMap((item, index) => {
                const itemId = `item-${index}`;
                return extractPropertyValueDetails(item, keyObj, state).map((detail, valueIndex) => ({
                    ...detail, itemId, mappingId, property, propertyMetadata: keyObj?.property || keyObj, valueIndex
                }));
            }).filter(job => job.value?.trim());

            const getEntry = job => reconciliationData[job.itemId]?.properties?.[mappingId]?.reconciled?.[job.valueIndex];
            const pending = jobs.filter(job => !isSettled(getEntry(job)));
            let confirmed = 0;
            for (let i = 0; i < pending.length; i += 5) {
                await Promise.all(pending.slice(i, i + 5).map(async job => {
                    const { itemId, valueIndex, value, language } = job;
                    if (isSettled(getEntry(job))) return;
                    const cellInfo = { itemId, property, mappingId, valueIndex };
                    if (isLabel) {
                        const code = language || defaultLanguage?.code;
                        if (!code) return;
                        markCellAsReconciled(cellInfo, {
                            type: 'custom', datatype: 'monolingualtext', value, language: code,
                            languageLabel: language || defaultLanguage?.label || code
                        });
                        confirmed++;
                        return;
                    }

                    try {
                        updateCellLoadingState(itemId, mappingId, valueIndex, true);
                        const stored = getEntry(job)?.matches;
                        const matches = confirmSingle && stored?.length ? stored : await findBatchMatches(job);
                        if (isSettled(getEntry(job))) return;
                        const bestMatch = matches?.[0];

                        const shouldConfirm = confirmSingle
                            ? matches?.length === 1 && !bestMatch.bulkReviewOnly
                            : bestMatch?.score >= 100 && !bestMatch.requiresReview;
                        if (shouldConfirm) {
                            markCellAsReconciled(cellInfo, {
                                type: 'wikidata', id: bestMatch.id, label: bestMatch.label || bestMatch.name,
                                description: bestMatch.description,
                                ...(!confirmSingle && {
                                    qualifiers: {
                                        autoAccepted: true,
                                        reason: '100% confidence match',
                                        score: bestMatch.score
                                    }
                                })
                            });
                            confirmed++;
                        } else if (bestMatch) {
                            storeAllMatches(cellInfo, matches, bestMatch);
                        } else {
                            storeEmptyMatches(cellInfo);
                            updateCellDisplayAsNoMatches(itemId, mappingId, valueIndex);
                        }
                    } catch (error) {
                        if (isSettled(getEntry(job))) return;
                        const errorInfo = { message: error.message, timestamp: Date.now(), retryable: isRetryableError(error) };
                        storeReconciliationError(job, errorInfo, reconciliationData);
                        updateCellDisplayWithError(itemId, mappingId, valueIndex, errorInfo);
                    } finally {
                        updateCellLoadingState(itemId, mappingId, valueIndex, false);
                    }
                }));
            }
            if (confirmSingle) {
                const remaining = pending.filter(job => !isSettled(getEntry(job))).length;
                showMessage(`${confirmed} confirmed · ${remaining} left to review`, confirmed ? 'success' : 'info');
            }
            updateProceedButton();
        } catch (error) {
            console.error('Unable to complete field reconciliation:', error);
            showMessage('Field review could not finish. Try again or review the remaining values individually.', 'error');
        } finally {
            activeMappings.delete(mappingId);
            buttons.forEach(control => { control.disabled = false; });
            if (button) button.textContent = initialText;
        }
    };
}

/**
 * Create next unprocessed cell reconciler with enhanced error handling
 */
export function createNextUnprocessedCellReconciler(dependencies) {
    const { calculateCurrentProgress, state, updateProceedButton, reconciliationData } = dependencies;

    return function reconcileNextUnprocessedCell() {
        // Find first pending or error cell (prioritize pending, then retryable errors)
        let nextCell = document.querySelector('.property-value[data-status="pending"]');
        
        if (!nextCell) {
            // Look for retryable errors if no pending cells
            nextCell = document.querySelector('.property-value[data-status="error"] .value-status.retryable');
            if (nextCell) {
                nextCell = nextCell.closest('.property-value');
            }
        }
        
        if (!nextCell) {
            // Look for any error cells if no retryable errors
            nextCell = document.querySelector('.property-value[data-status="error"]');
        }
        
        if (nextCell) {
            nextCell.click();
        } else {
            // All cells processed - calculate progress and update state
            
            if (reconciliationData && Object.keys(reconciliationData).length > 0) {
                const progress = calculateCurrentProgress();
                state.updateState('reconciliationProgress', progress);
                
            }
            updateProceedButton();
        }
    };
}

/**
 * Simple getter for auto-advance setting
 */
export function createAutoAdvanceSettingGetter(autoAdvanceSetting) {
    return function getAutoAdvanceSetting() {
        return autoAdvanceSetting;
    };
}

/**
 * Set up auto-advance toggle UI
 */
export function createAutoAdvanceToggleSetup(autoAdvanceSetting) {
    return function setupAutoAdvanceToggle() {
        const autoAdvanceCheckbox = document.getElementById('auto-advance');
        if (autoAdvanceCheckbox) {
            autoAdvanceCheckbox.addEventListener('change', (e) => {
                autoAdvanceSetting = e.target.checked;
            });
        }
    };
}
