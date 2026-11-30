/** Resolve registry identifiers to reviewable Wikidata candidates. */

import { fetchEntityLabels } from '../api/wikidata.js';
import { IDENTIFIER_PROPERTY_MAPPINGS } from './identifier-detection.js';

const WIKIDATA_QUERY_ENDPOINT = 'https://query.wikidata.org/sparql';
const SCHOLARLY_QUERY_ENDPOINT = 'https://query-scholarly.wikidata.org/sparql';
const CANDIDATE_LIMIT = 10;
const resolutionCache = new Map();
const pendingRequests = [];
let activeRequests = 0;

function startNextRequest() {
    if (activeRequests < 4) void pendingRequests.shift()?.();
}

function scheduleRequest(request) {
    return new Promise((resolve, reject) => {
        pendingRequests.push(async () => {
            activeRequests++;
            try {
                resolve(await request());
            } catch (error) {
                reject(error);
            } finally {
                activeRequests--;
                startNextRequest();
            }
        });
        startNextRequest();
    });
}

export function getItemLookup(detection) {
    if (!detection) return null;
    const { type, identifierValue, label } = detection;
    const rule = IDENTIFIER_PROPERTY_MAPPINGS[type];
    if (!rule || detection.confidence !== 1) return null;

    if (type === 'wikidata' && /^Q[1-9]\d*$/.test(identifierValue)) {
        return { method: 'direct', id: identifierValue };
    }

    if (!rule.propertyId || rule.lookup === false) return null;
    return { method: 'identifier', type, propertyId: rule.propertyId, identifierValue, label };
}

export function describeItemLookup(lookup) {
    return lookup.method === 'direct' ? 'Direct Wikidata link' : `${lookup.label} (${lookup.propertyId})`;
}

async function fetchBindings(endpoint, query) {
    const url = new URL(endpoint);
    url.searchParams.set('query', query);
    url.searchParams.set('format', 'json');

    const response = await fetch(url, {
        headers: { Accept: 'application/sparql-results+json' },
        signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`Wikidata identifier lookup returned ${response.status}`);

    const { results: { bindings } } = await response.json();
    return bindings;
}

async function fetchIdentifierMatches(lookup) {
    const { propertyId, type, identifierValue } = lookup;
    if (!/^P[1-9]\d*$/.test(propertyId)) return { status: 'unavailable', matches: [] };

    const rule = IDENTIFIER_PROPERTY_MAPPINGS[type];
    const lookupValues = rule?.lookupValues?.(identifierValue) ?? [identifierValue];
    const literals = lookupValues.map(value => JSON.stringify(value)).join(' ');
    const query = `SELECT ?item ?itemLabel ?itemDescription WHERE {
        { SELECT DISTINCT ?item WHERE {
            VALUES ?identifier { ${literals} }
            ?item wdt:${propertyId} ?identifier .
        } LIMIT ${CANDIDATE_LIMIT + 1} }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul,fr" . }
    }`;
    const endpoints = [WIKIDATA_QUERY_ENDPOINT];
    if (rule?.scholarly) endpoints.push(SCHOLARLY_QUERY_ENDPOINT);
    const responses = await Promise.allSettled(endpoints.map(endpoint => scheduleRequest(() => fetchBindings(endpoint, query))));
    const incomplete = responses.some(response => response.status === 'rejected');
    const bindings = responses.flatMap(response => response.status === 'fulfilled' ? response.value : []);
    const candidates = new Map();
    for (const binding of bindings) {
        const id = binding.item?.value?.match(/^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/)?.[1];
        if (!id || candidates.has(id)) continue;
        candidates.set(id, {
            id,
            label: binding.itemLabel?.value || id,
            description: binding.itemDescription?.value || '',
            matchReason: `Exact ${describeItemLookup(lookup)} match`,
            requiresReview: true,
            score: 100
        });
    }

    return {
        status: candidates.size === 0 ? incomplete ? 'unavailable' : 'no-match' : candidates.size === 1 ? 'matched' : 'ambiguous',
        matches: [...candidates.values()].slice(0, CANDIDATE_LIMIT),
        moreMatches: candidates.size > CANDIDATE_LIMIT,
        incomplete
    };
}

async function fetchDirectMatch(lookup) {
    const labels = await fetchEntityLabels([lookup.id]);
    return {
        status: 'matched',
        matches: [{
            id: lookup.id,
            label: labels[lookup.id] || lookup.id,
            description: '',
            matchReason: 'Direct Wikidata link',
            requiresReview: true,
            score: 100
        }]
    };
}

/** Reuse Mapping lookups during review. Failed requests can be retried. */
export async function resolveItemCandidates(lookup) {
    if (!lookup) return { status: 'no-match', matches: [] };
    const key = lookup.method === 'direct'
        ? lookup.id
        : JSON.stringify([lookup.propertyId, lookup.identifierValue]);
    let request = resolutionCache.get(key);
    if (!request) {
        request = lookup.method === 'direct'
            ? scheduleRequest(() => fetchDirectMatch(lookup))
            : fetchIdentifierMatches(lookup);
        resolutionCache.set(key, request);
    }

    try {
        const result = await request;
        if ((result.incomplete || result.status === 'unavailable') && resolutionCache.get(key) === request) resolutionCache.delete(key);
        return result;
    } catch {
        if (resolutionCache.get(key) === request) resolutionCache.delete(key);
        return { status: 'unavailable', matches: [] };
    }
}
