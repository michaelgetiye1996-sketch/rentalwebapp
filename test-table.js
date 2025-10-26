/**
 * Test script for Azure Table Storage connectivity and simple insert/list operations.
 * Usage:
 *   npm i @azure/data-tables dotenv uuid
 *   node test-table.js list
 *   node test-table.js insert
 *
 * Reads AZURE_STORAGE_CONNECTION_STRING and AZURE_TABLE_NAME from .env or environment.
 */
const { TableClient } = require('@azure/data-tables');
require('dotenv').config();

const conn = process.env.AZURE_STORAGE_CONNECTION_STRING;
const tableName = process.env.AZURE_TABLE_NAME || 'apartmets';

if (!conn) {
  console.error('Missing AZURE_STORAGE_CONNECTION_STRING in environment or .env');
  process.exit(1);
}

const tableClient = TableClient.fromConnectionString(conn, tableName);

async function listEntities() {
  console.log(`Listing entities from table "${tableName}" (partitionKey = 'apartments')...`);
  const filter = `PartitionKey eq 'apartments'`;
  let count = 0;
  for await (const entity of tableClient.listEntities({ queryOptions: { filter } })) {
    console.log('---');
    console.log('rowKey:', entity.rowKey);
    console.log('Title:', entity.Title);
    console.log('Price:', entity.Price);
    console.log('Images:', entity.Images);
    count++;
  }
  console.log(`Total entities listed: ${count}`);
}

async function insertEntity() {
  const { v4: uuidv4 } = require('uuid');
  const partitionKey = 'apartments';
  const rowKey = uuidv4();
  const entity = {
    partitionKey,
    rowKey,
    Title: 'PC Test Insert',
    Price: 123,
    Address: 'PC Test Address',
    ContactEmail: 'test@pc.local',
    Images: JSON.stringify(['https://rentalappstorage01.blob.core.windows.net/images/demo-test.jpg'])
  };
  try {
    await tableClient.createEntity(entity);
    console.log('Inserted entity with rowKey:', rowKey);
  } catch (err) {
    console.error('Error inserting entity:', err && err.message ? err.message : err);
  }
}

(async () => {
  const cmd = process.argv[2];
  if (cmd === 'list') {
    await listEntities();
  } else if (cmd === 'insert') {
    await insertEntity();
  } else {
    console.log('Usage: node test-table.js [list|insert]');
  }
})();