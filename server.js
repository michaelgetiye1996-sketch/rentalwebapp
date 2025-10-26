/**
 * server.js
 * Updated to avoid ESM uuid import (uses crypto.randomUUID()) and to provide:
 *  - /api/sas?filename=...  -> returns uploadUrl + blobUrl (SAS for upload)
 *  - POST /api/apartments     -> create table entity (Images stored as JSON array)
 *  - GET  /api/apartments     -> list entities (images converted to short-lived read SAS URLs if possible)
 *  - DELETE /api/apartments/:rowKey -> delete blobs referenced and delete table entity
 *
 * Requirements:
 *   npm install express cors body-parser dotenv @azure/storage-blob @azure/data-tables
 *
 * Environment variables (in .env):
 *   AZURE_STORAGE_CONNECTION_STRING
 *   AZURE_STORAGE_ACCOUNT
 *   AZURE_STORAGE_ACCOUNT_KEY
 *   AZURE_TABLE_NAME (default: apartmets)
 *   AZURE_BLOB_CONTAINER (default: images)
 *   PORT (default: 3000)
 *
 * Note: Keep your keys/connection strings secret. Rotate keys after demos if leaked.
 */

require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const bodyParser = require('body-parser');
const { randomUUID } = require('crypto');

const {
  BlobServiceClient,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
  BlobSASPermissions,
  SASProtocol
} = require('@azure/storage-blob');

const { TableClient } = require('@azure/data-tables');

const AZURE_CONN = process.env.AZURE_STORAGE_CONNECTION_STRING || '';
const AZURE_ACCOUNT = process.env.AZURE_STORAGE_ACCOUNT || '';
const AZURE_ACCOUNT_KEY = process.env.AZURE_STORAGE_ACCOUNT_KEY || '';
const AZURE_TABLE_NAME = process.env.AZURE_TABLE_NAME || 'apartmets';
const AZURE_BLOB_CONTAINER = process.env.AZURE_BLOB_CONTAINER || 'images';
const PORT = process.env.PORT || 3000;

if (!AZURE_CONN && (!AZURE_ACCOUNT || !AZURE_ACCOUNT_KEY)) {
  console.warn('Missing Azure storage configuration. Set AZURE_STORAGE_CONNECTION_STRING or AZURE_ACCOUNT / AZURE_ACCOUNT_KEY in .env');
}

// Initialize BlobServiceClient and sharedKeyCredential if possible
let blobServiceClient;
let sharedKeyCredential;
if (AZURE_CONN) {
  blobServiceClient = BlobServiceClient.fromConnectionString(AZURE_CONN);
}
if (AZURE_ACCOUNT && AZURE_ACCOUNT_KEY) {
  sharedKeyCredential = new StorageSharedKeyCredential(AZURE_ACCOUNT, AZURE_ACCOUNT_KEY);
  // If blobServiceClient not created via connection string, create from account url + credential
  if (!blobServiceClient) {
    const accountUrl = `https://${AZURE_ACCOUNT}.blob.core.windows.net`;
    blobServiceClient = new BlobServiceClient(accountUrl, sharedKeyCredential);
  }
}

// Initialize TableClient
let tableClient;
try {
  if (AZURE_CONN) {
    tableClient = TableClient.fromConnectionString(AZURE_CONN, AZURE_TABLE_NAME);
  } else {
    throw new Error('AZURE_STORAGE_CONNECTION_STRING required for TableClient');
  }
} catch (err) {
  console.warn('Table client not initialized:', err && err.message);
}

const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- Helper: create upload SAS for a blob (write/create) ---------- */
function generateUploadSasToken(blobName, minutes = 10) {
  if (!sharedKeyCredential) throw new Error('Shared key credential missing; cannot generate SAS on server');

  const startsOn = new Date(Date.now() - 5 * 60 * 1000); // allow small clock skew
  const expiresOn = new Date(Date.now() + minutes * 60 * 1000);

  const permissions = BlobSASPermissions.parse('cw'); // create + write
  const sas = generateBlobSASQueryParameters({
    containerName: AZURE_BLOB_CONTAINER,
    blobName,
    permissions,
    startsOn,
    expiresOn,
    protocol: SASProtocol.Https
  }, sharedKeyCredential).toString();

  const blobUrl = `https://${AZURE_ACCOUNT}.blob.core.windows.net/${AZURE_BLOB_CONTAINER}/${encodeURIComponent(blobName)}`;
  const uploadUrl = `${blobUrl}?${sas}`;
  return { uploadUrl, blobUrl, sas };
}

/* ---------- Helper: create read SAS for a blob ---------- */
function generateReadSasUrl(blobName, minutes = 10) {
  if (!sharedKeyCredential) {
    // if we cannot sign SAS, simply return the original blob path (may be public) or the name
    return `https://${AZURE_ACCOUNT}.blob.core.windows.net/${AZURE_BLOB_CONTAINER}/${encodeURIComponent(blobName)}`;
  }

  const startsOn = new Date(Date.now() - 5 * 60 * 1000);
  const expiresOn = new Date(Date.now() + minutes * 60 * 1000);
  const permissions = BlobSASPermissions.parse('r'); // read
  const sas = generateBlobSASQueryParameters({
    containerName: AZURE_BLOB_CONTAINER,
    blobName,
    permissions,
    startsOn,
    expiresOn,
    protocol: SASProtocol.Https
  }, sharedKeyCredential).toString();

  return `https://${AZURE_ACCOUNT}.blob.core.windows.net/${AZURE_BLOB_CONTAINER}/${encodeURIComponent(blobName)}?${sas}`;
}

/* ---------- Route: generate SAS for upload ---------- */
app.get('/api/sas', async (req, res) => {
  try {
    const filename = req.query.filename;
    if (!filename) return res.status(400).json({ error: 'filename query parameter required' });

    // sanitize filename a little (keep directory structure if present)
    const safeName = filename.replace(/[^a-zA-Z0-9_\-\.\/]/g, '_');

    if (!sharedKeyCredential) {
      // If we don't have shared key credential, but we do have connection string we can generate SAS another way
      // For simplicity, require account key for server-side SAS generation
      return res.status(500).json({ error: 'Server cannot generate SAS: missing account key' });
    }

    const { uploadUrl, blobUrl } = generateUploadSasToken(safeName, 15); // 15 minutes for upload
    return res.json({ uploadUrl, blobUrl });
  } catch (err) {
    console.error('GET /api/sas error:', err && err.message ? err.message : err);
    return res.status(500).json({ error: 'Failed to generate SAS', detail: err && err.message });
  }
});

/* ---------- Route: create apartment listing (POST) ---------- */
app.post('/api/apartments', async (req, res) => {
  try {
    console.log('POST /api/apartments body:', JSON.stringify(req.body || {}, null, 2));
    const body = req.body || {};
    if (!body.title || !body.price || !body.address || !body.contactEmail) {
      return res.status(400).json({ error: 'Missing required fields: title, price, address, contactEmail' });
    }
    if (!tableClient) {
      return res.status(500).json({ error: 'Server misconfiguration: table client not initialized' });
    }

    const partitionKey = 'apartments';
    const rowKey = randomUUID();

    const imagesArray = Array.isArray(body.images) ? body.images : (body.images ? String(body.images).split(',').map(s => s.trim()).filter(Boolean) : []);
    const amenitiesArray = Array.isArray(body.amenities) ? body.amenities : (body.amenities ? String(body.amenities).split(',').map(s => s.trim()).filter(Boolean) : []);

    const entity = {
      partitionKey,
      rowKey,
      Title: body.title,
      Price: Number(body.price),
      Bedrooms: body.bedrooms ? String(body.bedrooms) : '',
      Bathrooms: body.bathrooms ? String(body.bathrooms) : '',
      Size: body.size ? Number(body.size) : null,
      Address: body.address,
      Description: body.description || '',
      Amenities: JSON.stringify(amenitiesArray),
      Images: JSON.stringify(imagesArray),
      ContactEmail: body.contactEmail,
      ContactPhone: body.contactPhone || '',
      CreatedAt: new Date().toISOString()
    };

    await tableClient.createEntity(entity);
    console.log('Created table entity rowKey=', rowKey);
    return res.status(201).json({ message: 'Apartment saved', id: rowKey });
  } catch (err) {
    console.error('POST /api/apartments error:', err && (err.message || err));
    return res.status(500).json({ error: 'Failed to save apartment', detail: err && (err.message || String(err)) });
  }
});

/* ---------- Route: list apartments (GET) ---------- */
app.get('/api/apartments', async (req, res) => {
  try {
    if (!tableClient) return res.status(500).json({ error: 'Table client not initialized' });

    const items = [];
    const filter = `PartitionKey eq 'apartments'`;
    for await (const entity of tableClient.listEntities({ queryOptions: { filter } })) {
      // parse images and convert to read SAS URLs (if possible)
      let rawImages = [];
      try { rawImages = JSON.parse(entity.Images || '[]'); } catch (e) { rawImages = []; }

      const imagesWithSas = [];
      for (const img of rawImages) {
        if (!img) continue;
        // if stored as full URL, extract blob name
        let blobName = img;
        try {
          const u = new URL(img);
          blobName = decodeURIComponent(u.pathname.split('/').pop());
        } catch (_) {
          // treat as blob name already
        }
        // generate read SAS (if sharedKeyCredential available), else return original img
        const readUrl = sharedKeyCredential ? generateReadSasUrl(blobName, 15) : img;
        imagesWithSas.push(readUrl);
      }

      items.push({
        partitionKey: entity.partitionKey,
        rowKey: entity.rowKey,
        title: entity.Title,
        price: entity.Price,
        bedrooms: entity.Bedrooms,
        bathrooms: entity.Bathrooms,
        size: entity.Size,
        address: entity.Address,
        description: entity.Description,
        amenities: (() => { try { return JSON.parse(entity.Amenities || '[]'); } catch { return []; } })(),
        images: imagesWithSas,
        contactEmail: entity.ContactEmail,
        contactPhone: entity.ContactPhone,
        createdAt: entity.CreatedAt
      });
    }

    return res.json(items);
  } catch (err) {
    console.error('GET /api/apartments error:', err && (err.message || err));
    return res.status(500).json({ error: 'Failed to list apartments', detail: err && (err.message || String(err)) });
  }
});

/* ---------- Route: delete apartment (and its blobs) ---------- */
app.delete('/api/apartments/:rowKey', async (req, res) => {
  try {
    const { rowKey } = req.params;
    if (!rowKey) return res.status(400).json({ error: 'rowKey required' });

    if (!tableClient) return res.status(500).json({ error: 'Table client not initialized' });

    // read existing entity
    let entity;
    try {
      entity = await tableClient.getEntity('apartments', rowKey);
    } catch (err) {
      if (err && (err.statusCode === 404 || err.statusCode === 400)) {
        return res.status(404).json({ error: 'Entity not found' });
      }
      console.warn('Error getting entity before delete:', err && err.message);
    }

    // delete blobs referenced by Images (ignore missing blobs)
    if (entity && entity.Images) {
      let images = [];
      try { images = JSON.parse(entity.Images || '[]'); } catch { images = []; }
      if (images.length && blobServiceClient) {
        const containerClient = blobServiceClient.getContainerClient(AZURE_BLOB_CONTAINER);
        for (const img of images) {
          try {
            let blobName = img;
            try {
              const u = new URL(img);
              blobName = decodeURIComponent(u.pathname.split('/').pop());
            } catch (_) {}
            const blobClient = containerClient.getBlockBlobClient(blobName);
            await blobClient.deleteIfExists();
            console.log('Deleted blob (if existed):', blobName);
          } catch (innerErr) {
            console.warn('Failed deleting blob', innerErr && innerErr.message);
          }
        }
      }
    }

    // delete the table entity
    await tableClient.deleteEntity('apartments', rowKey);
    return res.json({ message: 'Deleted' });
  } catch (err) {
    console.error('DELETE /api/apartments error:', err && (err.message || err));
    return res.status(500).json({ error: 'Failed to delete apartment', detail: err && (err.message || String(err)) });
  }
});

/* ---------- Fallback route for single page apps ---------- */
app.get('*', (req, res) => {
  const publicIndex = path.join(__dirname, 'public', 'index.html');
  res.sendFile(publicIndex);
});

/* ---------- Start server ---------- */
app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});