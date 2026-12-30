# Bulk uploads

The upload form accepts `.csv` and `.xlsx` files. `plot_number` is required (`SN` is used if it's missing), and every other column is saved as a measurement:

```csv
plot_number,weight,fruit_count
A-1,12.5,14
A-2,9.8,
```

- Leave missing values blank. `NaN` and `Infinity` are rejected.
- Column names can't start with `_`. A repeated column is only accepted if its values match or are blank.
- Values under a blank column name are saved as `Column C`, using the Excel column letter.
- When `SN` is the plot number, rows with only an `SN` are skipped, and rows with a blank `SN` are named by row, such as `Row 9`.
- Codes with leading zeros, such as `007`, stay as text.
- Excel dates are saved as `YYYY-MM-DD`.
- An optional `dynamic_data` column can hold more measurements as a JSON object, such as `{"weight": 12.5}`. A name can't be in both places for the same row.
- Remove columns like `record_id` before uploading a file exported from HarvestDB, or they will be saved as measurements.

Uploads use `POST /api/v1/harvest-records/upload`. CSV uploads need `?harvest_event_id={harvest_event_id}`, and that event must already exist. Empty rows are skipped.

For XLSX uploads:

- Each worksheet goes to the event with its location and date. Missing fields and events are created.
- The location and date are filled in from the `Location` and `Date of harvest` columns when a worksheet has only one. They apply to every row.
- If a worksheet has several dates or locations, leave that box blank to use each row's own value.
- Worksheets without a `plot_number` or `SN` column are skipped.
- Each imported worksheet needs its own column names in the first row.
- Numeric plot numbers are converted to text. To preserve leading zeros, store those cells as text in Excel.
- Formulas use the result saved by Excel. Fix cell errors before uploading.

After uploading, the app shows the total record count and the names of the imported measurements. For XLSX files it also shows the name and count of each imported tab, and the names of any tabs that were not imported.

The upload response contains `records`, `imported_sheets` (each with `name` and `record_count`), `skipped_sheets`, and `created_events` (each with `id`, `field_name`, and `harvest_date`). The last three are empty for CSV uploads.

All rows are validated before records are saved. If a row is invalid, the upload reports its row number and saves no records from that file.
