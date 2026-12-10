# JavaScript Module Map

**[← Back to Developer Guide](../documentation/DEVELOPER_GUIDE.md)** | **[← Back to Project](../README.md)**

## Quick Reference

| Need to... | Look in... |
|------------|------------|
| Load/save application state | `state.js` |
| Handle workflow navigation | `navigation.js` |
| Import Omeka S data or fetch the selected JSON for review | `steps/input.js` |
| Map fields to Wikidata properties | `steps/mapping.js`, `mapping/` |
| Preview original Omeka values and target-specific extraction | `mapping/core/value-parts.js`, `mapping/core/target-value.js`, `mapping/ui/modals/mapping-preview.js` |
| Search Wikidata properties | `mapping/core/property-searcher.js` |
| Transform field values | `transformations.js` |
| Reconcile entities with Wikidata | `steps/reconciliation.js`, `reconciliation/` |
| Detect authority URLs and find matching Wikidata items | `utils/identifier-detection.js`, `utils/identifier-resolver.js` |
| Detect and display reference links | `steps/step4.js`, `references/` |
| Call Wikidata API | `api/wikidata.js` |
| Create UI elements | `ui/components.js` |
| Handle modals | `modals.js` |
| Manage events between modules | `events.js` |
| Export to QuickStatements | `steps/export.js` |
| Handle CORS issues | `utils/cors-proxy.js` |
| Validate property constraints | `mapping/core/constraint-validator.js` |

## Architecture Overview

The application follows a **modular, event-driven architecture**:
- **State Management**: Centralized in `state.js` with event notifications
- **Module Communication**: Through `events.js` event system
- **Feature Organization**: Domain-based folders (`mapping/`, `reconciliation/`)
- **Layer Separation**: `core/` (business logic) vs `ui/` (interface)
- **Workflow Steps**: Sequential processing through 5 main steps

## Core Infrastructure

### **app.js**
- Purpose: Application entry point, initializes all modules
- Key exports: `initializeApp()`
- Dependencies: All step modules, state, navigation, events

### **state.js**
- Purpose: Centralized state management with persistence
- Key exports: `setupState()`, `resetState()`, convenience methods like `updateMappings()`, `incrementReconciliationCompleted()`, `linkItemToWikidata()`, `unlinkItem()`, `getLinkedItem()`
- Features: Stores fetched Omeka data, selected templates, and a cached `resourceClassCache` for lazy-loaded Omeka resource-class JSON used by guided Mapping/Reconciliation flows
- Dependencies: events.js

### **events.js**
- Purpose: Inter-module communication via events
- Key exports: `eventSystem` (emit, on, off methods)
- Dependencies: None (foundational)

### **navigation.js**
- Purpose: Controls workflow step progression and validation
- Key exports: `setupNavigation()`, step validation logic
- Dependencies: state.js, events.js

### **modals.js**
- Purpose: Global modal management and display
- Key exports: `setupModals()`, `openModal()`, `closeModal()`
- Dependencies: state.js, ui/modal-ui.js

## Workflow Steps (`steps/`)

### **input.js**
- Purpose: Step 1 - Import data from Omeka S API
- Key features: built-in practice sample, scope and pagination under Advanced, scoped collection warnings, both manual JSON import routes, resource template selection, and a handoff to Mapping.
- Dependencies: utils/cors-proxy.js, data/mock-data.js

### **mapping.js**
- Purpose: Step 2 - Map Omeka fields to Wikidata properties
- Key features: Field analysis, template/frequency field ordering, property search, transformation setup
- Dependencies: mapping/*, transformations.js, api/wikidata.js

### **reconciliation.js**
- Purpose: Step 3 - Match entities with Wikidata items
- Key features: Batch processing, entity matching, review filter and progress, and a per-project default label language
- Dependencies: reconciliation/*, api/wikidata.js

### **step4.js**
- Purpose: Step 4 - Detect and display reference links
- Key features: Automatic reference detection, display with counts and examples, and explicit source assignment per property
- Dependencies: references/core/detector.js, references/ui/display.js, events.js

### **export.js**
- Purpose: Step 5 - Generate QuickStatements for Wikidata import
- Key features: QuickStatements generation, batch export, and a summary counted from statements included in the batch
- Dependencies: state.js, reconciliation data

## Feature Modules

### Mapping Module (`mapping/`)

#### Core (`mapping/core/`)

**data-analyzer.js**
- Purpose: Analyze Omeka data structure and extract fields
- Key exports: `extractAndAnalyzeKeys()`, `extractAvailableFields()`, `extractSampleValue()`, `getOmekaFieldFriendlyName()`, `resolveOmekaValue()`
- Features: Supports template-order and frequency-order field sorting, preserves per-object field groups for mixed JSON value arrays, builds field datatype profiles from resource templates plus observed values, and carries Omeka template display labels into Mapping/Reconciliation

**value-parts.js**
- Purpose: Read original labels, literals, and links from Omeka values and recognize usable web URLs.
- Key exports: `getValueCandidates()`, `getSourceUrl()`, `isWebUrl()`, `getOmekaRecordTitle()`

**value-resolution.js**
- Purpose: Shared Omeka value profiling and extraction based on the Wikidata target datatype or saved override.
- Key exports: `buildObservedFieldProfile()`, `resolveOmekaValue()`, `summarizeValueSourcesForField()`, `getDefaultExtractionMode()`, `getExtractionModeDescription()`, `describeFieldProfile()`, `getValueSourceMetadata()`, `getOrderedValueSourceTypes()`
- Features: Defines extraction modes for backward compatibility, keeps source-group ordering stable (`literal -> URL -> authority -> Wikidata`), adds dataset-level source counts per field plus source counts derived from already filtered resolved values, derives generic observed segment families (`segmentKey`, `segmentLabel`, `segmentPreview`) from Omeka value shapes, normalizes source provenance labels for literals/Wikidata/value-suggest authorities, and uses source-type-aware automatic resolution for Mapping previews and Reconciliation

**property-searcher.js**
- Purpose: Search and suggest Wikidata properties
- Features: Refreshes the mapping preview when datatype information arrives, with stale selections ignored.
- Key exports: `searchWikidataProperties()`, `getAutoSuggestions()`, `selectProperty()`

**target-value.js**
- Purpose: Prepare the effective Wikidata value, retain the original Omeka parts, select an identifier lookup when available, and flag values that need review.
- Key exports: `resolveWikidataTargetValue()`, `getUrlReviewMessage()`

**constraint-validator.js**
- Purpose: Validate and display property constraints
- Key exports: `displayPropertyConstraints()`, `createConstraintsSection()`

**transformation-engine.js**
- Purpose: Execute value transformations
- Key exports: `applyTransformations()`, `createTransformationPipeline()`

**mapping-persistence.js**
- Purpose: Save/load mapping configurations
- Key exports: `generateMappingData()`, `downloadMappingAsJson()`, `loadMappingFromData()`
- Features: Persists extraction strategy, observed-segment selections/signatures, contextual source-group filters, and guided `Instance of` mode/text choices alongside mapped keys

#### UI (`mapping/ui/`)

**mapping-lists.js**
- Purpose: Manage mapping UI lists (non-linked, mapped, ignored)
- Key exports: `populateLists()`, `moveKeyToCategory()`, `mapKeyToProperty()`
- Features: Applies the active field ordering mode, refreshes mapped-key analyzer metadata, shows template labels next to technical keys, lets users review suggested identifier mappings, publishes mapping updates, and pins required Label and Instance of mappings.

**transformation-ui.js**
- Purpose: UI for transformation configuration
- Key exports: `renderTransformationBlocks()`, `updateTransformationPreview()`

**property-modals.js**
- Purpose: Property configuration modals
- Key exports: `openPropertyModal()`, `updatePropertyConfiguration()`

**constraint-ui.js**
- Purpose: Display constraint information in UI
- Key exports: `renderConstraints()`, `formatConstraintDisplay()`

#### Modals (`mapping/ui/modals/`)
- `mapping-modal.js` - Main mapping configuration modal
- `mapping-modal.js` - Main mapping configuration modal with guided Label/Instance of/Description/Aliases flows, lazy Omeka resource-class lookups plus manual-text `Instance of`, a wider three-column standard mapping layout, observed segment-family filters above contextual source-group filters, and sample previews that use the same extraction/transformation/provenance pipeline as Reconciliation with badge rows separated from value rows
- `mapping-preview.js` - Groups all included values by record and loads exact candidates as entries come into view. Exposes `createSupportedIdentifiers()` for the registry disclosure and lets users reset a saved explicit extraction override.
- `add-property-modal.js` - Add manual properties
- `manual-property-modal.js` - Configure manual property values
- `json-modal.js` - Import/export JSON configurations
- `modal-helpers.js` - Shared modal utilities

### Reconciliation Module (`reconciliation/`)

#### Core (`reconciliation/core/`)

**entity-matcher.js**
- Purpose: Match items with Wikidata entities
- Key exports: `tryReconciliationApi()`, `parseReconciliationResults()`, `tryDirectWikidataSearch()`
- Features: Queries the original and cleaned name through the field reconciliation API and uses the shared name-aware Wikidata item search for direct fallback matches.

**batch-processor.js**
- Purpose: Process reconciliation in batches
- Key exports: `createBatchAutoAcceptanceProcessor()`, `createColumnReconciliationProcessor()`, `createNextUnprocessedCellReconciler()`
- Features: Shares identifier lookup with Mapping and single-value review. Confirm all accepts values with one available candidate and applies the imported or default language to unreviewed labels.

**reconciliation-data.js**
- Purpose: Manage reconciliation data and results
- Key exports: `storeReconciliationResult()`, `getReconciliationStatus()`
- Automatic item-valued mappings retain the original label and URL and carry the registry lookup into review. `getComparableReconciliationValue()` distinguishes entries with the same label but different authority IDs. A matching external-ID target uses the bare identifier.
- Features: Resolves Omeka values through shared extraction modes, hydrates cached Omeka resource-class labels/terms for `o:resource_class`, supports manual guided `Instance of` text as a reconciliation source, extracts object-specific field overrides, preserves per-value provenance and segment metadata, deduplicates identical resolved segments within a field, normalizes recognized external identifier URLs to bare identifier values, backfills template display labels when needed, preserves unchanged reconciliation rows via mapping/value signatures, and respects mapping order with Label/Instance of priority in Step 3

**reconciliation-progress.js**
- Purpose: Track reconciliation progress
- Key exports: `updateProgress()`, `calculateCompletion()`, `getProgressStats()`
- Features: Recalculates progress from actual cell states, supports bulk application to identical values, and allows decision reset without corrupting completion counts

#### UI (`reconciliation/ui/`)

**reconciliation-table.js**
- Purpose: Display reconciliation results in table
- Key exports: `createReconciliationTableFactory()`, `updateItemCellDisplay()`, `updateLabelLanguageIndicators()`
- Features: Shows record titles and Wikidata linking controls, source badges, Omeka field names, per-row review actions, and the selected default label language.

**reconciliation-modal.js**
- Purpose: Reconciliation configuration and details modal
- Key exports: `openReconciliationModal()`, `displayMatchDetails()`
- Features: Shows the record title, progress, and original value, handles keyboard confirmation and numeric candidate shortcuts, and supports applying or undoing decisions in a mapped row.

**reconciliation-display.js**
- Purpose: Format and display reconciliation information
- Key exports: `formatReconciliationStatus()`, `displayMatchScore()`, `createReconciliationSourceLink()`
- Features: Renders clickable original URLs in reconciliation cells and review dialogs.

**validation-engine.js**
- Purpose: Enhanced validation system for string properties and external identifiers
- Key exports: `extractRegexConstraints()`, `validateStringValue()`, `validateRealTime()`, `searchWikidataLanguages()`
#### Modals (`reconciliation/ui/modals/`)

**modal-factory.js**
- Purpose: Central factory for creating reconciliation modals by data type
- Key exports: `createReconciliationModalByType()`, `initializeReconciliationModal()`, `isModalTypeSupported()`
- Supported types: wikibase-item, string, time, monolingualtext, external-id, url

**wikidata-item-modal.js**
- Purpose: Wikidata entity reconciliation modal interface
- Key exports: `createWikidataItemModal()`, `initializeWikidataItemModal()`
- Features: Shows clickable QIDs with match evidence and a Use this item action for each candidate.

**string-modal.js**
- Purpose: String and monolingual text reconciliation modal interface
- Key exports: `createStringModal()`, `initializeStringModal()`
- Features: Prefills an unconfirmed label with its imported language or the project's default language.

**time-modal.js**
- Purpose: Point-in-time (date) reconciliation modal with precision detection
- Key exports: `createTimeModal()`, `initializeTimeModal()`

**external-id-modal.js**
- Purpose: External identifier validation modal with regex constraints
- Key exports: `createExternalIdModal()`, `initializeExternalIdModal()`
- Features: Real-time regex validation, user override capability, property constraint display

**url-modal.js**
- Purpose: URL validation modal with testing functionality
- Key exports: `createUrlModal()`, `initializeUrlModal()`
- Features: Real-time URL validation, test URL button, user override capability, pattern constraint display

**link-item-modal.js**
- Purpose: Link items to existing Wikidata items instead of creating new ones
- Key exports: `createLinkItemModal()`, `initializeLinkItemModal()`
- Features: Search Wikidata items, display results with label/QID/description, select to link
- Impact: Linked items generate UPDATE statements instead of CREATE in export

### References Module (`references/`)

#### Core (`references/core/`)

**detector.js**
- Purpose: Detect reference links from Omeka S API data
- Key exports: `detectReferences()`, `detectOmekaItemLink()`, `detectOCLCLinks()`, `detectARKIdentifiers()`, `detectGenericSameAsReferences()`, `getReferenceTypeLabel()`, `getReferenceTypeDescription()`
- Reference types: Omeka API Item links, OCLC WorldCat links, ARK identifiers, Generic sameAs links
- Returns: Item-specific references with summary statistics and base URLs

**custom-references.js**
- Purpose: Manage user-created custom references
- Key exports: `createCustomReference()`, `validateCustomReference()`, `convertAutoDetectedToEditable()`, `getDisplayBaseUrl()`
- Features: Create and validate custom references, convert auto-detected to editable format

#### UI (`references/ui/`)

**display.js**
- Purpose: Render reference detection results with counts, tooltips, and editing capabilities
- Key exports: `renderReferencesSection()`, `createReferenceListItem()`, `createCustomReferenceListItem()`, `createTooltip()`
- Features: Source selection with assignment controls and counts for each mapped property, position-preserved custom replacements, and base URL display.

**custom-reference-modal.js**
- Purpose: Modal interface for adding and editing custom references
- Key exports: `openCustomReferenceModal()`
- Features: Item-specific URL inputs, pre-filled editing, complete data preservation

### Index Files
- `mapping/index.js` - Re-exports all mapping module functions
- `reconciliation/index.js` - Re-exports all reconciliation functions

## Utilities & Helpers

### **transformations.js**
- Purpose: Data transformation engine
- Key exports: `BLOCK_TYPES`, `applyTransformation()`, `applyTransformationChain()`, `createTransformationBlock()`
- Features: Regex, find/replace, prefix/suffix, compose, split/join

### **api/wikidata.js**
- Purpose: Wikidata API interface with caching
- Key exports: `getPropertyInfo()`, `getPropertyConstraints()`, `fetchEntityLabels()`, `getCompletePropertyData()`
- Features: Request caching, batch fetching, error handling

### **utils/cors-proxy.js**
- Purpose: Handle CORS issues with external APIs
- Key exports: `fetchWithCorsProxy()`, `getCorsExplanation()`, `generateCorsConfig()`
- Features: Accepts JSON-LD (`application/ld+json`) direct API responses and falls back to multiple currently verified public proxies, including CORSPROXY and CodeTabs, for CORS-blocked endpoints

### **utils/wikidata-search.js**
- Purpose: Shared Wikidata item lookup helpers
- Key exports: `getWikidataSearchQueries()`, `searchWikidataItems()`
- Features: Builds the original query and a cleaned personal-name variant with given names first and catalogue date ranges removed. Gives cleaned-name results priority and deduplicates returned QIDs.
- Search results carry the actual search term for display on reconciliation candidates.

### **utils/identifier-detection.js** and **utils/identifier-resolver.js**
- Purpose: Detect known identifiers in Omeka values and suggest Wikidata items based on exact statements or direct QIDs.
- Key exports: `detectIdentifier()`, `detectValueIdentifier()`, `isExternalIdentifierProperty()`, `getItemLookup()`, `describeItemLookup()`, `resolveItemCandidates()`
- `IDENTIFIER_PROPERTY_MAPPINGS` is the shared registry for new parser rules, optional normalization, and external-ID datatype inference. See [Adding an Identifier Parser](../documentation/DEVELOPER_GUIDE.md#adding-an-identifier-parser).
- Automatically mapped identifier fields use the same target-driven extraction as manually mapped fields.
- Mapping, individual reconciliation, and batch reconciliation share cached candidates. Multiple exact matches go to review. Missing or unavailable lookups can use the source label or text.

### **utils/property-types.js**
- Purpose: Property type detection and input handling
- Key exports: `detectPropertyType()`, `createInputHTML()`, `validateInput()`, `detectDatePrecision()`

### **utils/constraint-helpers.js**
- Purpose: Property constraint analysis
- Key exports: `getConstraintBasedTypes()`, `validateAgainstFormatConstraints()`, `scoreMatchWithConstraints()`

## UI Components (`ui/`)

### **components.js**
- Purpose: Factory functions for creating DOM elements
- Key exports: `createElement()`, `createButton()`, `createInput()`, `createModal()`, `showMessage()`
- Note: ALWAYS use these instead of `document.createElement()`

### **modal-ui.js**
- Purpose: Modal window management
- Key export: `setupModalUI()` provides opening and closing helpers. Titles can be supplied as DOM elements for imported text.

### **modal-content.js**
- Purpose: Generate modal content
- Key exports: `getMappingModalContent()`, `getReconciliationModalContent()`

### **navigation-ui.js**
- Purpose: Navigation interface elements
- Key exports: `setupNavigationUI()`, `updateStepIndicator()`

### **project-modal-content.js**
- Purpose: Project save/load modal content
- Key exports: `getSaveProjectModalContent()`, `getLoadProjectModalContent()`

## Data & Mock (`data/`)

### **mock-data.js**
- Purpose: Test data for development
- Key exports: `getMockItemsData()`, `getMockMappingData()`, `getMockReconciliationData()`

## Prototypes (`prototypes/`)
Experimental features and standalone utilities:
- `api/fetch.js` - API fetching experiments
- `ui/` - UI component prototypes
- `utils/` - Utility function experiments
- Note: Not part of main application flow

## Common Tasks

### Adding a New Transformation Type
1. Add type to `BLOCK_TYPES` in `transformations.js`
2. Add metadata to `BLOCK_METADATA`
3. Implement transformation logic in `applyTransformation()`
4. Add UI rendering in `mapping/ui/transformation-ui.js`

### Modifying Wikidata API Calls
1. Edit `api/wikidata.js`
2. Update caching logic if needed
3. Handle errors consistently with existing patterns

### Adding a New Workflow Step
1. Create new file in `steps/`
2. Export `setup[StepName]Step(state)` function
3. Import and initialize in `app.js`
4. Add navigation logic in `navigation.js`
5. Update step count in navigation UI

### Creating a New Modal
1. Create content generator in appropriate `ui/` file
2. Register modal handler in `modals.js`
3. Emit event to open: `eventSystem.emit('modal:open', {...})`

### Adding State Properties
1. Add to `initialState` in `state.js`
2. Create convenience methods if needed
3. Emit appropriate events on changes
4. Update persistence logic if needed

## Module Dependencies Graph
```
app.js
├── state.js ←── events.js
├── navigation.js
├── modals.js
└── steps/
    ├── input.js ←── utils/cors-proxy.js
    ├── mapping.js ←── mapping/* + transformations.js
    ├── reconciliation.js ←── reconciliation/*
    ├── step4.js ←── references/*
    └── export.js

api/wikidata.js ← used by mapping & reconciliation
ui/components.js ← used by all UI modules
```

## File Size Guidelines
- Maximum 1000 lines per JavaScript file
- Split large modules into `core/` and `ui/` subdirectories
- Use index.js files to re-export public APIs
