# Bulk uploads

The upload form accepts `.csv` and `.xlsx` files. `plot_number` is required, and every other column is saved as a measurement:

```csv
plot_number,weight,fruit_count
A-1,12.5,14
A-2,9.8,
```

- Leave missing values blank. `NaN` and `Infinity` are rejected.
- Column names can't repeat or start with `_`, and every value needs a column name.
- Codes with leading zeros, such as `007`, stay as text.
- Excel dates are saved as `YYYY-MM-DD`.
- An optional `dynamic_data` column can hold more measurements as a JSON object, such as `{"weight": 12.5}`. A name can't be in both places for the same row.
- Remove columns like `record_id` before uploading a file exported from HarvestDB, or they will be saved as measurements.

Uploads use `POST /api/v1/harvest-records/upload?harvest_event_id={harvest_event_id}`. The harvest event must already exist. Empty rows are skipped.

For XLSX uploads:

- Choose a harvest event for each worksheet, or skip it. Each imported worksheet needs its own column names in the first row.
- Numeric plot numbers are converted to text. To preserve leading zeros, store those cells as text in Excel.
- Replace formulas with values and fix Excel cell errors before uploading.

After uploading, the app shows the total record count and the names of the imported measurements. For XLSX files it also shows the name and count of each imported tab, and the names of any tabs that were not imported.

The upload response contains `records`, `imported_sheets` (each with `name` and `record_count`), and `skipped_sheets`. Both sheet lists are empty for CSV uploads.

All rows are validated before records are saved. If a row is invalid, the upload reports its row number and saves no records from that file.
