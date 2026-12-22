# Bulk uploads

The upload form accepts `.csv` and `.xlsx` files. The first row must contain column names, and one of them must be `plot_number`. Every other column is saved as a measurement, using the column name as the measurement name:

```csv
plot_number,weight,fruit_count
A-1,12.5,14
A-2,9.8,
```

## How values are saved

Values are saved the same way as in the entry form:

- Numbers are saved as numbers. Codes with leading zeros, such as `007`, and numbers too large to store exactly stay as text.
- `true` and `false` are saved as yes/no values.
- Values starting with `[` or `{` are read as JSON lists and groups.
- Blank cells are saved as empty measurements.
- Excel dates are saved as `YYYY-MM-DD`. If a cell also has a time, the time is kept.

An upload is rejected if:

- A column name is repeated or starts with `_`. Those names are reserved for import details.
- A value sits in a column that has no name.
- A value is `NaN` or `Infinity`. Leave missing values blank instead.

Every named column is imported, including ones like `record_id` and `field_name` in a file exported from HarvestDB. Remove any columns you don't want saved as measurements.

## The `dynamic_data` column

Files can also have a `dynamic_data` column containing a JSON object, such as `{"weight": 12.5, "count": 3}`. It can be used along with regular measurement columns, but the same name can't be in both places for one row.

## Uploading

Uploads use `POST /api/v1/harvest-records/upload?harvest_event_id={harvest_event_id}`. The harvest event must already exist. Empty rows are skipped.

For XLSX uploads:

- Choose a harvest event for each worksheet, or skip it. Each imported worksheet needs its own column names in the first row.
- Numeric plot numbers are converted to text. To preserve leading zeros, store those cells as text in Excel.
- Replace formulas with values and fix Excel cell errors before uploading.

After uploading, the app shows the total record count and the names of the imported measurements. For XLSX files it also shows the name and count of each imported tab, and the names of any tabs that were not imported.

The upload response contains `records`, `imported_sheets` (each with `name` and `record_count`), and `skipped_sheets`. Both sheet lists are empty for CSV uploads.

All rows are validated before records are saved. If a row is invalid, the upload reports its row number and saves no records from that file.
