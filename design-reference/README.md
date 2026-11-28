# Design reference

Clickable mock screens from the design phase. Use them for layout, copy, colours and behaviour, not as code to copy: they use a design-tool component format (`<x-dc>`, `<sc-for>`, `{{ holes }}`) that won't run on its own.

| File | Screen |
| --- | --- |
| Main.dc.html | Dashboard |
| Settings.dc.html | Family settings |
| Import.dc.html | Import expenses (upload, preview with validation, confirm) |
| Commit.dc.html | Step 1 – Commit contributions |
| Board.dc.html | Step 2 – Planning board (drag and drop, locking, meters, add expense) |
| Review.dc.html | Step 3 – Joint review (totals, roll-over, assign/split/remove/edit, approvals) |
| Final.dc.html | Step 4 – Final budget |

The data and logic in each file's `<script type="text/x-dc">` block show the intended calculations (meters, roll-over, CSV validation).
