# User Guide

## What This Tool Does

Omeka S to Wikidata prepares Omeka S item metadata for [QuickStatements](https://quickstatements.toolforge.org/). It is a browser-based, five-step workflow:

`Input -> Mapping -> Reconciliation -> References -> Export`

The tool helps prepare data; review every proposed Wikidata match and the final QuickStatements before publishing changes to Wikidata.

## 1. Input

Select **Try a sample** to practice with two built-in records, or enter an Omeka S `/api/items` URL and fetch your data. The tool first tries a direct request and uses CORS fallbacks when the Omeka server does not permit browser access.

### Scope and pagination

Open **Advanced** to change the page or work with a defined group of items:

- `resource_template_id`: items using one resource template.
- `item_set_id`: items in one item set.
- `site_id`: items associated with one Omeka site.
- `owner_id`: items created by one user.

Unscoped browsing defaults to page 1 with 25 items. A scoped request retrieves all matching pages by default. Turn on **Limit a selected scope to one page** when you want to inspect a particular page and page size instead.

### If API access fails

Use **Enter JSON manually**. Open **items JSON for this selection** to inspect and copy the response, or choose **fetch it into the box** to load the same response into the text box. Review the JSON, then select **Process JSON Data**. If the automatic fetch is unavailable, you can still open the link and paste the response.

For custom field labels, also paste matching resource-template JSON in the optional section. The panel supplies the resource-template API link when it can derive the Omeka S instance. This is particularly useful when a public API can be opened in a browser but cannot be requested by the application because of CORS.

Select the resource templates and items you intend to process, then continue to Mapping.

## 2. Mapping

Mapping decides which Omeka S values become Wikidata statements. A field does not need to be mapped merely because it was imported: only map it when you want to reconcile its values and send them to Wikidata.

### Start with the essentials

1. **Label**: choose the imported title or name field that should become the main Wikidata label.
2. **Instance of**: use the Omeka resource-template class as the starting point, or enter a type manually. The class label, not its numeric Omeka ID, is the value reconciled to Wikidata.
3. Optionally choose fields for **Description** and **Aliases**.

These four mappings have fixed Wikidata destinations, so their dialogs focus on choosing a suitable Omeka source rather than a generic Wikidata property.

### Map other fields

For every other field, choose the Wikidata property that describes the intended statement. The Entity Schema panel can keep required and optional properties visible while you map. Treat its suggestions as guidance: a source term such as `schema:provider` may mean a collection, publisher, or another relationship depending on the collection's data model.

Use **Review mapping** on a suggested identifier mapping to see why it was chosen and keep it or select another property. Choose an external-ID property to store the identifier. Choose an item-valued property to use the identifier as evidence for finding a Wikidata item.

The field list shows the Omeka template label prominently and the technical property term underneath. Search works with either name.

### Mixed values: segments and sources

One Omeka field can contain more than one kind of value. For example, an author field may contain literal text, a VIAF-backed value, and a Wikidata-backed value; a `sameAs` field may contain links from several services.

Use **Which entries to include** to filter the field by source, such as plain text, a particular authority, or URLs from a domain. Each choice includes complete Omeka entries with their available labels and links. Map the field again when another group belongs in a different Wikidata property.

The entry groups are listed in this order:

1. Literal entries
2. Standalone URL entries
3. ValueSuggest / authority-linked entries
4. Direct Wikidata-linked entries

**Mapping preview** groups all included values by Omeka record. It keeps the original label and clickable URL visible. For item-valued targets, it shows whether the entry uses a direct Wikidata link, an exact identifier lookup, or a search by label or text. Exact candidates appear with their QIDs as you scroll. A failed lookup uses the label or text when available. An entry with only a URL and no candidate needs manual search. Open **Supported identifiers** to see which sources support exact lookup.

**Which entries to include** shows how many values in each group have been confirmed for the saved mapping and selected Wikidata property. A candidate counts after it has been confirmed.

A matching external-ID target shows the bare ID. URL targets use the full URL, including one stored as text. Text targets use readable labels or literal text when available. Samples flag missing URLs and identifiers that belong to a different property. A saved mapping with an explicit value selection offers **Use automatic mapping** to reset it.

To try the preview, paste the [mapping value variations](../src/assets/test-data/mapping-value-variations.json) into **Input → Enter JSON manually**. In Mapping, try `dcterms:contributor` with **addressee (P1817)**, **IdRef ID (P269)**, **described at URL (P973)**, or **title (P1476)**. Try `dcterms:identifier` with **DOI (P356)** to compare a DOI URL, a bare DOI, and a mismatched WorldCat URL.

The [30-record test fixture](../src/assets/test-data/mapping-reconciliation-30-records.json) has 33 `dcterms:relation` values. Map that field to **main subject (P921)**. Record 16 tests the IdRef manuscript-to-name fallback, record 19 tests manual search, and record 30 tests the exact person identifier that suggests **Q7724** at the bottom of the preview.

### Transformations

Use transformations only when an imported value needs a predictable adjustment before reconciliation or export, such as adding a prefix, removing a known fragment, or extracting an identifier. The sample preview updates as transformations are edited.

## 3. Reconciliation

Reconciliation turns mapped values into Wikidata-ready values. The table shows mapped fields down the left and Omeka record titles across the top. Select **Show only values that need review** to focus on unresolved values, or select **Review next value** to open the next one.

Each value shows a source badge, for example `Literal`, `ValueSuggest: VIAF`, or `Wikidata`. This explains which part of the Omeka value is being reconciled without exposing raw implementation details.

### Reviewing entity matches

- The modal starts with the Omeka record title, followed by the value position, Omeka field, Wikidata property, and original value and link.
- Check the identifier next to an exact lookup or the search term shown on a name or text candidate before selecting it.
- Select **Use this item** on the candidate you want. Press **Enter** to accept a single candidate or confirm a valid value. In a text area, use **Ctrl+Enter** or **⌘+Enter** to confirm.
- Click a QID to open that item in Wikidata for verification.
- Source URLs stay clickable below the reconciliation value and in the review dialog. Use them to verify the original record while reviewing an extracted ID or a Wikidata match.
- Press `1` to `9` to select the matching visible result by its number.
- Press `I` to skip the current value.
- Use **Apply this choice to identical values in this row** when the same value occurs repeatedly in the mapped field.

Both single-value and field reconciliation try the original label and a cleaned name when the label looks like a personal name. For example, `Strindberg, August (1849–1912)` is also searched as `August Strindberg`. Cleaned-name candidates appear first for review, and duplicate QIDs appear once.

Use **Confirm all** on a mapped item row to accept values with a single available candidate. Values with multiple candidates or no candidate stay open for review.

Select **Default label language** to fill in missing languages. Your choice appears at the start of the Label row. Use **Confirm all** on that row to confirm labels that have an imported or default language. Imported and already confirmed languages are preserved.

You can return to Mapping to add, ignore, or adjust fields. Reconciliation keeps the decisions for unchanged mappings.

## 4. References

Wikidata statements should state where the information came from. This step detects useful source links, including Omeka item URLs, OCLC WorldCat links, ARK identifiers, and compatible `sameAs` links.

Mark the sources you want as **Selected for assignment**, then choose **Assign selected** for each property. The assigned count shows how many source URLs are available for that property. Open the count to manage its sources individually. Add a custom reference when the collection uses another stable source URL.

## 5. Export

Export generates QuickStatements from the imported data, mappings, reconciliation decisions, and assigned references. The export performs a final format check, but resolve validation warnings in Reconciliation whenever possible.

Review the proposed item creations, updates, skipped values, and statements with references before inspecting the generated text. Copy or download the batch, or select **Open batch in QuickStatements** to review and run it there. Start with a small, representative batch or the Wikidata sandbox before applying a larger import.

## Practical Checklist

Before export, check that:

- The selected items are the intended Omeka S scope.
- Label and Instance of are meaningful for every item.
- Mapping samples show the value families you actually want to send.
- Important entity matches were verified through their QID links.
- Dates and external identifiers have no unresolved validation warnings.
- References are assigned where your data requires provenance.
- The generated QuickStatements are reviewed before submission.
