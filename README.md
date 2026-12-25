# מפת שטח

אפליקציית ווב לאייפון: תצלום ומפה טופוגרפית של ישראל, תלת-ממד, GPS, נ.צ, ציור, קו ראייה ושטחים נצפים, גם בלי קליטה.

- `js/core.js`: קו ראייה ושטחים נצפים. `js/geo.js`: מרחק, אזימוט, שטח, נ.צ. `js/tiles.js`: מקורות האריחים והשמירה לאופליין.
- `tools/build_dem.py`: חותך את מודל הגבהים (GeoTIFF, רשת 10 מ') לאריחים. רץ אוטומטית ב-GitHub Actions ונשמר במטמון.
- בדיקות: `python tests/make_sample.py s.tif && python tools/build_dem.py s.tif dem && node --test tests/*.test.mjs` (שטח מומצא, לבדיקה בלבד).

## מקורות
גבהים: קווי הגובה של המרכז למיפוי ישראל, עיבוד מפה לעם (omap.org.il). לוויין: EOxCloudless 2025, CC BY-NC-SA 4.0, לשימוש לא מסחרי.
מפה: OpenFreeMap, OpenMapTiles, OpenStreetMap contributors (ODbL). ספריות: `vendor/LICENSES.txt`.

המודל הוא של פני הקרקע בלבד. מבנים ועצים אינם נכללים, ופרטים קטנים מ-5 מ' גובה עלולים לחסור.
