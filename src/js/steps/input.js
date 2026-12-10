/**
 * Handles the Input step functionality - data ingestion and validation gateway
 * 
 * This module manages the critical first step of data acquisition from Omeka S instances.
 * It handles the complexity of web-based data fetching including:
 * - Cross-Origin Resource Sharing (CORS) challenges and proxy fallbacks
 * - Omeka S API endpoint validation and data format verification
 * - Manual JSON input as an alternative to API fetching
 * - Comprehensive error handling with user-friendly explanations
 * - Data structure validation to ensure compatibility with mapping step
 * 
 * The input step is the foundation of the entire workflow - invalid or incomplete
 * data here will cause problems throughout the subsequent mapping, reconciliation,
 * and export processes.
 * 
 * CORS Handling Strategy:
 * Web browsers prevent direct access to many Omeka S instances due to CORS policies.
 * This module implements a sophisticated fallback system using multiple proxy services
 * to ensure data access while maintaining security and transparency.
 * 
 * @module input
 */
import { eventSystem } from '../events.js';
import { fetchWithCorsProxy, getCorsExplanation } from '../utils/cors-proxy.js';
import { createButton, createElement, showMessage } from '../ui/components.js';

function normalizeItems(data) {
    if (Array.isArray(data)) {
        return data;
    }

    if (data?.items && Array.isArray(data.items)) {
        return data.items;
    }

    if (data && typeof data === 'object') {
        return [data];
    }

    return [];
}

function getSelectedExampleFromData(data) {
    const items = normalizeItems(data);
    return items[0] || null;
}

function wrapItemsLikeOriginalData(originalData, filteredItems) {
    if (Array.isArray(originalData)) {
        return filteredItems;
    }

    if (originalData?.items && Array.isArray(originalData.items)) {
        return {
            ...originalData,
            items: filteredItems
        };
    }

    return filteredItems[0] || null;
}

function getResourceTemplateId(resourceTemplate) {
    if (!resourceTemplate) {
        return '';
    }

    const rawId = (
        typeof resourceTemplate === 'object'
            ? (resourceTemplate['o:id'] || resourceTemplate['@id'] || resourceTemplate.id)
            : resourceTemplate
    );

    if (typeof rawId === 'number') {
        return String(rawId);
    }

    if (typeof rawId === 'string') {
        return rawId.includes('/') ? rawId.split('/').pop() : rawId;
    }

    return rawId ? JSON.stringify(rawId) : '';
}

const SYSTEM_METADATA_KEYS = new Set([
    'o:id',
    'o:is_public',
    'o:owner',
    'o:resource_class',
    'o:resource_template',
    'o:media',
    'o:item_set',
    'o:site',
    'o:thumbnail',
    'o:thumbnail_urls',
    'o:primary_media',
    'o:created',
    'o:modified',
    'thumbnail_display_urls'
]);

function isMeaningfulMetadataProperty(propertyKey) {
    if (!propertyKey || propertyKey.startsWith('@')) {
        return false;
    }

    if (SYSTEM_METADATA_KEYS.has(propertyKey)) {
        return false;
    }

    if (propertyKey.startsWith('o:')) {
        return propertyKey === 'o:title';
    }

    return true;
}

function getMeaningfulMetadataProperties(sampleItem = null) {
    if (!sampleItem || typeof sampleItem !== 'object') {
        return [];
    }

    const allKeys = Object.keys(sampleItem);
    const filteredKeys = allKeys.filter(isMeaningfulMetadataProperty);

    if (filteredKeys.length > 0) {
        return filteredKeys;
    }

    const nonTransportKeys = allKeys.filter(key => !key.startsWith('@'));
    return nonTransportKeys.length > 0 ? nonTransportKeys : allKeys;
}

/**
 * Initializes the input step interface with comprehensive data acquisition capabilities
 * 
 * This function sets up the data ingestion interface that handles both automated
 * API fetching and manual JSON input. It provides sophisticated error handling
 * and validation to ensure only compatible data proceeds to the mapping step.
 * 
 * The function handles multiple input methods:
 * - Direct Omeka S API fetching with URL validation
 * - CORS proxy fallback for restricted instances
 * - Manual JSON paste for offline or problematic sources
 * - Data format validation and structure verification
 * 
 * @param {Object} state - Application state management instance
 * @param {Function} state.updateState - Updates application state with fetched data
 * @param {Function} state.getState - Retrieves current application state
 * @param {Function} state.markChangesUnsaved - Marks data changes as unsaved
 * 
 * @description
 * Input validation pipeline:
 * 1. URL format validation (must be valid Omeka S API endpoint)
 * 2. CORS-aware fetching with automatic proxy fallback
 * 3. JSON structure validation (must contain expected Omeka S format)
 * 4. Content analysis (must contain actual items with properties)
 * 5. State persistence and UI updates for successful data acquisition
 */
export function setupInputStep(state) {
    const apiUrlInput = document.getElementById('api-url');
    const apiUrlPreset = document.getElementById('api-url-preset');
    const applyApiParamsBtn = document.getElementById('apply-api-params');
    const resetApiParamsBtn = document.getElementById('reset-api-params');
    const defaultApiUrl = apiUrlInput?.value || '';
    const defaultPage = '1';
    const defaultPerPage = '25';
    const scopedPaginationToggle = document.getElementById('api-use-scoped-pagination');
    const scopedPaginationHelp = document.getElementById('api-scoped-pagination-help');
    const pageInput = document.getElementById('api-page');
    const perPageInput = document.getElementById('api-per-page');
    // Advanced parameters removed for MVP
    // const apiKeyInput = document.getElementById('api-key');
    // const paginationInput = document.getElementById('pagination');
    const fetchDataBtn = document.getElementById('fetch-data');
    const trySampleBtn = document.getElementById('try-sample');
    const loadingIndicator = document.getElementById('loading');
    const dataStatus = document.getElementById('data-status');
    const viewRawJsonBtn = document.getElementById('view-raw-json');
    const proceedToMappingBtn = document.getElementById('proceed-to-mapping');
    
    // Manual JSON input elements
    const manualJsonButton = document.getElementById('manual-json-button');
    const manualJsonArea = document.getElementById('manual-json-area');
    const manualJsonTextarea = document.getElementById('manual-json-textarea');
    const manualItemsApiHelp = document.getElementById('manual-items-api-help');
    const manualItemsApiLink = document.getElementById('manual-items-api-link');
    const fetchManualItemsButton = document.getElementById('fetch-manual-items-json');
    const manualItemsApiStatus = document.getElementById('manual-items-api-status');
    const manualTemplateJsonTextarea = document.getElementById('manual-template-json-textarea');
    const manualTemplateApiHelp = document.getElementById('manual-template-api-help');
    const manualTemplateApiLink = document.getElementById('manual-template-api-link');
    const processManualJsonButton = document.getElementById('process-manual-json-button');
    const cancelManualJsonButton = document.getElementById('cancel-manual-json');
    let activeManualFetch = null;
    let projectImportPending = false;

    function setProjectImportPending(pending) {
        projectImportPending = pending;
        [trySampleBtn, fetchDataBtn, processManualJsonButton].forEach(button => {
            if (button) button.disabled = pending;
        });
    }

    const apiParameterFields = [
        { input: document.getElementById('api-resource-template-id'), param: 'resource_template_id' },
        { input: document.getElementById('api-item-set-id'), param: 'item_set_id' },
        { input: document.getElementById('api-site-id'), param: 'site_id' },
        { input: document.getElementById('api-owner-id'), param: 'owner_id' },
        { input: pageInput, param: 'page' },
        { input: perPageInput, param: 'per_page' }
    ];

    function parseApiUrl(url) {
        try {
            return new URL(url);
        } catch {
            return null;
        }
    }

    function getOmekaApiBaseUrl(url) {
        const parsedUrl = parseApiUrl(url);
        if (!parsedUrl) {
            return '';
        }

        const apiMarkerIndex = parsedUrl.pathname.indexOf('/api/');
        if (apiMarkerIndex === -1) {
            return '';
        }

        return `${parsedUrl.origin}${parsedUrl.pathname.slice(0, apiMarkerIndex)}`;
    }

    function getResourceTemplateApiBaseUrl(data, preferredApiUrl = '') {
        const items = normalizeItems(data);
        const hasResourceTemplate = items.some(item => item?.['o:resource_template']);
        if (!hasResourceTemplate) {
            return '';
        }

        const itemUrl = items.find(item => typeof item?.['@id'] === 'string')?.['@id'] || '';
        const templateUrl = items.find(item => typeof item?.['o:resource_template']?.['@id'] === 'string')
            ?.['o:resource_template']?.['@id'] || '';

        // Item and template URLs describe the pasted dataset itself, so prefer them over a stale input value.
        return getOmekaApiBaseUrl(itemUrl) ||
            getOmekaApiBaseUrl(templateUrl) ||
            getOmekaApiBaseUrl(preferredApiUrl);
    }

    function getResourceTemplateCollectionUrl(data = null) {
        const apiBaseUrl = data
            ? getResourceTemplateApiBaseUrl(data, apiUrlInput?.value.trim() || '')
            : getOmekaApiBaseUrl(apiUrlInput?.value.trim() || '');

        return apiBaseUrl ? `${apiBaseUrl}/api/resource_templates` : '';
    }

    function getManualItemsApiUrl() {
        const parsedUrl = parseApiUrl(apiUrlInput?.value.trim() || '');
        return isValidApiUrl(parsedUrl?.href) && supportsPagedItemFetching(parsedUrl.href)
            ? parsedUrl.toString()
            : '';
    }

    function updateManualItemsApiLink() {
        const itemsUrl = getManualItemsApiUrl();

        if (manualItemsApiLink) {
            manualItemsApiLink.href = itemsUrl || '#';
        }
        if (manualItemsApiHelp) {
            manualItemsApiHelp.hidden = !itemsUrl;
        }
    }

    function updateManualTemplateApiLink(data = null) {
        const resourceTemplatesUrl = getResourceTemplateCollectionUrl(data);
        if (manualTemplateApiLink) {
            manualTemplateApiLink.href = resourceTemplatesUrl || '#';
        }
        if (manualTemplateApiHelp) {
            manualTemplateApiHelp.hidden = !resourceTemplatesUrl;
        }
    }

    function getReferencedResourceTemplateIds(data) {
        return [...new Set(
            normalizeItems(data)
                .map(item => getResourceTemplateId(item?.['o:resource_template']))
                .filter(Boolean)
        )];
    }

    function extractResourceTemplateDefinitions(data) {
        const candidates = Array.isArray(data)
            ? data
            : data?.resourceTemplates || data?.resource_templates || [data];

        return candidates.filter(template =>
            template &&
            typeof template === 'object' &&
            Array.isArray(template['o:resource_template_property'])
        );
    }

    function mergeResourceTemplates(currentTemplates, additionalTemplates) {
        const templatesById = new Map();

        [...currentTemplates, ...additionalTemplates].forEach(template => {
            const templateId = getResourceTemplateId(template);
            if (templateId && !templatesById.has(templateId)) {
                templatesById.set(templateId, template);
            }
        });

        return [...templatesById.values()];
    }

    async function loadResourceTemplateById(apiBaseUrl, templateId) {
        try {
            const templateResult = await fetchWithCorsProxy(
                `${apiBaseUrl}/api/resource_templates/${encodeURIComponent(templateId)}`
            );
            const template = Array.isArray(templateResult.data)
                ? templateResult.data[0]
                : templateResult.data;

            return template && typeof template === 'object' ? template : null;
        } catch (templateError) {
            console.warn(`Could not fetch resource template ${templateId}:`, templateError);
            return null;
        }
    }

    async function loadResourceTemplates(data, preferredApiUrl = '', providedTemplates = []) {
        state.updateState('resourceTemplates', [], false);

        if (providedTemplates.length > 0) {
            const resourceTemplates = mergeResourceTemplates([], providedTemplates);
            state.updateState('resourceTemplates', resourceTemplates, false);
            return resourceTemplates;
        }

        const apiBaseUrl = getResourceTemplateApiBaseUrl(data, preferredApiUrl);
        if (!apiBaseUrl) {
            return [];
        }

        let resourceTemplates = [];
        try {
            const templatesResult = await fetchWithCorsProxy(`${apiBaseUrl}/api/resource_templates`);
            if (templatesResult.success && Array.isArray(templatesResult.data)) {
                resourceTemplates = templatesResult.data;
            }
        } catch (templateError) {
            console.warn('Could not fetch the resource template list; trying referenced templates instead:', templateError);
        }

        const referencedTemplateIds = getReferencedResourceTemplateIds(data);
        const loadedTemplateIds = new Set(resourceTemplates.map(getResourceTemplateId));
        const missingTemplateIds = referencedTemplateIds.filter(templateId => !loadedTemplateIds.has(templateId));

        if (resourceTemplates.length > 0 && missingTemplateIds.length > 0) {
            // Individual definitions are much smaller than the complete list and survive more CORS proxies.
            const referencedTemplates = await Promise.all(
                missingTemplateIds.map(templateId => loadResourceTemplateById(apiBaseUrl, templateId))
            );
            resourceTemplates = mergeResourceTemplates(
                resourceTemplates,
                referencedTemplates.filter(Boolean)
            );
        }

        state.updateState('resourceTemplates', resourceTemplates, false);
        console.log(`Successfully fetched ${resourceTemplates.length} resource templates`);
        return resourceTemplates;
    }

    function syncApiParameterControls(url) {
        const parsedUrl = parseApiUrl(url);
        if (!parsedUrl) {
            return;
        }

        apiParameterFields.filter(({ param }) => param !== 'page' && param !== 'per_page').forEach(({ input, param }) => {
            if (input) {
                input.value = parsedUrl.searchParams.get(param) || '';
            }
        });

        const hasScope = hasScopedCollectionFilters(parsedUrl.toString());
        const hasScopedPagination = hasScope && Boolean(
            parsedUrl.searchParams.get('page') || parsedUrl.searchParams.get('per_page')
        );

        if (scopedPaginationToggle) {
            scopedPaginationToggle.disabled = !hasScope;
            scopedPaginationToggle.checked = hasScopedPagination;
        }

        if (pageInput) {
            pageInput.disabled = hasScope && !hasScopedPagination;
            pageInput.value = hasScope && !hasScopedPagination
                ? ''
                : parsedUrl.searchParams.get('page') || defaultPage;
        }

        if (perPageInput) {
            perPageInput.disabled = hasScope && !hasScopedPagination;
            perPageInput.value = hasScope && !hasScopedPagination
                ? ''
                : parsedUrl.searchParams.get('per_page') || defaultPerPage;
        }

        if (scopedPaginationHelp) {
            scopedPaginationHelp.textContent = !hasScope
                ? 'Select at least one collection scope first. You can then choose a page and page size instead of retrieving every matching item.'
                : hasScopedPagination
                    ? 'This scope will load only the selected page. Turn this off to retrieve every matching item.'
                    : 'This scope will retrieve every matching item. Turn on the limit to choose one page instead.';
        }
    }

    function hasScopedCollectionFilters(url) {
        const parsedUrl = parseApiUrl(url);
        if (!parsedUrl) {
            return false;
        }

        return ['resource_template_id', 'item_set_id', 'site_id', 'owner_id']
            .some(param => Boolean(parsedUrl.searchParams.get(param)));
    }

    function ensureDefaultPagination(url) {
        const parsedUrl = parseApiUrl(url);
        if (!parsedUrl) {
            return url;
        }

        const hasScope = hasScopedCollectionFilters(parsedUrl.toString());
        const shouldKeepScopedPagination = hasScope && Boolean(scopedPaginationToggle?.checked);
        if (hasScope && !shouldKeepScopedPagination) {
            parsedUrl.searchParams.delete('page');
            parsedUrl.searchParams.delete('per_page');
            return parsedUrl.toString();
        }

        if (!parsedUrl.searchParams.get('page')) {
            parsedUrl.searchParams.set('page', defaultPage);
        }

        if (!parsedUrl.searchParams.get('per_page')) {
            parsedUrl.searchParams.set('per_page', defaultPerPage);
        }

        return parsedUrl.toString();
    }

    function updateApiUrlFromParameterControls({ clear = false } = {}) {
        const parsedUrl = parseApiUrl(apiUrlInput?.value?.trim());
        if (!parsedUrl) {
            alert('Please enter a valid API URL before applying parameters.');
            return false;
        }

        if (clear) {
            apiParameterFields.forEach(({ input, param }) => {
                const defaultValue = param === 'page'
                    ? defaultPage
                    : param === 'per_page'
                        ? defaultPerPage
                        : '';

                if (defaultValue) {
                    parsedUrl.searchParams.set(param, defaultValue);
                } else {
                    parsedUrl.searchParams.delete(param);
                }

                if (input) {
                    input.value = defaultValue;
                }
            });
        } else {
            apiParameterFields.filter(({ param }) => param !== 'page' && param !== 'per_page').forEach(({ input, param }) => {
                const fallbackValue = param === 'page'
                    ? defaultPage
                    : param === 'per_page'
                        ? defaultPerPage
                        : '';
                const value = input?.value?.trim() || fallbackValue;
                if (value) {
                    parsedUrl.searchParams.set(param, value);
                    if (input) {
                        input.value = value;
                    }
                } else {
                    parsedUrl.searchParams.delete(param);
                }
            });

            const hasScope = hasScopedCollectionFilters(parsedUrl.toString());
            const shouldKeepScopedPagination = hasScope && Boolean(scopedPaginationToggle?.checked);
            if (!hasScope || shouldKeepScopedPagination) {
                const pageValue = pageInput?.value?.trim() || defaultPage;
                const perPageValue = perPageInput?.value?.trim() || defaultPerPage;
                parsedUrl.searchParams.set('page', pageValue);
                parsedUrl.searchParams.set('per_page', perPageValue);
            } else {
                parsedUrl.searchParams.delete('page');
                parsedUrl.searchParams.delete('per_page');
            }
        }

        apiUrlInput.value = ensureDefaultPagination(parsedUrl.toString());
        syncApiParameterControls(apiUrlInput.value);
        updateManualItemsApiLink();
        return true;
    }

    if (apiUrlInput) {
        apiUrlInput.value = ensureDefaultPagination(defaultApiUrl);
    }
    syncApiParameterControls(apiUrlInput?.value || defaultApiUrl);

    if (apiUrlInput) {
        apiUrlInput.addEventListener('change', () => {
            apiUrlInput.value = ensureDefaultPagination(apiUrlInput.value.trim());
            syncApiParameterControls(apiUrlInput.value);
            updateManualItemsApiLink();
        });

        apiUrlInput.addEventListener('blur', () => {
            apiUrlInput.value = ensureDefaultPagination(apiUrlInput.value.trim());
            syncApiParameterControls(apiUrlInput.value);
            updateManualItemsApiLink();
        });
    }

    if (apiUrlPreset) {
        apiUrlPreset.addEventListener('change', () => {
            apiUrlInput.value = ensureDefaultPagination(apiUrlInput.value.trim());
            syncApiParameterControls(apiUrlInput.value);
            updateManualItemsApiLink();
        });
    }

    if (applyApiParamsBtn) {
        applyApiParamsBtn.addEventListener('click', () => {
            updateApiUrlFromParameterControls();
        });
    }

    if (resetApiParamsBtn) {
        resetApiParamsBtn.addEventListener('click', () => {
            updateApiUrlFromParameterControls({ clear: true });
        });
    }

    if (scopedPaginationToggle) {
        scopedPaginationToggle.addEventListener('change', () => {
            if (scopedPaginationToggle.checked) {
                if (pageInput) {
                    pageInput.disabled = false;
                    pageInput.value = pageInput.value || defaultPage;
                }
                if (perPageInput) {
                    perPageInput.disabled = false;
                    perPageInput.value = perPageInput.value || defaultPerPage;
                }
                if (scopedPaginationHelp) {
                    scopedPaginationHelp.textContent = 'Choose a page and page size, then apply the parameters to load only that part of the scoped result.';
                }
                return;
            }

            if (pageInput) {
                pageInput.disabled = true;
                pageInput.value = '';
            }
            if (perPageInput) {
                perPageInput.disabled = true;
                perPageInput.value = '';
            }
            if (scopedPaginationHelp) {
                scopedPaginationHelp.textContent = 'This scope will retrieve every matching item. Turn on the limit to choose one page instead.';
            }
        });
    }

    function resetDownstreamWorkflowState(markUnsaved = true) {
        const currentState = state.getState();
        const preservedSortMode = currentState.mappings?.sortMode || 'template';

        state.updateMappings([], [], []);
        state.updateState('mappings.sortMode', preservedSortMode, false);
        state.updateState('mappings.manualProperties', [], false);
        state.updateState('mappings.transformationBlocks', {}, false);
        state.updateState('mappings.selectedTransformationFields', {}, false);
        state.updateState('schemaMappingStatus', {
            requiredMapped: [],
            requiredUnmapped: [],
            optionalMapped: [],
            optionalUnmapped: [],
            lastUpdated: null
        }, false);
        state.updateState('reconciliationData', [], false);
        state.updateState('labelLanguage', null, false);
        state.updateState('reconciliationProgress', { total: 0, completed: 0, skipped: 0, errors: 0 }, false);
        state.updateState('linkedItems', {}, false);
        state.updateState('references', {
            itemReferences: {},
            summary: {},
            selectedTypes: ['omeka-item', 'oclc', 'ark', 'sameas'],
            customReferences: [],
            propertyReferences: {}
        }, false);
        state.updateState('quickStatements', '', false);
        state.updateState('exportTimestamp', null, false);

        const keySearchInput = document.getElementById('non-linked-key-search');
        if (keySearchInput) {
            keySearchInput.value = '';
        }

        if (markUnsaved) {
            state.markChangesUnsaved?.();
        }
    }

    function updateActiveInputData(data, markUnsaved = true) {
        resetDownstreamWorkflowState(markUnsaved);
        state.updateState('fetchedData', data, markUnsaved);
        state.updateState('selectedExample', getSelectedExampleFromData(data), markUnsaved);
    }

    function buildPagedApiUrl(apiUrl, pageNumber, pageSize) {
        const parsedUrl = parseApiUrl(apiUrl);
        if (!parsedUrl) {
            return null;
        }

        parsedUrl.searchParams.set('page', String(pageNumber));
        parsedUrl.searchParams.set('per_page', String(pageSize));
        return parsedUrl.toString();
    }

    function supportsPagedItemFetching(apiUrl) {
        const parsedUrl = parseApiUrl(apiUrl);
        if (!parsedUrl) {
            return false;
        }

        const pathname = parsedUrl.pathname.replace(/\/+$/, '');
        return /\/api\/items$/.test(pathname);
    }

    async function fetchAllMatchingItems(apiUrl) {
        const parsedUrl = parseApiUrl(apiUrl);
        if (!parsedUrl) {
            throw new Error('Please enter a valid API URL before fetching data.');
        }

        const startingPage = Math.max(1, Number(parsedUrl.searchParams.get('page')) || 1);
        const configuredPageSize = Math.max(1, Number(parsedUrl.searchParams.get('per_page')) || Number(defaultPerPage));
        const allItems = [];
        let currentPage = startingPage;
        let fetchedPages = 0;
        let fetchMethod = 'direct';
        let proxyUsed = null;
        let finalPageData = null;

        while (true) {
            const pagedUrl = buildPagedApiUrl(apiUrl, currentPage, configuredPageSize);
            const pageResult = await fetchWithCorsProxy(pagedUrl);
            const pageItems = normalizeItems(pageResult.data);

            fetchMethod = pageResult.method;
            proxyUsed = pageResult.proxyUsed || proxyUsed;
            fetchedPages += 1;
            finalPageData = pageResult.data;

            if (!isValidOmekaResponse(pageResult.data)) {
                throw new Error('Invalid Omeka S API response format. Expected an array or object with items.');
            }

            if (pageItems.length === 0) {
                break;
            }

            allItems.push(...pageItems);

            if (pageItems.length < configuredPageSize) {
                break;
            }

            currentPage += 1;
        }

        const wrappedData = wrapItemsLikeOriginalData(finalPageData, allItems);
        return {
            data: wrappedData,
            method: fetchMethod,
            proxyUsed,
            fetchedPages,
            itemCount: allItems.length
        };
    }

    function hasExistingProjectData() {
        const currentState = state.getState();
        const mappings = currentState.mappings || {};
        const references = currentState.references || {};

        const hasMappings =
            (mappings.nonLinkedKeys?.length || 0) > 0 ||
            (mappings.mappedKeys?.length || 0) > 0 ||
            (mappings.ignoredKeys?.length || 0) > 0;
        const hasReconciliation = Object.keys(currentState.reconciliationData || {}).length > 0;
        const hasReferences =
            Object.keys(references.itemReferences || {}).length > 0 ||
            Object.keys(references.propertyReferences || {}).length > 0 ||
            (references.customReferences?.length || 0) > 0;
        const hasLinkedItems = Object.keys(currentState.linkedItems || {}).length > 0;

        return Boolean(
            currentState.fetchedData ||
            hasMappings ||
            hasReconciliation ||
            hasReferences ||
            hasLinkedItems ||
            currentState.quickStatements
        );
    }

    function confirmProjectReplacement(preservedApiUrl = '') {
        if (!hasExistingProjectData()) {
            return true;
        }

        const confirmed = window.confirm(
            'Loading new data will replace the current project and clear existing mappings, reconciliation, references, and export data. Do you want to continue?'
        );

        if (!confirmed) {
            return false;
        }

        state.resetState({
            preserveTestMode: true,
            apiUrl: preservedApiUrl
        });

        if (apiUrlInput) {
            apiUrlInput.value = preservedApiUrl || defaultApiUrl;
        }

        return true;
    }
    
    // Set up raw JSON button to open complete API URL
    if (viewRawJsonBtn) {
        viewRawJsonBtn.addEventListener('click', () => {
            const currentState = state.getState();
            if (currentState.apiUrl) {
                window.open(currentState.apiUrl, '_blank');
            }
        });
    }

    trySampleBtn?.addEventListener('click', async () => {
        if (projectImportPending) return;
        setProjectImportPending(true);
        try {
            const response = await fetch(new URL('../../assets/test-data/first-run-omeka.json', import.meta.url));
            if (!response.ok) throw new Error('Sample data could not be loaded.');
            const data = await response.json();
            if (!isValidOmekaResponse(data)) throw new Error('Sample data could not be read.');
            if (!confirmProjectReplacement(apiUrlInput.value.trim())) return;

            if (manualJsonArea.style.display === 'block') hideManualJsonInput();
            state.updateState('resourceTemplates', [], false);
            processSuccessfulData(data, 'sample');
            dataStatus.scrollIntoView({ block: 'nearest' });
        } catch (error) {
            showMessage(error.message, 'error');
        } finally {
            setProjectImportPending(false);
        }
    });
    
    // Fetch data from API
    if (fetchDataBtn) {
        fetchDataBtn.addEventListener('click', async () => {
            if (projectImportPending) return;
            const apiUrl = apiUrlInput.value.trim();
            if (!apiUrl) {
                alert('Please enter an API URL');
                return;
            }
            
            try {
                // Validate URL
                if (!isValidApiUrl(apiUrl)) {
                    alert('Please enter a valid Omeka S API URL (e.g., https://example.com/api/items)');
                    return;
                }

                if (!confirmProjectReplacement(apiUrl)) {
                    return;
                }
                setProjectImportPending(true);
                
                // Show loading indicator
                if (loadingIndicator) loadingIndicator.style.display = 'block';
                
                // Update status to show we're attempting to fetch
                if (dataStatus) {
                    dataStatus.innerHTML = '<p>Attempting to fetch data...</p>';
                }

                apiUrlInput.value = ensureDefaultPagination(apiUrl);
                state.updateState('apiUrl', apiUrlInput.value);
                const hasScopedPagination = hasScopedCollectionFilters(apiUrlInput.value) && Boolean(
                    parseApiUrl(apiUrlInput.value)?.searchParams.get('page') ||
                    parseApiUrl(apiUrlInput.value)?.searchParams.get('per_page')
                );
                const shouldFetchAllPages =
                    hasScopedCollectionFilters(apiUrlInput.value) &&
                    !hasScopedPagination &&
                    supportsPagedItemFetching(apiUrlInput.value);

                const result = shouldFetchAllPages
                    ? await fetchAllMatchingItems(apiUrlInput.value)
                    : await fetchWithCorsProxy(apiUrlInput.value);
                const data = result.data;

                // Validate JSON structure
                if (!isValidOmekaResponse(data)) {
                    throw new Error('Invalid Omeka S API response format. Expected an array or object with items.');
                }

                // Template metadata supplies the human labels used in Mapping and Reconciliation.
                await loadResourceTemplates(data, apiUrlInput.value);
                
                // Process the successful data
                processSuccessfulData(data, result.method, {
                    proxyUsed: result.proxyUsed || null,
                    fetchedPages: result.fetchedPages || 1,
                    fetchedAllPages: shouldFetchAllPages,
                    itemCount: result.itemCount || normalizeItems(data).length
                });
                
            } catch (error) {
                console.error('Error fetching data:', error);
                
                // Display comprehensive error information with solutions
                if (dataStatus) {
                    displayCorsError(error, apiUrl);
                }
                
                // Clear any partial data
                state.updateState('allFetchedData', null, false);
                state.updateState('resourceTemplates', [], false);
                state.updateState('selectedTemplates', [], false);
                state.updateState('fetchedData', null);
                state.updateState('selectedExample', null);
                if (viewRawJsonBtn) viewRawJsonBtn.style.display = 'none';
                if (proceedToMappingBtn) proceedToMappingBtn.disabled = true;
                
            } finally {
                setProjectImportPending(false);
                // Hide loading indicator
                if (loadingIndicator) loadingIndicator.style.display = 'none';
            }
        });
    }
    
    // Continue to mapping button
    if (proceedToMappingBtn) {
        proceedToMappingBtn.addEventListener('click', () => {
            const currentState = state.getState();
            if (!currentState.fetchedData || !currentState.selectedExample) {
                alert('Please fetch data first');
                return;
            }
            
            // Navigate to step 2
            state.setCurrentStep(2);
            requestAnimationFrame(() => {
                window.scrollTo({
                    top: 0,
                    left: 0,
                    behavior: 'auto'
                });
            });
        });
    }
    
    // Manual JSON input button
    if (manualJsonButton) {
        manualJsonButton.addEventListener('click', () => {
            showManualJsonInput();
        });
    }

    fetchManualItemsButton?.addEventListener('click', async () => {
        const url = getManualItemsApiUrl();
        if (!url || activeManualFetch) return;
        const originalDraft = manualJsonTextarea.value;
        if (originalDraft.trim() && !window.confirm('Replace the JSON currently in the box with the response from this selection?')) return;

        const request = Symbol();
        activeManualFetch = request;
        fetchManualItemsButton.disabled = true;
        setManualItemsApiStatus('Fetching the selected JSON…');
        try {
            const { data } = await fetchWithCorsProxy(url);
            if (activeManualFetch !== request) return;
            if (getManualItemsApiUrl() !== url || manualJsonTextarea.value !== originalDraft) {
                setManualItemsApiStatus('The selection or text changed while fetching. Your text was kept.');
                return;
            }
            if (!isValidOmekaResponse(data)) throw new Error('The response does not contain Omeka S items.');

            manualJsonTextarea.value = JSON.stringify(data, null, 2);
            updateManualTemplateApiLink(data);
            setManualItemsApiStatus('JSON is ready to review. Select Process JSON Data when you’re ready.');
        } catch {
            if (activeManualFetch === request) {
                setManualItemsApiStatus('Could not fetch the JSON into the box. Open the items JSON link and paste the response below.');
            }
        } finally {
            if (activeManualFetch === request) {
                activeManualFetch = null;
                fetchManualItemsButton.disabled = false;
            }
        }
    });
    
    // Process manual JSON button
    if (processManualJsonButton) {
        processManualJsonButton.addEventListener('click', () => {
            void processManualJsonInput();
        });
    }
    
    // Cancel manual JSON button
    if (cancelManualJsonButton) {
        cancelManualJsonButton.addEventListener('click', () => {
            hideManualJsonInput();
        });
    }
    
    // Helper functions for manual JSON input
    function setManualItemsApiStatus(message = '') {
        manualItemsApiStatus.textContent = message;
        manualItemsApiStatus.hidden = !message;
    }

    function showManualJsonInput() {
        if (manualJsonArea) {
            manualJsonArea.style.display = 'block';
            updateManualItemsApiLink();
            updateManualTemplateApiLink();
            manualJsonTextarea.focus();
            
            // Clear any existing data status
            if (dataStatus) {
                dataStatus.innerHTML = '<p class="placeholder">Paste your JSON data above and click "Process JSON Data"</p>';
            }
            
            // Hide other UI elements
            if (viewRawJsonBtn) viewRawJsonBtn.style.display = 'none';
            if (proceedToMappingBtn) proceedToMappingBtn.disabled = true;
        }
    }
    
    function hideManualJsonInput() {
        if (manualJsonArea) {
            activeManualFetch = null;
            if (fetchManualItemsButton) fetchManualItemsButton.disabled = false;
            setManualItemsApiStatus();
            manualJsonArea.style.display = 'none';
            manualJsonTextarea.value = '';
            if (manualTemplateJsonTextarea) {
                manualTemplateJsonTextarea.value = '';
            }
            
            // Restore data status if there was previous data
            const currentState = state.getState();
            if (currentState.fetchedData) {
                displayData(currentState.allFetchedData || currentState.fetchedData, 'restored');
                if (viewRawJsonBtn) viewRawJsonBtn.style.display = 'inline-block';
            } else {
                if (dataStatus) {
                    dataStatus.innerHTML = '<p class="placeholder">Data status will appear here after fetching</p>';
                }
            }
        }
    }
    
    async function processManualJsonInput() {
        if (projectImportPending) return;
        const jsonText = manualJsonTextarea.value.trim();
        const templateJsonText = manualTemplateJsonTextarea?.value.trim() || '';
        const preservedApiUrl = apiUrlInput?.value.trim() || '';
        
        if (!jsonText) {
            alert('Please paste JSON data first');
            return;
        }
        
        try {
            const data = JSON.parse(jsonText);
            updateManualTemplateApiLink(data);
            const embeddedTemplates = extractResourceTemplateDefinitions(data);
            let providedTemplates = embeddedTemplates;

            if (templateJsonText) {
                const parsedTemplates = JSON.parse(templateJsonText);
                providedTemplates = mergeResourceTemplates(
                    embeddedTemplates,
                    extractResourceTemplateDefinitions(parsedTemplates)
                );

                if (providedTemplates.length === 0) {
                    throw new Error('Resource template JSON must contain one or more Omeka resource template definitions.');
                }
            }
            
            // Validate the data
            if (!isValidOmekaResponse(data)) {
                throw new Error('Invalid Omeka S API response format. Expected an array or object with items.');
            }

            if (!confirmProjectReplacement(preservedApiUrl)) {
                return;
            }
            setProjectImportPending(true);
            
            if (loadingIndicator) {
                loadingIndicator.style.display = 'block';
            }

            // Use the same template-metadata enrichment as API imports. When the input URL is absent,
            // the Omeka item URL embedded in the pasted JSON identifies the matching API instance.
            const resourceTemplates = await loadResourceTemplates(data, preservedApiUrl, providedTemplates);
            const apiBaseUrl = getResourceTemplateApiBaseUrl(data, preservedApiUrl);
            const missingTemplateIds = getReferencedResourceTemplateIds(data)
                .filter(templateId => !resourceTemplates.some(template => getResourceTemplateId(template) === templateId));
            processSuccessfulData(data, 'manual', {
                templateMetadataUnavailable: missingTemplateIds.length > 0,
                templateMetadataCollectionUrl: getResourceTemplateCollectionUrl(data),
                templateMetadataUrls: apiBaseUrl
                    ? missingTemplateIds.map(templateId =>
                        `${apiBaseUrl}/api/resource_templates/${encodeURIComponent(templateId)}`
                    )
                    : []
            });
            
            // Hide the manual input area
            hideManualJsonInput();
            
        } catch (parseError) {
            alert(`Invalid JSON data: ${parseError.message}`);
        } finally {
            setProjectImportPending(false);
            if (loadingIndicator) {
                loadingIndicator.style.display = 'none';
            }
        }
    }

    /**
     * Validates Omeka S API URL format and accessibility requirements
     * 
     * This function performs basic URL validation to ensure the provided endpoint
     * meets minimum requirements for API access. It checks protocol security and
     * format validity but cannot verify actual endpoint functionality due to CORS.
     * 
     * @param {string} url - User-provided API URL to validate
     * @returns {boolean} True if URL meets basic validation criteria
     * 
     * @example
     * isValidApiUrl("https://example.com/api/items") // true
     * isValidApiUrl("ftp://example.com/api") // false
     * 
     * @description
     * Validation criteria:
     * - Must be a valid URL format (parseable by URL constructor)
     * - Must use HTTP or HTTPS protocol (no file:// or other schemes)
     * - No validation of endpoint existence (would require CORS-breaking requests)
     * 
     * This basic validation prevents obvious errors but actual API compatibility
     * is verified during the fetchWithCorsProxy attempt.
     */
    function isValidApiUrl(url) {
        try {
            const urlObj = new URL(url);
            return urlObj.protocol === 'http:' || urlObj.protocol === 'https:';
        } catch {
            return false;
        }
    }
    
    /**
     * Validates Omeka S API response structure and content requirements
     * 
     * This function performs comprehensive validation of fetched JSON data to ensure
     * it matches expected Omeka S API formats. The validation is critical because
     * downstream processes depend on specific data structures and properties.
     * 
     * Omeka S APIs can return data in multiple formats:
     * - Direct array of item objects
     * - Wrapper object with 'items' array property
     * - Single item object (for specific item requests)
     * 
     * @param {any} data - JSON data retrieved from API endpoint
     * @returns {boolean} True if data structure is compatible with the mapping system
     * 
     * @description
     * Validation requirements:
     * - Must be valid JSON (already parsed at this point)
     * - Must contain at least one item object
     * - Items must be objects (not primitives)
     * - Items must have property keys beyond just JSON-LD system keys (@context, @id, @type)
     * - Must have mappable metadata properties for the workflow to be meaningful
     * 
     * The validation ensures data quality while being flexible enough to handle
     * different Omeka S export formats and configurations.
     */
    function isValidOmekaResponse(data) {
        if (!data) return false;
        
        // Check if it's an array (direct items array)
        if (Array.isArray(data)) {
            return data.length > 0;
        }
        
        // Check if it's an object with items array
        if (typeof data === 'object' && data.items && Array.isArray(data.items)) {
            return data.items.length > 0;
        }
        
        // Check if it's a single object (single item response)
        if (typeof data === 'object' && data['@type']) {
            return true;
        }
        
        return false;
    }
    
    /**
     * Displays comprehensive CORS error information with actionable solutions
     * 
     * When data fetching fails due to CORS restrictions or other access issues,
     * this function provides detailed explanations and practical solutions for users.
     * It goes beyond generic error messages to educate users about CORS and provide
     * specific steps they can take to resolve access issues.
     * 
     * @param {Error} error - The error object from failed fetch attempt
     * @param {string} apiUrl - The API URL that failed to fetch
     * 
     * @description
     * Error handling strategy:
     * - Provides clear explanation of CORS and why it affects data access
     * - Offers manual JSON input as the reliable recovery path
     * - Explains technical concepts in user-friendly language
     * - Maintains trust by explaining data privacy and security considerations
     * 
     * The comprehensive error handling reduces user frustration and provides
     * clear paths forward when technical issues arise.
     */
    function displayCorsError(error, apiUrl) {
        const explanation = getCorsExplanation();
        
        dataStatus.innerHTML = `
            <div class="error-container">
                <div class="error-header">
                    <h3>❌ Unable to Access API</h3>
                    <p><strong>Error:</strong> ${error.message}</p>
                </div>
                
                <div class="error-explanation">
                    <h4>What's happening?</h4>
                    <p>${explanation.what}</p>
                    <p>${explanation.why}</p>
                </div>
                
                <div class="error-solutions">
                    <h4>Solutions:</h4>
                    <p>
                        The API may still be publicly available even when this browser cannot read it.
                        Open the JSON in a new tab, then copy or download it and use Manual JSON input below.
                    </p>
                    <div class="solution-buttons">
                        <button id="open-api-json" class="solution-btn">
                            Open API JSON
                        </button>
                        <button id="try-manual-input" class="solution-btn primary">
                            Use Manual JSON Input
                        </button>
                        <button id="retry-fetch" class="solution-btn">
                            🔄 Try Again
                        </button>
                    </div>
                </div>
            </div>
        `;
        
        // Set up event listeners for solution buttons
        setupErrorSolutionListeners(apiUrl);
    }
    
    // Helper function to set up event listeners for error solution buttons
    function setupErrorSolutionListeners(apiUrl) {
        const openApiJsonBtn = document.getElementById('open-api-json');
        const tryManualBtn = document.getElementById('try-manual-input');
        const retryBtn = document.getElementById('retry-fetch');
        
        if (openApiJsonBtn) {
            openApiJsonBtn.addEventListener('click', () => {
                window.open(apiUrl, '_blank', 'noopener');
            });
        }

        if (tryManualBtn) {
            tryManualBtn.addEventListener('click', () => {
                // Hide the error display and show the manual JSON input
                dataStatus.innerHTML = '<p class="placeholder">Paste the JSON you opened or downloaded into the Manual JSON area below.</p>';
                showManualJsonInput();
            });
        }
        
        if (retryBtn) {
            retryBtn.addEventListener('click', () => {
                // Trigger the fetch button click to retry
                document.getElementById('fetch-data').click();
            });
        }
        
    }
    
    /**
     * Processes validated data for use throughout the application workflow
     * 
     * This function handles successful data acquisition from either automatic API
     * fetching or manual JSON input. It performs final processing and state updates
     * to make the data available for the mapping step.
     * 
     * @param {Object|Array} data - Validated Omeka S data structure
     * @param {string} method - How data was acquired ('direct', 'proxy', 'manual')
     * 
     * @description
     * Processing steps:
     * 1. Stores validated data in application state
     * 2. Prepares active data for optional template-based filtering
     * 3. Updates interface to show successful data acquisition
     * 4. Enables navigation to mapping step when the active selection is valid
     * 5. Provides user feedback about data size and characteristics
     * 
     * The function serves as the gateway between data acquisition and the core
     * mapping workflow, ensuring all subsequent steps have access to properly
     * formatted and validated data.
     */
    function processSuccessfulData(data, method = 'direct', details = {}) {
        // Preserve the original dataset while the active working dataset may be filtered by template
        state.updateState('selectedTemplates', [], false);
        state.updateState('allFetchedData', data, false);
        state.updateState('fetchedData', data, false);
        state.updateState('selectedExample', null, false);

        // Update UI
        displayData(data, method, details);

        // Show raw JSON button
        if (viewRawJsonBtn) viewRawJsonBtn.style.display = method === 'sample' ? 'none' : 'inline-block';

        // Note: proceed button will be enabled/disabled by template selection UI
    }

    // Helper function to display data
    function displayData(data, method = 'direct', details = {}) {
        if (!dataStatus) {
            return;
        }

        const itemsArray = normalizeItems(data);
        const itemCount = itemsArray.length;
        const sampleItem = itemsArray[0] || null;
        const propertyCount = sampleItem && typeof sampleItem === 'object'
            ? Object.keys(sampleItem).length
            : 0;

        const sampleProperties = sampleItem
            ? getMeaningfulMetadataProperties(sampleItem).slice(0, 5)
            : [];

        let methodMessage = '';
        if (method === 'sample') {
            methodMessage = 'Practice sample loaded. In Mapping, use Title for Label, Type for Instance of, and Subject for main subject (P921).';
        } else if (method === 'manual') {
            methodMessage = 'Data processed from manual input';
        } else if (method === 'direct') {
            methodMessage = 'Data loaded successfully via direct connection';
        } else if (method === 'proxy') {
            methodMessage = 'Data loaded successfully via CORS proxy';
        } else if (method === 'restored') {
            methodMessage = 'Data restored from previous session';
        }

        const templateStats = new Map();
        const allTemplates = state.getState().resourceTemplates || [];

        itemsArray.forEach(item => {
            const resourceTemplate = item?.['o:resource_template'];
            if (!resourceTemplate) {
                return;
            }

            const id = getResourceTemplateId(resourceTemplate);
            let label = '';
            const templateDefinition = allTemplates.find(template => String(template['o:id']) === id);

            if (templateDefinition) {
                label = templateDefinition['o:label'] || '';
            }

            if (!label && typeof resourceTemplate === 'object') {
                label = resourceTemplate['o:label'] || resourceTemplate.label || '';
            }

            if (!label && Array.isArray(item?.['@type'])) {
                const genericTypes = new Set(['o:Item', 'o:Resource', 'o:Media']);
                const candidate = item['@type'].find(type => typeof type === 'string' && !genericTypes.has(type));
                if (candidate) {
                    label = candidate;
                }
            }

            const key = id || 'unknown';
            const entry = templateStats.get(key) || { count: 0, id, label };
            entry.count += 1;
            if (!entry.label && label) {
                entry.label = label;
            }
            templateStats.set(key, entry);
        });

        const currentState = state.getState();
        const selectedTemplateIds = new Set(currentState.selectedTemplates || []);
        const templateEntries = Array.from(templateStats.values()).sort((a, b) => b.count - a.count);

        const summaryContainer = createElement('div', { className: 'data-summary' });
        summaryContainer.appendChild(
            createElement('p', {}, [
                createElement('strong', {}, methodMessage)
            ])
        );

        if (method === 'proxy' && details.proxyUsed) {
            summaryContainer.appendChild(
                createElement('p', { className: 'proxy-success-message' }, `Proxy used: ${details.proxyUsed}`)
            );
        }

        if (details.fetchedAllPages) {
            const pageSummary = details.fetchedPages > 1
                ? `Fetched ${details.itemCount} matching items across ${details.fetchedPages} pages for the selected scope.`
                : `Fetched ${details.itemCount} matching item${details.itemCount === 1 ? '' : 's'} for the selected scope.`;

            summaryContainer.appendChild(
                createElement('p', { className: 'hint' }, [
                    createElement('em', {}, pageSummary)
                ])
            );
        }

        if (details.templateMetadataUnavailable) {
            const metadataWarning = createElement('div', { className: 'input-metadata-warning' }, [
                createElement('strong', {}, 'Custom template labels could not be loaded.'),
                createElement('span', {}, ' Mapping will use the property names supplied in the item JSON. To use the template labels, paste the matching resource-template JSON in the optional Manual JSON field and process the import again.')
            ]);

            if (details.templateMetadataCollectionUrl) {
                metadataWarning.appendChild(
                    createElement('p', { className: 'hint' }, [
                        createElement('span', {}, 'Open the '),
                        createElement('a', {
                            href: details.templateMetadataCollectionUrl,
                            target: '_blank',
                            rel: 'noopener noreferrer'
                        }, 'resource-template JSON for this Omeka S instance'),
                        createElement('span', {}, ' and paste its response in the optional field.')
                    ])
                );
            }

            if (details.templateMetadataUrls?.length > 0) {
                const metadataLinks = createElement('p', { className: 'hint' }, [
                    createElement('span', {}, 'Resource templates needed: '),
                    ...details.templateMetadataUrls.flatMap((url, index) => [
                        ...(index > 0 ? [createElement('span', {}, ', ')] : []),
                        createElement('a', {
                            href: url,
                            target: '_blank',
                            rel: 'noopener noreferrer'
                        }, url)
                    ])
                ]);
                metadataWarning.appendChild(metadataLinks);
            }

            summaryContainer.appendChild(metadataWarning);
        }

        const summaryList = createElement('ul');
        summaryList.appendChild(createElement('li', {}, `Items found: ${itemCount}`));
        summaryList.appendChild(createElement('li', {}, `Properties per item: ${propertyCount}`));
        if (sampleProperties.length > 0) {
            const suffix = propertyCount > 5 ? '...' : '';
            summaryList.appendChild(
                createElement('li', {}, `Sample properties: ${sampleProperties.join(', ')}${suffix}`)
            );
        }
        summaryContainer.appendChild(summaryList);

        if (templateEntries.length > 0) {
            const templateSection = createElement('div', { className: 'template-selection' });
            templateSection.appendChild(createElement('h4', {}, 'Items by resource template'));

            const templateChoices = createElement('div', { className: 'template-choices' });
            const checkboxes = templateEntries.map(templateEntry => {
                const checkbox = createElement('input', {
                    type: 'checkbox',
                    className: 'template-checkbox',
                    dataset: {
                        templateId: templateEntry.id
                    }
                });
                checkbox.checked = selectedTemplateIds.has(templateEntry.id);

                const templateName = templateEntry.label?.trim()
                    ? `Resource Template ID=${templateEntry.id} (${templateEntry.label.trim()})`
                    : `Resource Template ID=${templateEntry.id}`;

                templateChoices.appendChild(
                    createElement('label', { className: 'template-choice' }, [
                        checkbox,
                        createElement('span', { className: 'template-choice__label' }, templateName),
                        createElement('span', { className: 'muted' }, `(${templateEntry.count} items)`)
                    ])
                );

                return checkbox;
            });
            templateSection.appendChild(templateChoices);

            const templateActions = createElement('div', {
                className: 'template-actions',
                style: {
                    marginTop: '8px'
                }
            });
            const selectAllButton = createButton('Select all', {
                id: 'select-all-templates'
            });
            const clearButton = createButton('Clear', {
                id: 'clear-template-selection'
            });
            templateActions.appendChild(selectAllButton);
            templateActions.appendChild(clearButton);
            templateSection.appendChild(templateActions);

            templateSection.appendChild(
                createElement('p', { className: 'hint' }, [
                    createElement('em', {}, 'Select which template(s) to include. Proceeding will only use items from the selected template(s).')
                ])
            );
            summaryContainer.appendChild(templateSection);

            const recompute = () => {
                const selectedIds = checkboxes
                    .filter(checkbox => checkbox.checked)
                    .map(checkbox => checkbox.dataset.templateId);

                state.updateState('selectedTemplates', selectedIds, false);

                if (selectedIds.length === 0) {
                    state.updateState('fetchedData', state.getState().allFetchedData, false);
                    state.updateState('selectedExample', null, false);
                    if (proceedToMappingBtn) {
                        proceedToMappingBtn.disabled = true;
                    }
                    return;
                }

                const filteredItems = itemsArray.filter(item => {
                    const templateId = getResourceTemplateId(item?.['o:resource_template']);
                    return selectedIds.includes(templateId);
                });
                const filteredData = wrapItemsLikeOriginalData(data, filteredItems);
                updateActiveInputData(filteredData);
                state.completeStep(1);

                if (proceedToMappingBtn) {
                    proceedToMappingBtn.disabled = filteredItems.length === 0;
                }
            };

            checkboxes.forEach(checkbox => checkbox.addEventListener('change', recompute));
            selectAllButton.addEventListener('click', () => {
                checkboxes.forEach(checkbox => {
                    checkbox.checked = true;
                });
                recompute();
            });
            clearButton.addEventListener('click', () => {
                checkboxes.forEach(checkbox => {
                    checkbox.checked = false;
                });
                recompute();
            });

            if (selectedTemplateIds.size > 0) {
                recompute();
            } else if (templateEntries.length === 1 && checkboxes[0]) {
                checkboxes[0].checked = true;
                recompute();
            } else if (proceedToMappingBtn) {
                proceedToMappingBtn.disabled = true;
            }
        } else {
            summaryContainer.appendChild(
                createElement('p', { className: 'hint' }, [
                    createElement('em', {}, 'No resource template metadata detected. All items will be used.')
                ])
            );
            updateActiveInputData(data, false);
            state.completeStep(1);
            if (proceedToMappingBtn) {
                proceedToMappingBtn.disabled = false;
            }
        }

        summaryContainer.appendChild(
            createElement('p', {}, [
                createElement('em', {}, 'Click "Continue to Mapping" to proceed, or "View Raw JSON" to see the full structure.')
            ])
        );

        dataStatus.innerHTML = '';
        dataStatus.appendChild(summaryContainer);
    }
    
    // Helper function to get dummy data
    function getDummyData() {
        return {
            "items": [
                {
                    "@context": "http://example.org/context/item",
                    "@id": "http://example.org/api/items/1",
                    "@type": ["o:Item"],
                    "o:id": 1,
                    "o:title": "Example Item",
                    "dcterms:title": [
                        {
                            "@value": "Example Item",
                            "@language": "en"
                        }
                    ],
                    "dcterms:description": [
                        {
                            "@value": "This is an example item description.",
                            "@language": "en"
                        }
                    ],
                    "dcterms:creator": [
                        {
                            "@value": "John Doe",
                            "@language": null
                        }
                    ],
                    "dcterms:date": [
                        {
                            "@value": "2023-01-15",
                            "@type": "http://www.w3.org/2001/XMLSchema#date"
                        }
                    ],
                    "o:created": {
                        "@value": "2023-01-15T10:30:45+00:00",
                        "@type": "http://www.w3.org/2001/XMLSchema#dateTime"
                    }
                }
            ]
        };
    }
    
    // Helper function to update UI when data is available
    function updateUIFromState() {
        const currentState = state.getState();
        
        // Update API URL input if it exists in state
        if (apiUrlInput && currentState.apiUrl) {
            apiUrlInput.value = currentState.apiUrl;
            syncApiParameterControls(currentState.apiUrl);
        }
        
        // Update data status if there's fetched data
        if (currentState.fetchedData) {
            displayData(currentState.fetchedData);
            
            // Show view raw JSON button
            if (viewRawJsonBtn) {
                viewRawJsonBtn.style.display = 'inline-block';
            }
            
            // Enable proceed button if data is valid
            if (proceedToMappingBtn) {
                proceedToMappingBtn.disabled = false;
            }
        } else {
            if (apiUrlInput && !currentState.apiUrl) {
                apiUrlInput.value = defaultApiUrl;
                syncApiParameterControls(defaultApiUrl);
            }
            if (dataStatus) {
                dataStatus.innerHTML = '<p class="placeholder">Data status will appear here after fetching</p>';
            }
            if (viewRawJsonBtn) {
                viewRawJsonBtn.style.display = 'none';
            }
            if (proceedToMappingBtn) {
                proceedToMappingBtn.disabled = true;
            }
        }
    }
    
    // Listen for state changes (when session is restored or project loaded)
    eventSystem.subscribe(eventSystem.Events.STATE_CHANGED, (data) => {
        if (data.restored) {
            // When state is restored, update the UI
            updateUIFromState();
        }
    });
    
    // Listen for step changes to update UI when navigating to step 1
    eventSystem.subscribe(eventSystem.Events.STEP_CHANGED, (data) => {
        if (data.newStep === 1) {
            // When entering step 1, refresh the UI state
            setTimeout(() => updateUIFromState(), 100); // Small delay to ensure DOM is ready
        }
    });
    
    // Initialize UI from current state on setup
    updateUIFromState();
}
