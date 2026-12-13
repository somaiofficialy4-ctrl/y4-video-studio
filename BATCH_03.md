# Batch 03 · Template visual diversity and typography

## Scope and review

Baseline `de01d6b` contained 1,000 IDs, 500 per engine and 20 per engine in each of 25 categories. The 929 generated editions use 20 directions and 14 shared base compositions. The remaining designs are 60 individually authored editorials and 11 legacy entries. The two renderers already consume recipe geometry, type treatment, graphic layers and entrance styles.

I inspected all 19 distance-zero pairs side by side. All were Remotion editions. Chapter Board and Side Notes repeatedly placed a wide headline above a screen with the same narrow right rail. Layer Study repeated the left rail and footer headline across several categories. The two Film Window examples shared horizontal title, footage and graphic bands. Frame and motion differences were often invisible in the opening still.

The 14 IDs in [edition-layouts.ts](src/design/edition-layouts.ts) cover all of these pairs. Each has separate landscape and portrait arrangements. Gaming News 3 places the portrait headline beside the aperture above a wide film frame. Digital Business 11 puts the timeline beside the lower headline in portrait and beside both footage and headline in landscape. The editions use the existing rise, sweep, lateral, shutter and depth entrances. No engine rewrite, ID migration, new font, provider, license or catalog dependency was needed.

Previous approvals for an affected project or scene require review again. Unchanged designs retain their previous approval inputs. The typography catalog remains at 300 designs, 200 fonts, 100 animations and 50 effects. The shared typography compositor and custom controls remain in place. This batch did not reverify every font or long headline.

## Measurements

Run `python3 scripts/catalog-similarity.py` from the repository root with Pillow available. The audit converts each WebP to grayscale before Lanczos resizing to 17 × 16. A bit is set when the left pixel exceeds the right. It compares all 499,500 unordered pairs per orientation, including across engines.

| Measure | Landscape before | Landscape after | Portrait before | Portrait after |
| --- | ---: | ---: | ---: | ---: |
| dHash distance 0 | 17 | 0 | 2 | 0 |
| dHash distance 1–8 | 1,428 | 1,305 | 571 | 496 |
| Different exact region arrangements among editions | 520 | 533 | 605 | 615 |
| Closely matching edition layouts | 14,059 | 13,620 | 32,447 | 32,072 |

The geometry test counts a pair when every x, y, width and height difference for all three corresponding regions is below ten percentage points. The reviewed groups also require at least two regions to change by ten points or more. Both checks exclude names, labels, color, fonts and motion. These thresholds are review heuristics. Many similar layouts remain. The current smoke fixture shows “Telefoonka?” and a different footage frame from the historical “Gemini?” posters, so the dHash delta includes fixture changes. Neither measure proves that every design looks different in motion.

## Evidence and repeatability

The original 1,978 historical receipts had matching poster data but none matched the baseline source fingerprint calculation. The batch driver is also part of the global code hash. The new ID filter limits work to requested catalog entries and rejects unknown or excluded IDs. Only the 28 affected orientation records and posters are refreshed. The other 1,950 receipts remain historical. Legacy entries retain their existing posters.

Run the following from the root to resume or check the selected proofs. The batch reuses matching receipt and poster hashes. Use a private scratch directory and retain its path between runs.

```sh
export Y4_CATALOG_IDS=$(grep -o 'rm-edition-[a-z0-9-]*' src/design/edition-layouts.ts | paste -sd, -)
export Y4_CATALOG_BATCH_DIR="$PWD/.batch03-proofs"
Y4_CATALOG_LIMIT=6 Y4_CATALOG_CONTINUE=1 Y4_CATALOG_INSTALL=1 xvfb-run -a npm run catalog:batch
unset Y4_CATALOG_IDS Y4_CATALOG_BATCH_DIR
python3 scripts/catalog-similarity.py
npm run typecheck
npm run lint
npm run build
Y4_REQUIRE_VERIFIED_CATALOG=1 npm test
```

Each proof covers eight frames at 30 fps starting at frame 22, at 768 × 432 or 432 × 768. The pipeline checks the encoded sample, extracts a lightweight poster and records SHA-256 hashes in [CATALOG_VERIFICATION.json](CATALOG_VERIFICATION.json). Full-duration exports, exhaustive typography playback and a catalog-wide refresh were outside this run.

## Verification results

The first pass produced 28 proofs in sequential batches of six or fewer. A second geometry review found several portrait arrangements still close to other editions. After refining six portraits, the pipeline regenerated 12 proofs because the fingerprint includes both orientations. The final report showed 12 rendered, 16 reused, zero pending and zero failed. All 28 installed fingerprints matched the current calculation with code hash `49d7007cbb0b71ad78fa9984b07f6fd56b4b12b4296a3353511945750b97c3b7`. All 1,978 poster hashes matched their receipts. I reviewed a contact sheet of the revised posters in both formats.

The host strict suite passed 207 tests with zero failures and four website-recording skips. The command sandbox blocked Electron startup and three local socket tests. Host runs used the normal desktop and local test fixtures. No paid calls, publishing or dependency changes were involved.

Type checking, lint, build and `git diff --check` passed.
