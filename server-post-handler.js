/**
 * Replace your POST /api/apartments route with this snippet in server.js
 * Requires tableClient to be initialized earlier in server.js (TableClient).
 */
app.post('/api/apartments', async (req, res) => {
  try {
    console.log('Received POST /api/apartments:', JSON.stringify(req.body || {}, null, 2));
    const body = req.body || {};
    if (!body.title || !body.price || !body.address || !body.contactEmail) {
      return res.status(400).json({ error: 'Missing required fields: title, price, address, contactEmail' });
    }
    if (!tableClient) {
      return res.status(500).json({ error: 'Table client not initialized' });
    }

    const partitionKey = 'apartments';
    const rowKey = require('uuid').v4();
    const imagesArray = Array.isArray(body.images) ? body.images : (body.images ? String(body.images).split(',').map(s=>s.trim()).filter(Boolean):[]);
    const amenitiesArray = Array.isArray(body.amenities) ? body.amenities : (body.amenities ? String(body.amenities).split(',').map(s=>s.trim()).filter(Boolean):[]);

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
    console.log('Table entity created:', rowKey);
    return res.status(201).json({ message: 'Apartment saved', id: rowKey });
  } catch (err) {
    console.error('POST /api/apartments error:', err && (err.message || err));
    return res.status(500).json({ error: 'Failed to save apartment', detail: err && (err.message || String(err)) });
  }
});