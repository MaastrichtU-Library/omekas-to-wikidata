/**
 * Entity Matching Engine Module
 * Core reconciliation algorithms and entity matching logic
 * @module reconciliation/core/entity-matcher
 */

import { getConstraintBasedTypes, buildContextualProperties, scoreMatchWithConstraints, getConstraintSummary } from '../../utils/constraint-helpers.js';
import { createElement } from '../../ui/components.js';
import { getWikidataSearchQueries, searchWikidataItems } from '../../utils/wikidata-search.js';

/**
 * Check if a value appears to be a date
 */
export function isDateValue(value) {
    if (!value || typeof value !== 'string') {
        return false;
    }
    
    const trimmedValue = value.trim();
    
    // Common date patterns
    const datePatterns = [
        /^\d{4}$/,                              // Year only (e.g., "2023")
        /^\d{4}-\d{2}$/,                        // Year-month (e.g., "2023-06") 
        /^\d{4}-\d{2}-\d{2}$/,                  // ISO date (e.g., "2023-06-15")
        /^\d{1,2}\/\d{1,2}\/\d{4}$/,           // US format (e.g., "6/15/2023")
        /^\d{1,2}-\d{1,2}-\d{4}$/,             // Dash format (e.g., "15-6-2023")
        /^\d{1,2}\.\d{1,2}\.\d{4}$/,           // Dot format (e.g., "15.6.2023")
        /^\d{4}s$/,                             // Decade (e.g., "1990s")
        /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}$/i, // "June 15, 2023"
        /^\d{1,2}\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}$/i, // "15 June 2023"
        /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},?\s+\d{4}$/i, // "Jun 15, 2023"
        /^\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}$/i, // "15 Jun 2023"
        /^(early|mid|late)\s+\d{4}s?$/i,        // "early 2000s", "mid 1990s"
        /^c\.\s*\d{4}$/i,                       // "c. 2000" (circa)
        /^circa\s+\d{4}$/i,                     // "circa 2000"
        /^\d{4}-\d{4}$/,                        // Date range (e.g., "1990-1995")
        /^\d{4}\/\d{4}$/,                       // Date range with slash (e.g., "1990/1995")
    ];
    
    // Test against patterns
    for (const pattern of datePatterns) {
        if (pattern.test(trimmedValue)) {
            return true;
        }
    }
    
    // Try parsing with Date constructor as fallback
    const parsed = new Date(trimmedValue);
    return !isNaN(parsed.getTime()) && trimmedValue.length > 3; // Avoid matching single numbers
}

/**
 * Escape HTML characters in text
 */
export function escapeHtml(text) {
    if (text === undefined || text === null) {
        return '';
    }
    const div = createElement('div');
    div.textContent = String(text);
    return div.innerHTML;
}

// Circuit breaker state for API health monitoring
const circuitBreaker = {
    primaryApiFailures: 0,
    fallbackApiFailures: 0,
    lastFailureTime: 0,
    maxFailures: 5,
    resetTimeMs: 60000 // 1 minute
};

/**
 * Sleep utility for retry delays
 */
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Create a fetch request with timeout
 */
function fetchWithTimeout(url, options, timeoutMs = 30000) {
    return Promise.race([
        fetch(url, options),
        new Promise((_, reject) => 
            setTimeout(() => reject(new Error('Request timeout')), timeoutMs)
        )
    ]);
}

/**
 * Check if circuit breaker should block API calls
 */
function shouldSkipApi(apiType) {
    const now = Date.now();
    const failures = apiType === 'primary' ? circuitBreaker.primaryApiFailures : circuitBreaker.fallbackApiFailures;
    
    // Reset circuit breaker if enough time has passed
    if (now - circuitBreaker.lastFailureTime > circuitBreaker.resetTimeMs) {
        circuitBreaker.primaryApiFailures = 0;
        circuitBreaker.fallbackApiFailures = 0;
        return false;
    }
    
    return failures >= circuitBreaker.maxFailures;
}

/**
 * Record API failure for circuit breaker
 */
function recordApiFailure(apiType) {
    if (apiType === 'primary') {
        circuitBreaker.primaryApiFailures++;
    } else {
        circuitBreaker.fallbackApiFailures++;
    }
    circuitBreaker.lastFailureTime = Date.now();
}

/**
 * Try Wikidata Reconciliation API with enhanced error recovery and intelligent matching
 * 
 * This function implements a sophisticated reconciliation algorithm with multiple
 * reliability and accuracy features:
 * 
 * ALGORITHM OVERVIEW:
 * 1. Constraint Analysis - Extract entity type constraints from Wikidata property definition
 * 2. Context Building - Gather related properties for disambiguation 
 * 3. API Selection - Choose primary vs fallback endpoint based on circuit breaker state
 * 4. Request Execution - Send reconciliation query with timeout protection
 * 5. Result Processing - Score and validate matches against constraints
 * 6. Fallback Strategy - Retry with alternative endpoint if primary fails
 * 
 * CIRCUIT BREAKER PATTERN:
 * - Tracks API failure rates for both primary and fallback endpoints
 * - Automatically skips unreliable endpoints to prevent cascade failures
 * - Self-resets after configurable timeout period (default: 1 minute)
 * - Prevents unnecessary network overhead during service outages
 * 
 * CONSTRAINT-BASED MATCHING:
 * - Uses Wikidata property constraints to filter semantically invalid matches
 * - Improves accuracy by ensuring matches satisfy property requirements
 * - Reduces false positives and manual review overhead
 * - Falls back to heuristic type detection when constraints unavailable
 * 
 * CONTEXTUAL DISAMBIGUATION:
 * - Includes related mapped properties in reconciliation query
 * - Helps distinguish between entities with similar names
 * - Leverages existing mapping decisions for consistency
 * 
 * @param {string} value - The text value to reconcile against Wikidata entities
 * @param {Object} propertyObj - Wikidata property object with constraints and metadata
 * @param {Array} [allMappings=[]] - All property mappings for contextual disambiguation
 * @returns {Promise<Array>} Array of candidate matches with confidence scores, empty if none found
 * @throws {Error} When both primary and fallback APIs fail or circuit breaker triggered
 * 
 * @example
 * const matches = await tryReconciliationApi(
 *   "Leonardo da Vinci",
 *   { id: "P170", constraints: { valueType: [{ classes: ["Q5"] }] } },
 *   mappings
 * );
 * // Returns: [{ id: "Q762", name: "Leonardo da Vinci", score: 95, ... }]
 */
export async function tryReconciliationApi(value, propertyObj, allMappings = []) {
    // Primary endpoint - wikidata.reconci.link
    const primaryApiUrl = 'https://wikidata.reconci.link/en/api';
    // Fallback endpoint - tools.wmflabs.org
    const fallbackApiUrl = 'https://tools.wmflabs.org/openrefine-wikidata/en/api';
    
    // Get constraint-based entity types (falls back to heuristic if no constraints)
    const entityTypes = getConstraintBasedTypes(propertyObj);
    
    // Build contextual properties for better disambiguation
    const contextualProperties = buildContextualProperties(propertyObj, allMappings);
    
    const queries = Object.fromEntries(getWikidataSearchQueries(value).map((query, index) => [
        `q${index + 1}`, { query, type: entityTypes, properties: contextualProperties }
    ]));
    const requestBody = new URLSearchParams({ queries: JSON.stringify(queries) });
    
    // Retry configuration
    const maxRetries = 3;
    const baseDelayMs = 1000;
    
    /**
     * Attempt API call with retry logic
     */
    async function attemptApiCall(url, apiType, retryCount = 0) {
        // Check circuit breaker
        if (shouldSkipApi(apiType)) {
            throw new Error(`${apiType} API temporarily disabled due to repeated failures`);
        }
        
        try {
            const response = await fetchWithTimeout(url, {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: requestBody,
                mode: 'cors'
            }, 30000); // 30 second timeout
            
            if (!response.ok) {
                // Handle specific HTTP status codes
                if (response.status === 429) {
                    throw new Error(`Rate limited (429): ${response.statusText}`);
                } else if (response.status >= 500) {
                    throw new Error(`Server error (${response.status}): ${response.statusText}`);
                } else {
                    throw new Error(`HTTP error (${response.status}): ${response.statusText}`);
                }
            }
            
            const data = await response.json();
            
            // Reset circuit breaker on success
            if (apiType === 'primary') {
                circuitBreaker.primaryApiFailures = 0;
            } else {
                circuitBreaker.fallbackApiFailures = 0;
            }
            
            const matches = new Map();
            for (const [key, { query }] of Object.entries(queries).reverse()) {
                for (const match of parseReconciliationResults({ q1: data[key] }, query, propertyObj)) {
                    if (!matches.has(match.id)) {
                        const candidate = { ...match, searchQuery: query };
                        matches.set(match.id, key === 'q1' ? candidate : { ...candidate, matchReason: 'Name search candidate', requiresReview: true });
                    }
                }
            }
            return [...matches.values()];
            
        } catch (error) {
            const isRetryableError = (
                error.message.includes('timeout') ||
                error.message.includes('Rate limited') ||
                error.message.includes('Server error') ||
                error.message.includes('fetch')
            );
            
            // Retry logic with exponential backoff
            if (isRetryableError && retryCount < maxRetries) {
                const delay = baseDelayMs * Math.pow(2, retryCount) + Math.random() * 1000; // Add jitter
                console.warn(`⚠️ ${apiType} API attempt ${retryCount + 1} failed, retrying in ${Math.round(delay)}ms:`, error.message);
                
                await sleep(delay);
                return attemptApiCall(url, apiType, retryCount + 1);
            }
            
            // Record failure for circuit breaker
            recordApiFailure(apiType);
            throw error;
        }
    }
    
    // Try primary endpoint first
    try {
        return await attemptApiCall(primaryApiUrl, 'primary');
        
    } catch (primaryError) {
        console.warn(`⚠️ Primary reconciliation API exhausted retries for "${value}":`, primaryError.message);
        
        // Try fallback endpoint with its own retry logic
        try {
            return await attemptApiCall(fallbackApiUrl, 'fallback');
            
        } catch (fallbackError) {
            console.error(`❌ Both reconciliation APIs failed for "${value}":`, {
                primary: primaryError.message,
                fallback: fallbackError.message,
                circuitBreakerState: {
                    primaryFailures: circuitBreaker.primaryApiFailures,
                    fallbackFailures: circuitBreaker.fallbackApiFailures,
                    lastFailureTime: new Date(circuitBreaker.lastFailureTime).toISOString()
                }
            });
            
            // Return empty array but don't throw - let the system continue with other properties
            return [];
        }
    }
}

/**
 * Parse reconciliation API results and score them
 */
export function parseReconciliationResults(data, value, propertyObj) {
    if (!data || !data.q1 || !data.q1.result) {
        return [];
    }
    
    const results = data.q1.result;
    
    return results.map((result, index) => {
        // Ensure the result has a score - reconciliation API returns scores as 0-100
        // If no score, use position-based scoring (first result = highest score)
        if (result.score === undefined || result.score === null) {
            result.score = Math.max(100 - (index * 10), 10); // Position-based fallback
            console.log(`⚠️ No score from API for ${result.id}, using position-based score: ${result.score}`);
        }
        
        // Convert score to number if it's a string
        if (typeof result.score === 'string') {
            result.score = parseFloat(result.score);
        }
        
        // Score the match with constraint validation
        // scoreMatchWithConstraints returns an enhanced match object, not just a score
        const enhancedMatch = scoreMatchWithConstraints(result, propertyObj);
        
        // Extract the score from the enhanced match object
        if (enhancedMatch && typeof enhancedMatch === 'object') {
            return {
                id: enhancedMatch.id || result.id,
                name: enhancedMatch.name || result.name,
                description: enhancedMatch.description || result.description || '',
                score: enhancedMatch.score !== undefined ? Math.round(enhancedMatch.score) : 50,
                url: `https://www.wikidata.org/wiki/${result.id}`,
                originalScore: enhancedMatch.originalScore || result.score || 50,
                constraintScore: enhancedMatch.constraintScore || 100,
                types: result.type || [],
                features: result.features || [],
                constraintDetails: enhancedMatch.constraintDetails
            };
        } else {
            // Fallback if scoreMatchWithConstraints didn't work as expected
            const baseScore = (result.score !== undefined && !isNaN(result.score)) ? result.score : 50;
            return {
                id: result.id,
                name: result.name,
                description: result.description || '',
                score: baseScore,
                url: `https://www.wikidata.org/wiki/${result.id}`,
                originalScore: baseScore,
                constraintScore: 100,
                types: result.type || [],
                features: result.features || []
            };
        }
    }).sort((a, b) => b.score - a.score); // Sort by score descending
}

/**
 * Try direct Wikidata search as fallback with enhanced error recovery
 */
export async function tryDirectWikidataSearch(value) {
    const maxRetries = 2;
    const baseDelayMs = 500;
    
    async function attemptSearch(retryCount = 0) {
        try {
            const results = await searchWikidataItems(value, {
                fetcher: url => fetchWithTimeout(url, {}, 15000)
            });
            if (results.length === 0) {
                return [];
            }
            
            return results.map(result => ({
                id: result.id,
                name: result.label || result.id,
                description: result.description || '',
                searchQuery: result.searchQuery,
                score: Math.round(80), // Lower base score for fallback search
                url: result.concepturi || `https://www.wikidata.org/wiki/${result.id}`,
                originalScore: 80,
                constraintScore: 1,
                types: [],
                features: [],
                fallback: true
            }));
            
        } catch (error) {
            const isRetryableError = (
                error.status === 429 ||
                error.status >= 500 ||
                error.message.includes('timeout') ||
                error.message.includes('fetch')
            );
            
            // Retry logic with exponential backoff
            if (isRetryableError && retryCount < maxRetries) {
                const delay = baseDelayMs * Math.pow(2, retryCount) + Math.random() * 500; // Add jitter
                console.warn(`⚠️ Wikidata search attempt ${retryCount + 1} failed, retrying in ${Math.round(delay)}ms:`, error.message);
                
                await sleep(delay);
                return attemptSearch(retryCount + 1);
            }
            
            throw error;
        }
    }
    
    try {
        return await attemptSearch();
    } catch (error) {
        console.error('Direct Wikidata search failed after retries:', error);
        // Return empty array but don't throw - let the system continue
        return [];
    }
}
