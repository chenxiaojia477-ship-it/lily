const PAGE_BYTES = Uint8Array.from(atob('__HTML_BASE64__'), c => c.charCodeAt(0));
const PAGE = new TextDecoder('utf-8').decode(PAGE_BYTES);

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') {
      return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
    }
    if (!url.pathname.startsWith('/api/records') && !url.pathname.startsWith('/api/stock')) return new Response('Not found', { status: 404 });
    if (!env.BUCKET) return json({ error: 'Storage is not configured' }, 503);

    if (request.method === 'GET' && url.pathname === '/api/stock') {
      const stocks = [];
      let cursor;
      do {
        const page = await env.BUCKET.list({ prefix: 'settings/stocks/', cursor });
        for (const object of page.objects) {
          const stored = await env.BUCKET.get(object.key);
          if (!stored) continue;
          try { const stock = await stored.json(); if (stock.item === 'hat') stocks.push(stock); } catch {}
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return json(stocks);
    }

    if (request.method === 'POST' && url.pathname === '/api/stock') {
      let stock;
      try { stock = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
      if (!stock || !stock.item === 'hat' || !['125', '115'].includes(stock.warehouse) ||
          !Number.isSafeInteger(stock.qty) || stock.qty < 0) return json({ error: 'Invalid stock total' }, 400);
      const saved = { item: stock.item, warehouse: stock.warehouse, qty: stock.qty, updatedAt: Date.now() };
      await env.BUCKET.put(`settings/stocks/${saved.item}-${saved.warehouse}.json`, JSON.stringify(saved), { httpMetadata: { contentType: 'application/json' } });
      return json(saved, 201);
    }

    if (request.method === 'GET' && url.pathname === '/api/records') {
      const records = [];
      let cursor;
      do {
        const page = await env.BUCKET.list({ prefix: 'records/', cursor });
        for (const object of page.objects) {
          const stored = await env.BUCKET.get(object.key);
          if (!stored) continue;
          try {
            const record = await stored.json();
            if (record.item !== 'slippers') records.push(record);
          } catch {}
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return json(records);
    }

    if (request.method === 'POST' && url.pathname === '/api/records') {
      let record;
      try { record = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
      const item = record?.item || 'hat';
      if (!record || !item === 'hat' || !['in', 'out'].includes(record.type) || !['stop', '275', 'shopee'].includes(record.dest) || !['125', '115'].includes(record.warehouse) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !Number.isSafeInteger(record.qty) || record.qty < 1 ||
          (record.type === 'in' && record.dest !== 'stop') || (record.type === 'out' && record.dest === 'stop')) {
        return json({ error: 'Invalid record' }, 400);
      }
      const photos = Array.isArray(record.photos) ? record.photos.slice(0, 8) : [];
      if (photos.some(p => typeof p !== 'string' || !p.startsWith('data:image/jpeg;base64,') || p.length > 1_500_000)) {
        return json({ error: 'Invalid photo' }, 400);
      }
      const id = crypto.randomUUID();
      const photoKeys = [];
      for (let i = 0; i < photos.length; i++) {
        const key = `photos/${id}-${i}.jpg`;
        const binary = atob(photos[i].slice('data:image/jpeg;base64,'.length));
        const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
        await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
        photoKeys.push(key);
      }
      const saved = {
        id, item, type: record.type, date: record.date, dest: record.dest, warehouse: record.warehouse, qty: record.qty,
        note: String(record.note || '').slice(0, 500), photoKeys, photosCount: photoKeys.length, createdAt: Date.now(),
      };
      await env.BUCKET.put(`records/${id}.json`, JSON.stringify(saved), { httpMetadata: { contentType: 'application/json' } });
      return json({ id, createdAt: saved.createdAt }, 201);
    }

    const match = url.pathname.match(/^\/api\/records\/([\w-]+)$/);
    if (request.method === 'GET' && match) {
      const object = await env.BUCKET.get(`records/${match[1]}.json`);
      if (!object) return json({ error: 'Record not found' }, 404);
      const record = await object.json();
      const photos = [];
      for (const key of record.photoKeys || []) {
        const photo = await env.BUCKET.get(key);
        if (!photo) continue;
        const bytes = new Uint8Array(await photo.arrayBuffer());
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        photos.push(`data:image/jpeg;base64,${btoa(binary)}`);
      }
      return json({ ...record, photos });
    }
    if (request.method === 'PUT' && match) {
      const id = match[1];
      const object = await env.BUCKET.get(`records/${id}.json`);
      if (!object) return json({ error: 'Record not found' }, 404);
      let record;
      try { record = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
      const item = record?.item || 'hat';
      if (!record || !item === 'hat' || !['in', 'out'].includes(record.type) || !['stop', '275', 'shopee'].includes(record.dest) || !['125', '115'].includes(record.warehouse) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !Number.isSafeInteger(record.qty) || record.qty < 1 ||
          (record.type === 'in' && record.dest !== 'stop') || (record.type === 'out' && record.dest === 'stop')) return json({ error: 'Invalid record' }, 400);
      const previous = await object.json();
      const photos = Array.isArray(record.photos) ? record.photos.slice(0, 8) : [];
      if (photos.some(p => typeof p !== 'string' || !p.startsWith('data:image/jpeg;base64,') || p.length > 1_500_000)) return json({ error: 'Invalid photo' }, 400);
      const photoKeys = [];
      for (let i = 0; i < photos.length; i++) {
        const key = `photos/${id}-${Date.now()}-${i}.jpg`;
        const binary = atob(photos[i].slice('data:image/jpeg;base64,'.length));
        await env.BUCKET.put(key, Uint8Array.from(binary, c => c.charCodeAt(0)), { httpMetadata: { contentType: 'image/jpeg' } });
        photoKeys.push(key);
      }
      const saved = { id, item, type: record.type, date: record.date, dest: record.dest, warehouse: record.warehouse, qty: record.qty,
        note: String(record.note || '').slice(0, 500), photoKeys, photosCount: photoKeys.length, createdAt: previous.createdAt, updatedAt: Date.now() };
      await env.BUCKET.put(`records/${id}.json`, JSON.stringify(saved), { httpMetadata: { contentType: 'application/json' } });
      for (const key of previous.photoKeys || []) await env.BUCKET.delete(key);
      return json({ id, createdAt: saved.createdAt, updatedAt: saved.updatedAt });
    }
    if (request.method === 'DELETE' && match) {
      const id = match[1];
      const object = await env.BUCKET.get(`records/${id}.json`);
      if (!object) return json({ error: 'Record not found' }, 404);
      const record = await object.json();
      await env.BUCKET.delete(`records/${id}.json`);
      for (const key of record.photoKeys || []) await env.BUCKET.delete(key);
      return json({ ok: true });
    }
    return new Response('Method not allowed', { status: 405 });
  },
};
