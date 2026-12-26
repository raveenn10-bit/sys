# Changelog

## Unreleased: audit/production-qa (26 December 2026)

### Added
- Product import (Excel, CSV, codes) with preview, history and undo
- Selling sizes, physical stock count, brand and category creation
- Cash drawer opening and closing
- Part returns with condition and reason
- Customer statements, supplier registration, payments and cheques
- Transfer cancel, part receive, damage, several items per transfer and purchase
- Branch selector on every record made from "All Branches"

### Changed
- Every money and stock change saves completely or not at all
- Receipts print on one page at the real paper size
- Team rules: only the Super Admin gives high roles

### Fixed
- 34 defects, listed in docs/audit/BUG_FIX_REPORT.md

### Database
- 0003_imports_and_indexes.sql (adds only)
