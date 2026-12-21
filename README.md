# Invoice App

Run with Node 22 and npm using `npm ci` then `npm start`. To use the existing dependencies in a development copy, replace main.js, preload.js and the entire src directory together.

English is the default. Settings → Language switches both the interface and documents between English and Serbian. Existing entries are preserved. Labels use src/i18n.js. The invoice template in src/invoice.js is shared by the preview, PDF and print.

Enter your business information in Settings. In New invoice, search by company name or tax ID. Press Enter on a unique match to select it or on an unmatched name to start a new company. Only the name is required. Save and select returns to the invoice. Extra fields are under More details.

Existing profiles retain saved records, including any older sample data. New profiles have no prefilled company, bank or invoice. The app continues to use local Electron storage, Serbian tax text, RSD limits and the existing default rates. Check the rates and terms before issuing an invoice.
