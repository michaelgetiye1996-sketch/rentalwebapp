/**
 * Delete a blob and table entities that reference that blob.
 * Usage:
 *   npm i @azure/storage-blob @azure/data-tables dotenv
 *   node delete-listing-by-blob.js <blobNameOrUrl>
 *
 * Uses .env keys: AZURE_STORAGE_CONNECTION_STRING, AZURE_TABLE_NAME, AZURE_BLOB_CONTAINER, PARTITION_KEY
 */
require('dotenv').config();
const { BlobServiceClient } = require('@azure/storage-blob');
const { TableClient } = require('@azure/data-tables');

if (process.argv.length < 3) {
  console.error('Usage: node delete-listing-by-blob.js <blobNameOrUrl>');
  process.exit(1);
}

const input = process.argv[2];
const AZURE_STORAGE_CONNECTION_STRING = process.env.AZURE_STORAGE_CONNECTION_STRING;
const AZURE_TABLE_NAME = process.env.AZURE_TABLE_NAME || 'apartmets';
const AZURE_BLOB_CONTAINER = process.env.AZURE_BLOB_CONTAINER || 'images';
const PARTITION_KEY = process.env.PARTITION_KEY || 'apartments';

function extractBlobNameAndContainer(inputStr) {
  try {
    const u = new URL(inputStr);
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return { container: parts[0], blobName: decodeURIComponent(parts.slice(1).join('/')) };
    }
  } catch (e) {}
  return { container: AZURE_BLOB_CONTAINER, blobName: inputStr };
}

(async () => {
  const { container, blobName } = extractBlobNameAndContainer(input);
  console.log(`Target container: "${container}", blob: "${blobName}"`);
  const blobServiceClient = BlobServiceClient.fromConnectionString(AZURE_STORAGE_CONNECTION_STRING);
  const containerClient = blobServiceClient.getContainerClient(container);
  try {
    const blobClient = containerClient.getBlockBlobClient(blobName);
    const delResp = await blobClient.deleteIfExists();
    console.log(`Deleted blob "${blobName}": success=${delResp.succeeded}`);
  } catch (err) {
    console.error('Error deleting blob:', err && err.message ? err.message : err);
  }

  try {
    const tableClient = TableClient.fromConnectionString(AZURE_STORAGE_CONNECTION_STRING, AZURE_TABLE_NAME);
    const filter = `PartitionKey eq '${PARTITION_KEY}'`;
    let deleted = 0;
    for await (const entity of tableClient.listEntities({ queryOptions: { filter } })) {
      const images = (() => { try { return JSON.parse(entity.Images || '[]'); } catch { return []; } })();
      const found = images.some(img => {
        try { const u = new URL(img); return decodeURIComponent(u.pathname.split('/').pop()) === blobName; } catch { return img === blobName || img.endsWith('/' + blobName); }
      });
      if (found) {
        await tableClient.deleteEntity(entity.partitionKey, entity.rowKey);
        console.log(`Deleted table entity: rowKey=${entity.rowKey}`);
        deleted++;
      }
    }
    console.log(`Deleted ${deleted} entities referencing blob ${blobName}`);
  } catch (err) {
    console.error('Error scanning table:', err && err.message ? err.message : err);
  }
})();