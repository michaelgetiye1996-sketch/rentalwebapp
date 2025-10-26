/* public/script.js
Updated: removed the apartment-card "Delete" button and its handlers.
Paste this whole file into Notepad and save as public\script.js (overwrite existing).
Then hard-reload the page (Ctrl+F5).
*/

const BASE_API = ''; // backend origin if needed, e.g. 'http://localhost:3000'
const READ_SAS_TOKEN = ''; // optional: read SAS token if you want to append client-side

let selectedFiles = [];
let apartments = [];

document.addEventListener('DOMContentLoaded', () => {
  setupImageUpload();
  setupFormSubmission();
  setupSearch();
  fetchAndRenderApartments();
});

/* Simple section switcher if your page uses it */
function showSection(sectionName) {
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  const el = document.getElementById(sectionName + '-section');
  if (el) el.classList.add('active');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  const btn = Array.from(document.querySelectorAll('.nav-btn')).find(b => (b.dataset.section === sectionName) || (b.getAttribute('onclick')||'').includes(sectionName));
  if (btn) btn.classList.add('active');
  if (sectionName === 'user') setTimeout(fetchAndRenderApartments, 100);
}

/* ---------- Helpers ---------- */
function appendReadSas(url) {
  if (!url) return url || '';
  try {
    const lower = url.toLowerCase();
    if (lower.includes('sv=')) return url;
    if (!READ_SAS_TOKEN) return url;
    return url + (url.includes('?') ? '&' : '?') + READ_SAS_TOKEN;
  } catch (e) {
    return url;
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

JSON.parseSafe = function (s) { try { return JSON.parse(s); } catch { return null; } };

/* ---------- Image upload UI ---------- */
function setupImageUpload() {
  const uploadArea = document.getElementById('image-upload-area');
  const imageInput = document.getElementById('image-input');
  if (!uploadArea || !imageInput) return;

  uploadArea.addEventListener('click', () => imageInput.click());
  uploadArea.addEventListener('dragover', e => { e.preventDefault(); uploadArea.classList.add('dragover'); });
  uploadArea.addEventListener('dragleave', e => { e.preventDefault(); uploadArea.classList.remove('dragover'); });
  uploadArea.addEventListener('drop', e => { e.preventDefault(); uploadArea.classList.remove('dragover'); handleFiles(e.dataTransfer.files); });
  imageInput.addEventListener('change', e => handleFiles(e.target.files));
}

function handleFiles(fileList) {
  Array.from(fileList).forEach(file => {
    if (!file.type || !file.type.startsWith('image/')) return;
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const reader = new FileReader();
    reader.onload = (ev) => {
      selectedFiles.push({ file, id, preview: ev.target.result });
      renderImagePreview();
    };
    reader.readAsDataURL(file);
  });
}

function renderImagePreview() {
  const preview = document.getElementById('image-preview');
  if (!preview) return;
  preview.innerHTML = '';
  selectedFiles.forEach(item => {
    const div = document.createElement('div');
    div.className = 'preview-image';
    // Keep the small remove button on previews (user requested not to change other parts).
    div.innerHTML = `<img src="${item.preview}" alt="Preview"><button type="button" class="remove-image" data-id="${item.id}"><i class="fas fa-times"></i></button>`;
    preview.appendChild(div);
  });
  preview.querySelectorAll('.remove-image').forEach(btn => {
    btn.addEventListener('click', e => {
      const id = e.currentTarget.dataset.id;
      selectedFiles = selectedFiles.filter(s => s.id !== id);
      renderImagePreview();
    });
  });
}

/* ---------- Form submission: upload files then post metadata ---------- */
function setupFormSubmission() {
  const form = document.getElementById('apartment-form');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('apartment-title').value.trim();
    const priceVal = document.getElementById('price').value;
    const address = document.getElementById('address').value.trim();
    const contactEmail = document.getElementById('contact-email').value.trim();

    if (!title || !priceVal || !address || !contactEmail) {
      showNotification('Please fill required fields', 'error'); return;
    }
    if (selectedFiles.length === 0) { showNotification('Please upload at least one image', 'error'); return; }

    const submitBtn = document.querySelector('.submit-btn');
    const originalHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Uploading...'; }

    try {
      const uploadedBlobUrls = [];
      for (const item of selectedFiles) {
        const safeName = `${Date.now().toString(36)}_${item.file.name.replace(/[^a-zA-Z0-9_\-\.]/g, '_')}`;
        const sasResp = await fetch(`${BASE_API}/api/sas?filename=${encodeURIComponent(safeName)}`);
        if (!sasResp.ok) {
          const t = await sasResp.text().catch(() => '');
          throw new Error(`Failed to get upload URL: ${sasResp.status} ${t}`);
        }
        const sasJson = await sasResp.json();
        const uploadUrl = sasJson.uploadUrl;
        const blobUrl = sasJson.blobUrl;

        const putResp = await fetch(uploadUrl, {
          method: 'PUT', body: item.file,
          headers: { 'x-ms-blob-type': 'BlockBlob', 'Content-Type': item.file.type || 'application/octet-stream' }
        });
        if (!(putResp.status === 201 || putResp.status === 200)) {
          const t = await putResp.text().catch(() => '');
          throw new Error(`Blob upload failed: ${putResp.status} ${t}`);
        }
        uploadedBlobUrls.push(blobUrl);
      }

      const payload = {
        title,
        price: Number(priceVal),
        bedrooms: document.getElementById('bedrooms').value,
        bathrooms: document.getElementById('bathrooms').value,
        size: document.getElementById('size').value || null,
        address,
        description: document.getElementById('description').value || '',
        amenities: document.getElementById('amenities').value,
        contactEmail,
        contactPhone: document.getElementById('contact-phone').value || '',
        images: uploadedBlobUrls
      };

      const saveResp = await fetch(`${BASE_API}/api/apartments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      if (!saveResp.ok) {
        const err = await saveResp.json().catch(() => ({}));
        throw new Error(err.error || `Failed to save (${saveResp.status})`);
      }

      form.reset(); selectedFiles = []; renderImagePreview();
      showNotification('Apartment uploaded successfully', 'success');
      await fetchAndRenderApartments();
      if (typeof showSection === 'function') showSection('user');

    } catch (err) {
      console.error(err); showNotification(err.message || 'Upload failed', 'error');
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = originalHtml; }
    }
  });
}

/* ---------- Fetch & render apartments ---------- */
async function fetchAndRenderApartments() {
  const loading = document.getElementById('loading'); if (loading) loading.style.display = 'block';
  try {
    const params = new URLSearchParams();
    const location = document.getElementById('search-location')?.value;
    const maxPrice = document.getElementById('max-price')?.value;
    const minBedrooms = document.getElementById('min-bedrooms')?.value;
    if (location) params.set('location', location);
    if (maxPrice) params.set('maxPrice', maxPrice);
    if (minBedrooms) params.set('minBedrooms', minBedrooms);

    const resp = await fetch(`${BASE_API}/api/apartments?${params.toString()}`);
    if (!resp.ok) throw new Error('Failed to load apartments');
    const list = await resp.json();
    apartments = Array.isArray(list) ? list : [];
    displayApartments(apartments);
  } catch (err) {
    console.error('Load apartments error:', err);
    const grid = document.getElementById('apartments-grid');
    if (grid) grid.innerHTML = `<p style="color:white">Error loading apartments</p>`;
  } finally { if (loading) loading.style.display = 'none'; }
}

function displayApartments(list) {
  const grid = document.getElementById('apartments-grid'); if (!grid) return;
  if (!list || list.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; color: white; padding: 3rem;">
      <i class="fas fa-home" style="font-size: 3rem; margin-bottom: 1rem; opacity: 0.5;"></i>
      <h3>No apartments found</h3><p>Be the first to upload an apartment!</p></div>`;
    return;
  }
  grid.innerHTML = '';
  list.forEach(a => {
    const card = createApartmentCard(a);
    grid.appendChild(card);
  });

  // attach contact handlers
  grid.querySelectorAll('.contact-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = e.currentTarget.dataset.id;
      contactOwnerById(id);
    });
  });

  // Note: delete handlers intentionally omitted (no delete buttons rendered)
}

/* ---------- Apartment card renderer (no Delete button) ---------- */
function createApartmentCard(apartment) {
  const card = document.createElement('div');
  card.className = 'apartment-card';

  const images = Array.isArray(apartment.images) ? apartment.images : (apartment.Images ? JSON.parseSafe(apartment.Images) || [] : []);
  const imgSrcRaw = images.length ? images[0] : '';
  const imgSrc = appendReadSas(imgSrcRaw); // append SAS for read access when rendering

  const amenitiesHtml = (Array.isArray(apartment.amenities) ? apartment.amenities : (apartment.amenities || [])).map(amenity => `<span class="amenity-tag">${escapeHtml(amenity)}</span>`).join('');

  card.innerHTML = `
    <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(apartment.title || apartment.Title || '')}" class="apartment-image"
         onerror="this.src='data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzUwIiBoZWlnaHQ9IjI1MCIgdmlld0JveD0iMCAwIDM1MCAyNTAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIzNTAiIGhlaWdodD0iMjUwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik0xNzUgMTI1TDE0MCA5MEgxNzVMMjEwIDEyNUgxNzVaIiBmaWxsPSIjRTVFN0VCIi8+Cjx0ZXh0IHg9IjE3NSIgeT0iMTQwIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmaWxsPSIjOUNBM0FGIiBmb250LWZhbWlseT0ic3lzdGVtLXVpIiBmb250LXNpemU9IjE0Ij5ObyBJbWFnZTwvdGV4dD4KPC9zdmc+'">
    <div class="apartment-content">
      <h3 class="apartment-title">${escapeHtml(apartment.title || apartment.Title || '')}</h3>
      <div class="apartment-price">$${Number(apartment.price || apartment.Price || 0).toLocaleString()}/month</div>
      <div class="apartment-details">
        <span><i class="fas fa-bed"></i> ${escapeHtml(apartment.bedrooms || apartment.Bedrooms || '')}</span>
        <span><i class="fas fa-bath"></i> ${escapeHtml(apartment.bathrooms || apartment.Bathrooms || '')}</span>
        ${apartment.size || apartment.Size ? `<span><i class="fas fa-ruler-combined"></i> ${escapeHtml(apartment.size || apartment.Size)}</span>` : ''}
      </div>
      <div class="apartment-address"><i class="fas fa-map-marker-alt"></i> ${escapeHtml(apartment.address || apartment.Address || '')}</div>
      ${apartment.description || apartment.Description ? `<div class="apartment-description">${escapeHtml(apartment.description || apartment.Description)}</div>` : ''}
      ${Array.isArray(apartment.amenities) && apartment.amenities.length ? `<div class="apartment-amenities">${amenitiesHtml}</div>` : ''}
      <div class="contact-info">
        <p><i class="fas fa-envelope"></i> ${escapeHtml(apartment.contactEmail || apartment.ContactEmail || '')}</p>
        ${apartment.contactPhone || apartment.ContactPhone ? `<p><i class="fas fa-phone"></i> ${escapeHtml(apartment.contactPhone || apartment.ContactPhone)}</p>` : ''}
        <div style="margin-top:0.5rem">
          <button class="contact-btn" data-id="${escapeHtml(apartment.RowKey || apartment.id || '')}">Contact Owner</button>
        </div>
      </div>
    </div>
  `;
  return card;
}

/* ---------- Search wiring ---------- */
function setupSearch() {
  const searchLocation = document.getElementById('search-location');
  const maxPrice = document.getElementById('max-price');
  const minBedrooms = document.getElementById('min-bedrooms');
  if (searchLocation) searchLocation.addEventListener('input', fetchAndRenderApartments);
  if (maxPrice) maxPrice.addEventListener('input', fetchAndRenderApartments);
  if (minBedrooms) minBedrooms.addEventListener('change', fetchAndRenderApartments);
}

/* ---------- Contact owner ---------- */
function contactOwnerById(id) {
  const apt = apartments.find(a => (a.RowKey === id) || (a.id === id));
  if (!apt) return showNotification('Apartment not found', 'error');
  const email = apt.contactEmail || apt.ContactEmail;
  const subject = encodeURIComponent(`Interested in ${apt.title || apt.Title}`);
  const body = encodeURIComponent(`Hi,\n\nI'm interested in your apartment: ${apt.title || apt.Title}\nAddress: ${apt.address || apt.Address}\n\nIs it still available?\n\nThanks.`);
  window.location.href = `mailto:${email}?subject=${subject}&body=${body}`;
}

/* ---------- Notifications ---------- */
function showNotification(message, type = 'success') {
  const n = document.getElementById('notification');
  if (!n) { alert(message); return; }
  n.textContent = message;
  n.className = `notification ${type} show`;
  setTimeout(() => n.classList.remove('show'), 3500);
}